import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { sampleCorridorCamera } from '../../lib/corridorCamera';
import { CORRIDOR_BG, GLSL_FOG } from './corridorWorldShared';

/* ========================================================================== */
/*  CorridorAtmosphere — continuous tunnel mood shared by all five acts        */
/*  · procedural gradient sky dome (deep space → sapphire → coral haze)        */
/*  · Madar deep-navy exp2 fog (lighter, 0.026, so far details read crisply)   */
/*  · procedural RoomEnvironment → PMREM (no HDRI)                              */
/*  · cool key / coral rim / cyan under-fill / hemisphere lights               */
/*  · two-layer particles: star-dust (900/350) + data sparks (180/60)          */
/*  · four light rails with halo + double travelling pulses                    */
/* ========================================================================== */

export interface CorridorAtmosphereProps {
  isMobile: boolean;
  reducedMotion: boolean;
}

const Z_NEAR = 8;
const Z_FAR = -95;
/** Atmosphere fog — lighter than the legacy 0.034 so far cranes / sea stay crisp. */
const ATMO_FOG_DENSITY = 0.026;
const SKY_RADIUS = 140;

/** Deterministic PRNG so particle fields are stable across remounts. */
function makeRandom(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/* -------------------------------------------------------------------------- */
/*  Procedural environment                                                     */
/* -------------------------------------------------------------------------- */

function ProceduralEnvironment() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const envRT = pmrem.fromScene(room, 0.04);
    const prevEnv = scene.environment;
    const prevIntensity = scene.environmentIntensity;
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.48;
    invalidate();
    return () => {
      scene.environment = prevEnv;
      scene.environmentIntensity = prevIntensity;
      envRT.dispose();
      pmrem.dispose();
      room.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry?.dispose();
          const mat = mesh.material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else mat?.dispose();
        }
      });
    };
  }, [gl, scene, invalidate]);

  return null;
}

/* -------------------------------------------------------------------------- */
/*  Sky dome                                                                   */
/* -------------------------------------------------------------------------- */

const SKY_VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAGMENT = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uAbyss;
  uniform vec3 uCoral;
  uniform vec3 uCyan;
  uniform float uTime;
  varying vec3 vDir;

  float hash13(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  void main() {
    vec3 dir = normalize(vDir);
    float h = dir.y;

    // zenith → sapphire horizon, and back down into the abyss below
    vec3 col = mix(uHorizon, uZenith, pow(smoothstep(-0.02, 0.62, h), 0.75));
    col = mix(col, uAbyss, smoothstep(0.0, 0.22, -h));

    // faint sapphire "galactic" band for depth
    float band = exp(-pow(dot(dir, normalize(vec3(0.35, 0.55, -0.75))), 2.0) * 22.0);
    col += uCyan * band * 0.035 * smoothstep(0.02, 0.3, h);

    // warm coral haze hugging the horizon line, stronger toward the rim-light side
    vec2 az = normalize(dir.xz + 1e-5);
    float side = 0.55 + 0.45 * max(dot(az, normalize(vec2(-0.7, -0.7))), 0.0);
    float haze = exp(-abs(h - 0.015) * 16.0) * side;
    col = mix(col, uCoral, 0.08 * haze);
    col += uCoral * 0.025 * exp(-abs(h) * 60.0) * side;

    // procedural star field in the upper sky
    vec3 q = dir * 210.0;
    vec3 cell = floor(q);
    float s = hash13(cell);
    float d = length(fract(q) - 0.5);
    float tw = 0.6 + 0.4 * sin(uTime * (0.6 + s * 2.0) + s * 60.0);
    float star = step(0.9962, s) * smoothstep(0.45, 0.05, d) * tw * smoothstep(0.04, 0.35, h);
    col += mix(uCyan, vec3(1.0), 0.6) * star * 0.55;

    // dither against gradient banding
    col += (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

function SkyDome({ reducedMotion }: { reducedMotion: boolean }) {
  const meshRef = useRef<THREE.Mesh>(null);
  const camera = useThree((s) => s.camera);

  const { geometry, material } = useMemo(() => {
    const geo = new THREE.SphereGeometry(SKY_RADIUS, 48, 32);
    const mat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenith: { value: new THREE.Color('#040A1A') },
        uHorizon: { value: new THREE.Color('#10295E') },
        uAbyss: { value: new THREE.Color(CORRIDOR_BG) },
        uCoral: { value: new THREE.Color('#FF6340') },
        uCyan: { value: new THREE.Color('#93C5FD') },
        uTime: { value: 0 },
      },
    });
    return { geometry: geo, material: mat };
  }, []);

  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  useFrame((_, delta) => {
    // dome travels with the lens → horizon always at infinity
    meshRef.current?.position.copy(camera.position);
    if (!reducedMotion) material.uniforms.uTime.value += Math.min(delta, 0.1);
  });

  return <mesh ref={meshRef} geometry={geometry} material={material} frustumCulled={false} renderOrder={-10} />;
}

