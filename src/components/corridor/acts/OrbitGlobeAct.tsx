import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import type { GlobeLayer, HubId, TransportMode } from '../../../types/domain';
import { HUB_MAP, HUBS } from '../../../data/hubs';
import { GLOBE_ROUTES } from '../../../data/routes';
import { createArcCurve, generateFibonacciLandPoints, latLonToVector3 } from '../../../lib/geo';
import { CORRIDOR_ACTS } from '../../../lib/corridorCamera';
import { damp, useActPresence, type CorridorActProps } from '../corridorWorldShared';

/* ========================================================================== */
/*  Act 0 · ORBIT — procedural Caspian globe (Stripe Globe × Madar)             */
/*  · sapphire core: latitude light gradient + graticule + scan band            */
/*  · double Fresnel atmosphere: inner sapphire halo + thin bright limb         */
/*  · living land dots with Caspian warm glow and a latitude scan wave          */
/*  · two tilted telemetry orbits with satellites leaving light trails          */
/*  · comet pulses on route arcs filtered by the active globe layer             */
/*  · Türkmenbaşy / Aşgabat: triple shock-wave rings + vertical light spires    */
/*  Pure 3D markers only (no <Html>, no troika text).                           */
/* ========================================================================== */

export interface OrbitGlobeActProps extends CorridorActProps {
  activeGlobeLayer: GlobeLayer;
}

const ACT_INDEX = 0;
const R = 2.2;
const FOCUS = { lat: 40, lon: 55 };
const PRIMARY: ReadonlySet<HubId> = new Set<HubId>(['turkmenbashy', 'ashgabat']);
const INACTIVE = 0.07;
const WAVES = 3;

const COLORS = {
  core: '#0A1A42',
  coreLit: '#173A86',
  coreRim: '#2B5BC4',
  grid: '#6BA3FF',
  dots: '#6CA0F2',
  dotsHot: '#FFB099',
  scan: '#93C5FD',
  atmosphere: '#2B5BC4',
  limb: '#7FB3FF',
  sea: '#FF6340',
  land: '#6BA3FF',
  coral: '#FF6340',
  hub: '#D6E6FF',
  orbitBlue: '#3B66B8',
} as const;

/* -------------------------------------------------------------------------- */
/*  Shaders                                                                    */
/* -------------------------------------------------------------------------- */

const SCAN_GLSL = /* glsl */ `
  // latitude (unit y) of the slow scan band: sweeps pole → pole and back
  float scanY(float t) { return sin(t * 0.32) * 0.92; }
  float scanBand(float y, float t, float width) {
    float d = (y - scanY(t)) / width;
    return exp(-d * d);
  }
`;

const CORE_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vObj;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = -mv.xyz;
    vObj = normalize(position);
    gl_Position = projectionMatrix * mv;
  }
`;

const CORE_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uLit;
  uniform vec3 uRim;
  uniform vec3 uGrid;
  uniform vec3 uScan;
  uniform float uOpacity;
  uniform float uTime;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vObj;
  ${SCAN_GLSL}

  void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(vView);
    float ndv = max(dot(n, v), 0.0);
    float f = 1.0 - ndv;

    // soft view-space key light from the upper-left + latitude gradient
    float key = clamp(dot(n, normalize(vec3(-0.45, 0.75, 0.55))) * 0.5 + 0.5, 0.0, 1.0);
    float lat = vObj.y;
    vec3 col = mix(uColor, uLit, key * key * (0.75 + 0.25 * lat));
    col = mix(col, uRim, pow(f, 2.4) * 0.85);

    // graticule: meridians / parallels every 15° (sin-based → zero seam at ±180°)
    float latRad = asin(clamp(vObj.y, -1.0, 1.0));
    float lonRad = atan(vObj.z, vObj.x);
    float sLat = sin(latRad * 12.0);
    float sLon = sin(lonRad * 12.0);
    float poleFade = 1.0 - smoothstep(0.86, 0.98, abs(vObj.y));
    float latGrid = 1.0 - smoothstep(0.0, max(fwidth(sLat), 1e-4) * 1.35, abs(sLat));
    float lonGrid = (1.0 - smoothstep(0.0, max(fwidth(sLon), 1e-4) * 1.35, abs(sLon))) * poleFade;
    float grid = max(latGrid, lonGrid);
    col += uGrid * grid * 0.11 * (0.4 + 0.6 * ndv);

    // glowing latitude scan band
    float band = scanBand(vObj.y, uTime, 0.035);
    float bandWide = scanBand(vObj.y, uTime, 0.16);
    col += uScan * (band * 0.22 + bandWide * 0.05) * (0.35 + 0.65 * ndv);

    gl_FragColor = vec4(col, uOpacity);
    #include <colorspace_fragment>
  }
`;

