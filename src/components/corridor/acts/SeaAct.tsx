import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  CASPIAN_STATIC_TIME,
  ContainerShip,
  sampleCaspianWave,
  type CaspianWaveSample,
} from '../../three/models/ContainerShip';
import { CORRIDOR_ACTS } from '../../../lib/corridorCamera';
import {
  CORRIDOR_BG,
  CORRIDOR_FOG_DENSITY,
  GLSL_FOG,
  useActPresence,
  type CorridorActProps,
} from '../corridorWorldShared';

/* ========================================================================== */
/*  Act 4 (index 3) · SEA — Caspian fairway around ContainerShip              */
/*  · Detailed wave-synchronized navigation buoys (float + lattice tripod +   */
/*    pulsing lantern + concentric water ripples)                             */
/*  · Glowing maritime corridor ribbons (Türkmenbaşy → Baku → World)          */
/*  · Distant atmospheric breakwater port & rotating lighthouse beam          */
/* ========================================================================== */

const ACT_INDEX = 3;
const CORAL = new THREE.Color('#FF6340');
const BLUE = new THREE.Color('#6BA3FF');
const UP = new THREE.Vector3(0, 1, 0);

interface Buoy {
  x: number;
  z: number;
  color: THREE.Color;
  seed: number;
  yaw: number;
}

function createBuoys(isMobile: boolean): Buoy[] {
  const list: Buoy[] = [];
  const xs = isMobile ? [-5.4, -2.0, 1.4, 4.8] : [-7.0, -4.3, -1.6, 1.1, 3.8, 6.5];
  xs.forEach((x, i) => {
    list.push({
      x,
      z: -2.42 - (i % 2) * 0.22,
      color: CORAL,
      seed: i * 1.73,
      yaw: i * 1.1,
    });
    list.push({
      x: x + 1.25,
      z: 2.42 + (i % 2) * 0.22,
      color: BLUE,
      seed: i * 2.29 + 0.65,
      yaw: i * 1.4 + 0.5,
    });
  });
  return list;
}

/* -------------------------------------------------------------------------- */
/*  Geometry Factories                                                        */
/* -------------------------------------------------------------------------- */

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

/** Realistic cylindrical marine buoy float with tapered keel skirt and deck lip. */
function createBuoyFloatGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.001, -0.14),
    new THREE.Vector2(0.065, -0.12),
    new THREE.Vector2(0.115, -0.02),
    new THREE.Vector2(0.125, 0.06),
    new THREE.Vector2(0.132, 0.085),
    new THREE.Vector2(0.115, 0.11),
    new THREE.Vector2(0.001, 0.115),
  ];
  const geo = new THREE.LatheGeometry(pts, 18);
  geo.computeVertexNormals();
  return geo;
}

/** Open 3-legged steel lattice tripod tower + mid-brace + lantern gallery platform. */
function createBuoyTripodGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const baseR = 0.092;
  const topR = 0.036;
  const baseY = 0.105;
  const topY = 0.43;

  const addStrut = (p1: THREE.Vector3, p2: THREE.Vector3, r = 0.0065) => {
    const dir = new THREE.Vector3().subVectors(p2, p1);
    const len = dir.length();
    if (len < 1e-4) return;
    const g = new THREE.CylinderGeometry(r, r, len, 6);
    const q = new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize());
    const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
    g.applyMatrix4(new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)));
    parts.push(g);
  };

  const basePts: THREE.Vector3[] = [];
  const midPts: THREE.Vector3[] = [];
  const topPts: THREE.Vector3[] = [];

  for (let i = 0; i < 3; i += 1) {
    const a = (i / 3) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const b = new THREE.Vector3(ca * baseR, baseY, sa * baseR);
    const t = new THREE.Vector3(ca * topR, topY, sa * topR);
    const m = new THREE.Vector3().lerpVectors(b, t, 0.52);
    basePts.push(b);
    midPts.push(m);
    topPts.push(t);
    addStrut(b, t, 0.007);
  }

  // Horizontal triangular bracing at mid-height & top gallery
  for (let i = 0; i < 3; i += 1) {
    const next = (i + 1) % 3;
    addStrut(midPts[i], midPts[next], 0.005);
    addStrut(topPts[i], topPts[next], 0.005);
    // Diagonal lattice brace on each face
    addStrut(basePts[i], midPts[next], 0.0042);
  }

  // Top lantern gallery plate & guard ring
  const gallery = new THREE.CylinderGeometry(0.052, 0.044, 0.018, 12);
  gallery.translate(0, topY + 0.008, 0);
  parts.push(gallery);

  const lanternBase = new THREE.CylinderGeometry(0.024, 0.028, 0.032, 10);
  lanternBase.translate(0, topY + 0.03, 0);
  parts.push(lanternBase);

  return mergeAndDispose(parts);
}

