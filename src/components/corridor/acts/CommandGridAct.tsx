import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import type { Hub, HubId } from '../../../types/domain';
import { HUBS } from '../../../data/hubs';
import { GLOBE_ROUTES } from '../../../data/routes';
import { CORRIDOR_ACTS } from '../../../lib/corridorCamera';
import { useActPresence, type CorridorActProps } from '../corridorWorldShared';

/* ========================================================================== */
/*  Act 4 · COMMAND — holographic Caspian dispatch table.                       */
/*  · shader tactical grid: range rings, bearing ticks, axis graduations,       */
/*    slow coral radar sweep with hub blips + periodic cyan sonar ping          */
/*  · Caspian relief: glowing coastline tube, holographic curtain wall,          */
/*    bathymetric contour stack and a depth-graded sea fill                     */
/*  · vertical light beacons at 8 key hubs (gateways clamped to the table rim)  */
/*  · raised traffic arcs with travelling dots — tuned to stay calm under the   */
/*    translucent calculator panel.                                              */
/* ========================================================================== */

const ACT_INDEX = 4;
const SIZE = 44;
const MAP_SCALE = 0.55;
const MAP_CENTER = { lat: 40, lon: 55 };
const EDGE_R = 6.0;
/** keep off-table gateways from landing under the lens */
const MAX_NEAR_Z = 3.0;
const MAX_BLIPS = 16;
const PRIMARY: ReadonlySet<HubId> = new Set<HubId>(['turkmenbashy', 'ashgabat']);
const PORTS: ReadonlySet<HubId> = new Set<HubId>(['baku', 'aktau']);
const GATEWAYS: ReadonlySet<HubId> = new Set<HubId>(['istanbul', 'dubai', 'rotterdam', 'shanghai']);
const BEACON_IDS: HubId[] = ['turkmenbashy', 'ashgabat', 'baku', 'aktau', 'istanbul', 'dubai', 'rotterdam', 'shanghai'];

/** Key corridor links always drawn (plus any route leg between visible hubs). */
const KEY_LINKS: Array<[HubId, HubId, 'sea' | 'land']> = [
  ['turkmenbashy', 'baku', 'sea'],
  ['turkmenbashy', 'aktau', 'sea'],
  ['ashgabat', 'turkmenbashy', 'land'],
  ['baku', 'istanbul', 'land'],
  ['istanbul', 'rotterdam', 'land'],
  ['ashgabat', 'dubai', 'land'],
  ['ashgabat', 'shanghai', 'land'],
];

/** Approximate Caspian coastline (lat, lon). */
const CASPIAN_COAST: Array<[number, number]> = [
  [45.8, 47.6], [46.4, 48.9], [46.9, 50.3], [47.05, 51.6], [46.7, 53.0], [45.6, 53.1],
  [45.2, 52.4], [44.6, 51.3], [44.5, 50.3], [43.65, 51.2], [42.9, 52.1], [42.3, 52.6],
  [41.6, 52.8], [40.9, 52.9], [40.0, 53.0], [39.4, 53.1], [38.6, 53.7], [37.5, 53.95],
  [36.9, 54.0], [36.75, 52.6], [36.95, 50.6], [37.45, 49.3], [38.4, 48.9], [39.3, 49.35],
  [40.1, 49.6], [40.45, 50.3], [40.9, 49.4], [41.9, 48.6], [43.0, 47.5], [44.0, 47.35],
  [44.8, 46.8], [45.5, 47.0],
];

function project(lat: number, lon: number, y = 0): THREE.Vector3 {
  return new THREE.Vector3((lon - MAP_CENTER.lon) * MAP_SCALE, y, -(lat - MAP_CENTER.lat) * MAP_SCALE);
}

const inMap = (lat: number, lon: number) => Math.abs(lon - MAP_CENTER.lon) <= 16 && Math.abs(lat - MAP_CENTER.lat) <= 11;

/** Table position of a hub; far gateways are pulled onto the table rim along their bearing. */
function hubPosition(h: Hub, y = 0): THREE.Vector3 {
  const p = project(h.lat, h.lon, y);
  if (!GATEWAYS.has(h.id)) return p;
  const flat = new THREE.Vector2(p.x, p.z);
  if (flat.length() > EDGE_R) flat.setLength(EDGE_R);
  if (flat.y > MAX_NEAR_Z) flat.multiplyScalar(MAX_NEAR_Z / flat.y);
  return new THREE.Vector3(flat.x, y, flat.y);
}

