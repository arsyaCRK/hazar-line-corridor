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
/*  Act 0 · ORBIT — procedural Caspian globe                                    */
/*  Land dots · Fresnel core + atmosphere · animated multi-leg arcs filtered    */
/*  by the active globe layer · pulsing Türkmenbaşy / Aşgabat rings.            */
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
const MODES: TransportMode[] = ['local', 'international', 'maritime'];

const COLORS = {
  core: '#0C1B3D',
  coreRim: '#1E3A7A',
  dots: '#5E8FE6',
  dotsHot: '#FF8A66',
  atmosphere: '#2B5BC4',
  sea: '#FF6340',
  land: '#6BA3FF',
  coral: '#FF6340',
  hub: '#D6E6FF',
} as const;

/* -------------------------------------------------------------------------- */
/*  Shaders                                                                    */
/* -------------------------------------------------------------------------- */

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

const CORE_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uRim;
  uniform float uOpacity;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    float f = 1.0 - max(dot(normalize(vNormal), normalize(vView)), 0.0);
    vec3 col = mix(uColor, uRim, pow(f, 2.2));
    gl_FragColor = vec4(col, uOpacity);
  }
`;

const ATMO_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    float d = dot(normalize(vNormal), normalize(vView));
    float glow = pow(clamp(0.72 + d, 0.0, 1.0), 3.0);
    gl_FragColor = vec4(uColor, glow * 0.9 * uOpacity);
  }
`;

const DOTS_VERTEX = /* glsl */ `
  uniform float uPixelRatio;
  uniform vec3 uHot;
  uniform float uSize;
  attribute float aHot;
  varying float vFacing;
  varying float vHot;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vec3 n = normalize(normalMatrix * normalize(position));
    vFacing = smoothstep(-0.05, 0.35, dot(n, normalize(-mv.xyz)));
    vHot = aHot;
    gl_PointSize = uSize * uPixelRatio * (7.0 / max(-mv.z, 0.1));
    gl_Position = projectionMatrix * mv;
  }
`;

const DOTS_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHot;
  uniform float uOpacity;
  varying float vFacing;
  varying float vHot;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    if (length(c) > 0.5) discard;
    vec3 col = mix(uColor, uHot, vHot);
    gl_FragColor = vec4(col, vFacing * uOpacity * (0.78 + 0.22 * vHot));
  }
`;

const ARC_VERTEX = /* glsl */ `
  varying float vU;
  void main() {
    vU = uv.x;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ARC_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uActive;
  uniform float uOpacity;
  uniform float uPhase;
  varying float vU;
  void main() {
    float head = fract(uTime * 0.28 + uPhase);
    float d = vU - head;
    float trail = d <= 0.0 ? exp(d * 9.0) : 0.0;
    float base = 0.28;
    float a = (base + trail * 1.1) * uActive * uOpacity;
    // soft caps
    a *= smoothstep(0.0, 0.04, vU) * smoothstep(1.0, 0.96, vU);
    gl_FragColor = vec4(uColor * (1.0 + trail * 0.6), a);
  }
`;

const RING_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  varying vec2 vUv;
  void main() {
    float r = length(vUv - 0.5) * 2.0;
    float ring = smoothstep(0.72, 0.86, r) * smoothstep(1.0, 0.9, r);
    gl_FragColor = vec4(uColor, ring * uAlpha);
  }
`;

const UV_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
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
  material: THREE.ShaderMaterial;
}

/* -------------------------------------------------------------------------- */
/*  Component                                                                  */
/* -------------------------------------------------------------------------- */

