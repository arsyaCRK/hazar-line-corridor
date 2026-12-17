import { useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CORRIDOR_BG, CORRIDOR_FOG_DENSITY, GLSL_FOG } from '../../corridor/corridorWorldShared';

export interface ContainerShipProps {
  isMobile: boolean;
  reducedMotion: boolean;
  /** Optional shared wave clock owned by SeaAct so sea, ship, and buoys stay phase-locked. */
  waveTimeRef?: MutableRefObject<number>;
}

export const CASPIAN_STATIC_TIME = 1.65;

/* -------------------------------------------------------------------------- */
/*  Shared 5-Wave Gerstner Ocean Model (world-space X, Z → height Y + normal) */
/*  Exported so SeaAct buoys, ripples & corridor ribbons stay locked to swell */
/* -------------------------------------------------------------------------- */

interface GerstnerWave {
  dx: number;
  dz: number;
  amp: number;
  k: number;
  speed: number;
  horiz: number; // horizontal trochoidal amplitude H_i (sum H_i * k_i < 0.45)
}

function makeWave(
  dirX: number,
  dirZ: number,
  amp: number,
  k: number,
  speed: number,
  horiz: number,
): GerstnerWave {
  const len = Math.hypot(dirX, dirZ) || 1;
  return { dx: dirX / len, dz: dirZ / len, amp, k, speed, horiz };
}

const GERSTNER_WAVES: readonly GerstnerWave[] = [
  makeWave(0.92, 0.39, 0.068, 0.78, 1.12, 0.092),
  makeWave(-0.42, 0.91, 0.044, 1.15, 1.42, 0.062),
  makeWave(0.76, -0.65, 0.025, 1.85, 2.05, 0.034),
  makeWave(-0.85, -0.53, 0.015, 2.75, 2.55, 0.021),
  makeWave(0.31, 0.95, 0.009, 4.1, 3.25, 0.012),
];

export interface CaspianWaveSample {
  y: number;
  nx: number;
  ny: number;
  nz: number;
}

/**
 * Evaluates the exact 5-wave Gerstner sea height and analytical surface normal
 * at world-local coordinates `(wx, wz)` and time `t`.
 */
export function sampleCaspianWave(
  wx: number,
  wz: number,
  t: number,
  out: CaspianWaveSample = { y: 0, nx: 0, ny: 1, nz: 0 },
): CaspianWaveSample {
  let y = 0;
  let txX = 1;
  let txY = 0;
  let txZ = 0;
  let tzX = 0;
  let tzY = 0;
  let tzZ = 1;

  for (let i = 0; i < GERSTNER_WAVES.length; i += 1) {
    const w = GERSTNER_WAVES[i];
    const phase = w.k * (w.dx * wx + w.dz * wz) + w.speed * t;
    const s = Math.sin(phase);
    const c = Math.cos(phase);
    const hk = w.horiz * w.k;
    const ak = w.amp * w.k;

    y += w.amp * s;

    txX -= hk * w.dx * w.dx * s;
    txY += ak * w.dx * c;
    txZ -= hk * w.dx * w.dz * s;

    tzX -= hk * w.dx * w.dz * s;
    tzY += ak * w.dz * c;
    tzZ -= hk * w.dz * w.dz * s;
  }

  // N = normalize(dP/dz × dP/dx) → points +Y
  const nx = tzY * txZ - tzZ * txY;
  const ny = tzZ * txX - tzX * txZ;
  const nz = tzX * txY - tzY * txX;
  const invLen = 1 / (Math.hypot(nx, ny, nz) || 1);

  out.y = y;
  out.nx = nx * invLen;
  out.ny = ny * invLen;
  out.nz = nz * invLen;
  return out;
}

/** Convenience wave elevation sampler (world-local X, Z). */
export function waveHeight(wx: number, wz: number, t: number): number {
  let y = 0;
  for (let i = 0; i < GERSTNER_WAVES.length; i += 1) {
    const w = GERSTNER_WAVES[i];
    y += w.amp * Math.sin(w.k * (w.dx * wx + w.dz * wz) + w.speed * t);
  }
  return y;
}

const GLSL_GERSTNER_BLOCK = /* glsl */ `
  struct WaveResult {
    vec3 disp;
    vec3 normalW;
    float crest;
  };

  void addGerstner(
    vec2 dir, float amp, float k, float speed, float horiz,
    vec2 wp, float t,
    inout vec3 disp, inout vec3 dPx, inout vec3 dPz, inout float crest
  ) {
    float phase = k * dot(dir, wp) + speed * t;
    float s = sin(phase);
    float c = cos(phase);
    float hk = horiz * k;
    float ak = amp * k;

    disp.x += horiz * dir.x * c;
    disp.y += amp * s;
    disp.z += horiz * dir.y * c;

    dPx.x -= hk * dir.x * dir.x * s;
    dPx.y += ak * dir.x * c;
    dPx.z -= hk * dir.x * dir.y * s;

    dPz.x -= hk * dir.x * dir.y * s;
    dPz.y += ak * dir.y * c;
    dPz.z -= hk * dir.y * dir.y * s;

    crest += max(0.0, s) * ak;
  }

  WaveResult evalCaspianWaves(vec2 wp, float t) {
    vec3 disp = vec3(0.0);
    vec3 dPx = vec3(1.0, 0.0, 0.0);
    vec3 dPz = vec3(0.0, 0.0, 1.0);
    float crest = 0.0;
    ${GERSTNER_WAVES.map(
      (w) =>
        `addGerstner(vec2(${w.dx.toFixed(5)}, ${w.dz.toFixed(5)}), ${w.amp.toFixed(5)}, ${w.k.toFixed(5)}, ${w.speed.toFixed(5)}, ${w.horiz.toFixed(5)}, wp, t, disp, dPx, dPz, crest);`,
    ).join('\n    ')}
    WaveResult res;
    res.disp = disp;
    res.normalW = normalize(cross(dPz, dPx));
    res.crest = crest;
    return res;
  }
`;

/* -------------------------------------------------------------------------- */
/*  1. Caspian Sea Shaders (5-wave Gerstner + Fresnel + lunar glint + foam)   */
/* -------------------------------------------------------------------------- */

const SEA_VERTEX = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec2 vLocalXZ;
  varying float vHeight;
  varying float vCrest;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;

  ${GLSL_GERSTNER_BLOCK}

  void main() {
    vUv = uv;
    // PlaneGeometry is rotated -PI/2 around X: local (x, y, z) -> world (x, z, -y)
    vec2 wp = vec2(position.x, -position.y);
    WaveResult w = evalCaspianWaves(wp, uTime);

    vec3 pos = position;
    pos.x += w.disp.x;
    pos.y -= w.disp.z;
    pos.z += w.disp.y;

    vLocalXZ = vec2(pos.x, -pos.y);
    vHeight = w.disp.y;
    vCrest = w.crest;

    // Convert world-local Gerstner normal (nx, ny, nz) to plane-local (nx, -nz, ny)
    vec3 localN = vec3(w.normalW.x, -w.normalW.z, w.normalW.y);
    vNormalW = normalize(mat3(modelMatrix) * localN);

    vec4 world = modelMatrix * vec4(pos, 1.0);
    vWorldPos = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const SEA_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform vec3 uDeep;
  uniform vec3 uMid;
  uniform vec3 uShallow;
  uniform vec3 uSky;
  uniform vec3 uCyan;
  uniform vec3 uCoral;
  uniform vec3 uFogColor;
  uniform float uFogDensity;

  varying vec2 vUv;
  varying vec2 vLocalXZ;
  varying float vHeight;
  varying float vCrest;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;

  ${GLSL_FOG}

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
      v += a * noise2(p);
      p = m * p * 2.05;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 c = vUv - 0.5;
    float dist = length(c) * 2.0;

    // Fine animated micro-ripples so the water shimmers between mesh vertices
    vec2 p1 = vLocalXZ * 2.3 + vec2(uTime * 0.42, uTime * 0.18);
    vec2 p2 = vLocalXZ * 5.2 + vec2(-uTime * 0.35, uTime * 0.55);
    float r1 = noise2(p1);
    float r2 = noise2(p2);
    vec3 microN = vec3(
      (noise2(p1 + vec2(0.18, 0.0)) - r1) * 0.22 + (noise2(p2 + vec2(0.14, 0.0)) - r2) * 0.14,
      1.0,
      (noise2(p1 + vec2(0.0, 0.18)) - r1) * 0.22 + (noise2(p2 + vec2(0.0, 0.14)) - r2) * 0.14
    );

    vec3 n = normalize(vNormalW + vec3(microN.x, 0.0, microN.z) * 0.45);
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float ndotv = max(dot(n, viewDir), 0.0);
    float fresnel = pow(1.0 - ndotv, 4.0);

    // Deep Caspian sapphire gradient modulated by swell depth and distance
    float radial = smoothstep(0.06, 0.92, dist);
    vec3 col = mix(uMid, uDeep, radial);
    float subsurface = smoothstep(-0.04, 0.11, vHeight) * (1.0 - radial * 0.65);
    col = mix(col, uShallow, subsurface * 0.46);

    // Subtle sky + cold cyan Fresnel reflections
    vec3 skyReflect = mix(uSky, uCyan, 0.28 + 0.35 * fresnel);
    col = mix(col, skyReflect, fresnel * 0.52);

    // Primary lunar / studio key specular + crisp micro-glint sparkles
    vec3 keyDir = normalize(vec3(6.0, 9.0, 7.0));
    vec3 halfKey = normalize(keyDir + viewDir);
    float broadSpec = pow(max(dot(n, halfKey), 0.0), 42.0);
    float sharpGlint = pow(max(dot(n, halfKey), 0.0), 220.0);
    col += vec3(0.82, 0.91, 1.0) * broadSpec * 0.32;
    col += vec3(0.95, 0.98, 1.0) * sharpGlint * 1.15;

    // Warm coral rim reflection kissing the wave crests from the aft-port backlight
    vec3 rimDir = normalize(vec3(-7.0, 3.0, -6.0));
    vec3 refl = reflect(-viewDir, n);
    float rimSpec = pow(max(dot(refl, rimDir), 0.0), 48.0);
    float rimWrap = pow(max(dot(n, normalize(vec3(-0.6, 0.35, -0.5))), 0.0), 2.5);
    col += uCoral * (rimSpec * 0.34 + rimWrap * subsurface * 0.09);

    // Organic turquoise-white foam on the steepest wave crests
    float foamNoise = fbm(vLocalXZ * 1.7 + vec2(uTime * 0.3, -uTime * 0.22));
    float crestMask = smoothstep(0.085, 0.19, vCrest + vHeight * 0.7) * smoothstep(0.38, 0.74, foamNoise);
    col = mix(col, mix(uCyan, vec3(0.94, 0.97, 1.0), 0.62), crestMask * 0.48 * (1.0 - radial * 0.7));

    // Hull contact ambient occlusion directly beneath the vessel footprint
    vec2 hullD = vec2((vLocalXZ.x - 0.12) / 3.05, vLocalXZ.y / 0.58);
    float underHull = 1.0 - smoothstep(0.55, 1.18, length(hullD));
    col *= 1.0 - underHull * 0.52;

    // Distance fog & seamless radial merge into corridor midnight background
    float camDist = length(cameraPosition - vWorldPos);
    float fogFactor = corridorFog(camDist, uFogDensity * 0.85);
    col = mix(uFogColor, col, fogFactor);

    float edgeAlpha = 1.0 - smoothstep(0.46, 0.98, dist);
    gl_FragColor = vec4(col, edgeAlpha * 0.98);
  }