/* -------------------------------------------------------------------------- */
/*  Two-layer depth particles                                                  */
/* -------------------------------------------------------------------------- */

const PARTICLE_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uSize;
  uniform float uDrift;
  uniform float uMaxSize;
  attribute float aSeed;
  attribute float aTint;
  varying float vAlpha;
  varying float vTint;
  varying float vFlare;
  ${GLSL_FOG}
  void main() {
    vec3 p = position;
    // slow forward drift along the tunnel with seamless wrap
    float span = ${(Z_NEAR - Z_FAR).toFixed(1)};
    p.z = ${Z_FAR.toFixed(1)} + mod(p.z - ${Z_FAR.toFixed(1)} + uTime * uDrift * (0.4 + aSeed), span);
    p.x += sin(uTime * 0.21 + aSeed * 31.0) * 0.22;
    p.y += cos(uTime * 0.17 + aSeed * 17.0) * 0.16;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float dist = max(-mv.z, 0.001);
    float tw = sin(uTime * (0.9 + aSeed * 2.2) + aSeed * 40.0);
    float twinkle = 0.62 + 0.38 * tw;
    // sharp occasional flare for data sparks
    vFlare = pow(max(tw, 0.0), 12.0);
    float nearFade = smoothstep(0.8, 3.2, dist);
    float wrapFade = smoothstep(0.0, 4.0, p.z - ${Z_FAR.toFixed(1)}) * smoothstep(0.0, 4.0, ${Z_NEAR.toFixed(1)} - p.z);
    vAlpha = twinkle * nearFade * wrapFade * corridorFog(dist, ${(ATMO_FOG_DENSITY * 0.72).toFixed(4)});
    vTint = aTint;
    gl_PointSize = clamp(uSize * (0.6 + aSeed) * (1.0 + vFlare * 0.8) * uPixelRatio * (8.0 / dist), 1.0, uMaxSize * uPixelRatio);
    gl_Position = projectionMatrix * mv;
  }
`;

const PARTICLE_FRAGMENT = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform float uGain;
  varying float vAlpha;
  varying float vTint;
  varying float vFlare;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float core = smoothstep(0.5, 0.0, d);
    float hot = smoothstep(0.16, 0.0, d);
    // aTint: 0 = A, 0.5 = B, 1 = C
    vec3 col = vTint < 0.25 ? uColorA : (vTint < 0.75 ? uColorB : uColorC);
    col = mix(col, vec3(1.0), hot * (0.35 + vFlare * 0.5));
    gl_FragColor = vec4(col * (1.0 + vFlare), (core * core + hot * 0.6) * vAlpha * uGain);
  }
`;

interface ParticleLayerSpec {
  count: number;
  seed: number;
  size: number;
  maxSize: number;
  drift: number;
  gain: number;
  /** returns aTint (0 / 0.5 / 1) for a random draw */
  tint: (r: number) => number;
  colors: [string, string, string];
  radius: [number, number];
}

function ParticleLayer({ spec, reducedMotion }: { spec: ParticleLayerSpec; reducedMotion: boolean }) {
  const dpr = useThree((s) => s.viewport.dpr);

  const { geometry, material } = useMemo(() => {
    const { count } = spec;
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    const tints = new Float32Array(count);
    const rnd = makeRandom(spec.seed);
    for (let i = 0; i < count; i++) {
      const z = THREE.MathUtils.lerp(Z_NEAR, Z_FAR, rnd());
      // soft "tunnel": denser on the walls, sparse on the centre line
      const angle = rnd() * Math.PI * 2;
      const radius = spec.radius[0] + Math.pow(rnd(), 0.7) * spec.radius[1];
      // corridor sinks from y≈0 (orbit) to y≈−3 around the highway & sea
      const baseY = THREE.MathUtils.lerp(0, -3, THREE.MathUtils.clamp(-z / 60, 0, 1));
      positions[i * 3] = Math.cos(angle) * radius;
      positions[i * 3 + 1] = baseY + Math.sin(angle) * radius * 0.7;
      positions[i * 3 + 2] = z;
      seeds[i] = rnd();
      tints[i] = spec.tint(rnd());
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    geo.setAttribute('aTint', new THREE.BufferAttribute(tints, 1));

    const mat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERTEX,
      fragmentShader: PARTICLE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: 1 },
        uSize: { value: spec.size },
        uMaxSize: { value: spec.maxSize },
        uDrift: { value: spec.drift },
        uGain: { value: spec.gain },
        uColorA: { value: new THREE.Color(spec.colors[0]) },
        uColorB: { value: new THREE.Color(spec.colors[1]) },
        uColorC: { value: new THREE.Color(spec.colors[2]) },
      },
    });
    return { geometry: geo, material: mat };
  }, [spec]);

  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  useEffect(() => {
    material.uniforms.uPixelRatio.value = dpr;
  }, [dpr, material]);

  useFrame((_, delta) => {
    if (reducedMotion) return;
    material.uniforms.uTime.value += Math.min(delta, 0.1);
  });

  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={-2} />;
}