export function OrbitGlobeAct({ progressRef, isMobile, reducedMotion, activeGlobeLayer }: OrbitGlobeActProps) {
  const rootRef = useRef<THREE.Group>(null);
  const spinRef = useRef<THREE.Group>(null);
  const tiltRef = useRef<THREE.Group>(null);
  const timeRef = useRef(0);
  const opacity = useActPresence(ACT_INDEX, progressRef, rootRef);
  const layerRef = useRef<GlobeLayer>(activeGlobeLayer);
  layerRef.current = activeGlobeLayer;

  const focus = useMemo(() => focusAngles(FOCUS.lat, FOCUS.lon), []);
  const dpr = useThree((s) => s.viewport.dpr);

  /* ---- static globe assets ---- */
  const globe = useMemo(() => {
    const coreGeometry = new THREE.SphereGeometry(R, isMobile ? 48 : 64, isMobile ? 48 : 64);
    const coreMaterial = new THREE.ShaderMaterial({
      vertexShader: FRESNEL_VERTEX,
      fragmentShader: CORE_FRAGMENT,
      transparent: true,
      uniforms: {
        uColor: { value: new THREE.Color(COLORS.core) },
        uRim: { value: new THREE.Color(COLORS.coreRim) },
        uOpacity: { value: 1 },
      },
    });

    const atmoGeometry = new THREE.SphereGeometry(R * 1.16, 48, 48);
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

    const positions = landPointsWithTarget(isMobile ? 2000 : 4200, R * 1.002);
    const hot = new Float32Array(positions.length / 3);
    const caspian = latLonToVector3(40, 53.5, R).normalize();
    const tmp = new THREE.Vector3();
    for (let i = 0; i < hot.length; i++) {
      tmp.set(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]).normalize();
      const d = tmp.distanceTo(caspian);
      hot[i] = THREE.MathUtils.clamp(1 - d / 0.22, 0, 1);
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
        uOpacity: { value: 1 },
        uPixelRatio: { value: 1 },
        uSize: { value: isMobile ? 1.9 : 1.75 },
      },
    });

    return { coreGeometry, coreMaterial, atmoGeometry, atmoMaterial, dotsGeometry, dotsMaterial };
  }, [isMobile]);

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
        const geometry = new THREE.TubeGeometry(curve, 48, leg.kind === 'sea' ? 0.0075 : 0.0065, 4, false);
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
          },
        });
        list.push({ mode: route.mode, geometry, material });
      });
    });
    return list;
  }, []);

  /* ---- hub rings (all hubs used by routes; primary hubs pulse) ---- */
  const ringGeometry = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  const dotGeometry = useMemo(() => new THREE.SphereGeometry(1, 12, 12), []);
  const hubDotMaterial = useMemo(
    () => new THREE.MeshBasicMaterial({ color: COLORS.hub, transparent: true, toneMapped: false }),
    [],
  );
  const primaryDotMaterial = useMemo(
    () => new THREE.MeshBasicMaterial({ color: COLORS.coral, transparent: true, toneMapped: false }),
    [],
  );

  const rings = useMemo<RingEntry[]>(() => {
    const used = new Set<HubId>();
    GLOBE_ROUTES.forEach((r) => r.legs.forEach((l) => (used.add(l.from), used.add(l.to))));
    const zAxis = new THREE.Vector3(0, 0, 1);
    return HUBS.filter((h) => used.has(h.id)).map((h) => {
      const position = latLonToVector3(h.lat, h.lon, R * 1.006);
      const quaternion = new THREE.Quaternion().setFromUnitVectors(zAxis, position.clone().normalize());
      const primary = PRIMARY.has(h.id);
      const material = new THREE.ShaderMaterial({
        vertexShader: UV_VERTEX,
        fragmentShader: RING_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uColor: { value: new THREE.Color(primary ? COLORS.coral : COLORS.land) },
          uAlpha: { value: 1 },
        },
      });
      return { id: h.id, primary, position, quaternion, material };
    });
  }, []);

  const ringMeshes = useRef<(THREE.Mesh | null)[]>([]);
  const hubActive = useRef<Record<string, number>>({});

  useEffect(
    () => () => {
      Object.values(globe).forEach((o) => o.dispose());
      arcs.forEach((a) => {
        a.geometry.dispose();
        a.material.dispose();
      });
      rings.forEach((r) => r.material.dispose());
      ringGeometry.dispose();
      dotGeometry.dispose();
      hubDotMaterial.dispose();
      primaryDotMaterial.dispose();
    },
    [globe, arcs, rings, ringGeometry, dotGeometry, hubDotMaterial, primaryDotMaterial],
  );

  useEffect(() => {
    globe.dotsMaterial.uniforms.uPixelRatio.value = dpr;
  }, [dpr, globe]);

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
    const t = timeRef.current;
    const o = opacity.current;
    const layer = layerRef.current;
    const snap = reducedMotion ? 1000 : 1;

    // gentle sway around the Caspian
    if (spinRef.current) spinRef.current.rotation.y = focus.rotY + Math.sin(t * 0.18) * 0.16;
    if (tiltRef.current) tiltRef.current.rotation.x = focus.rotX + 0.08 + Math.sin(t * 0.13) * 0.035;

    globe.coreMaterial.uniforms.uOpacity.value = o;
    globe.atmoMaterial.uniforms.uOpacity.value = o;
    globe.dotsMaterial.uniforms.uOpacity.value = o;

    arcs.forEach((arc) => {
      const u = arc.material.uniforms;
      const target = layer === 'all' || layer === arc.mode ? 1 : INACTIVE;
      u.uActive.value = damp(u.uActive.value, target, 6 * snap, dt);
      u.uOpacity.value = o;
      u.uTime.value = t;
    });

    rings.forEach((ring, i) => {
      const mesh = ringMeshes.current[i];
      if (!mesh) return;
      const prev = hubActive.current[ring.id] ?? 1;
      const active = damp(prev, activeHubs.has(ring.id) ? 1 : 0.12, 6 * snap, dt);
      hubActive.current[ring.id] = active;
      if (ring.primary) {
        const phase = (t * 0.6 + (ring.id === 'ashgabat' ? 0.5 : 0)) % 1;
        mesh.scale.setScalar(0.06 + phase * 0.2);
        ring.material.uniforms.uAlpha.value = (reducedMotion ? 0.8 : 1 - phase) * o * active;
      } else {
        mesh.scale.setScalar(0.07);
        ring.material.uniforms.uAlpha.value = 0.55 * o * active;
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
              <mesh
                ref={(m) => {
                  ringMeshes.current[i] = m;
                }}
                geometry={ringGeometry}
                material={ring.material}
              />
              <mesh
                geometry={dotGeometry}
                material={ring.primary ? primaryDotMaterial : hubDotMaterial}
                scale={ring.primary ? 0.03 : 0.016}
              />
            </group>
          ))}
        </group>
      </group>
      <mesh geometry={globe.atmoGeometry} material={globe.atmoMaterial} />
    </group>
  );
}

export default OrbitGlobeAct;