`;

/* -------------------------------------------------------------------------- */
/*  2. Kelvin V-Wake & Propeller Wash Shader (locked to exact Gerstner waves) */
/* -------------------------------------------------------------------------- */

const WAKE_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform vec2 uCenterXZ;
  varying vec2 vUv;
  varying vec2 vWorldLocalXZ;

  ${GLSL_GERSTNER_BLOCK}

  void main() {
    vUv = uv;
    // Mesh sits at world-local (uCenterXZ.x, 0.015, uCenterXZ.y), rotated -PI/2 around X
    vec2 wp = vec2(position.x + uCenterXZ.x, -position.y + uCenterXZ.y);
    WaveResult w = evalCaspianWaves(wp, uTime);

    vec3 pos = position;
    pos.x += w.disp.x;
    pos.y -= w.disp.z;
    pos.z += w.disp.y + 0.016;

    vWorldLocalXZ = vec2(pos.x + uCenterXZ.x, -pos.y + uCenterXZ.y);
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(pos, 1.0);
  }
`;

const WAKE_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uBowPlunge;
  uniform vec3 uCyan;
  uniform vec3 uFoam;

  varying vec2 vUv;
  varying vec2 vWorldLocalXZ;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.5);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.55;
    for (int i = 0; i < 3; i++) {
      v += a * noise2(p);
      p = p * 2.1 + vec2(13.7, 7.3);
      a *= 0.48;
    }
    return v;
  }

  void main() {
    float x = vWorldLocalXZ.x;
    float az = abs(vWorldLocalXZ.y);

    // Distance behind the bow tip (bow waterline ≈ +3.18)
    float u = 3.22 - x;
    if (u < -0.35) discard;

    // Animated foam noise flowing aft relative to the moving ship
    float flow = uTime * 2.15;
    float nBroad = fbm(vec2(u * 0.72 - flow * 0.55, az * 1.9));
    float nFine = fbm(vec2(u * 1.95 - flow * 1.1, az * 4.4 + nBroad * 0.6));

    // 1. Kelvin V-wake divergent arms (~19.5 deg half-angle from bow + shoulder)
    float uPos = max(u, 0.0);
    float armZ = 0.08 + uPos * 0.255 + 0.14 * smoothstep(0.0, 1.8, uPos);
    float armWidth = 0.11 + uPos * 0.048;
    float armDist = abs(az - armZ);
    float kelvinArm = exp(-pow(armDist / armWidth, 2.0));
    float armStreak = smoothstep(0.24, 0.78, nFine * 0.7 + nBroad * 0.45);
    float armFade = smoothstep(-0.08, 0.45, u) * (1.0 - smoothstep(4.5, 11.4, u));
    float armIntensity = kelvinArm * (0.45 + 0.85 * armStreak) * armFade;

    // Secondary inner divergent wave feathering
    float innerArmZ = 0.05 + uPos * 0.155;
    float innerArm = exp(-pow(abs(az - innerArmZ) / (0.1 + uPos * 0.04), 2.0))
      * smoothstep(0.3, 0.8, nFine) * smoothstep(0.8, 2.4, u) * (1.0 - smoothstep(5.0, 10.6, u));

    // 2. Hull-side frothy waterline wash hugging the vessel beam
    float hullHalfBeam = 0.475 * smoothstep(0.0, 1.65, u) * smoothstep(6.2, 5.1, u);
    float alongHull = smoothstep(-0.05, 0.28, u) * (1.0 - smoothstep(5.6, 6.25, u));
    float sideDist = abs(az - (hullHalfBeam + 0.06));
    float hullWash = exp(-pow(sideDist / 0.14, 2.0)) * alongHull * (0.55 + 0.65 * nFine);

    // 3. Turbulent stern propeller race boiling directly behind transom (u > 5.8)
    float sternU = u - 5.75;
    float sternOn = smoothstep(-0.25, 0.35, sternU) * (1.0 - smoothstep(1.8, 5.6, sternU));
    float propHalfW = 0.26 + max(sternU, 0.0) * 0.145;
    float propCore = exp(-pow(az / propHalfW, 2.0)) * sternOn;
    float churn = fbm(vec2(sternU * 1.4 - flow * 1.35, vWorldLocalXZ.y * 3.8));
    float propWash = propCore * (0.48 + 0.92 * smoothstep(0.22, 0.75, churn));

    // 4. Bow wave crest & bulbous-bow surge pulsing with bow pitch/plunge
    float bowDist = length(vec2((x - 3.12) * 1.45, az * 2.1));
    float bowSurge = exp(-bowDist * bowDist * 2.6) * (0.65 + 0.55 * uBowPlunge) * (0.55 + 0.65 * nFine);
    // Crescent bow moustache wave curling outward from the stem
    float moustache = exp(-pow(abs(bowDist - 0.58) / 0.22, 2.0))
      * smoothstep(3.45, 2.55, x) * smoothstep(1.9, 2.7, x) * (0.45 + 0.55 * uBowPlunge) * nBroad;

    // Mask out solid interior of the ship hull so foam stays outside the hull plates
    float interiorMask = 1.0 - smoothstep(hullHalfBeam - 0.09, hullHalfBeam - 0.01, az) * alongHull;
    // Keep bow surge visible right at the stem
    float hullCut = max(interiorMask, smoothstep(2.75, 3.08, x));

    float total = (armIntensity * 0.78 + innerArm * 0.36 + hullWash * 0.65 + propWash * 0.92) * hullCut
      + bowSurge * 0.95 + moustache * 0.65;

    // Soft plane boundary fade
    float edgeFade = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.9, vUv.x)
      * smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.86, vUv.y);
    float alpha = clamp(total * edgeFade, 0.0, 0.92);
    if (alpha < 0.01) discard;

    // Subsurface aerated cyan transitions to crisp bright surface foam at high intensity
    vec3 col = mix(uCyan, uFoam, smoothstep(0.18, 0.78, alpha));
    gl_FragColor = vec4(col, alpha * 0.76);
  }
`;

/* -------------------------------------------------------------------------- */
/*  3. Bow Spray & Funnel Exhaust Plume Shaders                               */
/* -------------------------------------------------------------------------- */

const EXHAUST_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  attribute float aPhase;
  attribute float aSeed;
  varying float vAge;
  varying float vSeed;

  void main() {
    // Each particle loops smoothly 0..1 as it rises from the funnel and drifts aft (-X)
    float age = fract(aPhase + uTime * 0.22);
    vAge = age;
    vSeed = aSeed;

    float driftX = -age * 2.15 - age * age * 0.95;
    float riseY = age * 0.78 + sin(age * 4.5 + aSeed * 6.28) * 0.04;
    float swayZ = (aSeed - 0.5) * 0.22 * age + sin(uTime * 0.8 + aSeed * 12.0) * 0.06 * age;

    vec3 pos = position + vec3(driftX, riseY, swayZ);
    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float baseSize = mix(24.0, 88.0, pow(age, 0.75)) * (0.8 + 0.4 * aSeed);
    gl_PointSize = clamp(baseSize * uPixelRatio / max(-mvPos.z, 1.5), 4.0, 96.0);
  }
`;

const EXHAUST_FRAGMENT = /* glsl */ `
  uniform vec3 uWarm;
  uniform vec3 uCool;
  varying float vAge;
  varying float vSeed;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    // Soft smoky radial puff
    float radial = smoothstep(0.5, 0.04, d);
    float puff = radial * radial;
    float lifeFade = smoothstep(0.0, 0.14, vAge) * pow(1.0 - vAge, 1.45);
    vec3 col = mix(uWarm, uCool, smoothstep(0.05, 0.55, vAge));

    gl_FragColor = vec4(col, puff * lifeFade * 0.24);
  }
`;

const HALO_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    // Camera-facing billboard in view space for crisp omnidirectional nav-light halos
    vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    vec2 scale = vec2(
      length(vec3(modelMatrix[0].x, modelMatrix[0].y, modelMatrix[0].z)),
      length(vec3(modelMatrix[1].x, modelMatrix[1].y, modelMatrix[1].z))
    );
    mvCenter.xy += position.xy * scale;
    gl_Position = projectionMatrix * mvCenter;
  }
`;

const HALO_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  varying vec2 vUv;
  void main() {
    float d = length(vUv - 0.5) * 2.0;
    if (d > 1.0) discard;
    float core = exp(-d * d * 6.5);
    float bloom = pow(max(0.0, 1.0 - d), 2.4) * 0.45;
    gl_FragColor = vec4(uColor, (core + bloom) * uIntensity);
  }
`;

/* -------------------------------------------------------------------------- */
/*  4. Procedural PBR Canvas Textures (Hull plates, Corrugated ISO, Bridge)   */
/* -------------------------------------------------------------------------- */

interface ShipTextures {
  hullMap: THREE.CanvasTexture | null;
  hullBump: THREE.CanvasTexture | null;
  hullRough: THREE.CanvasTexture | null;
  containerBump: THREE.CanvasTexture | null;
  containerRough: THREE.CanvasTexture | null;
  containerMap: THREE.CanvasTexture | null;
  deckMap: THREE.CanvasTexture | null;
}