const FRESNEL_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`;

/** Wide inner sapphire halo (BackSide shell). */
const ATMO_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    vec3 n = normalize(vNormal);
    float d = dot(n, normalize(vView));
    float glow = pow(clamp(0.74 + d, 0.0, 1.0), 3.2);
    // brighter on the lit (upper-left) side
    float lit = 0.7 + 0.3 * clamp(dot(n, normalize(vec3(-0.5, 0.7, 0.0))), -1.0, 1.0);
    gl_FragColor = vec4(uColor * lit, glow * 0.95 * uOpacity);
  }
`;

/** Thin, bright limb (FrontSide shell hugging the core). */
const LIMB_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    vec3 n = normalize(vNormal);
    float f = 1.0 - max(dot(n, normalize(vView)), 0.0);
    float limb = pow(f, 5.5);
    float lit = 0.55 + 0.45 * clamp(dot(n, normalize(vec3(-0.5, 0.7, 0.2))) * 0.5 + 0.5, 0.0, 1.0);
    gl_FragColor = vec4(mix(uColor, vec3(1.0), limb * 0.35) * lit, limb * 1.1 * uOpacity);
  }
`;

const DOTS_VERTEX = /* glsl */ `
  uniform float uPixelRatio;
  uniform float uSize;
  uniform float uTime;
  attribute float aHot;
  varying float vFacing;
  varying float vHot;
  varying float vScan;
  varying float vTw;
  ${SCAN_GLSL}
  float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vec3 n = normalize(normalMatrix * normalize(position));
    vFacing = smoothstep(-0.05, 0.35, dot(n, normalize(-mv.xyz)));
    vHot = aHot;
    float y = normalize(position).y;
    vScan = scanBand(y, uTime, 0.05);
    float s = hash(position);
    vTw = 0.82 + 0.18 * sin(uTime * (1.2 + s * 2.5) + s * 50.0);
    float size = uSize * (1.0 + vScan * 0.9 + aHot * 0.35);
    gl_PointSize = size * uPixelRatio * (7.0 / max(-mv.z, 0.1));
    gl_Position = projectionMatrix * mv;
  }
`;

const DOTS_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHot;
  uniform vec3 uScan;
  uniform float uOpacity;
  varying float vFacing;
  varying float vHot;
  varying float vScan;
  varying float vTw;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float soft = smoothstep(0.5, 0.18, d);
    vec3 col = mix(uColor, uHot, vHot);
    col = mix(col, uScan, vScan * 0.55) * (1.0 + vScan * 0.9 + vHot * 0.25);
    float a = soft * vFacing * uOpacity * vTw * (0.74 + 0.26 * vHot + 0.4 * vScan);
    gl_FragColor = vec4(col, a);
  }
`;

const ARC_VERTEX = /* glsl */ `
  varying float vU;
  varying float vEdge;
  void main() {
    vU = uv.x;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vec3 n = normalize(normalMatrix * normal);
    vEdge = abs(dot(n, normalize(-mv.xyz)));
    gl_Position = projectionMatrix * mv;
  }
`;

const ARC_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uActive;
  uniform float uOpacity;
  uniform float uPhase;
  uniform float uSpeed;
  varying float vU;
  varying float vEdge;

  // comet: sharp hot head + long exponential tail behind it
  vec2 comet(float u, float head) {
    float d = u - head;
    float tail = d <= 0.0 ? exp(d * 7.5) : exp(-d * 120.0);
    float core = exp(-d * d * 5200.0);
    return vec2(tail, core);
  }

  void main() {
    float h1 = fract(uTime * uSpeed + uPhase);
    float h2 = fract(uTime * uSpeed + uPhase + 0.5);
    vec2 c1 = comet(vU, h1);
    vec2 c2 = comet(vU, h2) * 0.55;
    float tail = c1.x + c2.x;
    float core = c1.y + c2.y;
    float base = 0.22;
    float edge = 0.35 + 0.65 * pow(vEdge, 1.5);
    float a = (base * edge + tail * 0.95 + core * 1.6) * uActive * uOpacity;
    // soft caps
    a *= smoothstep(0.0, 0.04, vU) * smoothstep(1.0, 0.96, vU);
    vec3 col = uColor * (1.0 + tail * 0.7);
    col = mix(col, vec3(1.0, 0.96, 0.92), clamp(core, 0.0, 1.0) * 0.85);
    gl_FragColor = vec4(col, a);
  }
