import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { FreightTruck, TRUCK_ROAD_SPEED } from '../../three/models/FreightTruck';
import { CORRIDOR_ACTS } from '../../../lib/corridorCamera';
import { useActPresence, type CorridorActProps } from '../corridorWorldShared';

/* ========================================================================== */
/*  Act 1 · HIGHWAY — Photorealistic nocturnal Caspian expressway:            */
/*  · wet/satin reflective asphalt shader synchronized with overhead arches   */
/*  · trussed highway gantry arches with volumetric floodlight cones          */
/*  · illuminated guardrails + fast kinetic speed light streaks               */
/*  · parallax Kopetdag mountain ridges fading into the deep navy mist        */
/* ========================================================================== */

const ACT_INDEX = 1;
const ROAD_SPEED = TRUCK_ROAD_SPEED;
const ARCH_SPACING = 3.2;
const ARCH_COUNT_DESKTOP = 8;
const ARCH_COUNT_MOBILE = 6;
const HALF_W = 2.28; // half highway corridor width
const ARCH_H = 2.18;
const GUARD_Z = 2.12;
const GUARD_POST_COUNT = 22;
const STREAK_COUNT_DESKTOP = 26;
const STREAK_COUNT_MOBILE = 14;
const TRUSS_SEGS = 6; // diagonal struts per gantry arch

/* -------------------------------------------------------------------------- */
/*  Wet reflective night asphalt shader                                       */
/* -------------------------------------------------------------------------- */

const WET_ROAD_VERTEX = /* glsl */ `
  varying vec2 vPos;
  void main() {
    vPos = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const WET_ROAD_FRAGMENT = /* glsl */ `
  uniform float uOffset;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uArchSpacing;
  uniform vec3 uAsphalt;
  uniform vec3 uAsphaltEdge;
  uniform vec3 uCoral;
  uniform vec3 uBlue;
  uniform vec3 uFlood;
  varying vec2 vPos;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float band(float v, float center, float halfW) {
    float d = abs(v - center);
    float aa = fwidth(v) * 1.25;
    return 1.0 - smoothstep(halfW - aa, halfW + aa, d);
  }

  void main() {
    float x = vPos.x + uOffset;
    float y = vPos.y; // across highway (local Y -> world -Z)
    float ay = abs(y);

    // Satin dark asphalt gradient from center lane to shoulders
    vec3 col = mix(uAsphalt, uAsphaltEdge, smoothstep(0.55, 2.55, ay));

    // Fine scrolling asphalt aggregate micro-grain
    float grain1 = hash21(floor(vec2(x * 16.0, y * 16.0)));
    float grain2 = sin(x * 34.0 + y * 5.0) * sin(y * 52.0);
    col += (grain1 - 0.5) * 0.022 + grain2 * 0.01;

    // Wet wheel-track specular sheen where heavy trucks polish the pavement
    float trackGloss = exp(-pow((ay - 0.34) * 4.5, 2.0)) * 0.65 + exp(-pow(ay * 1.2, 2.0)) * 0.35;
    float wetPatch = 0.55 + 0.45 * sin(x * 0.85 + sin(y * 2.1)) * cos(y * 1.7 - x * 0.35);

    // Synchronized overhead gantry floodlight reflections gliding across the wet road
    float archPhase = fract((vPos.x + uOffset) / uArchSpacing + 0.5) - 0.5;
    float archGlowX = exp(-archPhase * archPhase * 26.0);
    float archGlowZ = exp(-pow((ay - 0.72) * 1.35, 2.0)) * 0.85 + exp(-pow(ay * 0.9, 2.0)) * 0.45;
    float roadSheen = archGlowX * archGlowZ * (0.24 + 0.38 * trackGloss * wetPatch);
    col += uFlood * roadSheen * 0.58;

    // Subtle truck headlamp wet reflection ahead (+X) & coral tail reflection behind (-X)
    float headReflect = smoothstep(2.2, 3.6, vPos.x) * (1.0 - smoothstep(4.2, 8.8, vPos.x)) * exp(-ay * ay * 1.6);
    col += uFlood * headReflect * (0.22 + 0.16 * wetPatch);
    float tailReflect = smoothstep(-2.6, -3.5, vPos.x) * (1.0 - smoothstep(-3.8, -7.8, vPos.x)) * exp(-ay * ay * 1.8);
    col += uCoral * tailReflect * (0.24 + 0.14 * wetPatch);

    // Double outer safety edges: bright blue inner + crisp coral outer shoulder line
    float edgeBlue = band(ay, 1.56, 0.026);
    float edgeCoral = band(ay, 1.74, 0.018);
    col = mix(col, uBlue * 1.15, edgeBlue * 0.92);
    col = mix(col, uCoral * 1.1, edgeCoral * 0.82);

    // Scrolling dashed coral center-lane dividers
    float dash = step(fract(x * 0.4), 0.46);
    float lanes = band(ay, 0.68, 0.022) * dash;
    col = mix(col, uCoral * 1.15, lanes * 0.92);

    // Subtle engineering shoulder chevron ticks
    float tick = step(fract(x * 1.1), 0.1) * band(ay, 1.94, 0.065);
    col = mix(col, uBlue, tick * 0.52);

    // Gentle sparkle on wet grain inside illuminated zones
    float sparkle = step(0.965, grain1) * (roadSheen * 2.2 + headReflect * 0.9) * (0.7 + 0.3 * sin(uTime * 6.0 + x));
    col += vec3(0.75, 0.88, 1.0) * sparkle * 0.35;

    // Smooth elliptical fade into the deep corridor mist
    vec2 radial = vec2(vPos.x / 11.4, vPos.y / 4.2);
    float fade = 1.0 - smoothstep(0.32, 1.0, length(radial));
    gl_FragColor = vec4(col, fade * uOpacity);
  }