function createShipTextures(isMobile: boolean): ShipTextures {
  if (typeof document === 'undefined') {
    return {
      hullMap: null,
      hullBump: null,
      hullRough: null,
      containerBump: null,
      containerRough: null,
      containerMap: null,
      deckMap: null,
    };
  }

  const hullW = isMobile ? 512 : 1024;
  const hullH = isMobile ? 256 : 512;

  /* --- Hull Albedo / Bump / Roughness (UV.y maps linearly to height y ∈ [-0.36, 0.50]) --- */
  const hullCanvas = document.createElement('canvas');
  hullCanvas.width = hullW;
  hullCanvas.height = hullH;
  const hctx = hullCanvas.getContext('2d');

  const hullBumpCanvas = document.createElement('canvas');
  hullBumpCanvas.width = hullW;
  hullBumpCanvas.height = hullH;
  const hbctx = hullBumpCanvas.getContext('2d');

  const hullRoughCanvas = document.createElement('canvas');
  hullRoughCanvas.width = hullW;
  hullRoughCanvas.height = hullH;
  const hrctx = hullRoughCanvas.getContext('2d');

  if (hctx && hbctx && hrctx) {
    // Canvas y = 0 is top (uv.y = 1 -> deck y = +0.50), y = hullH is bottom (uv.y = 0 -> keel y = -0.36)
    const yToPx = (worldY: number) => hullH * (1 - (worldY + 0.36) / 0.86);
    const bootTopPx = yToPx(0.062);
    const bootBotPx = yToPx(-0.028);

    // Upper freeboard deep maritime navy gradient
    const upperGrad = hctx.createLinearGradient(0, 0, 0, bootTopPx);
    upperGrad.addColorStop(0, '#132756');
    upperGrad.addColorStop(0.55, '#0D1E45');
    upperGrad.addColorStop(1, '#091533');
    hctx.fillStyle = upperGrad;
    hctx.fillRect(0, 0, hullW, bootTopPx);

    // Crisp luminous coral boot-top waterline band (#FF6340)
    const bootGrad = hctx.createLinearGradient(0, bootTopPx, 0, bootBotPx);
    bootGrad.addColorStop(0, '#FF7657');
    bootGrad.addColorStop(0.5, '#FF6340');
    bootGrad.addColorStop(1, '#E04D2E');
    hctx.fillStyle = bootGrad;
    hctx.fillRect(0, bootTopPx, hullW, bootBotPx - bootTopPx);

    // Anti-fouling terracotta-coral lower hull
    const lowerGrad = hctx.createLinearGradient(0, bootBotPx, 0, hullH);
    lowerGrad.addColorStop(0, '#B83C24');
    lowerGrad.addColorStop(1, '#7D2618');
    hctx.fillStyle = lowerGrad;
    hctx.fillRect(0, bootBotPx, hullW, hullH - bootBotPx);

    // Thin white separation pin-stripe directly above the boot-top
    hctx.fillStyle = 'rgba(232, 238, 247, 0.72)';
    hctx.fillRect(0, bootTopPx - Math.max(2, hullH * 0.008), hullW, Math.max(1.5, hullH * 0.005));

    // Welded hull steel plate seams (albedo + bump + roughness)
    hbctx.fillStyle = '#808080';
    hbctx.fillRect(0, 0, hullW, hullH);
    hrctx.fillStyle = '#7A7A7A';
    hrctx.fillRect(0, 0, hullW, hullH);

    // Wet glossy sheen near the waterline in roughness map (darker = smoother/wetter)
    const wetGrad = hrctx.createLinearGradient(0, yToPx(0.14), 0, yToPx(-0.12));
    wetGrad.addColorStop(0, '#888888');
    wetGrad.addColorStop(0.55, '#2E2E2E');
    wetGrad.addColorStop(1, '#444444');
    hrctx.fillStyle = wetGrad;
    hrctx.fillRect(0, yToPx(0.14), hullW, yToPx(-0.12) - yToPx(0.14));

    const strakes = 9;
    const cols = 22;
    for (let r = 0; r < strakes; r += 1) {
      const py = (r / strakes) * hullH;
      const sh = hullH / strakes;
      hctx.fillStyle = r % 2 === 0 ? 'rgba(255,255,255,0.022)' : 'rgba(0,0,0,0.035)';
      hctx.fillRect(0, py, hullW, sh);

      hbctx.fillStyle = '#6A6A6A';
      hbctx.fillRect(0, py, hullW, 1.5);
      hbctx.fillStyle = '#929292';
      hbctx.fillRect(0, py + 1.5, hullW, 1);

      for (let c = 0; c < cols; c += 1) {
        const px = ((c + (r % 2) * 0.5) / cols) * hullW;
        hbctx.fillStyle = '#6E6E6E';
        hbctx.fillRect(px, py, 1.2, sh);
        hrctx.fillStyle = (c + r) % 3 === 0 ? 'rgba(200,200,200,0.14)' : 'rgba(50,50,50,0.12)';
        hrctx.fillRect(px, py, hullW / cols, sh);
      }
    }

    // Subtle salt-spray & weld-rivet micro-weathering along the freeboard
    let seed = 9187;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 180; i += 1) {
      const rx = rnd() * hullW;
      const ry = bootTopPx - rnd() * (bootTopPx * 0.48);
      const rw = 4 + rnd() * 24;
      const rh = 1 + rnd() * 3;
      hctx.fillStyle = `rgba(180, 206, 238, ${0.025 + rnd() * 0.045})`;
      hctx.fillRect(rx, ry, rw, rh);
      hrctx.fillStyle = `rgba(215, 215, 215, ${0.08 + rnd() * 0.14})`;
      hrctx.fillRect(rx, ry, rw, rh * 1.4);
    }

    // Midship branding: crisp HAZAR LINE livery along the freeboard
    const textY = yToPx(0.205);
    hctx.save();
    hctx.fillStyle = 'rgba(232, 238, 247, 0.86)';
    hctx.font = `700 ${Math.round(hullH * 0.072)}px system-ui, -apple-system, sans-serif`;
    hctx.textAlign = 'center';
    hctx.textBaseline = 'middle';
    hctx.fillText('H A Z A R   L I N E', hullW * 0.48, textY);

    // Small coral maritime chevron badge ahead of the wordmark
    const bx = hullW * 0.305;
    hctx.fillStyle = '#FF6340';
    hctx.fillRect(bx, textY - hullH * 0.025, hullW * 0.028, hullH * 0.05);

    // White draft depth ladder marks near bow (u ≈ 0.86) and stern (u ≈ 0.09)
    hctx.fillStyle = 'rgba(232, 238, 247, 0.78)';
    [0.1, 0.87].forEach((uMark) => {
      const mx = hullW * uMark;
      for (let d = 0; d < 6; d += 1) {
        const my = bootTopPx - hullH * 0.03 + d * (hullH * 0.032);
        hctx.fillRect(mx, my, hullW * 0.011, Math.max(1.5, hullH * 0.005));
      }
    });

    // Plimsoll load-line circle midship
    const plimX = hullW * 0.5;
    const plimY = bootTopPx - hullH * 0.045;
    hctx.strokeStyle = 'rgba(232, 238, 247, 0.72)';
    hctx.lineWidth = Math.max(1.2, hullH * 0.004);
    hctx.beginPath();
    hctx.arc(plimX, plimY, hullH * 0.018, 0, Math.PI * 2);
    hctx.stroke();
    hctx.beginPath();
    hctx.moveTo(plimX - hullH * 0.03, plimY);
    hctx.lineTo(plimX + hullH * 0.03, plimY);
    hctx.stroke();
    hctx.restore();
  }

  /* --- Corrugated ISO Container Albedo Detail / Bump / Roughness --- */
  const cW = isMobile ? 256 : 512;
  const cH = isMobile ? 128 : 256;

  const contMapCanvas = document.createElement('canvas');
  contMapCanvas.width = cW;
  contMapCanvas.height = cH;
  const cmctx = contMapCanvas.getContext('2d');

  const contBumpCanvas = document.createElement('canvas');
  contBumpCanvas.width = cW;
  contBumpCanvas.height = cH;
  const cbctx = contBumpCanvas.getContext('2d');

  const contRoughCanvas = document.createElement('canvas');
  contRoughCanvas.width = cW;
  contRoughCanvas.height = cH;
  const crctx = contRoughCanvas.getContext('2d');

  if (cmctx && cbctx && crctx) {
    cmctx.fillStyle = '#F5F7FA';
    cmctx.fillRect(0, 0, cW, cH);
    cbctx.fillStyle = '#808080';
    cbctx.fillRect(0, 0, cW, cH);
    crctx.fillStyle = '#8C8C8C';
    crctx.fillRect(0, 0, cW, cH);

    // Top & bottom structural header rails
    const railH = Math.round(cH * 0.11);
    const postW = Math.round(cW * 0.045);

    // Crisp vertical trapezoidal steel corrugation ribs
    const ribs = 28;
    const innerW = cW - postW * 2;
    const ribW = innerW / ribs;
    for (let i = 0; i < ribs; i += 1) {
      const rx = postW + i * ribW;
      // Albedo ambient occlusion in troughs
      const grad = cmctx.createLinearGradient(rx, 0, rx + ribW, 0);
      grad.addColorStop(0, '#DCDFE6');
      grad.addColorStop(0.28, '#FFFFFF');
      grad.addColorStop(0.62, '#F7F9FC');
      grad.addColorStop(0.88, '#CFD6E2');
      grad.addColorStop(1, '#DCDFE6');
      cmctx.fillStyle = grad;
      cmctx.fillRect(rx, railH, ribW + 0.5, cH - railH * 2);

      // Bump height profile
      const bGrad = cbctx.createLinearGradient(rx, 0, rx + ribW, 0);
      bGrad.addColorStop(0, '#383838');
      bGrad.addColorStop(0.24, '#EAEAEA');
      bGrad.addColorStop(0.64, '#DFDFDF');
      bGrad.addColorStop(0.88, '#383838');
      bGrad.addColorStop(1, '#383838');
      cbctx.fillStyle = bGrad;
      cbctx.fillRect(rx, railH, ribW + 0.5, cH - railH * 2);

      crctx.fillStyle = i % 2 === 0 ? '#787878' : '#969696';
      crctx.fillRect(rx, railH, ribW * 0.5, cH - railH * 2);
    }

    // Perimeter frame & corner castings
    cmctx.fillStyle = '#E5EAF2';
    cmctx.fillRect(0, 0, cW, railH);
    cmctx.fillRect(0, cH - railH, cW, railH);
    cmctx.fillRect(0, 0, postW, cH);
    cmctx.fillRect(cW - postW, 0, postW, cH);

    // Subtle crisp stencil stripe & ID mark on container side
    cmctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    cmctx.fillRect(cW * 0.74, railH * 1.45, cW * 0.16, cH * 0.09);
    cmctx.fillStyle = 'rgba(15, 25, 45, 0.28)';
    cmctx.fillRect(cW * 0.1, cH * 0.46, cW * 0.24, cH * 0.08);

    cbctx.fillStyle = '#C8C8C8';
    cbctx.fillRect(0, 0, cW, railH);
    cbctx.fillRect(0, cH - railH, cW, railH);
    cbctx.fillRect(0, 0, postW, cH);
    cbctx.fillRect(cW - postW, 0, postW, cH);
  }

  /* --- Deck Non-Slip Texture with Safety Walkways --- */
  const dW = 512;
  const dH = 256;
  const deckCanvas = document.createElement('canvas');
  deckCanvas.width = dW;
  deckCanvas.height = dH;
  const dctx = deckCanvas.getContext('2d');
  if (dctx) {
    dctx.fillStyle = '#182F63';
    dctx.fillRect(0, 0, dW, dH);

    // Darker deck plating grid
    dctx.strokeStyle = 'rgba(7, 16, 36, 0.35)';
    dctx.lineWidth = 2;
    for (let x = 0; x < dW; x += 32) {
      dctx.beginPath();
      dctx.moveTo(x, 0);
      dctx.lineTo(x, dH);
      dctx.stroke();
    }
    for (let y = 0; y < dH; y += 32) {
      dctx.beginPath();
      dctx.moveTo(0, y);
      dctx.lineTo(dW, y);
      dctx.stroke();
    }

    // Perimeter yellow-coral safety walkway lines along port & starboard gunwales
    dctx.fillStyle = 'rgba(255, 99, 64, 0.42)';
    dctx.fillRect(24, 14, dW - 60, 5);
    dctx.fillRect(24, dH - 19, dW - 60, 5);
  }

  const makeTex = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    hullMap: makeTex(hullCanvas, true),
    hullBump: makeTex(hullBumpCanvas, false),
    hullRough: makeTex(hullRoughCanvas, false),
    containerMap: makeTex(contMapCanvas, true),
    containerBump: makeTex(contBumpCanvas, false),
    containerRough: makeTex(contRoughCanvas, false),
    deckMap: makeTex(deckCanvas, true),
  };
}