/* -------------------------------------------------------------------------- */
/*  Shaders                                                                    */
/* -------------------------------------------------------------------------- */

const GRID_VERTEX = /* glsl */ `
  varying vec2 vP;
  void main() {
    vP = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const GRID_FRAGMENT = /* glsl */ `
  #define MAX_BLIPS ${MAX_BLIPS}
  uniform vec3 uLine;
  uniform vec3 uMajor;
  uniform vec3 uTick;
  uniform vec3 uCoral;
  uniform vec3 uCyan;
  uniform float uTime;
  uniform float uOpacity;
  uniform vec2 uBlips[MAX_BLIPS];
  uniform int uBlipCount;
  varying vec2 vP;

  const float TAU = 6.28318530718;

  float gridLine(vec2 p, float scale) {
    vec2 q = p / scale;
    vec2 g = abs(fract(q - 0.5) - 0.5) / fwidth(q);
    return 1.0 - min(min(g.x, g.y), 1.0);
  }
  float line1(float v, float w) {
    return 1.0 - smoothstep(0.0, max(fwidth(v), 1e-4) * w, abs(v));
  }
  float angleTicks(float ang, float mult, float w) {
    float s = sin(ang * mult);
    return 1.0 - smoothstep(0.0, max(fwidth(s), 1e-4) * w, abs(s));
  }
  float sweepDiff(float ang, float sweep) {
    return mod(sweep - ang + TAU, TAU);
  }

  void main() {
    float r = length(vP);
    float fade = 1.0 - smoothstep(7.5, 18.0, r);
    float ang = atan(vP.y, vP.x);

    float minor = gridLine(vP, 1.0) * 0.22;
    float major = gridLine(vP, 4.0) * 0.52;

    // concentric range rings every 2.2 units + bold compass bezel at r = 6.6
    float rr = abs(fract(r / 2.2 + 0.5) - 0.5) * 2.2;
    float rings = (1.0 - smoothstep(0.0, max(fwidth(r), 1e-4) * 1.5, rr)) * 0.48 * step(r, 11.5);
    float outer = line1(r - 6.6, 2.2) * 0.85;

    // seamless bearing ticks: every 5° (short) / 30° (long) on the compass ring
    float t5 = angleTicks(ang, 36.0, 1.2) * step(6.25, r) * step(r, 6.6);
    float t30 = angleTicks(ang, 6.0, 1.4) * step(5.85, r) * step(r, 6.95);
    // small 10° ticks hugging each inner range ring
    float tRing = angleTicks(ang, 18.0, 1.2) * (1.0 - smoothstep(0.0, 0.14, rr)) * step(r, 5.5) * step(1.5, r);

    // crosshair axes (dashed) + unit graduations
    float axes = max(line1(vP.x, 1.2), line1(vP.y, 1.2)) * step(0.5, fract(r * 1.6)) * 0.55;
    float gradX = line1(abs(fract(vP.x + 0.5) - 0.5), 1.2) * step(abs(vP.y), 0.12);
    float gradY = line1(abs(fract(vP.y + 0.5) - 0.5), 1.2) * step(abs(vP.x), 0.12);
    float grads = max(gradX, gradY) * step(r, 6.6);

    // slow coral sweep beam with a decaying trail
    float sweep = mod(uTime * 0.3, TAU);
    float diff = sweepDiff(ang, sweep);
    float reach = 1.0 - smoothstep(6.2, 7.2, r);
    float trail = exp(-diff * 3.0) * reach;
    float beam = (1.0 - smoothstep(0.0, 0.032, diff)) * reach;

    // hub blips light up as the beam passes and slowly decay
    float blips = 0.0;
    for (int i = 0; i < MAX_BLIPS; i++) {
      if (i >= uBlipCount) break;
      vec2 h = uBlips[i];
      float dh = length(vP - h);
      float hd = sweepDiff(atan(h.y, h.x), sweep);
      float glow = exp(-dh * dh * 24.0) * exp(-hd * 1.4);
      float halo = smoothstep(0.07, 0.0, abs(dh - 0.28 - hd * 0.05)) * exp(-hd * 2.2);
      blips += glow + halo * 0.6;
    }

    // periodic cyan sonar ping expanding from the centre
    float pingR = fract(uTime * 0.075) * 9.0;
    float ping = exp(-pow((r - pingR) / 0.1, 2.0)) * (1.0 - fract(uTime * 0.075)) * 0.45;

    // soft centre bloom
    float centre = exp(-r * r * 0.02) * 0.06;

    float structure = max(major, max(rings, outer));
    vec3 col = uLine * minor + uMajor * structure + uTick * max(max(t5, t30), max(tRing * 0.7, grads * 0.8)) + uMajor * axes;
    col += uCoral * (trail * 0.26 + beam * 0.55 + blips * 0.9);
    col += uCyan * (ping + centre);
    float a = (minor + structure + max(max(t5, t30), max(tRing * 0.7, grads * 0.8)) * 0.9 + axes
              + trail * 0.32 + beam * 0.6 + blips * 0.8 + ping + centre) * fade * uOpacity;
    gl_FragColor = vec4(col, a);
  }