`;

/* -------------------------------------------------------------------------- */
/*  Volumetric gantry floodlight cone shader                                  */
/* -------------------------------------------------------------------------- */

const FLOOD_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    // Exact inverse-transpose normal transform for non-uniform instanceMatrix scale
    mat3 im = mat3(instanceMatrix);
    vec3 safeScaleSq = max(vec3(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2])), vec3(1e-6));
    vec3 instNormal = normalize(im * (normal / safeScaleSq));
    vNormalView = normalize(normalMatrix * instNormal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const FLOOD_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    // vUv.y = 1 at top fixture -> 0 at road surface
    float down = 1.0 - vUv.y;
    float axial = smoothstep(0.0, 0.1, down) * pow(clamp(vUv.y, 0.0, 1.0), 1.45);
    float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
    float softEdge = pow(clamp(ndotv, 0.0, 1.0), 1.6);
    float alpha = axial * softEdge * 0.19 * uOpacity;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

/* -------------------------------------------------------------------------- */
/*  Parallax Kopetdag mountain silhouette shader + procedural ridge mesh      */
/* -------------------------------------------------------------------------- */

const RIDGE_VERTEX = /* glsl */ `
  varying float vHeight;
  varying float vX;
  void main() {
    vHeight = position.y;
    vX = position.x;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const RIDGE_FRAGMENT = /* glsl */ `
  uniform vec3 uBaseColor;
  uniform vec3 uRimColor;
  uniform float uMaxH;
  uniform float uOpacity;
  varying float vHeight;
  varying float vX;

  void main() {
    float h = clamp(vHeight / max(uMaxH, 0.01), 0.0, 1.0);
    // Subtle moonlit atmospheric ridge rim at the mountain crest
    float rim = smoothstep(0.62, 1.0, h);
    vec3 col = mix(uBaseColor, uRimColor, rim * 0.55);
    float edgeFade = 1.0 - smoothstep(14.0, 22.0, abs(vX));
    float baseFade = smoothstep(0.0, 0.25, h);
    gl_FragColor = vec4(col, (0.35 + 0.55 * baseFade) * edgeFade * uOpacity);
  }
`;

function createMountainRidgeGeometry(width: number, maxH: number, seed: number, segments = 46): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const x = (u - 0.5) * width;
    // Architectural faceted Kopetdag mountain profile
    const n1 = Math.sin(u * Math.PI * 5.0 + seed) * 0.45 + 0.55;
    const n2 = Math.sin(u * Math.PI * 11.0 + seed * 2.1) * 0.25 + 0.25;
    const n3 = Math.abs(Math.sin(u * Math.PI * 19.0 + seed * 0.7)) * 0.22;
    const env = Math.sin(u * Math.PI); // taper neatly at ends
    const y = Math.max(0.06, (n1 * 0.62 + n2 * 0.48 + n3 * 0.35) * maxH * (0.28 + 0.72 * env));
    positions.push(x, 0, 0);
    positions.push(x, y, 0);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/* -------------------------------------------------------------------------- */
/*  HighwayAct component                                                      */
/* -------------------------------------------------------------------------- */

export function HighwayAct({ progressRef, isMobile, reducedMotion }: CorridorActProps) {
  const rootRef = useRef<THREE.Group>(null);
  const postsRef = useRef<THREE.InstancedMesh>(null);
  const beamsRef = useRef<THREE.InstancedMesh>(null);
  const trussRef = useRef<THREE.InstancedMesh>(null);
  const ledPanelsRef = useRef<THREE.InstancedMesh>(null);
  const beaconsRef = useRef<THREE.InstancedMesh>(null);
  const stripsRef = useRef<THREE.InstancedMesh>(null);
  const conesRef = useRef<THREE.InstancedMesh>(null);
  const guardPostsRef = useRef<THREE.InstancedMesh>(null);
  const markersRef = useRef<THREE.InstancedMesh>(null);
  const streaksRef = useRef<THREE.InstancedMesh>(null);
  const ridgeNearRef = useRef<THREE.Mesh>(null);
  const ridgeFarRef = useRef<THREE.Mesh>(null);

  const offsetRef = useRef(0);
  const timeRef = useRef(0);
  const opacity = useActPresence(ACT_INDEX, progressRef, rootRef);

  const archCount = isMobile ? ARCH_COUNT_MOBILE : ARCH_COUNT_DESKTOP;
  const streakCount = isMobile ? STREAK_COUNT_MOBILE : STREAK_COUNT_DESKTOP;

  const streakSpecs = useMemo(() => {
    const specs: { z: number; y: number; len: number; speedMult: number; phase: number; isCoral: boolean }[] = [];
    for (let i = 0; i < streakCount; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const frac = ((i * 0.6180339) % 1);
      specs.push({
        z: side * (2.35 + frac * 1.9),
        y: 0.14 + ((i * 0.37) % 1) * 1.45,
        len: 0.9 + ((i * 0.53) % 1) * 1.85,
        speedMult: 2.1 + ((i * 0.29) % 1) * 1.65,
        phase: (i / streakCount) * 26,
        isCoral: i % 3 === 0,
      });
    }
    return specs;
  }, [streakCount]);

  const assets = useMemo(() => {
    const box = new THREE.BoxGeometry(1, 1, 1);
    const beacon = new THREE.SphereGeometry(1, 12, 10);
    const road = new THREE.PlaneGeometry(24, 9, 1, 1);
    // Open downward floodlight cone: apex at top (+0.5), mouth at bottom (-0.5)
    const floodCone = new THREE.CylinderGeometry(0.08, 1.05, 1, 20, 1, true);
    const ridgeNear = createMountainRidgeGeometry(44, 2.35, 1.1, 48);
    const ridgeFar = createMountainRidgeGeometry(54, 4.1, 3.7, 56);

    const steel = new THREE.MeshStandardMaterial({ color: '#0D1E45', roughness: 0.34, metalness: 0.84 });
    const beam = new THREE.MeshStandardMaterial({
      color: '#172E64',
      emissive: '#193472',
      emissiveIntensity: 0.5,
      roughness: 0.36,
      metalness: 0.72,
    });
    const guardrailMat = new THREE.MeshStandardMaterial({ color: '#7D96C4', roughness: 0.28, metalness: 0.85 });
    const guardStripMat = new THREE.MeshBasicMaterial({ color: '#4B83E8', toneMapped: false, transparent: true });
    const ledPanelMat = new THREE.MeshBasicMaterial({ color: '#B8D4FF', toneMapped: false, transparent: true });
    const beaconMat = new THREE.MeshBasicMaterial({ color: '#FF6340', toneMapped: false, transparent: true });
    const stripMat = new THREE.MeshBasicMaterial({ color: '#70AAFF', toneMapped: false, transparent: true });
    const markerMat = new THREE.MeshBasicMaterial({ color: '#FF6340', toneMapped: false, transparent: true });
    const streakMat = new THREE.MeshBasicMaterial({
      color: '#FFFFFF',
      toneMapped: false,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const roadMat = new THREE.ShaderMaterial({
      vertexShader: WET_ROAD_VERTEX,
      fragmentShader: WET_ROAD_FRAGMENT,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uOffset: { value: 0 },
        uTime: { value: 0 },
        uOpacity: { value: 1 },
        uArchSpacing: { value: ARCH_SPACING },
        uAsphalt: { value: new THREE.Color('#0E1D44') },
        uAsphaltEdge: { value: new THREE.Color('#060E24') },
        uCoral: { value: new THREE.Color('#FF6340') },
        uBlue: { value: new THREE.Color('#4778D8') },
        uFlood: { value: new THREE.Color('#B8D4FF') },
      },
    });

    const floodMat = new THREE.ShaderMaterial({
      vertexShader: FLOOD_VERTEX,
      fragmentShader: FLOOD_FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: new THREE.Color('#B8D4FF') },
        uOpacity: { value: 1 },
      },
    });

    const ridgeNearMat = new THREE.ShaderMaterial({
      vertexShader: RIDGE_VERTEX,
      fragmentShader: RIDGE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uBaseColor: { value: new THREE.Color('#07122D') },
        uRimColor: { value: new THREE.Color('#274A8F') },
        uMaxH: { value: 2.35 },
        uOpacity: { value: 1 },
      },
    });

    const ridgeFarMat = new THREE.ShaderMaterial({
      vertexShader: RIDGE_VERTEX,
      fragmentShader: RIDGE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uBaseColor: { value: new THREE.Color('#060E24') },
        uRimColor: { value: new THREE.Color('#1B3770') },
        uMaxH: { value: 4.1 },
        uOpacity: { value: 1 },
      },
    });

    return {
      geometries: { box, beacon, road, floodCone, ridgeNear, ridgeFar },
      materials: {
        steel,
        beam,
        guardrailMat,
        guardStripMat,
        ledPanelMat,
        beaconMat,
        stripMat,
        markerMat,
        streakMat,
        roadMat,
        floodMat,
        ridgeNearMat,
        ridgeFarMat,
      },
    };
  }, []);

  // Initialize per-instance colors for speed light streaks
  useEffect(() => {
    const streaks = streaksRef.current;
    if (!streaks) return;
    const coral = new THREE.Color('#FF6340');
    const ice = new THREE.Color('#B8D4FF');
    streakSpecs.forEach((sp, i) => {
      streaks.setColorAt(i, sp.isCoral ? coral : ice);
    });
    if (streaks.instanceColor) streaks.instanceColor.needsUpdate = true;
  }, [streakSpecs]);

  useEffect(
    () => () => {
      Object.values(assets.geometries).forEach((g) => g.dispose());
      Object.values(assets.materials).forEach((m) => m.dispose());
    },
    [assets],
  );

  const scratch = useMemo(
    () => ({
      m: new THREE.Matrix4(),
      q: new THREE.Quaternion(),
      qDiagPos: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.78),
      qDiagNeg: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.78),
      p: new THREE.Vector3(),
      s: new THREE.Vector3(),
    }),
    [],
  );

  useFrame((_, delta) => {
    const root = rootRef.current;
    if (!root || !root.visible) return;
    const dt = Math.min(delta, 0.1);
    if (!reducedMotion) {
      timeRef.current += dt;
      offsetRef.current += ROAD_SPEED * dt;
    }
    const t = timeRef.current;
    const o = opacity.current;
    const { m, q, qDiagPos, qDiagNeg, p, s } = scratch;
    const SPAN = ARCH_SPACING * archCount;

    const posts = postsRef.current;
    const beams = beamsRef.current;
    const truss = trussRef.current;
    const ledPanels = ledPanelsRef.current;
    const beacons = beaconsRef.current;
    const strips = stripsRef.current;
    const cones = conesRef.current;
    if (!posts || !beams || !truss || !ledPanels || !beacons || !strips || !cones) return;

    const beamWidth = HALF_W * 2 + 0.18;

    for (let i = 0; i < archCount; i++) {
      // Gantry arches stream toward −X, wrapping cleanly in [−SPAN/2, SPAN/2]
      let x = i * ARCH_SPACING - offsetRef.current;
      x = (((x + SPAN / 2) % SPAN) + SPAN) % SPAN - SPAN / 2;
      const edge = 1 - THREE.MathUtils.smoothstep(Math.abs(x), SPAN * 0.34, SPAN * 0.5);
      const k = Math.max(edge, 0.0001);

      for (let side = 0; side < 2; side++) {
        const z = side === 0 ? -HALF_W : HALF_W;

        // Main pylon vertical column
        p.set(x, (ARCH_H / 2) * k, z);
        s.set(0.11, ARCH_H * k, 0.11);
        m.compose(p, q, s);
        posts.setMatrixAt(i * 2 + side, m);

        // Glowing inner cold-blue LED channel on pylon
        p.set(x, (ARCH_H * 0.5) * k, z + (side === 0 ? 0.06 : -0.06));
        s.set(0.022, ARCH_H * 0.86 * k, 0.014);
        m.compose(p, q, s);
        strips.setMatrixAt(i * 2 + side, m);

        // Blinking coral hazard beacons atop both corners
        const blink = reducedMotion ? 1 : 0.52 + 0.48 * Math.max(0, Math.sin(t * 3.4 - i * 0.85 + side * 0.4));
        p.set(x, (ARCH_H + 0.24) * k, z);
        s.setScalar(0.065 * blink * k);
        m.compose(p, q, s);
        beacons.setMatrixAt(i * 2 + side, m);

        // Volumetric downward floodlight cones casting cold light onto highway & truck
        const coneZ = side === 0 ? -0.82 : 0.82;
        const coneH = (ARCH_H - 0.12) * k;
        p.set(x, coneH * 0.5, coneZ);
        s.set(1.0 * k, coneH, 1.0 * k);
        m.compose(p, q, s);
        cones.setMatrixAt(i * 2 + side, m);
      }

      // Double-chord trussed bridge beam: lower chord & upper chord
      p.set(x, (ARCH_H - 0.04) * k, 0);
      s.set(0.11, 0.075 * k, beamWidth);
      m.compose(p, q, s);
      beams.setMatrixAt(i * 2, m);

      p.set(x, (ARCH_H + 0.17) * k, 0);
      s.set(0.11, 0.075 * k, beamWidth);
      m.compose(p, q, s);
      beams.setMatrixAt(i * 2 + 1, m);

      // Diagonal Warren-truss web struts along the upper bridge beam
      for (let seg = 0; seg < TRUSS_SEGS; seg++) {
        const zSeg = -HALF_W + ((seg + 0.5) / TRUSS_SEGS) * (HALF_W * 2);
        p.set(x, (ARCH_H + 0.065) * k, zSeg);
        s.set(0.036, 0.28 * k, 0.036);
        m.compose(p, seg % 2 === 0 ? qDiagPos : qDiagNeg, s);
        truss.setMatrixAt(i * TRUSS_SEGS + seg, m);
      }

      // Overhead illuminated LED indicator panel (centered under gantry beam)
      p.set(x + 0.065, (ARCH_H + 0.06) * k, 0);
      s.set(0.02, 0.14 * k, 1.65 * k);
      m.compose(p, q, s);
      ledPanels.setMatrixAt(i, m);
    }

    posts.instanceMatrix.needsUpdate = true;
    beams.instanceMatrix.needsUpdate = true;
    truss.instanceMatrix.needsUpdate = true;
    ledPanels.instanceMatrix.needsUpdate = true;
    beacons.instanceMatrix.needsUpdate = true;
    strips.instanceMatrix.needsUpdate = true;
    cones.instanceMatrix.needsUpdate = true;

    // Guardrail vertical support posts & road-edge cat's-eye markers
    const guardPosts = guardPostsRef.current;
    const markers = markersRef.current;
    if (guardPosts && markers) {
      const gSpacing = 1.9;
      const gSpan = gSpacing * (GUARD_POST_COUNT / 2);
      for (let i = 0; i < GUARD_POST_COUNT; i++) {
        const side = i % 2;
        const idx = Math.floor(i / 2);
        let x = idx * gSpacing - (offsetRef.current % gSpan);
        x = (((x + gSpan / 2) % gSpan) + gSpan) % gSpan - gSpan / 2;
        const edge = 1 - THREE.MathUtils.smoothstep(Math.abs(x), gSpan * 0.36, gSpan * 0.5);
        const k = Math.max(edge, 0.0001);
        const zSide = side === 0 ? -GUARD_Z : GUARD_Z;

        p.set(x, 0.16 * k, zSide);
        s.set(0.045, 0.32 * k, 0.045);
        m.compose(p, q, s);
        guardPosts.setMatrixAt(i, m);

        // Glowing coral cat's-eye reflector atop guardrail
        p.set(x, 0.325 * k, zSide + (side === 0 ? 0.035 : -0.035));
        s.set(0.14 * k, 0.022 * k, 0.024 * k);
        m.compose(p, q, s);
        markers.setMatrixAt(i, m);
      }
      guardPosts.instanceMatrix.needsUpdate = true;
      markers.instanceMatrix.needsUpdate = true;
    }

    // Fast kinetic speed light streaks zipping past along the shoulders
    const streaks = streaksRef.current;
    if (streaks) {
      const sSpan = 26;
      for (let i = 0; i < streakCount; i++) {
        const sp = streakSpecs[i];
        let x = sp.phase - offsetRef.current * sp.speedMult;
        x = (((x + sSpan / 2) % sSpan) + sSpan) % sSpan - sSpan / 2;
        const fade = 1 - THREE.MathUtils.smoothstep(Math.abs(x), sSpan * 0.34, sSpan * 0.5);
        const k = reducedMotion ? 0.35 * fade : Math.max(fade, 0.0001);
        p.set(x, sp.y, sp.z);
        s.set(sp.len * k, 0.015, 0.015);
        m.compose(p, q, s);
        streaks.setMatrixAt(i, m);
      }
      streaks.instanceMatrix.needsUpdate = true;
    }

    // Slow atmospheric parallax drift for the Kopetdag ridges on the −Z horizon
    if (!reducedMotion) {
      if (ridgeNearRef.current) {
        ridgeNearRef.current.position.x = -((offsetRef.current * 0.075) % 8.0) + 2.0;
      }
      if (ridgeFarRef.current) {
        ridgeFarRef.current.position.x = -((offsetRef.current * 0.035) % 10.0) + 3.0;
      }
    }

    // Update shader uniforms & material opacities
    const mat = assets.materials;
    mat.roadMat.uniforms.uOffset.value = offsetRef.current;
    mat.roadMat.uniforms.uTime.value = t;
    mat.roadMat.uniforms.uOpacity.value = o;
    mat.floodMat.uniforms.uOpacity.value = o;
    mat.ridgeNearMat.uniforms.uOpacity.value = o;
    mat.ridgeFarMat.uniforms.uOpacity.value = o;
    mat.beaconMat.opacity = o;
    mat.stripMat.opacity = 0.88 * o;
    mat.ledPanelMat.opacity = (reducedMotion ? 0.75 : 0.65 + 0.25 * Math.sin(t * 2.2)) * o;
    mat.markerMat.opacity = 0.92 * o;
    mat.guardStripMat.opacity = 0.72 * o;
    mat.streakMat.opacity = (reducedMotion ? 0.25 : 0.82) * o;
  });

  const [ox, oy, oz] = CORRIDOR_ACTS[ACT_INDEX].worldOrigin;
  const { geometries: g, materials: mat } = assets;

  return (
    <group ref={rootRef} position={[ox, oy, oz]}>
      {/* Photorealistic semi-truck (road is rendered below by HighwayAct) */}
      <FreightTruck reducedMotion={reducedMotion} showRoad={false} />

      <group position-x={0.35}>
        {/* Wet reflective night highway asphalt */}
        <mesh
          geometry={g.road}
          material={mat.roadMat}
          rotation-x={-Math.PI / 2}
          position={[0, 0.001, 0]}
          renderOrder={-2}
        />

        {/* Continuous metallic highway guardrails + illuminated LED safety fibers */}
        {[-GUARD_Z, GUARD_Z].map((z) => (
          <group key={`gr${z}`} position={[0, 0, z]}>
            <mesh geometry={g.box} material={mat.guardrailMat} position={[0, 0.25, 0]} scale={[22, 0.075, 0.035]} />
            <mesh
              geometry={g.box}
              material={mat.guardStripMat}
              position={[0, 0.295, z < 0 ? 0.018 : -0.018]}
              scale={[21.5, 0.014, 0.01]}
            />
          </group>
        ))}

        {/* Instanced trussed gantry arches, volumetric floodlight cones, guardrail posts & speed streaks */}
        <instancedMesh ref={postsRef} args={[g.box, mat.steel, archCount * 2]} frustumCulled={false} />
        <instancedMesh ref={beamsRef} args={[g.box, mat.beam, archCount * 2]} frustumCulled={false} />
        <instancedMesh ref={trussRef} args={[g.box, mat.steel, archCount * TRUSS_SEGS]} frustumCulled={false} />
        <instancedMesh ref={ledPanelsRef} args={[g.box, mat.ledPanelMat, archCount]} frustumCulled={false} />
        <instancedMesh ref={stripsRef} args={[g.box, mat.stripMat, archCount * 2]} frustumCulled={false} />
        <instancedMesh ref={beaconsRef} args={[g.beacon, mat.beaconMat, archCount * 2]} frustumCulled={false} />
        <instancedMesh ref={conesRef} args={[g.floodCone, mat.floodMat, archCount * 2]} frustumCulled={false} renderOrder={2} />
        <instancedMesh ref={guardPostsRef} args={[g.box, mat.steel, GUARD_POST_COUNT]} frustumCulled={false} />
        <instancedMesh ref={markersRef} args={[g.box, mat.markerMat, GUARD_POST_COUNT]} frustumCulled={false} />
        <instancedMesh ref={streaksRef} args={[g.box, mat.streakMat, streakCount]} frustumCulled={false} renderOrder={3} />

        {/* Parallax Kopetdag mountain silhouettes along the distant −Z horizon (never blocks +Z camera) */}
        <mesh
          ref={ridgeNearRef}
          geometry={g.ridgeNear}
          material={mat.ridgeNearMat}
          position={[2.0, -0.05, -6.2]}
          renderOrder={-3}
        />
        <mesh
          ref={ridgeFarRef}
          geometry={g.ridgeFar}
          material={mat.ridgeFarMat}
          position={[3.0, -0.05, -10.4]}
          renderOrder={-4}
        />
      </group>
    </group>
  );
}

export default HighwayAct;