/* -------------------------------------------------------------------------- */
/*  5. Naval-Architectural Lofted Hull, Bulbous Bow, Railings & Deck Gear     */
/* -------------------------------------------------------------------------- */

const STERN_X = -2.84;
const BOW_X = 3.16;
const HALF_BEAM = 0.485;
const DECK_Y = 0.34;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smooth(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Hull deck sheer height y(x): flat midship, graceful forecastle sheer at bow & slight poop sheer. */
function hullDeckY(x: number): number {
  const bowRise = smooth(1.92, BOW_X, x) * 0.165;
  const sternRise = smooth(-2.05, STERN_X, x) * 0.045;
  return DECK_Y + bowRise + sternRise;
}

/** Hull keel height y(x): flat bottom midbody, rising stern skeg overhang, curved forefoot. */
function hullKeelY(x: number): number {
  const sternUp = Math.pow(smooth(-1.85, STERN_X, x), 1.35) * 0.27;
  const bowUp = Math.pow(smooth(2.25, BOW_X, x), 1.9) * 0.24;
  return -0.36 + sternUp + bowUp;
}

/** Waterline half-beam at station x. */
function hullBeamWL(x: number): number {
  if (x > 1.2) {
    const tb = clamp01((x - 1.2) / (BOW_X - 1.2));
    return HALF_BEAM * Math.pow(Math.max(0, 1 - Math.pow(tb, 1.58)), 0.86) + 0.012;
  }
  if (x < -1.7) {
    const ts = clamp01((-1.7 - x) / (-1.7 - STERN_X));
    return HALF_BEAM * (1 - 0.32 * Math.pow(ts, 1.45));
  }
  return HALF_BEAM;
}

/** Gunwale / deck half-beam at station x (pronounced marine bow flare & wide transom overhang). */
function hullBeamDeck(x: number): number {
  if (x > 1.25) {
    const tb = clamp01((x - 1.25) / (BOW_X - 1.25));
    return (HALF_BEAM + 0.01) * Math.pow(Math.max(0, 1 - Math.pow(tb, 2.35)), 0.72) + 0.016;
  }
  if (x < -1.75) {
    const ts = clamp01((-1.75 - x) / (-1.75 - STERN_X));
    return (HALF_BEAM + 0.01) * (1 - 0.14 * Math.pow(ts, 1.4));
  }
  return HALF_BEAM + 0.01;
}

/**
 * Generates a watertight, multi-station lofted container ship hull with
 * smooth bilge turn, pronounced bow flare, forecastle sheer, and stern transom overhang.
 */
function createLoftedHullGeometry(): { hullGeo: THREE.BufferGeometry; deckGeo: THREE.BufferGeometry } {
  const N = 46; // longitudinal stations
  const M = 14; // cross-section points per side (keel → bilge → waterline → flare → gunwale)

  // Non-uniform station distribution: denser at bow and stern curves
  const xs: number[] = [];
  for (let i = 0; i <= N; i += 1) {
    const u = i / N;
    // Slight S-clustering toward both ends while keeping midbody smooth
    const curved = u - 0.055 * Math.sin(u * Math.PI * 2);
    xs.push(THREE.MathUtils.lerp(STERN_X, BOW_X, clamp01(curved)));
  }

  // Compute starboard profile points [i][j] = { x, y, z, u, v }
  const prof: { x: number; y: number; z: number; u: number; v: number }[][] = [];
  for (let i = 0; i <= N; i += 1) {
    const x = xs[i];
    const u = (x - STERN_X) / (BOW_X - STERN_X);
    const yK = hullKeelY(x);
    const yD = hullDeckY(x);
    const bWL = hullBeamWL(x);
    const bDeck = hullBeamDeck(x);
    const bowFactor = smooth(1.3, BOW_X, x);
    const sternFactor = smooth(-1.7, STERN_X, x);

    const row: { x: number; y: number; z: number; u: number; v: number }[] = [];
    for (let j = 0; j <= M; j += 1) {
      const s = j / M;
      let y: number;
      let z: number;

      if (s <= 0.32) {
        // Keel to bilge turn
        const t = s / 0.32;
        const flatFloor = 1 - Math.max(bowFactor * 0.82, sternFactor * 0.65);
        const angle = t * (Math.PI / 2);
        const bilgeY = Math.min(-0.04, yK + (0 - yK) * 0.42);
        y = THREE.MathUtils.lerp(yK, bilgeY, Math.pow(1 - Math.cos(angle), 1.15));
        const zTarget = bWL * (0.86 + 0.11 * flatFloor);
        z = zTarget * Math.sin(angle);
      } else if (s <= 0.62) {
        // Bilge to waterline (y = 0)
        const t = (s - 0.32) / 0.3;
        const bilgeY = Math.min(-0.04, yK + (0 - yK) * 0.42);
        const flatFloor = 1 - Math.max(bowFactor * 0.82, sternFactor * 0.65);
        const zStart = bWL * (0.86 + 0.11 * flatFloor);
        y = THREE.MathUtils.lerp(bilgeY, 0.0, t);
        z = THREE.MathUtils.lerp(zStart, bWL, Math.sin(t * (Math.PI / 2)));
      } else {
        // Waterline to gunwale with concave marine bow flare
        const t = (s - 0.62) / 0.38;
        y = THREE.MathUtils.lerp(0.0, yD, t);
        const flareCurve = Math.pow(t, 1.42 + bowFactor * 0.45);
        z = THREE.MathUtils.lerp(bWL, bDeck, flareCurve);
      }

      // Linear height-mapped UV.v so waterline stripes stay strictly horizontal!
      const v = clamp01((y + 0.36) / 0.86);
      row.push({ x, y, z, u, v });
    }
    prof.push(row);
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pushVert = (x: number, y: number, z: number, u: number, v: number) => {
    const idx = positions.length / 3;
    positions.push(x, y, z);
    uvs.push(u, v);
    return idx;
  };

  // Starboard side (+Z)
  const stbdIdx: number[][] = [];
  for (let i = 0; i <= N; i += 1) {
    const r: number[] = [];
    for (let j = 0; j <= M; j += 1) {
      const p = prof[i][j];
      r.push(pushVert(p.x, p.y, p.z, p.u, p.v));
    }
    stbdIdx.push(r);
  }
  for (let i = 0; i < N; i += 1) {
    for (let j = 0; j < M; j += 1) {
      const p00 = stbdIdx[i][j];
      const p10 = stbdIdx[i + 1][j];
      const p01 = stbdIdx[i][j + 1];
      const p11 = stbdIdx[i + 1][j + 1];
      indices.push(p00, p10, p11, p00, p11, p01);
    }
  }

  // Port side (-Z) — mirrored U so lettering reads forward-to-aft on both sides
  const portIdx: number[][] = [];
  for (let i = 0; i <= N; i += 1) {
    const r: number[] = [];
    for (let j = 0; j <= M; j += 1) {
      const p = prof[i][j];
      r.push(pushVert(p.x, p.y, -p.z, 1 - p.u, p.v));
    }
    portIdx.push(r);
  }
  for (let i = 0; i < N; i += 1) {
    for (let j = 0; j < M; j += 1) {
      const p00 = portIdx[i][j];
      const p10 = portIdx[i + 1][j];
      const p01 = portIdx[i][j + 1];
      const p11 = portIdx[i + 1][j + 1];
      indices.push(p00, p11, p10, p00, p01, p11);
    }
  }

  // Crisp flat transom stern cap (separate vertices for sharp normal edge at transom)
  const sternL: number[] = [];
  const sternR: number[] = [];
  for (let j = 0; j <= M; j += 1) {
    const p = prof[0][j];
    sternL.push(pushVert(p.x, p.y, -p.z, 0.02, p.v));
    sternR.push(pushVert(p.x, p.y, p.z, 0.08, p.v));
  }
  for (let j = 0; j < M; j += 1) {
    indices.push(sternL[j], sternR[j], sternR[j + 1], sternL[j], sternR[j + 1], sternL[j + 1]);
  }

  // Narrow rounded stem nose cap at bow tip
  const bowL: number[] = [];
  const bowR: number[] = [];
  for (let j = 0; j <= M; j += 1) {
    const p = prof[N][j];
    bowL.push(pushVert(p.x, p.y, -p.z, 0.98, p.v));
    bowR.push(pushVert(p.x, p.y, p.z, 0.99, p.v));
  }
  for (let j = 0; j < M; j += 1) {
    indices.push(bowL[j], bowR[j + 1], bowR[j], bowL[j], bowL[j + 1], bowR[j + 1]);
  }

  const hullGeo = new THREE.BufferGeometry();
  hullGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  hullGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  hullGeo.setIndex(indices);
  hullGeo.computeVertexNormals();

  // Separate main weather deck geometry (follows exact sheer & flare!)
  const dPos: number[] = [];
  const dUvs: number[] = [];
  const dIdx: number[] = [];
  for (let i = 0; i <= N; i += 1) {
    const p = prof[i][M];
    const inset = 0.965;
    dPos.push(p.x, p.y - 0.008, -p.z * inset);
    dUvs.push(p.u, 0);
    dPos.push(p.x, p.y - 0.008, p.z * inset);
    dUvs.push(p.u, 1);
  }
  for (let i = 0; i < N; i += 1) {
    const l0 = i * 2;
    const r0 = i * 2 + 1;
    const l1 = (i + 1) * 2;
    const r1 = (i + 1) * 2 + 1;
    // Outward normal +Y: (+Z) × (+X) = +Y
    dIdx.push(l0, r0, r1, l0, r1, l1);
  }
  const deckGeo = new THREE.BufferGeometry();
  deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(dPos, 3));
  deckGeo.setAttribute('uv', new THREE.Float32BufferAttribute(dUvs, 2));
  deckGeo.setIndex(dIdx);
  deckGeo.computeVertexNormals();

  return { hullGeo, deckGeo };
}

/** Hydrodynamic bulbous bow LatheGeometry aligned along +X. */
function createBulbousBowGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.001, -0.34),
    new THREE.Vector2(0.088, -0.28),
    new THREE.Vector2(0.108, -0.1),
    new THREE.Vector2(0.118, 0.1),
    new THREE.Vector2(0.114, 0.24),
    new THREE.Vector2(0.092, 0.34),
    new THREE.Vector2(0.052, 0.41),
    new THREE.Vector2(0.001, 0.44),
  ];
  const geo = new THREE.LatheGeometry(pts, 22);
  geo.rotateZ(-Math.PI / 2);
  geo.scale(1.0, 0.95, 0.86);
  geo.computeVertexNormals();
  return geo;
}