`;

const SEA_VERTEX = /* glsl */ `
  varying vec2 vP;
  void main() {
    vP = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SEA_FRAGMENT = /* glsl */ `
  uniform vec3 uDeep;
  uniform vec3 uShelf;
  uniform vec2 uCenter;
  uniform vec2 uExtent;
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vP;
  void main() {
    vec2 q = (vP - uCenter) / uExtent;
    float d = clamp(length(q), 0.0, 1.0);
    // brighter shallow shelf near the coast, deep basin in the middle
    vec3 col = mix(uDeep, uShelf, smoothstep(0.35, 1.0, d));
    float waves = 0.5 + 0.5 * sin(vP.y * 7.0 - uTime * 0.9 + sin(vP.x * 3.0) * 1.2);
    float a = (0.16 + 0.22 * smoothstep(0.3, 1.0, d) + waves * 0.05) * uOpacity;
    gl_FragColor = vec4(col * (1.0 + waves * 0.15), a);
  }
`;

const FLOW_VERTEX = /* glsl */ `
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

const COAST_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vUv;
  varying float vEdge;
  void main() {
    float run = pow(1.0 - fract(vUv.x * 3.0 - uTime * 0.06), 14.0);
    float a = (0.5 + run * 0.9) * (0.4 + 0.6 * vEdge) * uOpacity;
    gl_FragColor = vec4(mix(uColor, vec3(1.0), run * 0.4) * (1.0 + run), a);
  }
`;

const WALL_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    float h = vUv.y;
    float base = pow(1.0 - h, 2.0);
    float lines = smoothstep(0.82, 1.0, fract(h * 6.0 - uTime * 0.35)) * (1.0 - h);
    float a = (base * 0.32 + lines * 0.22) * uOpacity;
    gl_FragColor = vec4(uColor * (1.0 + lines), a);
  }
`;

const COLUMN_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uTime;
  uniform float uPhase;
  uniform float uHalo;
  varying vec2 vUv;
  varying float vEdge;
  void main() {
    float h = vUv.y;
    float fadeUp = pow(1.0 - h, 1.8);
    float climb = pow(1.0 - fract(h * 1.6 - uTime * 0.45 + uPhase), 9.0) * (1.0 - h * 0.8);
    float breathe = 0.78 + 0.22 * sin(uTime * 1.6 + uPhase * 6.2831);
    float edge = uHalo > 0.5 ? pow(vEdge, 3.0) : pow(vEdge, 1.2);
    float a = (fadeUp * (uHalo > 0.5 ? 0.22 : 0.7) + climb * (uHalo > 0.5 ? 0.15 : 0.75)) * edge * breathe * uAlpha;
    vec3 col = mix(uColor, vec3(1.0), (climb * 0.5 + (1.0 - h) * 0.2) * (1.0 - uHalo));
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

const PULSE_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uTime;
  uniform float uPhase;
  varying vec2 vUv;
  void main() {
    float r = length(vUv - 0.5) * 2.0;
    float acc = 0.0;
    for (int k = 0; k < 2; k++) {
      float ph = fract(uTime * 0.38 + uPhase + float(k) * 0.5);
      float rad = 0.12 + ph * 0.86;
      acc += smoothstep(0.035, 0.0, abs(r - rad)) * pow(1.0 - ph, 1.5);
    }
    float core = smoothstep(0.14, 0.04, r) * 0.9;
    float ring = smoothstep(0.02, 0.0, abs(r - 0.2)) * 0.5;
    gl_FragColor = vec4(uColor, (acc + core + ring) * uAlpha);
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
  uniform float uOpacity;
  uniform float uPhase;
  uniform float uSpeed;
  varying float vU;
  varying float vEdge;
  float dotAt(float u, float head) {
    float d = u - head;
    return d <= 0.0 ? exp(d * 16.0) * 0.6 + exp(-d * d * 4000.0) : exp(-d * d * 4000.0);
  }
  void main() {
    float h1 = fract(uTime * uSpeed + uPhase);
    float h2 = fract(uTime * uSpeed + uPhase + 0.5);
    float p = dotAt(vU, h1) + dotAt(vU, h2);
    float a = (0.16 * (0.4 + 0.6 * vEdge) + p * 0.75) * uOpacity;
    a *= smoothstep(0.0, 0.05, vU) * smoothstep(1.0, 0.95, vU);
    gl_FragColor = vec4(mix(uColor, vec3(1.0), clamp(p - 0.6, 0.0, 1.0) * 0.6), a);
  }
`;