/* -------------------------------------------------------------------------- */
/*  Custom Shaders: Water Ripples, Buoy Halos, Corridor Ribbons, Lighthouse   */
/* -------------------------------------------------------------------------- */

const RIPPLE_VERTEX = /* glsl */ `
  attribute float aAlpha;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vUv = uv;
    vAlpha = aAlpha;
    #ifdef USE_INSTANCING_COLOR
      vColor = instanceColor;
    #else
      vColor = vec3(1.0);
    #endif
    vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const RIPPLE_FRAGMENT = /* glsl */ `
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    // RingGeometry uv.y or radial distance from center
    vec2 p = vUv - 0.5;
    float r = length(p) * 2.0;
    // Crisp soft glowing ripple band near outer edge of the ring
    float ring = exp(-pow((r - 0.78) / 0.16, 2.0));
    float innerSoft = exp(-pow((r - 0.52) / 0.12, 2.0)) * 0.35;
    float alpha = (ring + innerSoft) * vAlpha * uOpacity;
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(mix(vColor, vec3(0.92, 0.96, 1.0), ring * 0.35), alpha);
  }
`;

const BUOY_HALO_VERTEX = /* glsl */ `
  attribute float aAlpha;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vUv = uv;
    vAlpha = aAlpha;
    #ifdef USE_INSTANCING_COLOR
      vColor = instanceColor;
    #else
      vColor = vec3(1.0);
    #endif
    // Extract instance world translation & uniform scale for crisp camera-facing billboard
    vec4 centerMv = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float s = length(vec3(instanceMatrix[0].x, instanceMatrix[0].y, instanceMatrix[0].z));
    centerMv.xy += position.xy * s;
    gl_Position = projectionMatrix * centerMv;
  }
`;

const BUOY_HALO_FRAGMENT = /* glsl */ `
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float d = length(vUv - 0.5) * 2.0;
    if (d > 1.0) discard;
    float core = exp(-d * d * 7.0);
    float glow = pow(1.0 - d, 2.6) * 0.52;
    float a = (core + glow) * vAlpha * uOpacity;
    gl_FragColor = vec4(mix(vColor, vec3(1.0), core * 0.5), a);
  }
`;

const RIBBON_VERTEX = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vec3 pos = position;
    // Gentle swell undulation locked to the primary Caspian wave direction (0.92, 0.39)
    float phase1 = 0.78 * (0.92 * pos.x + 0.39 * pos.z) + 1.12 * uTime;
    float phase2 = 1.15 * (-0.42 * pos.x + 0.91 * pos.z) + 1.42 * uTime;
    pos.y += 0.068 * sin(phase1) + 0.044 * sin(phase2);

    vec4 world = modelMatrix * vec4(pos, 1.0);
    vWorldPos = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const RIBBON_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uSpeed;
  uniform float uPhaseOffset;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uFogColor;
  uniform float uFogDensity;

  varying vec2 vUv;
  varying vec3 vWorldPos;

  ${GLSL_FOG}

  void main() {
    // Smooth fade at far aft and far forward horizon endpoints
    float ends = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.84, vUv.x);

    // Two staggered directional light pulses racing forward along the route (+X)
    float p1 = fract(vUv.x * 1.85 - uTime * uSpeed + uPhaseOffset);
    float p2 = fract(vUv.x * 1.85 - uTime * uSpeed + uPhaseOffset + 0.5);
    float head1 = exp(-pow((p1 - 0.85) / 0.075, 2.0));
    float tail1 = smoothstep(0.35, 0.85, p1) * smoothstep(0.95, 0.85, p1) * 0.55;
    float head2 = exp(-pow((p2 - 0.85) / 0.065, 2.0)) * 0.72;
    float pulse = clamp(head1 + tail1 + head2, 0.0, 1.4);

    // Subtle glowing ribbon core across tube circumference
    float baseTrack = 0.16 + 0.06 * sin(vUv.x * 18.0 - uTime * 1.6);
    float intensity = (baseTrack + pulse * 0.95) * ends;

    vec3 baseCol = mix(uColorA, uColorB, smoothstep(0.15, 0.85, vUv.x));
    vec3 col = mix(baseCol, vec3(0.94, 0.98, 1.0), clamp(head1 * 0.65, 0.0, 0.75));

    float camDist = length(cameraPosition - vWorldPos);
    float fogFactor = corridorFog(camDist, uFogDensity * 0.85);
    col = mix(uFogColor, col, fogFactor);

    gl_FragColor = vec4(col, clamp(intensity, 0.0, 1.0) * 0.62 * uOpacity * fogFactor);
  }
`;