`;

const UV_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const RING_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uWidth;
  varying vec2 vUv;
  void main() {
    float r = length(vUv - 0.5) * 2.0;
    float ring = smoothstep(1.0 - uWidth * 2.0, 1.0 - uWidth, r) * smoothstep(1.0, 1.0 - uWidth * 0.6, r);
    float inner = smoothstep(1.0, 0.0, r) * 0.08;
    gl_FragColor = vec4(uColor, (ring + inner) * uAlpha);
  }
`;

const SPIRE_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uTime;
  uniform float uPhase;
  varying vec2 vUv;
  varying float vEdge;
  void main() {
    float h = vUv.y;
    float fadeUp = pow(1.0 - h, 1.6);
    // energy packets climbing the spire
    float climb = pow(1.0 - fract(h * 2.2 - uTime * 0.8 + uPhase), 10.0) * (1.0 - h);
    float edge = pow(vEdge, 1.4);
    vec3 col = mix(uColor, vec3(1.0), climb * 0.6 + (1.0 - h) * 0.25);
    gl_FragColor = vec4(col, (fadeUp * 0.85 + climb * 0.9) * edge * uAlpha);
  }
`;

const SPIRE_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying float vEdge;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vec3 n = normalize(normalMatrix * normal);
    vEdge = abs(dot(n, normalize(-mv.xyz)));
    gl_Position = projectionMatrix * mv;
  }
`;

const ORBIT_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uHeads[3];
  uniform float uCount;
  varying vec2 vUv;
  varying float vEdge;
  void main() {
    float u = vUv.x;
    float dash = 0.55 + 0.45 * step(0.42, fract(u * 140.0));
    float trail = 0.0;
    for (int i = 0; i < 3; i++) {
      if (float(i) >= uCount) break;
      float d = fract(uHeads[i] - u);      // distance behind the satellite
      trail += exp(-d * 26.0) * step(d, 0.5);
    }
    float a = (0.16 * dash + trail * 0.9) * (0.4 + 0.6 * vEdge) * uOpacity;
    vec3 col = mix(uColor, vec3(1.0), clamp(trail - 0.5, 0.0, 1.0) * 0.5) * (1.0 + trail * 0.8);
    gl_FragColor = vec4(col, a);
  }
`;

const SAT_VERTEX = /* glsl */ `
  uniform float uPixelRatio;
  uniform float uSize;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = uSize * uPixelRatio * (7.0 / max(-mv.z, 0.1));
    gl_Position = projectionMatrix * mv;
  }
`;

const SAT_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    float halo = pow(smoothstep(0.5, 0.0, d), 2.2);
    float core = smoothstep(0.12, 0.0, d);
    vec3 col = mix(uColor, vec3(1.0), core);
    gl_FragColor = vec4(col, (halo * 0.8 + core) * uOpacity);
  }
`;

/* -------------------------------------------------------------------------- */
/*  Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function focusAngles(lat: number, lon: number): { rotY: number; rotX: number } {
  const v = latLonToVector3(lat, lon, 1);
  return { rotY: -Math.atan2(v.x, v.z), rotX: Math.atan2(v.y, Math.hypot(v.x, v.z)) };
}

function landPointsWithTarget(target: number, radius: number): Float32Array {
  const probe = generateFibonacciLandPoints(target, radius);
  const ratio = probe.length / 3 / target;
  if (ratio <= 0.01 || ratio >= 0.95) return probe;
  return generateFibonacciLandPoints(Math.round(target / ratio), radius);
}

interface ArcEntry {
  mode: TransportMode;
  geometry: THREE.TubeGeometry;
  material: THREE.ShaderMaterial;
}

interface RingEntry {
  id: HubId;
  primary: boolean;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  /** primary hubs: WAVES shock-wave materials; others: one static ring */
  materials: THREE.ShaderMaterial[];
  spire: THREE.ShaderMaterial | null;
  spireHalo: THREE.ShaderMaterial | null;
}

interface OrbitSpec {
  radius: number;
  color: string;
  rotation: [number, number, number];
  speed: number;
  heads: number[];
  satColor: string;
}