/** Safely merges temporary geometries into one single draw-call BufferGeometry and disposes sources. */
function mergeAndDispose(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map((g) => {
    const out = g.index ? g.toNonIndexed() : g.clone();
    if (!out.getAttribute('normal')) out.computeVertexNormals();
    if (!out.getAttribute('uv')) {
      const count = out.getAttribute('position').count;
      out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    g.dispose();
    return out;
  });
  const merged = mergeGeometries(normalized, false);
  normalized.forEach((g) => g.dispose());
  merged.computeBoundingSphere();
  return merged;
}

/** Side safety railings & forecastle bulwark coaming merged into a single BufferGeometry. */
function createRailingsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const addBar = (p1: THREE.Vector3, p2: THREE.Vector3, r = 0.0045) => {
    const dir = new THREE.Vector3().subVectors(p2, p1);
    const len = dir.length();
    if (len < 1e-4) return;
    const g = new THREE.CylinderGeometry(r, r, len, 6);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
    g.applyMatrix4(new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)));
    parts.push(g);
  };

  // Port & Starboard gunwale railings along the entire deck sheer
  const steps = 28;
  [-1, 1].forEach((side) => {
    for (let i = 0; i < steps; i += 1) {
      const x0 = THREE.MathUtils.lerp(-2.78, 3.04, i / steps);
      const x1 = THREE.MathUtils.lerp(-2.78, 3.04, (i + 1) / steps);
      const y0 = hullDeckY(x0);
      const y1 = hullDeckY(x1);
      const z0 = side * (hullBeamDeck(x0) * 0.96);
      const z1 = side * (hullBeamDeck(x1) * 0.96);

      // Vertical stanchion at x0
      addBar(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x0, y0 + 0.055, z0), 0.004);
      // Top & mid horizontal rails
      addBar(new THREE.Vector3(x0, y0 + 0.052, z0), new THREE.Vector3(x1, y1 + 0.052, z1), 0.0042);
      addBar(new THREE.Vector3(x0, y0 + 0.028, z0), new THREE.Vector3(x1, y1 + 0.028, z1), 0.003);
    }
  });

  // Curved V-shaped forecastle breakwater wall protecting forward containers
  [-1, 1].forEach((side) => {
    const bw = new THREE.BoxGeometry(0.024, 0.145, 0.34);
    bw.rotateY(side * 0.42);
    bw.translate(2.28, hullDeckY(2.28) + 0.068, side * 0.155);
    parts.push(bw);
  });

  return mergeAndDispose(parts);
}

/** 3 transverse open-truss container lashing bridges between bays. */
function createLashingBridgesGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const bridgeXs = [-1.05, -0.17, 0.71];
  const addBox = (w: number, h: number, d: number, x: number, y: number, z: number, rz = 0, rx = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rz) g.rotateZ(rz);
    if (rx) g.rotateX(rx);
    g.translate(x, y, z);
    parts.push(g);
  };

  bridgeXs.forEach((bx) => {
    const base = DECK_Y;
    // 4 upright gantry legs per bridge
    [-0.41, -0.15, 0.15, 0.41].forEach((z) => {
      addBox(0.018, 0.33, 0.018, bx, base + 0.165, z);
    });
    // Two catwalk levels (Tier 1 & Tier 2 access)
    addBox(0.044, 0.012, 0.85, bx, base + 0.17, 0);
    addBox(0.044, 0.012, 0.85, bx, base + 0.32, 0);
    // Guardrails on upper catwalk
    addBox(0.008, 0.008, 0.85, bx + 0.02, base + 0.355, 0);
    addBox(0.008, 0.008, 0.85, bx - 0.02, base + 0.355, 0);
    // Diagonal X-bracing between outer & inner columns
    [-0.28, 0.28].forEach((zMid) => {
      addBox(0.01, 0.26, 0.01, bx, base + 0.16, zMid, 0, 0.72);
      addBox(0.01, 0.26, 0.01, bx, base + 0.16, zMid, 0, -0.72);
    });
  });

  return mergeAndDispose(parts);
}

/** Sculpted free-fall / davit marine lifeboat hull (aligned along X). */
function createLifeboatGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.001, -0.13),
    new THREE.Vector2(0.032, -0.1),
    new THREE.Vector2(0.045, -0.04),
    new THREE.Vector2(0.046, 0.04),
    new THREE.Vector2(0.034, 0.1),
    new THREE.Vector2(0.001, 0.135),
  ];
  const geo = new THREE.LatheGeometry(pts, 14);
  geo.rotateZ(-Math.PI / 2);
  geo.scale(1, 0.9, 0.85);
  geo.computeVertexNormals();
  return geo;
}

/** Aerodynamic beveled funnel casing. */
function createFunnelGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.13, -0.11);
  s.lineTo(0.08, -0.135);
  s.quadraticCurveTo(0.145, -0.125, 0.145, 0);
  s.quadraticCurveTo(0.145, 0.125, 0.08, 0.135);
  s.lineTo(-0.13, 0.11);
  s.quadraticCurveTo(-0.155, 0.08, -0.155, 0);
  s.quadraticCurveTo(-0.155, -0.08, -0.13, -0.11);

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.62,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.015,
    bevelSegments: 2,
    curveSegments: 16,
  });
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/** Beveled accommodation tier box for realistic soft specular edges. */
function createBeveledBlock(w: number, h: number, d: number, bevel = 0.012): THREE.BufferGeometry {
  const hw = w / 2 - bevel;
  const hd = d / 2 - bevel;
  const s = new THREE.Shape();
  s.moveTo(-hw, -hd);
  s.lineTo(hw, -hd);
  s.lineTo(hw, hd);
  s.lineTo(-hw, hd);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: Math.max(0.01, h - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -h / 2 + bevel, 0);
  geo.computeVertexNormals();
  return geo;
}

/* -------------------------------------------------------------------------- */
/*  6. Deterministic Deck Container Stowage Plan (64 stepped ISO containers)  */
/* -------------------------------------------------------------------------- */

interface ContainerSlot {
  x: number;
  y: number;
  z: number;
  color: THREE.Color;
  highCube: boolean;
}

const CONTAINER_PALETTE = [
  '#172E64', // deep Hazar navy
  '#274E96', // maritime steel blue
  '#FF6340', // signature Hazar coral
  '#D8E2F2', // crisp marine silver-white
  '#1C3B78', // mid navy
  '#274E96', // maritime steel blue
];

const BOX_L = 0.395;
const BOX_H = 0.145;
const BOX_W = 0.148;
const BAYS = [-1.27, -0.83, -0.39, 0.05, 0.49, 0.93, 1.37, 1.81];