/* -------------------------------------------------------------------------- */
/*  Component                                                                  */
/* -------------------------------------------------------------------------- */

interface BeaconEntry {
  id: HubId;
  position: THREE.Vector3;
  height: number;
  column: THREE.ShaderMaterial;
  halo: THREE.ShaderMaterial;
  pulse: THREE.ShaderMaterial;
  pulseSize: number;
}

function additive(params: THREE.ShaderMaterialParameters): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    ...params,
  });
}

export function CommandGridAct({ progressRef, isMobile, reducedMotion }: CorridorActProps) {
  const rootRef = useRef<THREE.Group>(null);
  const timeRef = useRef(0);
  const opacity = useActPresence(ACT_INDEX, progressRef, rootRef);

  /* ---- hubs visible on the table ---- */
  const hubs = useMemo(
    () => HUBS.filter((h) => inMap(h.lat, h.lon) || GATEWAYS.has(h.id)),
    [],
  );
  const hubById = useMemo(() => new Map(hubs.map((h) => [h.id, h])), [hubs]);

  /* ---- tactical grid ---- */
  const grid = useMemo(() => {
    const geometry = new THREE.PlaneGeometry(SIZE, SIZE, 1, 1);
    const blips = Array.from({ length: MAX_BLIPS }, () => new THREE.Vector2());
    const blipHubs = hubs.slice(0, MAX_BLIPS);
    blipHubs.forEach((h, i) => {
      const p = hubPosition(h);
      blips[i].set(p.x, -p.z); // plane-local (rotated −π/2 about X)
    });
    const material = new THREE.ShaderMaterial({
      vertexShader: GRID_VERTEX,
      fragmentShader: GRID_FRAGMENT,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uLine: { value: new THREE.Color('#172E64') },
        uMajor: { value: new THREE.Color('#2B4A8F') },
        uTick: { value: new THREE.Color('#6BA3FF') },
        uCoral: { value: new THREE.Color('#FF6340') },
        uCyan: { value: new THREE.Color('#93C5FD') },
        uTime: { value: 0 },
        uOpacity: { value: 1 },
        uBlips: { value: blips },
        uBlipCount: { value: blipHubs.length },
      },
    });
    return { geometry, material };
  }, [hubs]);

  /* ---- Caspian relief ---- */
  const caspian = useMemo(() => {
    const raw = CASPIAN_COAST.map(([lat, lon]) => project(lat, lon, 0));
    const curve = new THREE.CatmullRomCurve3(raw, true, 'centripetal', 0.5);
    const smooth = curve.getPoints(isMobile ? 140 : 220);
    smooth.pop(); // closed curve repeats the first point

    // centroid & extent for the depth-graded fill
    const c = new THREE.Vector2();
    smooth.forEach((p) => c.add(new THREE.Vector2(p.x, -p.z)));
    c.divideScalar(smooth.length);
    const ext = new THREE.Vector2();
    smooth.forEach((p) => {
      ext.x = Math.max(ext.x, Math.abs(p.x - c.x));
      ext.y = Math.max(ext.y, Math.abs(-p.z - c.y));
    });

    // glowing coastline tube
    const lifted = new THREE.CatmullRomCurve3(
      raw.map((p) => p.clone().setY(0.03)),
      true,
      'centripetal',
      0.5,
    );
    const coastGeometry = new THREE.TubeGeometry(lifted, isMobile ? 160 : 260, 0.022, 4, true);
    const coastMaterial = additive({
      vertexShader: FLOW_VERTEX,
      fragmentShader: COAST_FRAGMENT,
      uniforms: {
        uColor: { value: new THREE.Color('#6BA3FF') },
        uTime: { value: 0 },
        uOpacity: { value: 1 },
      },
    });

    // holographic curtain wall rising from the coastline
    const wallH = 0.28;
    const n = smooth.length;
    const wallPos = new Float32Array((n + 1) * 2 * 3);
    const wallUv = new Float32Array((n + 1) * 2 * 2);
    const idx: number[] = [];
    for (let i = 0; i <= n; i++) {
      const p = smooth[i % n];
      wallPos.set([p.x, 0.0, p.z, p.x, wallH, p.z], i * 6);
      wallUv.set([i / n, 0, i / n, 1], i * 4);
      if (i < n) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const wallGeometry = new THREE.BufferGeometry();
    wallGeometry.setAttribute('position', new THREE.BufferAttribute(wallPos, 3));
    wallGeometry.setAttribute('uv', new THREE.BufferAttribute(wallUv, 2));
    wallGeometry.setIndex(idx);
    const wallMaterial = additive({
      vertexShader: UV_VERTEX,
      fragmentShader: WALL_FRAGMENT,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color('#4F86E8') },
        uTime: { value: 0 },
        uOpacity: { value: 1 },
      },
    });

    // bathymetric contour stack sinking below the table
    const levels = [
      { k: 0.8, y: -0.07, v: 0.55 },
      { k: 0.6, y: -0.14, v: 0.4 },
      { k: 0.4, y: -0.21, v: 0.28 },
      { k: 0.22, y: -0.28, v: 0.18 },
    ];
    const contourPos: number[] = [];
    const contourCol: number[] = [];
    const base = new THREE.Color('#3B66B8');
    levels.forEach(({ k, y, v }) => {
      for (let i = 0; i < n; i++) {
        const a = smooth[i];
        const b = smooth[(i + 1) % n];
        contourPos.push(
          c.x + (a.x - c.x) * k, y, -(c.y + (-a.z - c.y) * k),
          c.x + (b.x - c.x) * k, y, -(c.y + (-b.z - c.y) * k),
        );
        for (let j = 0; j < 2; j++) contourCol.push(base.r * v, base.g * v, base.b * v);
      }
    });
    const contourGeometry = new THREE.BufferGeometry();
    contourGeometry.setAttribute('position', new THREE.Float32BufferAttribute(contourPos, 3));
    contourGeometry.setAttribute('color', new THREE.Float32BufferAttribute(contourCol, 3));
    const contourMaterial = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 1,
    });
    const contours = new THREE.LineSegments(contourGeometry, contourMaterial);

    // depth-graded sea fill
    const fillShape = new THREE.Shape(smooth.map((p) => new THREE.Vector2(p.x, -p.z)));
    const fillGeometry = new THREE.ShapeGeometry(fillShape);
    const fillMaterial = new THREE.ShaderMaterial({
      vertexShader: SEA_VERTEX,
      fragmentShader: SEA_FRAGMENT,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uDeep: { value: new THREE.Color('#0A1633') },
        uShelf: { value: new THREE.Color('#2B5BC4') },
        uCenter: { value: c.clone() },
        uExtent: { value: ext.clone().multiplyScalar(1.05) },
        uTime: { value: 0 },
        uOpacity: { value: 1 },
      },
    });

    return {
      coastGeometry,
      coastMaterial,
      wallGeometry,
      wallMaterial,
      contourGeometry,
      contourMaterial,
      contours,
      fillGeometry,
      fillMaterial,
    };
  }, [isMobile]);

  /* ---- beacons ---- */
  const beaconGeometry = useMemo(() => {
    const g = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true);
    g.translate(0, 0.5, 0); // base on the table
    return g;
  }, []);
  const pulseGeometry = useMemo(() => new THREE.PlaneGeometry(1, 1), []);

  const beacons = useMemo<BeaconEntry[]>(
    () =>
      BEACON_IDS.flatMap((id, i) => {
        const h = hubById.get(id);
        if (!h) return [];
        const primary = PRIMARY.has(id);
        const port = PORTS.has(id);
        const color = primary ? '#FF6340' : port ? '#6BA3FF' : '#93C5FD';
        const height = primary ? 2.3 : port ? 1.55 : 1.15;
        const phase = (i * 0.173) % 1;
        const intensity = primary ? 1 : port ? 0.8 : 0.6;
        const column = additive({
          vertexShader: FLOW_VERTEX,
          fragmentShader: COLUMN_FRAGMENT,
          side: THREE.DoubleSide,
          uniforms: {
            uColor: { value: new THREE.Color(color) },
            uAlpha: { value: intensity },
            uTime: { value: 0 },
            uPhase: { value: phase },
            uHalo: { value: 0 },
          },
        });
        const halo = additive({
          vertexShader: FLOW_VERTEX,
          fragmentShader: COLUMN_FRAGMENT,
          side: THREE.DoubleSide,
          uniforms: {
            uColor: { value: new THREE.Color(color) },
            uAlpha: { value: intensity },
            uTime: { value: 0 },
            uPhase: { value: phase },
            uHalo: { value: 1 },
          },
        });
        const pulse = additive({
          vertexShader: UV_VERTEX,
          fragmentShader: PULSE_FRAGMENT,
          side: THREE.DoubleSide,
          uniforms: {
            uColor: { value: new THREE.Color(color) },
            uAlpha: { value: intensity },
            uTime: { value: 0 },
            uPhase: { value: phase },
          },
        });
        return [
          {
            id,
            position: hubPosition(h, 0.02),
            height,
            column,
            halo,
            pulse,
            pulseSize: primary ? 1.25 : port ? 0.95 : 0.8,
          },
        ];
      }),
    [hubById],
  );

  /* ---- traffic arcs ---- */
  const arcs = useMemo(() => {
    const seen = new Set<string>();
    const pairs: Array<[Hub, Hub, 'sea' | 'land']> = [];
    const push = (a: HubId, b: HubId, kind: 'sea' | 'land') => {
      const key = [a, b].sort().join('-');
      if (seen.has(key)) return;
      const ha = hubById.get(a);
      const hb = hubById.get(b);
      if (!ha || !hb) return;
      seen.add(key);
      pairs.push([ha, hb, kind]);
    };
    KEY_LINKS.forEach(([a, b, kind]) => push(a, b, kind));
    GLOBE_ROUTES.forEach((route) =>
      route.legs.forEach((leg) => {
        const a = hubById.get(leg.from);
        const b = hubById.get(leg.to);
        if (!a || !b || !inMap(a.lat, a.lon) || !inMap(b.lat, b.lon)) return;
        push(leg.from, leg.to, leg.kind === 'sea' ? 'sea' : 'land');
      }),
    );

    return pairs.map(([a, b, kind], i) => {
      const start = hubPosition(a, 0.03);
      const end = hubPosition(b, 0.03);
      const dist = start.distanceTo(end);
      const mid = start.clone().add(end).multiplyScalar(0.5);
      mid.y = Math.min(0.3 + dist * 0.2, 2.4);
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const geometry = new THREE.TubeGeometry(curve, isMobile ? 40 : 64, kind === 'sea' ? 0.02 : 0.016, 5, false);
      const material = additive({
        vertexShader: ARC_VERTEX,
        fragmentShader: ARC_FRAGMENT,
        uniforms: {
          uColor: { value: new THREE.Color(kind === 'sea' ? '#FF6340' : '#6BA3FF') },
          uTime: { value: 0 },
          uOpacity: { value: 1 },
          uPhase: { value: (i * 0.173) % 1 },
          uSpeed: { value: THREE.MathUtils.clamp(1.1 / Math.max(curve.getLength(), 1), 0.04, 0.22) },
        },
      });
      return { geometry, material };
    });
  }, [hubById, isMobile]);

  /* ---- small hub discs for the remaining (non-beacon) hubs ---- */
  const markers = useMemo(() => {
    const disc = new THREE.CircleGeometry(1, 24);
    const ring = new THREE.RingGeometry(0.78, 1, 40);
    const hubMat = new THREE.MeshBasicMaterial({ color: '#D6E6FF', transparent: true, toneMapped: false, depthWrite: false });
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#6BA3FF',
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    return { disc, ring, hubMat, ringMat };
  }, []);

  useEffect(
    () => () => {
      grid.geometry.dispose();
      grid.material.dispose();
      caspian.coastGeometry.dispose();
      caspian.coastMaterial.dispose();
      caspian.wallGeometry.dispose();
      caspian.wallMaterial.dispose();
      caspian.contourGeometry.dispose();
      caspian.contourMaterial.dispose();
      caspian.fillGeometry.dispose();
      caspian.fillMaterial.dispose();
      beacons.forEach((b) => {
        b.column.dispose();
        b.halo.dispose();
        b.pulse.dispose();
      });
      beaconGeometry.dispose();
      pulseGeometry.dispose();
      arcs.forEach((a) => {
        a.geometry.dispose();
        a.material.dispose();
      });
      markers.disc.dispose();
      markers.ring.dispose();
      markers.hubMat.dispose();
      markers.ringMat.dispose();
    },
    [grid, caspian, beacons, beaconGeometry, pulseGeometry, arcs, markers],
  );

  useFrame((_, delta) => {
    const root = rootRef.current;
    if (!root || !root.visible) return;
    if (!reducedMotion) timeRef.current += Math.min(delta, 0.1);
    // reduced motion: a composed still frame (sweep mid-way, pulses visible)
    const t = reducedMotion ? 1.6 : timeRef.current;
    const o = opacity.current;

    grid.material.uniforms.uTime.value = t;
    grid.material.uniforms.uOpacity.value = o;

    const cu = caspian;
    cu.coastMaterial.uniforms.uTime.value = t;
    cu.coastMaterial.uniforms.uOpacity.value = 0.8 * o;
    cu.wallMaterial.uniforms.uTime.value = t;
    cu.wallMaterial.uniforms.uOpacity.value = o;
    cu.fillMaterial.uniforms.uTime.value = t;
    cu.fillMaterial.uniforms.uOpacity.value = o;
    cu.contourMaterial.opacity = o;

    beacons.forEach((b) => {
      b.column.uniforms.uTime.value = t;
      b.halo.uniforms.uTime.value = t;
      b.pulse.uniforms.uTime.value = t;
      const k = PRIMARY.has(b.id) ? 1 : PORTS.has(b.id) ? 0.8 : 0.6;
      b.column.uniforms.uAlpha.value = k * o;
      b.halo.uniforms.uAlpha.value = k * o;
      b.pulse.uniforms.uAlpha.value = k * 0.85 * o;
    });

    arcs.forEach((a) => {
      a.material.uniforms.uTime.value = t;
      a.material.uniforms.uOpacity.value = 0.85 * o;
    });

    markers.hubMat.opacity = 0.75 * o;
    markers.ringMat.opacity = 0.35 * o;
  });

  const [ox, oy, oz] = CORRIDOR_ACTS[ACT_INDEX].worldOrigin;
  const beaconSet = useMemo(() => new Set(beacons.map((b) => b.id)), [beacons]);

  return (
    <group ref={rootRef} position={[ox, oy, oz]}>
      <group rotation-y={isMobile ? 0 : -0.06}>
        <mesh geometry={grid.geometry} material={grid.material} rotation-x={-Math.PI / 2} renderOrder={-1} />

        {/* Caspian relief */}
        <primitive object={caspian.contours} />
        <mesh
          geometry={caspian.fillGeometry}
          material={caspian.fillMaterial}
          rotation-x={-Math.PI / 2}
          position-y={0.006}
        />
        <mesh geometry={caspian.wallGeometry} material={caspian.wallMaterial} />
        <mesh geometry={caspian.coastGeometry} material={caspian.coastMaterial} />

        {/* traffic arcs */}
        {arcs.map((a, i) => (
          <mesh key={i} geometry={a.geometry} material={a.material} />
        ))}

        {/* beacons */}
        {beacons.map((b) => (
          <group key={b.id} position={b.position}>
            <mesh geometry={beaconGeometry} material={b.column} scale={[0.028, b.height, 0.028]} />
            <mesh geometry={beaconGeometry} material={b.halo} scale={[0.13, b.height * 0.8, 0.13]} />
            <mesh
              geometry={pulseGeometry}
              material={b.pulse}
              rotation-x={-Math.PI / 2}
              position-y={0.004}
              scale={b.pulseSize}
            />
          </group>
        ))}

        {/* secondary hubs */}
        {hubs
          .filter((h) => !beaconSet.has(h.id) && !GATEWAYS.has(h.id))
          .map((h) => (
            <group key={h.id} position={hubPosition(h, 0.015)} rotation-x={-Math.PI / 2}>
              <mesh geometry={markers.disc} material={markers.hubMat} scale={0.05} />
              <mesh geometry={markers.ring} material={markers.ringMat} scale={0.13} />
            </group>
          ))}
      </group>
    </group>
  );
}

export default CommandGridAct;