const ORBITS: OrbitSpec[] = [
  { radius: R * 1.3, color: COLORS.orbitBlue, rotation: [1.18, 0.22, 0.35], speed: 0.045, heads: [0, 0.5], satColor: '#BFD8FF' },
  { radius: R * 1.44, color: COLORS.coral, rotation: [1.95, -0.4, -0.2], speed: 0.03, heads: [0.25], satColor: '#FFB099' },
];

function makeRingMaterial(color: string, width: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: UV_VERTEX,
    fragmentShader: RING_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uAlpha: { value: 1 },
      uWidth: { value: width },
    },
  });
}

function makeSpireMaterial(color: string, phase: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: SPIRE_VERTEX,
    fragmentShader: SPIRE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uAlpha: { value: 1 },
      uTime: { value: 0 },
      uPhase: { value: phase },
    },
  });
}

/* -------------------------------------------------------------------------- */
/*  Component                                                                  */
/* -------------------------------------------------------------------------- */

export function OrbitGlobeAct({ progressRef, isMobile, reducedMotion, activeGlobeLayer }: OrbitGlobeActProps) {
  const rootRef = useRef<THREE.Group>(null);
  const spinRef = useRef<THREE.Group>(null);
  const tiltRef = useRef<THREE.Group>(null);
  const orbitsRef = useRef<THREE.Group>(null);
  const timeRef = useRef(0);
  const opacity = useActPresence(ACT_INDEX, progressRef, rootRef);
  const layerRef = useRef<GlobeLayer>(activeGlobeLayer);
  layerRef.current = activeGlobeLayer;

  const focus = useMemo(() => focusAngles(FOCUS.lat, FOCUS.lon), []);
  const dpr = useThree((s) => s.viewport.dpr);

  /* ---- static globe assets ---- */
  const globe = useMemo(() => {
    const seg = isMobile ? 56 : 80;
    const coreGeometry = new THREE.SphereGeometry(R, seg, seg);
    const coreMaterial = new THREE.ShaderMaterial({
      vertexShader: CORE_VERTEX,
      fragmentShader: CORE_FRAGMENT,
      transparent: true,
      uniforms: {
        uColor: { value: new THREE.Color(COLORS.core) },
        uLit: { value: new THREE.Color(COLORS.coreLit) },
        uRim: { value: new THREE.Color(COLORS.coreRim) },
        uGrid: { value: new THREE.Color(COLORS.grid) },
        uScan: { value: new THREE.Color(COLORS.scan) },
        uOpacity: { value: 1 },
        uTime: { value: 0 },
      },
    });

    const atmoGeometry = new THREE.SphereGeometry(R * 1.17, 48, 48);
    const atmoMaterial = new THREE.ShaderMaterial({
      vertexShader: FRESNEL_VERTEX,
      fragmentShader: ATMO_FRAGMENT,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: new THREE.Color(COLORS.atmosphere) },
        uOpacity: { value: 1 },
      },
    });

    const limbGeometry = new THREE.SphereGeometry(R * 1.022, seg, seg);
    const limbMaterial = new THREE.ShaderMaterial({
      vertexShader: FRESNEL_VERTEX,
      fragmentShader: LIMB_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: new THREE.Color(COLORS.limb) },
        uOpacity: { value: 1 },
      },
    });

    const positions = landPointsWithTarget(isMobile ? 2200 : 5200, R * 1.003);
    const hot = new Float32Array(positions.length / 3);
    const caspian = latLonToVector3(40, 53.5, R).normalize();
    const tmp = new THREE.Vector3();
    for (let i = 0; i < hot.length; i++) {
      tmp.set(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]).normalize();
      const d = tmp.distanceTo(caspian);
      hot[i] = THREE.MathUtils.smoothstep(1 - d / 0.26, 0, 1);
    }
    const dotsGeometry = new THREE.BufferGeometry();
    dotsGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    dotsGeometry.setAttribute('aHot', new THREE.BufferAttribute(hot, 1));
    const dotsMaterial = new THREE.ShaderMaterial({
      vertexShader: DOTS_VERTEX,
      fragmentShader: DOTS_FRAGMENT,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uColor: { value: new THREE.Color(COLORS.dots) },
        uHot: { value: new THREE.Color(COLORS.dotsHot) },
        uScan: { value: new THREE.Color(COLORS.scan) },
        uOpacity: { value: 1 },
        uPixelRatio: { value: 1 },
        uSize: { value: isMobile ? 1.9 : 1.7 },
        uTime: { value: 0 },
      },
    });

    return {
      coreGeometry,
      coreMaterial,
      atmoGeometry,
      atmoMaterial,
      limbGeometry,
      limbMaterial,
      dotsGeometry,
      dotsMaterial,
    };
  }, [isMobile]);

  /* ---- telemetry orbits + satellites ---- */
  const orbits = useMemo(
    () =>
      ORBITS.map((spec) => {
        const geometry = new THREE.TorusGeometry(spec.radius, isMobile ? 0.005 : 0.004, 4, isMobile ? 180 : 260);
        const material = new THREE.ShaderMaterial({
          vertexShader: SPIRE_VERTEX,
          fragmentShader: ORBIT_FRAGMENT,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          uniforms: {
            uColor: { value: new THREE.Color(spec.color) },
            uOpacity: { value: 1 },
            uHeads: { value: [0, 0, 0] },
            uCount: { value: spec.heads.length },
          },
        });
        const satGeometry = new THREE.BufferGeometry();
        satGeometry.setAttribute(
          'position',
          new THREE.BufferAttribute(new Float32Array(spec.heads.length * 3), 3),
        );
        const satMaterial = new THREE.ShaderMaterial({
          vertexShader: SAT_VERTEX,
          fragmentShader: SAT_FRAGMENT,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          uniforms: {
            uColor: { value: new THREE.Color(spec.satColor) },
            uOpacity: { value: 1 },
            uPixelRatio: { value: 1 },
            uSize: { value: isMobile ? 9 : 8 },
          },
        });
        return { spec, geometry, material, satGeometry, satMaterial };
      }),
    [isMobile],
  );

  /* ---- arcs: one tube per unique (mode, leg) ---- */
  const arcs = useMemo<ArcEntry[]>(() => {
    const seen = new Set<string>();
    const list: ArcEntry[] = [];
    GLOBE_ROUTES.forEach((route) => {
      route.legs.forEach((leg, legIdx) => {
        const key = `${route.mode}:${[leg.from, leg.to].sort().join('-')}`;
        if (seen.has(key)) return;
        seen.add(key);
        const a = HUB_MAP[leg.from];
        const b = HUB_MAP[leg.to];
        if (!a || !b) return;
        const curve = createArcCurve(a, b, R * 1.004);
        const geometry = new THREE.TubeGeometry(curve, 64, leg.kind === 'sea' ? 0.0085 : 0.0075, 5, false);
        const len = curve.getLength();
        const material = new THREE.ShaderMaterial({
          vertexShader: ARC_VERTEX,
          fragmentShader: ARC_FRAGMENT,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          uniforms: {
            uColor: { value: new THREE.Color(leg.kind === 'sea' ? COLORS.sea : COLORS.land) },
            uTime: { value: 0 },
            uActive: { value: 1 },
            uOpacity: { value: 1 },
            uPhase: { value: (list.length * 0.137 + legIdx * 0.31) % 1 },
            // roughly constant world-space comet speed across short & long legs
            uSpeed: { value: THREE.MathUtils.clamp(0.55 / Math.max(len, 0.4), 0.12, 0.5) },
          },
        });
        list.push({ mode: route.mode, geometry, material });
      });
    });
    return list;
  }, []);

  /* ---- hub markers (all hubs used by routes; primary hubs get waves + spires) ---- */
  const ringGeometry = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  const dotGeometry = useMemo(() => new THREE.SphereGeometry(1, 12, 12), []);
  const spireGeometry = useMemo(() => {
    // open cylinder along +Z (hub local normal), base at the surface
    const g = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
    g.translate(0, 0.5, 0);
    g.rotateX(Math.PI / 2);
    return g;
  }, []);
  const hubDotMaterial = useMemo(
    () => new THREE.MeshBasicMaterial({ color: COLORS.hub, transparent: true, toneMapped: false }),
    [],
  );
  const primaryDotMaterial = useMemo(
    () => new THREE.MeshBasicMaterial({ color: '#FFD2C4', transparent: true, toneMapped: false }),
    [],
  );

  const rings = useMemo<RingEntry[]>(() => {
    const used = new Set<HubId>();
    GLOBE_ROUTES.forEach((r) => r.legs.forEach((l) => (used.add(l.from), used.add(l.to))));
    const zAxis = new THREE.Vector3(0, 0, 1);
    return HUBS.filter((h) => used.has(h.id)).map((h, idx) => {
      const position = latLonToVector3(h.lat, h.lon, R * 1.006);
      const quaternion = new THREE.Quaternion().setFromUnitVectors(zAxis, position.clone().normalize());
      const primary = PRIMARY.has(h.id);
      const materials = primary
        ? Array.from({ length: WAVES }, () => makeRingMaterial(COLORS.coral, 0.07))
        : [makeRingMaterial(COLORS.land, 0.1)];
      return {
        id: h.id,
        primary,
        position,
        quaternion,
        materials,
        spire: primary ? makeSpireMaterial(COLORS.coral, idx * 0.37) : null,
        spireHalo: primary ? makeSpireMaterial('#FF8A66', idx * 0.37 + 0.2) : null,
      };
    });
  }, []);

  const ringMeshes = useRef<(THREE.Mesh | null)[][]>([]);
  const spireMeshes = useRef<(THREE.Mesh | null)[]>([]);
  const hubActive = useRef<Record<string, number>>({});

  useEffect(
    () => () => {
      Object.values(globe).forEach((o) => o.dispose());
      orbits.forEach((o) => {
        o.geometry.dispose();
        o.material.dispose();
        o.satGeometry.dispose();
        o.satMaterial.dispose();
      });
      arcs.forEach((a) => {
        a.geometry.dispose();
        a.material.dispose();
      });
      rings.forEach((r) => {
        r.materials.forEach((m) => m.dispose());
        r.spire?.dispose();
        r.spireHalo?.dispose();
      });
      ringGeometry.dispose();
      dotGeometry.dispose();
      spireGeometry.dispose();
      hubDotMaterial.dispose();
      primaryDotMaterial.dispose();
    },
    [globe, orbits, arcs, rings, ringGeometry, dotGeometry, spireGeometry, hubDotMaterial, primaryDotMaterial],
  );

  useEffect(() => {
    globe.dotsMaterial.uniforms.uPixelRatio.value = dpr;
    orbits.forEach((o) => {
      o.satMaterial.uniforms.uPixelRatio.value = dpr;
    });
  }, [dpr, globe, orbits]);

  /* ---- hubs participating in the active layer ---- */
  const activeHubs = useMemo(() => {
    const set = new Set<HubId>();
    GLOBE_ROUTES.forEach((r) => {
      if (activeGlobeLayer === 'all' || r.mode === activeGlobeLayer) {
        r.legs.forEach((l) => (set.add(l.from), set.add(l.to)));
      }
    });
    return set;
  }, [activeGlobeLayer]);

  useFrame((_, delta) => {
    const root = rootRef.current;
    if (!root || !root.visible) return;
    const dt = Math.min(delta, 0.1);
    if (!reducedMotion) timeRef.current += dt;
    // reduced motion: freeze at a pleasant, fully-composed moment
    const t = reducedMotion ? 2.4 : timeRef.current;
    const o = opacity.current;
    const layer = layerRef.current;
    const snap = reducedMotion ? 1000 : 1;

    // gentle sway around the Caspian
    if (spinRef.current) spinRef.current.rotation.y = focus.rotY + Math.sin(t * 0.18) * 0.16;
    if (tiltRef.current) tiltRef.current.rotation.x = focus.rotX + 0.08 + Math.sin(t * 0.13) * 0.035;
    if (orbitsRef.current) orbitsRef.current.rotation.y = t * 0.025;

    const cu = globe.coreMaterial.uniforms;
    cu.uOpacity.value = o;
    cu.uTime.value = t;
    globe.atmoMaterial.uniforms.uOpacity.value = o;
    globe.limbMaterial.uniforms.uOpacity.value = o;
    globe.dotsMaterial.uniforms.uOpacity.value = o;
    globe.dotsMaterial.uniforms.uTime.value = t;

    orbits.forEach(({ spec, material, satGeometry, satMaterial }) => {
      const heads = material.uniforms.uHeads.value as number[];
      const pos = satGeometry.attributes.position as THREE.BufferAttribute;
      spec.heads.forEach((h0, i) => {
        const head = (((h0 + t * spec.speed) % 1) + 1) % 1;
        heads[i] = head;
        const a = head * Math.PI * 2;
        pos.setXYZ(i, Math.cos(a) * spec.radius, Math.sin(a) * spec.radius, 0);
      });
      pos.needsUpdate = true;
      material.uniforms.uOpacity.value = o;
      satMaterial.uniforms.uOpacity.value = o;
    });

    arcs.forEach((arc) => {
      const u = arc.material.uniforms;
      const target = layer === 'all' || layer === arc.mode ? 1 : INACTIVE;
      u.uActive.value = damp(u.uActive.value, target, 6 * snap, dt);
      u.uOpacity.value = o;
      u.uTime.value = t;
    });

    rings.forEach((ring, i) => {
      const meshes = ringMeshes.current[i];
      if (!meshes) return;
      const prev = hubActive.current[ring.id] ?? 1;
      const active = damp(prev, activeHubs.has(ring.id) ? 1 : 0.12, 6 * snap, dt);
      hubActive.current[ring.id] = active;
      if (ring.primary) {
        const offset = ring.id === 'ashgabat' ? 0.5 : 0;
        ring.materials.forEach((mat, k) => {
          const mesh = meshes[k];
          if (!mesh) return;
          const phase = (((t * 0.42 + offset + k / WAVES) % 1) + 1) % 1;
          // ease-out expansion, fade with distance
          const e = 1 - Math.pow(1 - phase, 2.2);
          mesh.scale.setScalar(0.05 + e * 0.32);
          mat.uniforms.uAlpha.value = Math.pow(1 - phase, 1.4) * o * active;
        });
        const spire = spireMeshes.current[i];
        const beat = 0.75 + 0.25 * Math.sin(t * 2.4 + offset * 6.28);
        if (spire) spire.scale.set(0.0085, 0.0085, 0.44 + 0.06 * beat);
        if (ring.spire) {
          ring.spire.uniforms.uAlpha.value = beat * o * active;
          ring.spire.uniforms.uTime.value = t;
        }
        if (ring.spireHalo) {
          ring.spireHalo.uniforms.uAlpha.value = 0.28 * beat * o * active;
          ring.spireHalo.uniforms.uTime.value = t;
        }
      } else {
        const mesh = meshes[0];
        if (mesh) mesh.scale.setScalar(0.075);
        ring.materials[0].uniforms.uAlpha.value = 0.6 * o * active;
      }
    });
    hubDotMaterial.opacity = o;
    primaryDotMaterial.opacity = o;
  });

  const [ox, oy, oz] = CORRIDOR_ACTS[ACT_INDEX].worldOrigin;

  return (
    <group ref={rootRef} position={[ox, oy, oz]}>
      <group ref={tiltRef}>
        <group ref={spinRef}>
          <mesh geometry={globe.coreGeometry} material={globe.coreMaterial} />
          <points geometry={globe.dotsGeometry} material={globe.dotsMaterial} />
          {arcs.map((arc, i) => (
            <mesh key={i} geometry={arc.geometry} material={arc.material} />
          ))}
          {rings.map((ring, i) => (
            <group key={ring.id} position={ring.position} quaternion={ring.quaternion}>
              {ring.materials.map((mat, k) => (
                <mesh
                  key={k}
                  ref={(m) => {
                    (ringMeshes.current[i] ??= [])[k] = m;
                  }}
                  geometry={ringGeometry}
                  material={mat}
                />
              ))}
              {ring.spire && ring.spireHalo && (
                <>
                  <mesh
                    ref={(m) => {
                      spireMeshes.current[i] = m;
                    }}
                    geometry={spireGeometry}
                    material={ring.spire}
                    scale={[0.0085, 0.0085, 0.46]}
                  />
                  <mesh geometry={spireGeometry} material={ring.spireHalo} scale={[0.032, 0.032, 0.34]} />
                </>
              )}
              <mesh
                geometry={dotGeometry}
                material={ring.primary ? primaryDotMaterial : hubDotMaterial}
                scale={ring.primary ? 0.03 : 0.016}
              />
            </group>
          ))}
        </group>
        <group ref={orbitsRef}>
          {orbits.map(({ spec, geometry, material, satGeometry, satMaterial }, i) => (
            <group key={i} rotation={spec.rotation}>
              <mesh geometry={geometry} material={material} />
              <points geometry={satGeometry} material={satMaterial} frustumCulled={false} />
            </group>
          ))}
        </group>
      </group>
      <mesh geometry={globe.limbGeometry} material={globe.limbMaterial} />
      <mesh geometry={globe.atmoGeometry} material={globe.atmoMaterial} />
    </group>
  );
}

export default OrbitGlobeAct;