function seededRandom(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/** Deterministic stepped stowage plan: 8 bays × up to 5 rows, 1–4 tiers → 64 boxes. */
function createStowagePlan(): ContainerSlot[] {
  const rnd = seededRandom(842913);
  const target = 64;
  const stacks: { x: number; z: number; tiers: number; maxTiers: number }[] = [];

  BAYS.forEach((x, bi) => {
    const isForwardMost = bi === BAYS.length - 1;
    const isNearBow = bi === BAYS.length - 2;
    const rows = isForwardMost ? 3 : 5;
    for (let r = 0; r < rows; r += 1) {
      const z = (r - (rows - 1) / 2) * (BOX_W + 0.011);
      const isCenter = rows === 5 && r >= 1 && r <= 3;
      const maxTiers = isForwardMost ? 2 : isNearBow ? 3 : isCenter ? 4 : 3;
      const base = isForwardMost ? 1 : isNearBow ? 2 : isCenter ? 2.7 : 1.7;
      const tiers = Math.max(1, Math.min(maxTiers, Math.round(base + (rnd() - 0.35) * 1.3)));
      stacks.push({ x, z, tiers, maxTiers });
    }
  });

  let total = stacks.reduce((sum, s) => sum + s.tiers, 0);
  for (let i = stacks.length - 1; total > target && i >= 0; i -= 1) {
    if (stacks[i].tiers > 1) {
      stacks[i].tiers -= 1;
      total -= 1;
    }
  }
  for (let i = 0; total < target && i < stacks.length; i += 1) {
    if (stacks[i].tiers < stacks[i].maxTiers) {
      stacks[i].tiers += 1;
      total += 1;
    }
  }

  const pool = CONTAINER_PALETTE.map((c) => new THREE.Color(c));
  const slots: ContainerSlot[] = [];
  stacks.forEach((s) => {
    let cursorY = DECK_Y + 0.014;
    for (let t = 0; t < s.tiers; t += 1) {
      const highCube = rnd() < 0.25;
      const h = highCube ? BOX_H * 1.09 : BOX_H;
      const col = pool[Math.floor(rnd() * pool.length)].clone();
      // Subtle per-container tonal variance so neighboring containers read distinctly
      col.offsetHSL(0, (rnd() - 0.5) * 0.04, (rnd() - 0.5) * 0.045);
      slots.push({
        x: s.x,
        y: cursorY + h / 2,
        z: s.z,
        color: col,
        highCube,
      });
      cursorY += h + 0.005;
    }
  });
  return slots;
}

/* -------------------------------------------------------------------------- */
/*  7. Component                                                              */
/* -------------------------------------------------------------------------- */

const WAKE_CENTER_X = -2.15;
const WAKE_CENTER_Z = 0;
const SUPER_X = -2.02;
const REDUCED_MOTION_TIME = CASPIAN_STATIC_TIME;

export function ContainerShip({ isMobile, reducedMotion, waveTimeRef }: ContainerShipProps) {
  const shipRef = useRef<THREE.Group>(null);
  const radarUpperRef = useRef<THREE.Group>(null);
  const radarLowerRef = useRef<THREE.Group>(null);
  const containersRef = useRef<THREE.InstancedMesh>(null);
  const internalTimeRef = useRef(REDUCED_MOTION_TIME);

  const seaSegments = isMobile ? 28 : 64;
  const wakeSegX = isMobile ? 22 : 48;
  const wakeSegY = isMobile ? 12 : 24;
  const exhaustCount = isMobile ? 10 : 18;

  const seaGeometry = useMemo(
    () => new THREE.PlaneGeometry(22, 22, seaSegments, seaSegments),
    [seaSegments],
  );

  const wakeGeometry = useMemo(
    () => new THREE.PlaneGeometry(11.6, 5.2, wakeSegX, wakeSegY),
    [wakeSegX, wakeSegY],
  );

  const seaMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SEA_VERTEX,
        fragmentShader: SEA_FRAGMENT,
        transparent: true,
        depthWrite: false,
        uniforms: {
          uTime: { value: REDUCED_MOTION_TIME },
          uDeep: { value: new THREE.Color('#050D22') },
          uMid: { value: new THREE.Color('#0C214F') },
          uShallow: { value: new THREE.Color('#15316B') },
          uSky: { value: new THREE.Color('#1D3F7E') },
          uCyan: { value: new THREE.Color('#7DD3FC') },
          uCoral: { value: new THREE.Color('#FF6340') },
          uFogColor: { value: new THREE.Color(CORRIDOR_BG) },
          uFogDensity: { value: CORRIDOR_FOG_DENSITY },
        },
      }),
    [],
  );

  const wakeMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: WAKE_VERTEX,
        fragmentShader: WAKE_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: REDUCED_MOTION_TIME },
          uCenterXZ: { value: new THREE.Vector2(WAKE_CENTER_X, WAKE_CENTER_Z) },
          uBowPlunge: { value: 0.35 },
          uCyan: { value: new THREE.Color('#7DD3FC') },
          uFoam: { value: new THREE.Color('#E8EEF7') },
        },
      }),
    [],
  );

  const exhaust = useMemo(() => {
    const positions = new Float32Array(exhaustCount * 3);
    const phases = new Float32Array(exhaustCount);
    const seeds = new Float32Array(exhaustCount);
    const rnd = seededRandom(55123);
    for (let i = 0; i < exhaustCount; i += 1) {
      positions[i * 3] = (rnd() - 0.5) * 0.05;
      positions[i * 3 + 1] = 0;
      positions[i * 3 + 2] = (rnd() - 0.5) * 0.06;
      phases[i] = i / exhaustCount;
      seeds[i] = rnd();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    geo.computeBoundingSphere();

    const mat = new THREE.ShaderMaterial({
      vertexShader: EXHAUST_VERTEX,
      fragmentShader: EXHAUST_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: REDUCED_MOTION_TIME },
        uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1 },
        uWarm: { value: new THREE.Color('#FFBE98') },
        uCool: { value: new THREE.Color('#8FB3E0') },
      },
    });
    return { geo, mat };
  }, [exhaustCount]);

  const textures = useMemo(() => createShipTextures(isMobile), [isMobile]);

  const parts = useMemo(() => {
    const { hullGeo, deckGeo } = createLoftedHullGeometry();
    const bulb = createBulbousBowGeometry();
    const railings = createRailingsGeometry();
    const lashingBridges = createLashingBridgesGeometry();
    const lifeboat = createLifeboatGeometry();
    const funnel = createFunnelGeometry();

    const geometries = {
      hull: hullGeo,
      deck: deckGeo,
      bulb,
      railings,
      lashingBridges,
      lifeboat,
      funnel,
      tier1: createBeveledBlock(0.56, 0.24, 0.84, 0.014),
      tier2: createBeveledBlock(0.52, 0.22, 0.78, 0.013),
      tier3: createBeveledBlock(0.48, 0.2, 0.72, 0.012),
      tier4: createBeveledBlock(0.44, 0.19, 0.68, 0.012),
      bridgeMain: createBeveledBlock(0.36, 0.175, 0.76, 0.012),
      bridgeWing: createBeveledBlock(0.24, 0.145, 0.26, 0.008),
      box: new THREE.BoxGeometry(1, 1, 1),
      cylinder: new THREE.CylinderGeometry(1, 1, 1, 16),
      taperedMast: new THREE.CylinderGeometry(0.01, 0.022, 1, 12),
      sphere: new THREE.SphereGeometry(1, 14, 12),
      light: new THREE.SphereGeometry(0.02, 10, 8),
      haloQuad: new THREE.PlaneGeometry(1, 1),
      container: new THREE.BoxGeometry(BOX_L, BOX_H, BOX_W),
    };

    const materials = {
      hull: new THREE.MeshPhysicalMaterial({
        color: '#FFFFFF',
        map: textures.hullMap,
        bumpMap: textures.hullBump,
        bumpScale: 0.012,
        roughnessMap: textures.hullRough,
        metalness: 0.36,
        roughness: 0.58,
        clearcoat: 0.32,
        clearcoatRoughness: 0.36,
      }),
      bulb: new THREE.MeshPhysicalMaterial({
        color: '#D64528',
        emissive: '#FF6340',
        emissiveIntensity: 0.09,
        metalness: 0.25,
        roughness: 0.34,
        clearcoat: 0.45,
        clearcoatRoughness: 0.25,
      }),
      deck: new THREE.MeshStandardMaterial({
        color: '#FFFFFF',
        map: textures.deckMap,
        metalness: 0.22,
        roughness: 0.74,
      }),
      white: new THREE.MeshPhysicalMaterial({
        color: '#E8EEF7',
        metalness: 0.12,
        roughness: 0.36,
        clearcoat: 0.28,
        clearcoatRoughness: 0.32,
      }),
      coral: new THREE.MeshPhysicalMaterial({
        color: '#FF6340',
        emissive: '#FF6340',
        emissiveIntensity: 0.14,
        metalness: 0.18,
        roughness: 0.38,
        clearcoat: 0.4,
        clearcoatRoughness: 0.28,
      }),
      bridgeGlass: new THREE.MeshPhysicalMaterial({
        color: '#07142E',
        emissive: '#3D78B8',
        emissiveIntensity: 0.48,
        metalness: 0.2,
        roughness: 0.08,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
      }),
      amberGlow: new THREE.MeshStandardMaterial({
        color: '#FFD0A0',
        emissive: '#FF9E52',
        emissiveIntensity: 1.45,
        roughness: 0.2,
        metalness: 0.1,
      }),
      cyanGlow: new THREE.MeshStandardMaterial({
        color: '#BCE7FF',
        emissive: '#7DD3FC',
        emissiveIntensity: 1.35,
        roughness: 0.2,
        metalness: 0.1,
      }),
      steel: new THREE.MeshStandardMaterial({
        color: '#9FB3D9',
        metalness: 0.76,
        roughness: 0.28,
      }),
      darkSteel: new THREE.MeshStandardMaterial({
        color: '#112248',
        metalness: 0.62,
        roughness: 0.44,
      }),
      charcoal: new THREE.MeshStandardMaterial({
        color: '#081228',
        metalness: 0.45,
        roughness: 0.56,
      }),
      container: new THREE.MeshStandardMaterial({
        color: '#FFFFFF',
        map: textures.containerMap,
        bumpMap: textures.containerBump,
        bumpScale: 0.015,
        roughnessMap: textures.containerRough,
        metalness: 0.28,
        roughness: 0.56,
      }),
      redLight: new THREE.MeshBasicMaterial({ color: '#FF4338', toneMapped: false }),
      greenLight: new THREE.MeshBasicMaterial({ color: '#38E8A0', toneMapped: false }),
      whiteLight: new THREE.MeshBasicMaterial({ color: '#F4F9FF', toneMapped: false }),
      warmLight: new THREE.MeshBasicMaterial({ color: '#FFD3A6', toneMapped: false }),
      redHalo: new THREE.ShaderMaterial({
        vertexShader: HALO_VERTEX,
        fragmentShader: HALO_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uColor: { value: new THREE.Color('#FF4338') }, uIntensity: { value: 0.78 } },
      }),
      greenHalo: new THREE.ShaderMaterial({
        vertexShader: HALO_VERTEX,
        fragmentShader: HALO_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uColor: { value: new THREE.Color('#38E8A0') }, uIntensity: { value: 0.78 } },
      }),
      whiteHalo: new THREE.ShaderMaterial({
        vertexShader: HALO_VERTEX,
        fragmentShader: HALO_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uColor: { value: new THREE.Color('#D6EEFF') }, uIntensity: { value: 0.72 } },
      }),
      amberHalo: new THREE.ShaderMaterial({
        vertexShader: HALO_VERTEX,
        fragmentShader: HALO_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uColor: { value: new THREE.Color('#FF9F5A') }, uIntensity: { value: 0.5 } },
      }),
    };

    return { geometries, materials };
  }, [textures]);

  const stowage = useMemo(() => createStowagePlan(), []);

  useLayoutEffect(() => {
    const mesh = containersRef.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    stowage.forEach((slot, i) => {
      pos.set(slot.x, slot.y, slot.z);
      scl.set(1, slot.highCube ? 1.09 : 1, 1);
      m.compose(pos, q, scl);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, slot.color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [stowage]);

  // Strict GPU disposal for every geometry, material, and procedural CanvasTexture
  useEffect(() => () => seaGeometry.dispose(), [seaGeometry]);
  useEffect(() => () => wakeGeometry.dispose(), [wakeGeometry]);
  useEffect(() => () => seaMaterial.dispose(), [seaMaterial]);
  useEffect(() => () => wakeMaterial.dispose(), [wakeMaterial]);
  useEffect(
    () => () => {
      exhaust.geo.dispose();
      exhaust.mat.dispose();
    },
    [exhaust],
  );
  useEffect(
    () => () => {
      Object.values(parts.geometries).forEach((g) => g.dispose());
      Object.values(parts.materials).forEach((m) => m.dispose());
    },
    [parts],
  );
  useEffect(
    () => () => {
      Object.values(textures).forEach((tex) => tex?.dispose());
    },
    [textures],
  );

  useFrame((_, delta) => {
    let t: number;
    if (waveTimeRef) {
      t = waveTimeRef.current;
    } else {
      if (!reducedMotion) {
        internalTimeRef.current += Math.min(delta, 0.1);
      }
      t = internalTimeRef.current;
    }
    seaMaterial.uniforms.uTime.value = t;
    wakeMaterial.uniforms.uTime.value = t;
    exhaust.mat.uniforms.uTime.value = t;

    const ship = shipRef.current;
    if (ship) {
      if (reducedMotion) {
        ship.position.y = 0;
        ship.rotation.set(0.008, 0, -0.006);
        wakeMaterial.uniforms.uBowPlunge.value = 0.4;
      } else {
        // Sample the exact 5-wave Gerstner sea at midship, bow, stern, port & starboard
        const h0 = waveHeight(0.0, 0.0, t);
        const hBow = waveHeight(2.2, 0.0, t);
        const hStern = waveHeight(-2.1, 0.0, t);
        const hPort = waveHeight(0.0, -0.5, t);
        const hStar = waveHeight(0.0, 0.5, t);

        const heave = (h0 * 0.55 + (hBow + hStern) * 0.225) * 0.68;
        ship.position.y = heave;
        // Positive rotation.z lifts bow (+X) when hBow > hStern
        ship.rotation.z = THREE.MathUtils.clamp((hBow - hStern) * 0.34, -0.042, 0.042);
        // Positive rotation.x lowers starboard (+Z), so roll = (hPort - hStar)
        ship.rotation.x = THREE.MathUtils.clamp((hPort - hStar) * 0.44, -0.048, 0.048);

        // Bow plunge drives dynamic bow-wave foam burst when bow meets a rising swell
        const bowDeckHeight = heave + ship.rotation.z * 2.9;
        const plunge = THREE.MathUtils.clamp((hBow - bowDeckHeight) * 6.5 + 0.45, 0.05, 1.25);
        wakeMaterial.uniforms.uBowPlunge.value = plunge;
      }
    }

    if (!reducedMotion) {
      if (radarUpperRef.current) radarUpperRef.current.rotation.y = t * 1.75;
      if (radarLowerRef.current) radarLowerRef.current.rotation.y = -t * 1.05 + 1.1;
    }
  });

  const { geometries: g, materials: mat } = parts;

  return (
    <group>
      {/* 5-Wave Gerstner Caspian Sea surface (plane local Z → world Y) */}
      <mesh geometry={seaGeometry} material={seaMaterial} rotation-x={-Math.PI / 2} renderOrder={-2} />

      {/* Kelvin V-Wake, hull wash, stern propeller race & dynamic bow surge */}
      <mesh
        geometry={wakeGeometry}
        material={wakeMaterial}
        position={[WAKE_CENTER_X, 0, WAKE_CENTER_Z]}
        rotation-x={-Math.PI / 2}
        renderOrder={-1}
      />

      <group ref={shipRef}>
        {/* Lofted hydrodynamic hull with welded steel PBR plates, coral boot-top & bow flare */}
        <mesh geometry={g.hull} material={mat.hull} />
        <mesh geometry={g.deck} material={mat.deck} />

        {/* Sculpted bulbous bow */}
        <mesh geometry={g.bulb} material={mat.bulb} position={[2.93, -0.2, 0]} />

        {/* Gunwale safety railings + curved forecastle wave breakwater */}
        <mesh geometry={g.railings} material={mat.steel} />

        {/* Twin bow anchor pockets & dark steel anchors on starboard (+Z) and port (-Z) */}
        {[-1, 1].map((side) => (
          <group key={side} position={[2.68, 0.25, side * 0.23]} rotation-y={side * -0.45}>
            <mesh geometry={g.box} material={mat.charcoal} scale={[0.06, 0.045, 0.015]} />
            <mesh geometry={g.box} material={mat.darkSteel} position={[0, -0.025, side * 0.012]} scale={[0.022, 0.065, 0.018]} />
            <mesh geometry={g.box} material={mat.darkSteel} position={[0, -0.055, side * 0.014]} scale={[0.055, 0.02, 0.018]} />
          </group>
        ))}

        {/* Hatch coamings under container bays */}
        {BAYS.map((x, idx) => (
          <mesh
            key={x}
            geometry={g.box}
            material={mat.darkSteel}
            position={[x, DECK_Y + 0.008, 0]}
            scale={[BOX_L + 0.018, 0.018, idx === BAYS.length - 1 ? 0.5 : 0.81]}
          />
        ))}

        {/* 3 open-truss transverse lashing bridges + warm deck work lights */}
        <mesh geometry={g.lashingBridges} material={mat.darkSteel} />
        {[-1.05, -0.17, 0.71].map((bx) => (
          <group key={bx}>
            <mesh geometry={g.box} material={mat.amberGlow} position={[bx, DECK_Y + 0.305, 0.36]} scale={[0.014, 0.01, 0.09]} />
            <mesh geometry={g.box} material={mat.amberGlow} position={[bx, DECK_Y + 0.305, -0.36]} scale={[0.014, 0.01, 0.09]} />
          </group>
        ))}

        {/* 64 corrugated ISO deck containers — single InstancedMesh */}
        <instancedMesh
          ref={containersRef}
          args={[g.container, mat.container, stowage.length]}
          castShadow={false}
          receiveShadow={false}
        />

        {/* Compact marine cargo deck crane forward of Bay 8 */}
        <group position={[2.13, DECK_Y + 0.04, 0]}>
          {/* Pedestal column */}
          <mesh geometry={g.cylinder} material={mat.white} position={[0, 0.14, 0]} scale={[0.052, 0.28, 0.052]} />
          <mesh geometry={g.cylinder} material={mat.coral} position={[0, 0.28, 0]} scale={[0.06, 0.032, 0.06]} />
          {/* Rotating machinery house & operator cab */}
          <group position={[0, 0.34, 0]} rotation-y={-0.38}>
            <mesh geometry={g.box} material={mat.white} position={[-0.01, 0.02, 0]} scale={[0.13, 0.11, 0.11]} />
            <mesh geometry={g.box} material={mat.cyanGlow} position={[-0.04, 0.025, 0.058]} scale={[0.06, 0.045, 0.008]} />
            {/* Sleek angled jib boom reaching aft over forward stacks */}
            <group position={[-0.05, 0.05, 0]} rotation-z={0.56}>
              <mesh geometry={g.box} material={mat.coral} position={[-0.3, 0, 0]} scale={[0.62, 0.036, 0.042]} />
              <mesh geometry={g.box} material={mat.steel} position={[-0.61, 0, 0]} scale={[0.03, 0.052, 0.05]} />
            </group>
            {/* Hoist cable & hook block */}
            <mesh geometry={g.cylinder} material={mat.steel} position={[-0.56, 0.17, 0]} scale={[0.004, 0.34, 0.004]} />
            <mesh geometry={g.box} material={mat.coral} position={[-0.56, -0.01, 0]} scale={[0.028, 0.038, 0.024]} />
          </group>
        </group>

        {/* Raised forecastle deck fittings: mooring winches, bollards, forward mast + white light */}
        <group position={[2.54, hullDeckY(2.54), 0]}>
          <mesh geometry={g.box} material={mat.darkSteel} position={[-0.06, 0.024, 0.14]} scale={[0.1, 0.048, 0.08]} />
          <mesh geometry={g.box} material={mat.darkSteel} position={[-0.06, 0.024, -0.14]} scale={[0.1, 0.048, 0.08]} />
          <mesh geometry={g.cylinder} material={mat.steel} position={[0.16, 0.018, 0.09]} scale={[0.014, 0.036, 0.014]} />
          <mesh geometry={g.cylinder} material={mat.steel} position={[0.16, 0.018, -0.09]} scale={[0.014, 0.036, 0.014]} />
          {/* Forward mast */}
          <mesh geometry={g.taperedMast} material={mat.steel} position={[0.24, 0.26, 0]} scale={[1, 0.52, 1]} />
          <mesh geometry={g.box} material={mat.steel} position={[0.24, 0.42, 0]} scale={[0.015, 0.01, 0.16]} />
          <mesh geometry={g.light} material={mat.whiteLight} position={[0.24, 0.535, 0]} />
          <mesh geometry={g.haloQuad} material={mat.whiteHalo} position={[0.24, 0.535, 0]} scale={[0.22, 0.22, 1]} />
        </group>

        {/* Multi-tier Accommodation Superstructure & Navigation Bridge */}
        <group position={[SUPER_X, DECK_Y, 0]}>
          {/* 4 stepped beveled accommodation tiers */}
          <mesh geometry={g.tier1} material={mat.white} position={[0, 0.12, 0]} />
          <mesh geometry={g.tier2} material={mat.white} position={[0.01, 0.35, 0]} />
          <mesh geometry={g.tier3} material={mat.white} position={[0.025, 0.56, 0]} />
          <mesh geometry={g.tier4} material={mat.white} position={[0.04, 0.755, 0]} />

          {/* Dark exterior deck balconies & trim bands between tiers */}
          {[0.24, 0.46, 0.66, 0.85].map((ty, idx) => (
            <mesh
              key={ty}
              geometry={g.box}
              material={mat.darkSteel}
              position={[0.015 * idx, ty, 0]}
              scale={[0.58 - idx * 0.04, 0.016, 0.87 - idx * 0.05]}
            />
          ))}

          {/* Exterior diagonal companionway stairs on starboard (+Z) & port (-Z) */}
          {[-1, 1].map((side) => (
            <group key={side}>
              <mesh
                geometry={g.box}
                material={mat.steel}
                position={[-0.08, 0.35, side * 0.42]}
                rotation-z={0.62}
                scale={[0.28, 0.012, 0.022]}
              />
              <mesh
                geometry={g.box}
                material={mat.steel}
                position={[-0.04, 0.56, side * 0.385]}
                rotation-z={-0.62}
                scale={[0.26, 0.012, 0.022]}
              />
            </group>
          ))}

          {/* Illuminated amber cabin windows & portholes (forward, starboard, port) */}
          {[
            { y: 0.14, w: 0.66, fwdX: 0.282, sideZ: 0.422, sideL: 0.36 },
            { y: 0.36, w: 0.6, fwdX: 0.272, sideZ: 0.392, sideL: 0.32 },
            { y: 0.57, w: 0.54, fwdX: 0.266, sideZ: 0.362, sideL: 0.28 },
            { y: 0.76, w: 0.48, fwdX: 0.261, sideZ: 0.342, sideL: 0.24 },
          ].map((row) => (
            <group key={row.y}>
              {/* Forward cabin windows */}
              <mesh geometry={g.box} material={mat.charcoal} position={[row.fwdX - 0.002, row.y, 0]} scale={[0.008, 0.048, row.w + 0.02]} />
              <mesh geometry={g.box} material={mat.amberGlow} position={[row.fwdX + 0.002, row.y, 0]} scale={[0.006, 0.032, row.w]} />
              {/* Starboard & Port cabin porthole strips */}
              {[-1, 1].map((side) => (
                <group key={side}>
                  <mesh
                    geometry={g.box}
                    material={mat.charcoal}
                    position={[0.02, row.y, side * (row.sideZ - 0.002)]}
                    scale={[row.sideL + 0.02, 0.044, 0.008]}
                  />
                  <mesh
                    geometry={g.box}
                    material={mat.amberGlow}
                    position={[0.02, row.y, side * (row.sideZ + 0.002)]}
                    scale={[row.sideL, 0.028, 0.006]}
                  />
                </group>
              ))}
            </group>
          ))}

          {/* Navigation Bridge with cantilevered wings & panoramic illuminated command glass */}
          <group position={[0.075, 0.945, 0]}>
            <mesh geometry={g.bridgeMain} material={mat.white} />
            {/* Cantilevered port & starboard bridge wings extending past hull beam */}
            {[-1, 1].map((side) => (
              <group key={side}>
                <mesh geometry={g.bridgeWing} material={mat.white} position={[0.01, -0.008, side * 0.48]} />
                {/* Structural angled wing support bracket underneath */}
                <mesh
                  geometry={g.box}
                  material={mat.steel}
                  position={[0.01, -0.105, side * 0.44]}
                  rotation-x={side * -0.58}
                  scale={[0.035, 0.19, 0.028]}
                />
                {/* Wing-tip panoramic observation glazing */}
                <mesh
                  geometry={g.box}
                  material={mat.bridgeGlass}
                  position={[0.01, 0.006, side * 0.611]}
                  scale={[0.21, 0.068, 0.008]}
                />
                <mesh
                  geometry={g.box}
                  material={mat.cyanGlow}
                  position={[0.01, 0.004, side * 0.606]}
                  scale={[0.16, 0.034, 0.006]}
                />
              </group>
            ))}

            {/* Forward panoramic bridge windows + cool cyan/amber command interior glow */}
            <mesh geometry={g.box} material={mat.bridgeGlass} position={[0.182, 0.012, 0]} scale={[0.012, 0.078, 1.18]} />
            <mesh geometry={g.box} material={mat.cyanGlow} position={[0.174, 0.01, 0]} scale={[0.008, 0.036, 0.66]} />
            <mesh geometry={g.box} material={mat.amberGlow} position={[0.174, 0.01, 0.44]} scale={[0.008, 0.03, 0.14]} />
            <mesh geometry={g.box} material={mat.amberGlow} position={[0.174, 0.01, -0.44]} scale={[0.008, 0.03, 0.14]} />

            {/* Compass deck overhanging visor roof */}
            <mesh geometry={g.box} material={mat.darkSteel} position={[0.02, 0.095, 0]} scale={[0.42, 0.018, 1.24]} />

            {/* Port (-Z) red & Starboard (+Z) green navigation sidelights with soft additive halos */}
            <mesh geometry={g.light} material={mat.redLight} position={[0.08, 0.03, -0.635]} />
            <mesh geometry={g.haloQuad} material={mat.redHalo} position={[0.08, 0.03, -0.635]} scale={[0.26, 0.26, 1]} />
            <mesh geometry={g.light} material={mat.greenLight} position={[0.08, 0.03, 0.635]} />
            <mesh geometry={g.haloQuad} material={mat.greenHalo} position={[0.08, 0.03, 0.635]} scale={[0.26, 0.26, 1]} />
          </group>

          {/* Twin Orange Marine Lifeboats (#FF6340) in Steel Davit Cradles */}
          {[-1, 1].map((side) => (
            <group key={side} position={[-0.08, 0.34, side * 0.47]}>
              <mesh geometry={g.lifeboat} material={mat.coral} />
              <mesh geometry={g.box} material={mat.white} position={[0.02, 0.036, 0]} scale={[0.08, 0.022, 0.042]} />
              {/* Twin davit arms */}
              <mesh geometry={g.box} material={mat.steel} position={[-0.08, -0.02, -side * 0.025]} scale={[0.016, 0.09, 0.06]} />
              <mesh geometry={g.box} material={mat.steel} position={[0.08, -0.02, -side * 0.025]} scale={[0.016, 0.09, 0.06]} />
            </group>
          ))}

          {/* Compass Deck: Twin SatCom Radomes + Main Radar Mast + TWO Rotating Radar Scanners */}
          <group position={[0.06, 1.05, 0]}>
            {/* Port & Starboard spherical SatCom radomes */}
            {[-0.25, 0.25].map((rz) => (
              <group key={rz} position={[-0.02, 0, rz]}>
                <mesh geometry={g.cylinder} material={mat.darkSteel} position={[0, 0.03, 0]} scale={[0.022, 0.06, 0.022]} />
                <mesh geometry={g.sphere} material={mat.white} position={[0, 0.082, 0]} scale={[0.046, 0.046, 0.046]} />
              </group>
            ))}

            {/* Main tapered communications mast */}
            <mesh geometry={g.taperedMast} material={mat.steel} position={[0, 0.26, 0]} scale={[1.15, 0.52, 1.15]} />
            <mesh geometry={g.box} material={mat.steel} position={[0, 0.34, 0]} scale={[0.02, 0.014, 0.36]} />
            <mesh geometry={g.box} material={mat.steel} position={[0.04, 0.22, 0]} scale={[0.1, 0.014, 0.024]} />

            {/* Upper X-Band rotating radar scanner (fast) */}
            <group ref={radarUpperRef} position={[0, 0.45, 0]}>
              <mesh geometry={g.cylinder} material={mat.darkSteel} scale={[0.022, 0.035, 0.022]} />
              <mesh geometry={g.box} material={mat.white} position={[0, 0.022, 0]} scale={[0.25, 0.02, 0.032]} />
            </group>

            {/* Lower S-Band rotating radar scanner (slower, counter-rotating) */}
            <group ref={radarLowerRef} position={[0.085, 0.245, 0]}>
              <mesh geometry={g.cylinder} material={mat.darkSteel} scale={[0.018, 0.028, 0.018]} />
              <mesh geometry={g.box} material={mat.white} position={[0, 0.018, 0]} scale={[0.17, 0.016, 0.026]} />
            </group>

            {/* Masthead white navigation lantern + halo */}
            <mesh geometry={g.light} material={mat.whiteLight} position={[0, 0.54, 0]} />
            <mesh geometry={g.haloQuad} material={mat.whiteHalo} position={[0, 0.54, 0]} scale={[0.28, 0.28, 1]} />
          </group>
        </group>

        {/* Sculpted Raked Funnel with Signature Coral Band & Animated Exhaust Plume */}
        <group position={[SUPER_X - 0.43, DECK_Y + 0.16, 0]} rotation-z={0.09}>
          <mesh geometry={g.funnel} material={mat.white} />
          {/* Deep navy base collar */}
          <mesh geometry={g.box} material={mat.darkSteel} position={[-0.005, 0.09, 0]} scale={[0.315, 0.18, 0.275]} />
          {/* Signature Hazar coral band */}
          <mesh geometry={g.box} material={mat.coral} position={[0, 0.44, 0]} scale={[0.318, 0.125, 0.282]} />
          {/* Dark charcoal crown cap & twin metallic exhaust uptakes */}
          <mesh geometry={g.box} material={mat.charcoal} position={[0, 0.62, 0]} scale={[0.28, 0.04, 0.25]} />
          <mesh geometry={g.cylinder} material={mat.steel} position={[0.03, 0.67, -0.055]} scale={[0.034, 0.09, 0.034]} />
          <mesh geometry={g.cylinder} material={mat.steel} position={[0.03, 0.67, 0.055]} scale={[0.034, 0.09, 0.034]} />
          <mesh geometry={g.cylinder} material={mat.steel} position={[-0.05, 0.66, 0]} scale={[0.026, 0.075, 0.026]} />

          {/* Soft animated warm exhaust / steam plume rising and drifting aft */}
          <points
            geometry={exhaust.geo}
            material={exhaust.mat}
            position={[0.01, 0.71, 0]}
            frustumCulled={false}
          />
        </group>

        {/* Aft stores davit crane & warm stern navigation light */}
        <group position={[-2.62, hullDeckY(-2.62), 0.22]}>
          <mesh geometry={g.cylinder} material={mat.steel} position={[0, 0.09, 0]} scale={[0.018, 0.18, 0.018]} />
          <mesh geometry={g.box} material={mat.coral} position={[0.06, 0.17, 0]} rotation-z={-0.35} scale={[0.16, 0.018, 0.018]} />
        </group>
        <mesh geometry={g.light} material={mat.warmLight} position={[STERN_X + 0.04, hullDeckY(STERN_X) + 0.05, 0]} />
        <mesh
          geometry={g.haloQuad}
          material={mat.amberHalo}
          position={[STERN_X + 0.04, hullDeckY(STERN_X) + 0.05, 0]}
          scale={[0.2, 0.2, 1]}
        />
      </group>
    </group>
  );
}

export default ContainerShip;
