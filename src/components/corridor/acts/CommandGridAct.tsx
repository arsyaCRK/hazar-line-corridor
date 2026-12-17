import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import type { HubId } from '../../../types/domain';
import { HUBS } from '../../../data/hubs';
import { GLOBE_ROUTES } from '../../../data/routes';
import { CORRIDOR_ACTS } from '../../../lib/corridorCamera';
import { useActPresence, type CorridorActProps } from '../corridorWorldShared';

/* ========================================================================== */
/*  Act 4 · COMMAND — calm wide tactical radar grid of the Caspian region.      */
/*  Fading shader grid (#172E64), slow low-intensity coral sweep, range rings,  */
/*  Caspian coastline, projected hubs and soft corridor light arcs.             */
/*  Designed to sit quietly behind the translucent calculator.                  */
/* ========================================================================== */

const ACT_INDEX = 4;
const SIZE = 44;
const MAP_SCALE = 0.55;
const MAP_CENTER = { lat: 40, lon: 55 };
const PRIMARY: ReadonlySet<HubId> = new Set<HubId>(['turkmenbashy', 'ashgabat']);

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

const GRID_VERTEX = /* glsl */ `
  varying vec2 vP;
  void main() {
    vP = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const GRID_FRAGMENT = /* glsl */ `
  uniform vec3 uLine;
  uniform vec3 uMajor;
  uniform vec3 uCoral;
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vP;

  float gridLine(vec2 p, float scale) {
    vec2 q = p / scale;
    vec2 g = abs(fract(q - 0.5) - 0.5) / fwidth(q);
    return 1.0 - min(min(g.x, g.y), 1.0);
  }

  void main() {
    float r = length(vP);
    float fade = 1.0 - smoothstep(6.0, 19.0, r);

    float minor = gridLine(vP, 1.0) * 0.35;
    float major = gridLine(vP, 5.0) * 0.75;

    // range rings every 4 units
    float rr = abs(fract(r / 4.0 + 0.5) - 0.5) * 4.0;
    float rings = (1.0 - smoothstep(0.0, fwidth(r) * 1.5, rr)) * 0.55;

    // slow sweep beam with a decaying trail
    float ang = atan(vP.y, vP.x);
    float sweepAng = mod(uTime * 0.32, 6.28318);
    float diff = mod(sweepAng - ang + 6.28318, 6.28318);
    float trail = exp(-diff * 3.2) * (1.0 - smoothstep(0.0, 17.0, r));
    float beam = (1.0 - smoothstep(0.0, 0.035, diff)) * (1.0 - smoothstep(0.0, 17.0, r));

    vec3 col = uLine * minor + uMajor * max(major, rings);
    col += uCoral * (trail * 0.28 + beam * 0.55);
    float a = (minor + max(major, rings) + trail * 0.35 + beam * 0.6) * fade * uOpacity;
    gl_FragColor = vec4(col, a);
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
  uniform float uOpacity;
  uniform float uPhase;
  varying float vU;
  void main() {
    float head = fract(uTime * 0.12 + uPhase);
    float d = vU - head;
    float trail = d <= 0.0 ? exp(d * 6.0) : 0.0;
    float a = (0.22 + trail * 0.7) * uOpacity;
    a *= smoothstep(0.0, 0.05, vU) * smoothstep(1.0, 0.95, vU);
    gl_FragColor = vec4(uColor, a);
  }
`;

export function CommandGridAct({ progressRef, isMobile, reducedMotion }: CorridorActProps) {
  const rootRef = useRef<THREE.Group>(null);
  const pulseRefs = useRef<(THREE.Mesh | null)[]>([]);
  const timeRef = useRef(0);
  const opacity = useActPresence(ACT_INDEX, progressRef, rootRef);

  const grid = useMemo(() => {
    const geometry = new THREE.PlaneGeometry(SIZE, SIZE, 1, 1);
    const material = new THREE.ShaderMaterial({
      vertexShader: GRID_VERTEX,
      fragmentShader: GRID_FRAGMENT,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uLine: { value: new THREE.Color('#172E64') },
        uMajor: { value: new THREE.Color('#2B4A8F') },
        uCoral: { value: new THREE.Color('#FF6340') },
        uTime: { value: 0 },
        uOpacity: { value: 1 },
      },
    });
    return { geometry, material };
  }, []);

  const coast = useMemo(() => {
    const pts = CASPIAN_COAST.map(([lat, lon]) => project(lat, lon, 0.01));
    const geometry = new THREE.BufferGeometry().setFromPoints(pts);
    const material = new THREE.LineBasicMaterial({ color: '#6BA3FF', transparent: true, opacity: 0.6 });
    const fillShape = new THREE.Shape(CASPIAN_COAST.map(([lat, lon]) => {
      const v = project(lat, lon);
      return new THREE.Vector2(v.x, -v.z);
    }));
    const fillGeometry = new THREE.ShapeGeometry(fillShape);
    const fillMaterial = new THREE.MeshBasicMaterial({
      color: '#1E3A7A',
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });
    return { geometry, material, fillGeometry, fillMaterial };
  }, []);

  const hubs = useMemo(() => HUBS.filter((h) => inMap(h.lat, h.lon)), []);

  const arcs = useMemo(() => {
    const ids = new Set(hubs.map((h) => h.id));
    const hubById = new Map(hubs.map((h) => [h.id, h]));
    const seen = new Set<string>();
    const list: { geometry: THREE.TubeGeometry; material: THREE.ShaderMaterial }[] = [];
    GLOBE_ROUTES.forEach((route) =>
      route.legs.forEach((leg) => {
        if (!ids.has(leg.from) || !ids.has(leg.to)) return;
        const key = [leg.from, leg.to].sort().join('-');
        if (seen.has(key)) return;
        seen.add(key);
        const a = hubById.get(leg.from);
        const b = hubById.get(leg.to);
        if (!a || !b) return;
        const start = project(a.lat, a.lon, 0.02);
        const end = project(b.lat, b.lon, 0.02);
        const mid = start.clone().add(end).multiplyScalar(0.5);
        mid.y = 0.25 + start.distanceTo(end) * 0.16;
        const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
        const geometry = new THREE.TubeGeometry(curve, 40, 0.016, 4, false);
        const material = new THREE.ShaderMaterial({
          vertexShader: ARC_VERTEX,
          fragmentShader: ARC_FRAGMENT,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          uniforms: {
            uColor: { value: new THREE.Color(leg.kind === 'sea' ? '#FF6340' : '#6BA3FF') },
            uTime: { value: 0 },
            uOpacity: { value: 1 },
            uPhase: { value: (list.length * 0.173) % 1 },
          },
        });
        list.push({ geometry, material });
      }),
    );
    return list;
  }, [hubs]);

  const markers = useMemo(() => {
    const disc = new THREE.CircleGeometry(1, 24);
    const ring = new THREE.RingGeometry(0.8, 1, 40);
    const hubMat = new THREE.MeshBasicMaterial({ color: '#D6E6FF', transparent: true, toneMapped: false });
    const primaryMat = new THREE.MeshBasicMaterial({ color: '#FF6340', transparent: true, toneMapped: false });
    const pulseMat = new THREE.MeshBasicMaterial({
      color: '#FF6340',
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    return { disc, ring, hubMat, primaryMat, pulseMat };
  }, []);

  useEffect(
    () => () => {
      grid.geometry.dispose();
      grid.material.dispose();
      coast.geometry.dispose();
      coast.material.dispose();
      coast.fillGeometry.dispose();
      coast.fillMaterial.dispose();
      arcs.forEach((a) => {
        a.geometry.dispose();
        a.material.dispose();
      });
      markers.disc.dispose();
      markers.ring.dispose();
      markers.hubMat.dispose();
      markers.primaryMat.dispose();
      markers.pulseMat.dispose();
    },
    [grid, coast, arcs, markers],
  );

  const coastLine = useMemo(() => {
    const line = new THREE.LineLoop(coast.geometry, coast.material);
    return line;
  }, [coast]);

  useFrame((_, delta) => {
    const root = rootRef.current;
    if (!root || !root.visible) return;
    if (!reducedMotion) timeRef.current += Math.min(delta, 0.1);
    const t = timeRef.current;
    const o = opacity.current;

    grid.material.uniforms.uTime.value = reducedMotion ? 1.2 : t;
    grid.material.uniforms.uOpacity.value = o;
    coast.material.opacity = 0.6 * o;
    coast.fillMaterial.opacity = 0.22 * o;
    arcs.forEach((a) => {
      a.material.uniforms.uTime.value = t;
      a.material.uniforms.uOpacity.value = o;
    });
    markers.hubMat.opacity = 0.85 * o;
    markers.primaryMat.opacity = o;

    const phase = reducedMotion ? 0.35 : (t * 0.5) % 1;
    markers.pulseMat.opacity = (1 - phase) * 0.8 * o;
    pulseRefs.current.forEach((m) => {
      if (m) m.scale.setScalar(0.12 + phase * 0.42);
    });
  });

  const [ox, oy, oz] = CORRIDOR_ACTS[ACT_INDEX].worldOrigin;
  let primaryIdx = 0;

  return (
    <group ref={rootRef} position={[ox, oy, oz]}>
      <group rotation-y={isMobile ? 0 : -0.06}>
        <mesh geometry={grid.geometry} material={grid.material} rotation-x={-Math.PI / 2} renderOrder={-1} />
        <mesh
          geometry={coast.fillGeometry}
          material={coast.fillMaterial}
          rotation-x={-Math.PI / 2}
          position-y={0.005}
        />
        <primitive object={coastLine} />
        {arcs.map((a, i) => (
          <mesh key={i} geometry={a.geometry} material={a.material} />
        ))}
        {hubs.map((h) => {
          const p = project(h.lat, h.lon, 0.015);
          const primary = PRIMARY.has(h.id);
          const idx = primary ? primaryIdx++ : -1;
          return (
            <group key={h.id} position={p} rotation-x={-Math.PI / 2}>
              <mesh
                geometry={markers.disc}
                material={primary ? markers.primaryMat : markers.hubMat}
                scale={primary ? 0.085 : 0.05}
              />
              {primary && (
                <mesh
                  ref={(m) => {
                    pulseRefs.current[idx] = m;
                  }}
                  geometry={markers.ring}
                  material={markers.pulseMat}
                />
              )}
            </group>
          );
        })}
      </group>
    </group>
  );
}

export default CommandGridAct;
