import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { sampleCorridorCamera } from '../../lib/corridorCamera';
import { CORRIDOR_BG, CORRIDOR_FOG_DENSITY, GLSL_FOG } from './corridorWorldShared';

/* ========================================================================== */
/*  CorridorAtmosphere — continuous tunnel mood shared by all five acts        */
/*  · Madar deep-navy background + exp2 fog                                     */
/*  · procedural RoomEnvironment → PMREM (no HDRI)                              */
/*  · key / coral rim / hemisphere lights                                       */
/*  · depth particles (900 desktop / 350 mobile) along z 8 … −95                */
/*  · thin flowing light rails (#1E3A7A / #FF6340) following the camera rail    */
/* ========================================================================== */

export interface CorridorAtmosphereProps {
  isMobile: boolean;
  reducedMotion: boolean;
}

const Z_NEAR = 8;
const Z_FAR = -95;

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
    scene.environmentIntensity = 0.42;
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
/*  Depth particles                                                            */
/* -------------------------------------------------------------------------- */

const PARTICLE_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uSize;
  attribute float aSeed;
  attribute float aCoral;
  varying float vAlpha;
  varying float vCoral;
  ${GLSL_FOG}
  void main() {
    vec3 p = position;
    p.x += sin(uTime * 0.21 + aSeed * 31.0) * 0.18;
    p.y += cos(uTime * 0.17 + aSeed * 17.0) * 0.14;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float dist = max(-mv.z, 0.001);
    float twinkle = 0.65 + 0.35 * sin(uTime * (0.8 + aSeed * 1.6) + aSeed * 40.0);
    // fade out right in front of the lens (no giant blobs) and into the fog
    float nearFade = smoothstep(0.8, 3.2, dist);
    vAlpha = twinkle * nearFade * corridorFog(dist, ${(CORRIDOR_FOG_DENSITY * 0.72).toFixed(4)});
    vCoral = aCoral;
    gl_PointSize = clamp(uSize * (0.6 + aSeed) * uPixelRatio * (8.0 / dist), 1.0, 9.0 * uPixelRatio);
    gl_Position = projectionMatrix * mv;
  }
`;

const PARTICLE_FRAGMENT = /* glsl */ `
  uniform vec3 uBlue;
  uniform vec3 uCoral;
  varying float vAlpha;
  varying float vCoral;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float core = smoothstep(0.5, 0.0, d);
    vec3 col = mix(uBlue, uCoral, vCoral);
    gl_FragColor = vec4(col, core * core * vAlpha * 0.85);
  }
`;

function DepthParticles({ isMobile, reducedMotion }: CorridorAtmosphereProps) {
  const count = isMobile ? 350 : 900;
  const dpr = useThree((s) => s.viewport.dpr);

  const { geometry, material } = useMemo(() => {
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    const coral = new Float32Array(count);
    // deterministic PRNG so the field is stable across remounts
    let s = 1337;
    const rnd = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
    for (let i = 0; i < count; i++) {
      const z = THREE.MathUtils.lerp(Z_NEAR, Z_FAR, rnd());
      // keep a soft "tunnel": denser on the walls, sparse on the centre line
      const angle = rnd() * Math.PI * 2;
      const radius = 3.2 + Math.pow(rnd(), 0.7) * 9.5;
      // corridor sinks from y≈0 (orbit) to y≈−4 around the highway & sea
      const baseY = THREE.MathUtils.lerp(0, -3, THREE.MathUtils.clamp(-z / 60, 0, 1));
      positions[i * 3] = Math.cos(angle) * radius;
      positions[i * 3 + 1] = baseY + Math.sin(angle) * radius * 0.7;
      positions[i * 3 + 2] = z;
      seeds[i] = rnd();
      coral[i] = rnd() < 0.12 ? 1 : 0;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    geo.setAttribute('aCoral', new THREE.BufferAttribute(coral, 1));
    geo.computeBoundingSphere();

    const mat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERTEX,
      fragmentShader: PARTICLE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: 1 },
        uSize: { value: isMobile ? 1.7 : 1.9 },
        uBlue: { value: new THREE.Color('#7EA2E6') },
        uCoral: { value: new THREE.Color('#FF8A66') },
      },
    });
    return { geometry: geo, material: mat };
  }, [count, isMobile]);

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

/* -------------------------------------------------------------------------- */
/*  Light rails                                                                */
/* -------------------------------------------------------------------------- */

const RAIL_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying float vDist;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vDist = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

const RAIL_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uIntensity;
  uniform float uPhase;
  varying vec2 vUv;
  varying float vDist;
  ${GLSL_FOG}
  void main() {
    // travelling light pulses along the rail (u = along the curve)
    float u = vUv.x * 28.0 - uTime * 0.55 + uPhase;
    float pulse = pow(1.0 - fract(u), 6.0);
    float base = 0.22;
    float fog = corridorFog(max(vDist, 0.0), ${(CORRIDOR_FOG_DENSITY * 0.85).toFixed(4)});
    float nearFade = smoothstep(0.5, 2.5, vDist);
    float a = (base + pulse * 0.95) * uIntensity * fog * nearFade;
    gl_FragColor = vec4(uColor * (1.0 + pulse * 0.8), a);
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
  { offset: [-5.4, -2.9], color: '#1E3A7A', radius: 0.014, intensity: 1.0, phase: 0.0 },
  { offset: [5.4, -2.9], color: '#1E3A7A', radius: 0.014, intensity: 1.0, phase: 0.5 },
  { offset: [-4.1, 3.4], color: '#FF6340', radius: 0.008, intensity: 0.55, phase: 0.25 },
  { offset: [4.1, 3.4], color: '#FF6340', radius: 0.008, intensity: 0.55, phase: 0.75 },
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

    return RAILS.map((spec) => {
      const pts = smoothed.map((v) => new THREE.Vector3(v.x + spec.offset[0], v.y + spec.offset[1], v.z));
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
      const geometry = new THREE.TubeGeometry(curve, isMobile ? 220 : 360, spec.radius, 4, false);
      const material = new THREE.ShaderMaterial({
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
        },
      });
      return { geometry, material };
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
      <fogExp2 attach="fog" args={[CORRIDOR_BG, CORRIDOR_FOG_DENSITY]} />
      <ProceduralEnvironment />

      <ambientLight color="#8FB2E8" intensity={0.35} />
      <directionalLight color="#FFFFFF" intensity={1.7} position={[6, 9, 7]} />
      <directionalLight color="#FF6340" intensity={1.0} position={[-7, 3, -6]} />
      <hemisphereLight args={['#3B66B8', CORRIDOR_BG, 0.65]} />

      <DepthParticles isMobile={isMobile} reducedMotion={reducedMotion} />
      <LightRails isMobile={isMobile} reducedMotion={reducedMotion} />
    </>
  );
}

export default CorridorAtmosphere;