function DepthParticles({ isMobile, reducedMotion }: CorridorAtmosphereProps) {
  const layers = useMemo<ParticleLayerSpec[]>(
    () => [
      // fine star / coordinate dust
      {
        count: isMobile ? 350 : 900,
        seed: 1337,
        size: isMobile ? 1.5 : 1.6,
        maxSize: 7,
        drift: 0.12,
        gain: 0.75,
        tint: (r) => (r < 0.08 ? 1 : r < 0.3 ? 0.5 : 0),
        colors: ['#6F94DA', '#93C5FD', '#FF8A66'],
        radius: [3.0, 10.5],
      },
      // rare bright coral / cyan data sparks
      {
        count: isMobile ? 60 : 180,
        seed: 90210,
        size: isMobile ? 3.2 : 3.4,
        maxSize: 14,
        drift: 0.55,
        gain: 1.0,
        tint: (r) => (r < 0.45 ? 1 : 0.5),
        colors: ['#6BA3FF', '#7FD0FF', '#FF6340'],
        radius: [3.6, 8.5],
      },
    ],
    [isMobile],
  );

  return (
    <>
      {layers.map((spec, i) => (
        <ParticleLayer key={i} spec={spec} reducedMotion={reducedMotion} />
      ))}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/*  Light rails                                                                */
/* -------------------------------------------------------------------------- */

const RAIL_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying float vDist;
  varying float vEdge;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vDist = -mv.z;
    vec3 n = normalize(normalMatrix * normal);
    vEdge = abs(dot(n, normalize(-mv.xyz)));
    gl_Position = projectionMatrix * mv;
  }
`;

const RAIL_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uIntensity;
  uniform float uPhase;
  uniform float uHalo;
  varying vec2 vUv;
  varying float vDist;
  varying float vEdge;
  ${GLSL_FOG}
  void main() {
    // double travelling pulses along the rail (u = along the curve)
    float u = vUv.x * 26.0 - uTime * 0.55 + uPhase;
    float lead = pow(1.0 - fract(u), 7.0);
    float echo = pow(1.0 - fract(u + 0.11), 12.0) * 0.65;
    // slower counter-pulse for a richer, less mechanical rhythm
    float slow = pow(1.0 - fract(vUv.x * 9.0 + uTime * 0.18 + uPhase * 2.0), 18.0) * 0.5;
    float pulse = lead + echo + slow;
    float fog = corridorFog(max(vDist, 0.0), ${(ATMO_FOG_DENSITY * 0.85).toFixed(4)});
    float nearFade = smoothstep(0.5, 2.5, vDist);
    float a;
    if (uHalo > 0.5) {
      // soft cylindrical halo — only lights up around pulses
      a = pulse * 0.32 * pow(vEdge, 2.5) * uIntensity * fog * nearFade;
    } else {
      a = (0.24 + pulse * 0.95) * uIntensity * fog * nearFade;
    }
    vec3 col = mix(uColor, vec3(1.0), clamp(pulse - 0.6, 0.0, 1.0) * 0.5);
    gl_FragColor = vec4(col * (1.0 + pulse * 0.8), a);
  }
`;

interface RailSpec {
  offset: [number, number];
  color: string;
  radius: number;
  intensity: number;
  phase: number;
}

const RAILS: RailSpec[] = [
  { offset: [-5.4, -2.9], color: '#3B66B8', radius: 0.014, intensity: 1.0, phase: 0.0 },
  { offset: [5.4, -2.9], color: '#3B66B8', radius: 0.014, intensity: 1.0, phase: 0.5 },
  { offset: [-4.1, 3.4], color: '#FF6340', radius: 0.009, intensity: 0.6, phase: 0.25 },
  { offset: [4.1, 3.4], color: '#6BA3FF', radius: 0.009, intensity: 0.55, phase: 0.75 },
];

function LightRails({ isMobile, reducedMotion }: CorridorAtmosphereProps) {
  const rails = useMemo(() => {
    // follow the (desktop) camera rail so the threads frame the flight path
    const samples = 72;
    const centre: THREE.Vector3[] = [];
    const first = sampleCorridorCamera(0, false).position;
    centre.push(new THREE.Vector3(first[0], first[1], first[2] + 7));
    for (let i = 0; i <= samples; i++) {
      const p = sampleCorridorCamera(i / samples, false).position;
      centre.push(new THREE.Vector3(p[0], p[1], p[2]));
    }
    const last = sampleCorridorCamera(1, false).position;
    centre.push(new THREE.Vector3(last[0], last[1], last[2] - 16));

    // low-pass the lateral swing so rails read as calm straight-ish threads
    const smoothed = centre.map((v, i) => {
      const out = new THREE.Vector3();
      let n = 0;
      for (let k = -4; k <= 4; k++) {
        const j = THREE.MathUtils.clamp(i + k, 0, centre.length - 1);
        out.add(centre[j]);
        n++;
      }
      out.divideScalar(n);
      out.z = v.z;
      return out;
    });

    const segments = isMobile ? 220 : 360;
    return RAILS.flatMap((spec) => {
      const pts = smoothed.map((v) => new THREE.Vector3(v.x + spec.offset[0], v.y + spec.offset[1], v.z));
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
      const make = (radius: number, halo: boolean) => ({
        geometry: new THREE.TubeGeometry(curve, segments, radius, halo ? 6 : 4, false),
        material: new THREE.ShaderMaterial({
          vertexShader: RAIL_VERTEX,
          fragmentShader: RAIL_FRAGMENT,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          uniforms: {
            uColor: { value: new THREE.Color(spec.color) },
            uTime: { value: 0 },
            uIntensity: { value: spec.intensity },
            uPhase: { value: spec.phase },
            uHalo: { value: halo ? 1 : 0 },
          },
        }),
      });
      return isMobile ? [make(spec.radius, false)] : [make(spec.radius, false), make(spec.radius * 5, true)];
    });
  }, [isMobile]);

  useEffect(
    () => () => {
      rails.forEach(({ geometry, material }) => {
        geometry.dispose();
        material.dispose();
      });
    },
    [rails],
  );

  useFrame((_, delta) => {
    if (reducedMotion) return;
    const dt = Math.min(delta, 0.1);
    rails.forEach(({ material }) => {
      material.uniforms.uTime.value += dt;
    });
  });

  return (
    <group>
      {rails.map(({ geometry, material }, i) => (
        <mesh key={i} geometry={geometry} material={material} frustumCulled={false} renderOrder={-1} />
      ))}
    </group>
  );
}

/* -------------------------------------------------------------------------- */
/*  Atmosphere root                                                            */
/* -------------------------------------------------------------------------- */

export function CorridorAtmosphere({ isMobile, reducedMotion }: CorridorAtmosphereProps) {
  return (
    <>
      <color attach="background" args={[CORRIDOR_BG]} />
      <fogExp2 attach="fog" args={[CORRIDOR_BG, ATMO_FOG_DENSITY]} />
      <ProceduralEnvironment />
      <SkyDome reducedMotion={reducedMotion} />

      <ambientLight color="#8FB2E8" intensity={0.28} />
      {/* key: crisp cool-white from upper front-right */}
      <directionalLight color="#EEF4FF" intensity={2.1} position={[6, 10, 8]} />
      {/* rim: saturated coral back-light carving silhouettes */}
      <directionalLight color="#FF6340" intensity={1.65} position={[-8, 3.5, -7]} />
      {/* fill: soft ice-cyan from below / side so metal edges shimmer */}
      <directionalLight color="#6BA3FF" intensity={0.7} position={[-5, -6, 4]} />
      <hemisphereLight args={['#3B66B8', CORRIDOR_BG, 0.6]} />

      <DepthParticles isMobile={isMobile} reducedMotion={reducedMotion} />
      <LightRails isMobile={isMobile} reducedMotion={reducedMotion} />
    </>
  );
}

export default CorridorAtmosphere;