const LIGHTHOUSE_BEAM_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewDir;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalV = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const LIGHTHOUSE_BEAM_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewDir;

  void main() {
    // vUv.y = 1 at the lighthouse apex, 0 at the far wide base of the cone
    float axial = smoothstep(0.0, 0.55, vUv.y) * smoothstep(1.0, 0.9, vUv.y);
    // Soft volumetric falloff toward silhouette edges so no hard cone rim is ever visible
    float edgeSoft = pow(abs(dot(normalize(vNormalV), normalize(vViewDir))), 1.7);
    float alpha = axial * edgeSoft * 0.34 * uOpacity;
    if (alpha < 0.003) discard;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

/* -------------------------------------------------------------------------- */
/*  Component                                                                 */
/* -------------------------------------------------------------------------- */

export function SeaAct({ progressRef, isMobile, reducedMotion }: CorridorActProps) {
  const rootRef = useRef<THREE.Group>(null);
  const floatRef = useRef<THREE.InstancedMesh>(null);
  const tripodRef = useRef<THREE.InstancedMesh>(null);
  const bandRef = useRef<THREE.InstancedMesh>(null);
  const lampRef = useRef<THREE.InstancedMesh>(null);
  const haloRef = useRef<THREE.InstancedMesh>(null);
  const rippleRef = useRef<THREE.InstancedMesh>(null);
  const lighthouseBeamRef = useRef<THREE.Group>(null);

  // Single authoritative wave clock shared with ContainerShip so ocean, ship & buoys never drift
  const waveTimeRef = useRef(CASPIAN_STATIC_TIME);
  const opacity = useActPresence(ACT_INDEX, progressRef, rootRef);

  const buoys = useMemo(() => createBuoys(isMobile), [isMobile]);
  const n = buoys.length;
  const rippleCount = n * 2;

  const assets = useMemo(() => {
    /* --- Buoy geometries & materials --- */
    const floatGeo = createBuoyFloatGeometry();
    const tripodGeo = createBuoyTripodGeometry();
    const bandGeo = new THREE.TorusGeometry(0.128, 0.017, 8, 28);
    const lampGeo = new THREE.SphereGeometry(0.032, 10, 8);
    const haloGeo = new THREE.PlaneGeometry(0.42, 0.42);
    const haloAlphaAttr = new THREE.InstancedBufferAttribute(new Float32Array(n).fill(0.8), 1);
    haloGeo.setAttribute('aAlpha', haloAlphaAttr);

    const rippleGeo = new THREE.PlaneGeometry(0.95, 0.95);
    const rippleAlphaAttr = new THREE.InstancedBufferAttribute(new Float32Array(rippleCount).fill(0.25), 1);
    rippleGeo.setAttribute('aAlpha', rippleAlphaAttr);

    const floatMat = new THREE.MeshStandardMaterial({
      color: '#0D1E46',
      metalness: 0.58,
      roughness: 0.38,
    });
    const tripodMat = new THREE.MeshStandardMaterial({
      color: '#95ACC9',
      metalness: 0.72,
      roughness: 0.32,
    });
    const bandMat = new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true });
    const lampMat = new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true });

    const haloMat = new THREE.ShaderMaterial({
      vertexShader: BUOY_HALO_VERTEX,
      fragmentShader: BUOY_HALO_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uOpacity: { value: 1 } },
    });

    const rippleMat = new THREE.ShaderMaterial({
      vertexShader: RIPPLE_VERTEX,
      fragmentShader: RIPPLE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { uOpacity: { value: 1 } },
    });

    /* --- Glowing Maritime Corridor Ribbons (Türkmenbaşy → Baku → World) --- */
    const portCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-10.5, 0.1, -2.25),
      new THREE.Vector3(-5.0, 0.1, -1.98),
      new THREE.Vector3(0.0, 0.1, -1.92),
      new THREE.Vector3(5.2, 0.1, -2.02),
      new THREE.Vector3(10.8, 0.1, -2.32),
    ]);
    const stbdCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-10.5, 0.1, 2.25),
      new THREE.Vector3(-5.0, 0.1, 1.98),
      new THREE.Vector3(0.0, 0.1, 1.92),
      new THREE.Vector3(5.2, 0.1, 2.02),
      new THREE.Vector3(10.8, 0.1, 2.32),
    ]);
    const leadCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(3.6, 0.09, 0.0),
      new THREE.Vector3(5.8, 0.1, -0.05),
      new THREE.Vector3(8.5, 0.11, -0.22),
      new THREE.Vector3(11.4, 0.12, -0.52),
    ]);

    const tubeSegs = isMobile ? 48 : 88;
    const portRibbonGeo = new THREE.TubeGeometry(portCurve, tubeSegs, 0.02, 6, false);
    const stbdRibbonGeo = new THREE.TubeGeometry(stbdCurve, tubeSegs, 0.02, 6, false);
    const leadRibbonGeo = new THREE.TubeGeometry(leadCurve, isMobile ? 32 : 56, 0.015, 6, false);

    const makeRibbonMat = (colorA: string, colorB: string, speed: number, phaseOffset: number) =>
      new THREE.ShaderMaterial({
        vertexShader: RIBBON_VERTEX,
        fragmentShader: RIBBON_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: CASPIAN_STATIC_TIME },
          uOpacity: { value: 1 },
          uSpeed: { value: speed },
          uPhaseOffset: { value: phaseOffset },
          uColorA: { value: new THREE.Color(colorA) },
          uColorB: { value: new THREE.Color(colorB) },
          uFogColor: { value: new THREE.Color(CORRIDOR_BG) },
          uFogDensity: { value: CORRIDOR_FOG_DENSITY },
        },
      });

    const portRibbonMat = makeRibbonMat('#FF6340', '#FF8E6B', 0.24, 0.0);
    const stbdRibbonMat = makeRibbonMat('#6BA3FF', '#7DD3FC', 0.24, 0.28);
    const leadRibbonMat = makeRibbonMat('#7DD3FC', '#FF6340', 0.36, 0.55);

    /* --- Distant Horizon Breakwater & Lighthouse Silhouette --- */
    const lighthouseTowerGeo = new THREE.CylinderGeometry(0.075, 0.155, 1.38, 14);
    const lighthouseGalleryGeo = new THREE.CylinderGeometry(0.115, 0.105, 0.06, 14);
    const lighthouseCupolaGeo = new THREE.ConeGeometry(0.095, 0.14, 14);
    const lighthouseLanternGeo = new THREE.CylinderGeometry(0.068, 0.068, 0.14, 12);
    const jettyGeo = new THREE.BoxGeometry(1, 1, 1);

    // Tapered open-ended cone rotated horizontally (+X) with apex at origin
    const beamConeGeo = new THREE.ConeGeometry(0.82, 6.2, 24, 1, true);
    beamConeGeo.translate(0, -3.1, 0);
    beamConeGeo.rotateZ(Math.PI / 2);

    const silhouetteMat = new THREE.MeshStandardMaterial({
      color: '#081430',
      roughness: 0.85,
      metalness: 0.2,
      transparent: true,
      opacity: 0.92,
    });
    const lighthouseBodyMat = new THREE.MeshStandardMaterial({
      color: '#1A2F5C',
      roughness: 0.65,
      metalness: 0.25,
      transparent: true,
      opacity: 0.92,
    });
    const lanternCoreMat = new THREE.MeshBasicMaterial({
      color: '#FFE4BA',
      toneMapped: false,
      transparent: true,
    });
    const harborDotMat = new THREE.MeshBasicMaterial({
      color: '#FF7D59',
      toneMapped: false,
      transparent: true,
    });
    const harborCyanDotMat = new THREE.MeshBasicMaterial({
      color: '#7DD3FC',
      toneMapped: false,
      transparent: true,
    });
    const beamMat = new THREE.ShaderMaterial({
      vertexShader: LIGHTHOUSE_BEAM_VERTEX,
      fragmentShader: LIGHTHOUSE_BEAM_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color('#CBE8FF') },
        uOpacity: { value: 1 },
      },
    });

    return {
      geometries: {
        floatGeo,
        tripodGeo,
        bandGeo,
        lampGeo,
        haloGeo,
        rippleGeo,
        portRibbonGeo,
        stbdRibbonGeo,
        leadRibbonGeo,
        lighthouseTowerGeo,
        lighthouseGalleryGeo,
        lighthouseCupolaGeo,
        lighthouseLanternGeo,
        jettyGeo,
        beamConeGeo,
      },
      materials: {
        floatMat,
        tripodMat,
        bandMat,
        lampMat,
        haloMat,
        rippleMat,
        portRibbonMat,
        stbdRibbonMat,
        leadRibbonMat,
        silhouetteMat,
        lighthouseBodyMat,
        lanternCoreMat,
        harborDotMat,
        harborCyanDotMat,
        beamMat,
      },
      attrs: {
        haloAlphaAttr,
        rippleAlphaAttr,
      },
    };
  }, [isMobile, n, rippleCount]);

  useEffect(
    () => () => {
      Object.values(assets.geometries).forEach((g) => g.dispose());
      Object.values(assets.materials).forEach((m) => m.dispose());
    },
    [assets],
  );

  useLayoutEffect(() => {
    [bandRef.current, lampRef.current, haloRef.current].forEach((mesh) => {
      if (!mesh) return;
      buoys.forEach((b, i) => mesh.setColorAt(i, b.color));
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    });

    const ripple = rippleRef.current;
    if (ripple) {
      buoys.forEach((b, i) => {
        ripple.setColorAt(i * 2, b.color);
        ripple.setColorAt(i * 2 + 1, b.color);
      });
      if (ripple.instanceColor) ripple.instanceColor.needsUpdate = true;
    }
  }, [buoys]);

  // Pre-allocated scratch math objects (zero allocations per frame)
  const scratch = useMemo(
    () => ({
      m: new THREE.Matrix4(),
      qTilt: new THREE.Quaternion(),
      qYaw: new THREE.Quaternion(),
      qFlat: new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)),
      qRip: new THREE.Quaternion(),
      p: new THREE.Vector3(),
      s: new THREE.Vector3(1, 1, 1),
      vNormal: new THREE.Vector3(0, 1, 0),
      vOffset: new THREE.Vector3(),
      waveSample: { y: 0, nx: 0, ny: 1, nz: 0 } as CaspianWaveSample,
    }),
    [],
  );

  useFrame((_, delta) => {
    const root = rootRef.current;
    if (!root || !root.visible) return;

    if (!reducedMotion) {
      waveTimeRef.current += Math.min(delta, 0.1);
    }
    const t = waveTimeRef.current;
    const o = opacity.current;

    const floatMesh = floatRef.current;
    const tripodMesh = tripodRef.current;
    const bandMesh = bandRef.current;
    const lampMesh = lampRef.current;
    const haloMesh = haloRef.current;
    const rippleMesh = rippleRef.current;
    if (!floatMesh || !tripodMesh || !bandMesh || !lampMesh || !haloMesh || !rippleMesh) return;

    const { m, qTilt, qYaw, qFlat, qRip, p, s, vNormal, vOffset, waveSample } = scratch;
    const haloAlphaArr = assets.attrs.haloAlphaAttr.array as Float32Array;
    const rippleAlphaArr = assets.attrs.rippleAlphaAttr.array as Float32Array;

    for (let i = 0; i < buoys.length; i += 1) {
      const b = buoys[i];

      // Sample exact 5-wave Gerstner sea height & analytical normal at buoy location
      sampleCaspianWave(b.x, b.z, t, waveSample);
      const waveY = reducedMotion ? waveSample.y * 0.65 : waveSample.y;

      // Damped surface normal tilt for realistic buoyant inertia
      const tiltGain = reducedMotion ? 0.25 : 0.72;
      vNormal.set(waveSample.nx * tiltGain, Math.max(0.5, waveSample.ny), waveSample.nz * tiltGain).normalize();
      qTilt.setFromUnitVectors(UP, vNormal);
      qYaw.setFromAxisAngle(UP, b.yaw);
      qTilt.multiply(qYaw);

      // Float hull & tripod tower share buoy origin at water surface
      p.set(b.x, waveY, b.z);
      s.set(1, 1, 1);
      m.compose(p, qTilt, s);
      floatMesh.setMatrixAt(i, m);
      tripodMesh.setMatrixAt(i, m);

      // Luminous ID ring collar rotated flat around buoy hull
      vOffset.set(0, 0.072, 0).applyQuaternion(qTilt);
      p.set(b.x + vOffset.x, waveY + vOffset.y, b.z + vOffset.z);
      qRip.copy(qTilt).multiply(qFlat);
      m.compose(p, qRip, s);
      bandMesh.setMatrixAt(i, m);

      // Staggered maritime beacon flash rhythm (crisp luminous pulse + gentle afterglow)
      const flashPhase = (t * 0.55 + b.seed * 0.37) % 1;
      const flashPulse = reducedMotion
        ? 0.85
        : 0.3 + 0.7 * (Math.exp(-Math.pow((flashPhase - 0.14) / 0.055, 2)) + 0.65 * Math.exp(-Math.pow((flashPhase - 0.3) / 0.06, 2)));

      // Top lantern perched atop the tripod gallery
      vOffset.set(0, 0.485, 0).applyQuaternion(qTilt);
      p.set(b.x + vOffset.x, waveY + vOffset.y, b.z + vOffset.z);
      s.setScalar(0.75 + 0.45 * flashPulse);
      m.compose(p, qTilt, s);
      lampMesh.setMatrixAt(i, m);

      // Billboard halo centered on lantern
      s.setScalar(0.85 + 0.9 * flashPulse);
      m.compose(p, qTilt, s);
      haloMesh.setMatrixAt(i, m);
      haloAlphaArr[i] = 0.25 + 0.75 * flashPulse;

      // Two staggered concentric water ripples riding the local wave surface
      for (let k = 0; k < 2; k += 1) {
        const idx = i * 2 + k;
        const rPhase = reducedMotion ? 0.32 + k * 0.38 : (t * 0.38 + b.seed * 0.29 + k * 0.5) % 1;
        const scale = 0.34 + rPhase * 1.42;
        p.set(b.x, waveY + 0.022, b.z);
        s.set(scale, scale, 1);
        m.compose(p, qRip, s);
        rippleMesh.setMatrixAt(idx, m);
        // Smooth rise & natural dissipation as ripple expands outward
        rippleAlphaArr[idx] = Math.sin(rPhase * Math.PI) * (1 - rPhase * 0.42) * 0.52;
      }
    }

    floatMesh.instanceMatrix.needsUpdate = true;
    tripodMesh.instanceMatrix.needsUpdate = true;
    bandMesh.instanceMatrix.needsUpdate = true;
    lampMesh.instanceMatrix.needsUpdate = true;
    haloMesh.instanceMatrix.needsUpdate = true;
    rippleMesh.instanceMatrix.needsUpdate = true;
    assets.attrs.haloAlphaAttr.needsUpdate = true;
    assets.attrs.rippleAlphaAttr.needsUpdate = true;

    // Sync opacity & clock across ribbons, buoy glows & distant lighthouse
    const mat = assets.materials;
    mat.bandMat.opacity = o;
    mat.lampMat.opacity = o;
    mat.haloMat.uniforms.uOpacity.value = o;
    mat.rippleMat.uniforms.uOpacity.value = o;

    mat.portRibbonMat.uniforms.uTime.value = t;
    mat.portRibbonMat.uniforms.uOpacity.value = o;
    mat.stbdRibbonMat.uniforms.uTime.value = t;
    mat.stbdRibbonMat.uniforms.uOpacity.value = o;
    mat.leadRibbonMat.uniforms.uTime.value = t;
    mat.leadRibbonMat.uniforms.uOpacity.value = o;

    mat.silhouetteMat.opacity = 0.9 * o;
    mat.lighthouseBodyMat.opacity = 0.9 * o;
    mat.lanternCoreMat.opacity = o;
    mat.harborDotMat.opacity = 0.85 * o;
    mat.harborCyanDotMat.opacity = 0.85 * o;
    mat.beamMat.uniforms.uOpacity.value = o;

    if (lighthouseBeamRef.current) {
      lighthouseBeamRef.current.rotation.y = reducedMotion ? 0.58 : t * 0.38 + 0.58;
    }
  });

  const { geometries: g, materials: mat } = assets;
  const [ox, oy, oz] = CORRIDOR_ACTS[ACT_INDEX].worldOrigin;

  return (
    <group ref={rootRef} position={[ox, oy, oz]}>
      {/* Hero ContainerShip + Caspian Sea + Kelvin Wake (locked to shared waveTimeRef) */}
      <ContainerShip isMobile={isMobile} reducedMotion={reducedMotion} waveTimeRef={waveTimeRef} />

      {/* Wave-synchronized Caspian Navigation Buoys (Port #FF6340 / Starboard #6BA3FF) */}
      <group key={n}>
        <instancedMesh ref={floatRef} args={[g.floatGeo, mat.floatMat, n]} frustumCulled={false} />
        <instancedMesh ref={tripodRef} args={[g.tripodGeo, mat.tripodMat, n]} frustumCulled={false} />
        <instancedMesh ref={bandRef} args={[g.bandGeo, mat.bandMat, n]} frustumCulled={false} />
        <instancedMesh ref={lampRef} args={[g.lampGeo, mat.lampMat, n]} frustumCulled={false} />
        <instancedMesh ref={haloRef} args={[g.haloGeo, mat.haloMat, n]} frustumCulled={false} renderOrder={2} />
        <instancedMesh
          ref={rippleRef}
          args={[g.rippleGeo, mat.rippleMat, rippleCount]}
          frustumCulled={false}
          renderOrder={1}
        />
      </group>

      {/* Glowing Maritime Corridor Ribbons (Türkmenbaşy → Baku → World) */}
      <mesh geometry={g.portRibbonGeo} material={mat.portRibbonMat} renderOrder={1} />
      <mesh geometry={g.stbdRibbonGeo} material={mat.stbdRibbonMat} renderOrder={1} />
      <mesh geometry={g.leadRibbonGeo} material={mat.leadRibbonMat} renderOrder={1} />

      {/* Distant Atmospheric Breakwater Port & Lighthouse Silhouette on Left-Center Horizon */}
      <group position={[-1.35, -0.06, -9.8]}>
        {/* Low breakwater stone jetty & distant port terminal silos */}
        <mesh geometry={g.jettyGeo} material={mat.silhouetteMat} position={[0.45, 0.12, 0]} scale={[3.4, 0.24, 0.36]} />
        <mesh geometry={g.jettyGeo} material={mat.silhouetteMat} position={[1.45, 0.34, -0.15]} scale={[0.55, 0.34, 0.28]} />
        <mesh geometry={g.jettyGeo} material={mat.silhouetteMat} position={[1.95, 0.44, -0.2]} scale={[0.28, 0.56, 0.22]} />

        {/* Subtle distant harbor marker lights along jetty */}
        <mesh geometry={g.lampGeo} material={mat.harborDotMat} position={[1.1, 0.32, 0.12]} scale={[0.85, 0.85, 0.85]} />
        <mesh geometry={g.lampGeo} material={mat.harborCyanDotMat} position={[1.75, 0.54, 0.02]} scale={[0.85, 0.85, 0.85]} />
        <mesh geometry={g.lampGeo} material={mat.harborDotMat} position={[-1.12, 0.28, 0.1]} scale={[0.85, 0.85, 0.85]} />

        {/* Slender coastal lighthouse tower */}
        <group position={[-0.78, 0.22, 0]}>
          <mesh geometry={g.lighthouseTowerGeo} material={mat.lighthouseBodyMat} position={[0, 0.69, 0]} />
          <mesh geometry={g.lighthouseGalleryGeo} material={mat.silhouetteMat} position={[0, 1.38, 0]} />
          <mesh geometry={g.lighthouseLanternGeo} material={mat.lanternCoreMat} position={[0, 1.48, 0]} />
          <mesh geometry={g.lighthouseCupolaGeo} material={mat.silhouetteMat} position={[0, 1.62, 0]} />

          {/* Slowly sweeping twin soft volumetric lighthouse beams */}
          <group ref={lighthouseBeamRef} position={[0, 1.48, 0]}>
            <mesh geometry={g.beamConeGeo} material={mat.beamMat} renderOrder={2} />
            <mesh geometry={g.beamConeGeo} material={mat.beamMat} rotation-y={Math.PI} renderOrder={2} />
          </group>
        </group>
      </group>
    </group>
  );
}

export default SeaAct;
