import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { IsoContainer } from '../../three/models/IsoContainer';
import { CORRIDOR_ACTS } from '../../../lib/corridorCamera';
import { useActPresence, type CorridorActProps } from '../corridorWorldShared';

/* ========================================================================== */
/*  Act 2 · TERMINAL (Berth B-04) — IsoContainer inside an animated RMG       */
/*  gantry crane with trussed bridge, glowing operator cab, animated hoist    */
/*  spreader + twist-lock LEDs, overhead volumetric port floodlights,         */
/*  volumetric 3D coral laser scan plane, and instanced yard container stacks */
/* ========================================================================== */

const ACT_INDEX = 2;

const LEG_X = 3.05;
const LEG_Z = 1.46;
const BASE_Y = -0.82;
const TOP_Y = 2.42;
const LEG_H = TOP_Y - BASE_Y;
const SPREADER_BASE_Y = 0.96;

const SCAN_W = 1.24; // Z span of rectangular laser scan gate
const SCAN_H = 1.32; // Y span of rectangular laser scan gate

/* -------------------------------------------------------------------------- */
/*  Shaders: volumetric laser scan plane, overhead floodlights, berth apron   */
/* -------------------------------------------------------------------------- */

const SCAN_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SCAN_PLANE_FRAGMENT = /* glsl */ `
  uniform vec3 uCoral;
  uniform vec3 uHot;
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vUv;

  void main() {
    vec2 p = abs(vUv - 0.5) * 2.0; // 0 at center -> 1 at outer border
    float edge = max(p.x, p.y);

    // Outer laser frame glow
    float border = smoothstep(0.86, 1.0, edge);
    // Inner container silhouette intersection highlight (approx container W=0.82 / 1.24, H=0.96 / 1.32)
    vec2 inner = abs(p - vec2(0.68, 0.74));
    float boxCut = max(
      (1.0 - smoothstep(0.0, 0.06, inner.x)) * step(p.y, 0.78),
      (1.0 - smoothstep(0.0, 0.06, inner.y)) * step(p.x, 0.72)
    );

    // Scrolling fine horizontal laser scanlines + subtle vertical telemetry ticks
    float scanLine = 0.5 + 0.5 * sin(vUv.y * 85.0 - uTime * 9.0);
    float fineGrid = step(0.92, fract(vUv.x * 16.0)) * 0.25 + step(0.92, fract(vUv.y * 16.0)) * 0.25;
    float sweepBand = exp(-pow(fract(vUv.y - uTime * 0.55) - 0.5, 2.0) * 42.0);

    float bodyAlpha = 0.045 + 0.055 * scanLine + 0.08 * sweepBand + fineGrid * 0.08;
    float alpha = (bodyAlpha + border * 0.55 + boxCut * 0.42) * uOpacity;
    vec3 col = mix(uCoral, uHot, clamp(border * 0.65 + boxCut * 0.7 + sweepBand * 0.4, 0.0, 1.0));
    gl_FragColor = vec4(col, alpha);
  }
`;

const PORT_FLOOD_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const PORT_FLOOD_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    float down = 1.0 - vUv.y;
    float axial = smoothstep(0.0, 0.09, down) * pow(clamp(vUv.y, 0.0, 1.0), 1.35);
    float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
    float softEdge = pow(clamp(ndotv, 0.0, 1.0), 1.55);
    float alpha = axial * softEdge * 0.16 * uOpacity;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

const APRON_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const APRON_FRAGMENT = /* glsl */ `
  uniform vec3 uLine;
  uniform vec3 uCoral;
  uniform vec3 uFlood;
  uniform float uOpacity;
  varying vec2 vUv;

  float rectOutline(vec2 p, vec2 halfExt, float thick) {
    vec2 d = abs(p) - halfExt;
    float dist = abs(max(d.x, d.y));
    float inside = step(d.x, thick) * step(d.y, thick);
    return (1.0 - smoothstep(0.0, thick, dist)) * inside;
  }

  void main() {
    vec2 p = (vUv - 0.5) * vec2(22.0, 16.0);
    vec2 g = abs(fract(p * 1.15) - 0.5) / fwidth(p * 1.15);
    float line = 1.0 - min(min(g.x, g.y), 1.0);
    float fade = 1.0 - smoothstep(3.2, 10.2, length(p * vec2(0.76, 1.0)));

    // Glowing coral crane rail channels under the RMG bogies
    float railGlow = 1.0 - smoothstep(0.02, 0.11, abs(abs(p.y) - ${LEG_Z.toFixed(2)}));
    float railCore = 1.0 - smoothstep(0.012, 0.032, abs(abs(p.y) - ${LEG_Z.toFixed(2)}));

    // Berth B-04 dashed safety bay outline around the hero container
    float dash = step(0.42, fract((p.x + p.y) * 2.4));
    float bayBox = rectOutline(p, vec2(2.65, 1.08), 0.032) * (0.45 + 0.55 * dash);

    // Subtle overhead port floodlight pool on the dark concrete apron
    float floodPool = exp(-dot(p * vec2(0.32, 0.62), p * vec2(0.32, 0.62))) * 0.24;

    vec3 col = mix(uLine, uCoral, clamp(railGlow * 0.85 + bayBox * 0.9, 0.0, 1.0));
    col += uFlood * floodPool;
    float a = (line * 0.45 + railGlow * 0.45 + railCore * 0.55 + bayBox * 0.65 + floodPool * 0.65) * fade * uOpacity;
    gl_FragColor = vec4(col, a);
  }
`;

/* -------------------------------------------------------------------------- */
/*  Background port yard container stacks (kept behind Z <= -4.4 for camera)  */
/* -------------------------------------------------------------------------- */

interface YardContainerSpec {
  x: number;
  y: number;
  z: number;
  rotY: number;
  color: string;
}

function buildYardContainerSpecs(): YardContainerSpec[] {
  const palette = ['#0C1B3D', '#0C1B3D', '#132754', '#132754', '#0F224B', '#1E3A7A', '#C84C31'];
  const specs: YardContainerSpec[] = [];
  const cL = 3.85;
  const cH = 0.92;
  const cW = 0.8;

  // Stack 1: Deep back-left terminal block (2 rows × 2 columns × 2–3 tiers)
  const addStack = (originX: number, originZ: number, cols: number, rows: number, maxTiers: number, rotY: number, seedOffset: number) => {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const tiers = ((r * 3 + c + seedOffset) % maxTiers) + 1;
        for (let t = 0; t < tiers; t++) {
          const lx = (c - (cols - 1) / 2) * (cL + 0.24);
          const lz = r * (cW + 0.22);
          const cos = Math.cos(rotY);
          const sin = Math.sin(rotY);
          const wx = originX + lx * cos - lz * sin;
          const wz = originZ + lx * sin + lz * cos;
          const wy = BASE_Y + cH / 2 + t * (cH + 0.018);
          const idx = (r * 7 + c * 5 + t * 3 + seedOffset) % palette.length;
          specs.push({ x: wx, y: wy, z: wz, rotY, color: palette[idx] });
        }
      }
    }
  };

  // Placed strictly in deep background (−Z <= -4.8 and far +X) so the Act 2 camera orbit is 100% unobstructed
  addStack(-5.4, -6.2, 2, 2, 3, 0.04, 1);
  addStack(1.2, -7.2, 2, 2, 3, -0.02, 4);
  addStack(7.4, -4.8, 1, 2, 2, -0.14, 2);

  return specs;
}

/* -------------------------------------------------------------------------- */
/*  TerminalPortalAct component                                               */
/* -------------------------------------------------------------------------- */

export function TerminalPortalAct({ progressRef, isMobile, reducedMotion }: CorridorActProps) {
  const rootRef = useRef<THREE.Group>(null);
  const scanRef = useRef<THREE.Group>(null);
  const floorLaserRef = useRef<THREE.Mesh>(null);
  const trolleyRef = useRef<THREE.Group>(null);
  const spreaderRef = useRef<THREE.Group>(null);
  const cableRefs = useRef<(THREE.Mesh | null)[]>([]);
  const beaconSpinRefs = useRef<(THREE.Group | null)[]>([]);
  const yardRef = useRef<THREE.InstancedMesh>(null);

  const timeRef = useRef(0);
  const opacity = useActPresence(ACT_INDEX, progressRef, rootRef);

  const yardSpecs = useMemo(() => buildYardContainerSpecs(), []);

  const assets = useMemo(() => {
    const box = new THREE.BoxGeometry(1, 1, 1);
    const cable = new THREE.CylinderGeometry(1, 1, 1, 8);
    const yardBox = new THREE.BoxGeometry(3.85, 0.92, 0.8);
    const scanPlane = new THREE.PlaneGeometry(SCAN_W, SCAN_H, 1, 1);
    const apron = new THREE.PlaneGeometry(22, 16, 1, 1);
    // Open volumetric floodlight cone suspended under portal girders
    const floodCone = new THREE.CylinderGeometry(0.12, 1.55, 3.05, 24, 1, true);
    const beaconDome = new THREE.SphereGeometry(0.065, 12, 10);

    const steel = new THREE.MeshStandardMaterial({ color: '#0D1E45', roughness: 0.36, metalness: 0.86 });
    const steelLight = new THREE.MeshStandardMaterial({ color: '#172E64', roughness: 0.3, metalness: 0.82 });
    const railSteel = new THREE.MeshStandardMaterial({ color: '#9FB3D9', roughness: 0.24, metalness: 0.92 });
    const cabWindow = new THREE.MeshStandardMaterial({
      color: '#B8D4FF',
      emissive: '#7BB8FF',
      emissiveIntensity: 1.5,
      roughness: 0.12,
      metalness: 0.4,
      toneMapped: false,
    });
    const coralBeam = new THREE.MeshStandardMaterial({
      color: '#FF6340',
      emissive: '#FF6340',
      emissiveIntensity: 1.45,
      roughness: 0.38,
      metalness: 0.22,
      transparent: true,
    });
    const blueStrip = new THREE.MeshBasicMaterial({ color: '#78B2FF', toneMapped: false, transparent: true });
    const coralLight = new THREE.MeshBasicMaterial({ color: '#FF6340', toneMapped: false, transparent: true });
    const twistLockMat = new THREE.MeshBasicMaterial({ color: '#FF6340', toneMapped: false, transparent: true });
    const beaconFlareMat = new THREE.MeshBasicMaterial({
      color: '#FF6340',
      toneMapped: false,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const cableMat = new THREE.MeshStandardMaterial({ color: '#A9BCE0', roughness: 0.28, metalness: 0.9 });
    const yardMat = new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.62, metalness: 0.45 });

    const scanPlaneMat = new THREE.ShaderMaterial({
      vertexShader: SCAN_VERTEX,
      fragmentShader: SCAN_PLANE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uCoral: { value: new THREE.Color('#FF6340') },
        uHot: { value: new THREE.Color('#FFD2C2') },
        uTime: { value: 0 },
        uOpacity: { value: 1 },
      },
    });

    const floodMat = new THREE.ShaderMaterial({
      vertexShader: PORT_FLOOD_VERTEX,
      fragmentShader: PORT_FLOOD_FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: new THREE.Color('#B8D4FF') },
        uOpacity: { value: 1 },
      },
    });

    const apronMat = new THREE.ShaderMaterial({
      vertexShader: APRON_VERTEX,
      fragmentShader: APRON_FRAGMENT,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uLine: { value: new THREE.Color('#1E3A7A') },
        uCoral: { value: new THREE.Color('#FF6340') },
        uFlood: { value: new THREE.Color('#B8D4FF') },
        uOpacity: { value: 1 },
      },
    });

    return {
      geometries: { box, cable, yardBox, scanPlane, apron, floodCone, beaconDome },
      materials: {
        steel,
        steelLight,
        railSteel,
        cabWindow,
        coralBeam,
        blueStrip,
        coralLight,
        twistLockMat,
        beaconFlareMat,
        cableMat,
        yardMat,
        scanPlaneMat,
        floodMat,
        apronMat,
      },
      colorCoral: new THREE.Color('#FF6340'),
      colorCyan: new THREE.Color('#38BDF8'),
    };
  }, []);

  // Populate instanced background yard container stacks once
  useEffect(() => {
    const mesh = yardRef.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    yardSpecs.forEach((sp, i) => {
      dummy.position.set(sp.x, sp.y, sp.z);
      dummy.rotation.set(0, sp.rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      col.set(sp.color);
      mesh.setColorAt(i, col);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [yardSpecs]);

  useEffect(
    () => () => {
      Object.values(assets.geometries).forEach((g) => g.dispose());
      Object.values(assets.materials).forEach((m) => m.dispose());
    },
    [assets],
  );

  useFrame((_, delta) => {
    const root = rootRef.current;
    if (!root || !root.visible) return;
    const dt = Math.min(delta, 0.1);
    if (!reducedMotion) timeRef.current += dt;
    const t = timeRef.current;
    const o = opacity.current;
    const m = assets.materials;

    // 1. Volumetric 3D coral laser scan plane sweeping smoothly along the 40ft container
    const scanX = reducedMotion ? 0.55 : Math.sin(t * 0.52) * 2.08;
    if (scanRef.current) {
      scanRef.current.position.x = scanX;
    }
    if (floorLaserRef.current) {
      floorLaserRef.current.position.x = scanX;
    }

    // 2. Smoothly animated trolley & hoist spreader with synchronized cable stretching
    const trolleyX = reducedMotion ? 0 : Math.sin(t * 0.26) * 0.18;
    const hoistPhase = reducedMotion ? 0 : Math.sin(t * 0.68); // -1 (low/locked) .. +1 (raised)
    const spreaderY = SPREADER_BASE_Y + hoistPhase * 0.14;
    if (trolleyRef.current) {
      trolleyRef.current.position.x = trolleyX;
    }
    if (spreaderRef.current) {
      spreaderRef.current.position.y = spreaderY;
    }
    const cableTopY = TOP_Y - 0.06;
    const cableBottomY = spreaderY + 0.05;
    const cableLen = Math.max(0.2, cableTopY - cableBottomY);
    const cableMidY = (cableTopY + cableBottomY) * 0.5;
    for (let i = 0; i < cableRefs.current.length; i++) {
      const c = cableRefs.current[i];
      if (c) {
        c.position.y = cableMidY;
        c.scale.y = cableLen;
      }
    }

    // Twist-lock indicators glow cyan when spreader lowers near container, coral when lifted
    const lockFactor = reducedMotion ? 0.5 : THREE.MathUtils.clamp((0.2 - hoistPhase) * 0.85, 0, 1);
    m.twistLockMat.color.copy(assets.colorCoral).lerp(assets.colorCyan, lockFactor);
    m.twistLockMat.opacity = (reducedMotion ? 0.95 : 0.72 + 0.28 * Math.sin(t * 5.0)) * o;

    // 3. Rotating top portal aviation beacons
    for (let i = 0; i < beaconSpinRefs.current.length; i++) {
      const b = beaconSpinRefs.current[i];
      if (b) {
        b.rotation.y = reducedMotion ? i * 1.1 : t * 2.6 + i * Math.PI * 0.5;
      }
    }

    // 4. Shader uniforms & presence opacity
    m.scanPlaneMat.uniforms.uTime.value = t;
    m.scanPlaneMat.uniforms.uOpacity.value = o;
    m.floodMat.uniforms.uOpacity.value = o;
    m.apronMat.uniforms.uOpacity.value = o;
    m.coralBeam.opacity = o;
    m.blueStrip.opacity = 0.9 * o;
    m.coralLight.opacity = (reducedMotion ? 0.95 : 0.62 + 0.38 * Math.sin(t * 2.8)) * o;
    m.beaconFlareMat.opacity = (reducedMotion ? 0.45 : 0.35 + 0.35 * Math.sin(t * 3.4)) * o;
  });

  const { geometries: g, materials: mat } = assets;
  const [ox, oy, oz] = CORRIDOR_ACTS[ACT_INDEX].worldOrigin;
  const legs: [number, number][] = [
    [-LEG_X, -LEG_Z],
    [-LEG_X, LEG_Z],
    [LEG_X, -LEG_Z],
    [LEG_X, LEG_Z],
  ];
  const trussXs = [-2.4, -1.8, -1.2, -0.6, 0, 0.6, 1.2, 1.8, 2.4];
  const cableOffsets: [number, number][] = [
    [-0.45, -0.34],
    [-0.45, 0.34],
    [0.45, -0.34],
    [0.45, 0.34],
  ];
  const twistCorners: [number, number][] = [
    [-1.98, -0.39],
    [-1.98, 0.39],
    [1.98, -0.39],
    [1.98, 0.39],
  ];

  return (
    <group ref={rootRef} position={[ox, oy, oz]}>
      {/* Hero 40ft High-Cube ISO Container */}
      <IsoContainer reducedMotion={reducedMotion} />

      {/* Illuminated berth apron grid & safety zone markings */}
      <mesh
        geometry={g.apron}
        material={mat.apronMat}
        rotation-x={-Math.PI / 2}
        position={[0, BASE_Y + 0.005, 0]}
        renderOrder={-2}
      />

      {/* Physical steel RMG crane rail tracks running along X at z = ±LEG_Z */}
      {[-LEG_Z, LEG_Z].map((z) => (
        <group key={`rail${z}`} position={[0, BASE_Y + 0.02, z]}>
          <mesh geometry={g.box} material={mat.railSteel} scale={[16, 0.04, 0.075]} />
          <mesh geometry={g.box} material={mat.coralLight} position={[0, -0.01, z < 0 ? 0.05 : -0.05]} scale={[14, 0.012, 0.015]} />
        </group>
      ))}

      {/* ==================== RMG GANTRY CRANE PORTAL ==================== */}
      {legs.map(([x, z]) => (
        <group key={`leg${x}${z}`} position={[x, 0, z]}>
          {/* Main vertical box-girder column */}
          <mesh geometry={g.box} material={mat.steel} position={[0, BASE_Y + LEG_H / 2, 0]} scale={[0.19, LEG_H, 0.19]} />
          {/* Inner cold-blue architectural light channel facing container */}
          <mesh
            geometry={g.box}
            material={mat.blueStrip}
            position={[x < 0 ? 0.102 : -0.102, BASE_Y + LEG_H / 2, 0]}
            scale={[0.014, LEG_H * 0.9, 0.042]}
          />
          {/* Rail bogie wheel truck + corner hazard bumper bars */}
          <mesh geometry={g.box} material={mat.steelLight} position={[0, BASE_Y + 0.12, 0]} scale={[0.78, 0.2, 0.3]} />
          <mesh geometry={g.box} material={mat.railSteel} position={[-0.24, BASE_Y + 0.05, 0]} scale={[0.14, 0.08, 0.24]} />
          <mesh geometry={g.box} material={mat.railSteel} position={[0.24, BASE_Y + 0.05, 0]} scale={[0.14, 0.08, 0.24]} />
          <mesh geometry={g.box} material={mat.coralLight} position={[0, BASE_Y + 0.23, 0]} scale={[0.82, 0.02, 0.02]} />
          <mesh geometry={g.box} material={mat.coralLight} position={[0, BASE_Y + 0.23, 0]} scale={[0.02, 0.02, 0.34]} />
        </group>
      ))}

      {/* Longitudinal double-chord trussed bridge girders (along X) with diagonal lattice braces */}
      {[-LEG_Z, LEG_Z].map((z) => (
        <group key={`gird${z}`}>
          {/* Lower & upper truss chords */}
          <mesh geometry={g.box} material={mat.steel} position={[0, TOP_Y - 0.06, z]} scale={[LEG_X * 2 + 0.7, 0.16, 0.22]} />
          <mesh geometry={g.box} material={mat.steelLight} position={[0, TOP_Y + 0.32, z]} scale={[LEG_X * 2 + 0.7, 0.12, 0.2]} />
          {/* Glowing coral clearance underside rail */}
          <mesh geometry={g.box} material={mat.coralBeam} position={[0, TOP_Y - 0.155, z]} scale={[LEG_X * 2 + 0.4, 0.032, 0.085]} />
          {/* Diagonal Warren-truss web struts along the bridge span */}
          {trussXs.map((tx, idx) => (
            <mesh
              key={`tr${tx}`}
              geometry={g.box}
              material={mat.steelLight}
              position={[tx, TOP_Y + 0.13, z]}
              rotation-z={idx % 2 === 0 ? 0.84 : -0.84}
              scale={[0.05, 0.56, 0.05]}
            />
          ))}
          {/* Heavy corner knee braces down to legs */}
          {[-1, 1].map((sx) => (
            <mesh
              key={`kb${sx}`}
              geometry={g.box}
              material={mat.steelLight}
              position={[sx * (LEG_X - 0.55), TOP_Y - 0.52, z]}
              rotation-z={sx * 0.88}
              scale={[0.085, 1.32, 0.085]}
            />
          ))}
        </group>
      ))}

      {/* End cross-portals (along Z) + horizontal tie beams + 4 overhead volumetric port floodlights */}
      {[-LEG_X, LEG_X].map((x, xi) => (
        <group key={`cross${x}`}>
          <mesh geometry={g.box} material={mat.steel} position={[x, TOP_Y + 0.08, 0]} scale={[0.24, 0.42, LEG_Z * 2 + 0.36]} />
          <mesh geometry={g.box} material={mat.coralBeam} position={[x, TOP_Y - 0.145, 0]} scale={[0.085, 0.032, LEG_Z * 2]} />
          <mesh geometry={g.box} material={mat.steelLight} position={[x, BASE_Y + 1.28, 0]} scale={[0.11, 0.11, LEG_Z * 2]} />

          {/* Overhead volumetric port floodlight fixtures & soft additive cones lighting the container */}
          {[-0.68, 0.68].map((fz) => (
            <group key={`fl${fz}`} position={[x * 0.62, TOP_Y - 0.16, fz]}>
              {/* Lamp head housing */}
              <mesh geometry={g.box} material={mat.steelLight} scale={[0.18, 0.08, 0.24]} />
              <mesh geometry={g.box} material={mat.cabWindow} position={[0, -0.045, 0]} scale={[0.14, 0.018, 0.2]} />
              {/* Downward volumetric floodlight cone angled slightly inward toward container */}
              {!isMobile && (
                <mesh
                  geometry={g.floodCone}
                  material={mat.floodMat}
                  position={[-Math.sign(x) * 0.28, -1.52, -Math.sign(fz) * 0.16]}
                  rotation-z={-Math.sign(x) * 0.18}
                  rotation-x={Math.sign(fz) * 0.1}
                  renderOrder={2}
                />
              )}
            </group>
          ))}

          {/* Top rotating coral warning beacon atop each portal end */}
          <group position={[x, TOP_Y + 0.48, xi === 0 ? -LEG_Z : LEG_Z]}>
            <mesh geometry={g.box} material={mat.steel} position={[0, -0.1, 0]} scale={[0.06, 0.18, 0.06]} />
            <mesh geometry={g.beaconDome} material={mat.coralLight} />
            <group
              ref={(el) => {
                beaconSpinRefs.current[xi] = el;
              }}
            >
              <mesh geometry={g.box} material={mat.beaconFlareMat} scale={[0.52, 0.03, 0.03]} renderOrder={4} />
              <mesh geometry={g.box} material={mat.beaconFlareMat} scale={[0.03, 0.03, 0.52]} renderOrder={4} />
            </group>
          </group>
        </group>
      ))}

      {/* ==================== ANIMATED TROLLEY, CAB & HOIST SPREADER ==================== */}
      <group ref={trolleyRef}>
        {/* Trolley machinery frame & hoist winch drums */}
        <mesh geometry={g.box} material={mat.steelLight} position={[0, TOP_Y + 0.12, 0]} scale={[1.15, 0.32, LEG_Z * 2 - 0.08]} />
        <mesh geometry={g.box} material={mat.coralLight} position={[0, TOP_Y + 0.3, 0]} scale={[1.18, 0.024, 0.07]} />

        {/* Suspended Crane Operator Cab under the bridge with glowing control-room windows */}
        <group position={[0.68, TOP_Y - 0.42, 0.96]}>
          {/* Structural hanger struts */}
          <mesh geometry={g.box} material={mat.steel} position={[0, 0.26, 0]} scale={[0.42, 0.24, 0.34]} />
          {/* Cabin shell */}
          <mesh geometry={g.box} material={mat.steelLight} scale={[0.62, 0.42, 0.46]} />
          {/* Glowing panoramic operator window (front + floor-view angled glass) */}
          <mesh geometry={g.box} material={mat.cabWindow} position={[-0.12, -0.02, -0.236]} scale={[0.38, 0.24, 0.012]} />
          <mesh geometry={g.box} material={mat.cabWindow} position={[0, -0.02, 0.236]} scale={[0.48, 0.24, 0.012]} />
          <mesh geometry={g.box} material={mat.cabWindow} position={[-0.316, -0.04, 0]} scale={[0.012, 0.24, 0.34]} />
          {/* Coral trim stripe */}
          <mesh geometry={g.box} material={mat.coralLight} position={[0, 0.18, 0]} scale={[0.65, 0.022, 0.49]} />
        </group>

        {/* 4 dynamically stretching steel hoist cables */}
        {cableOffsets.map(([cx, cz], idx) => (
          <mesh
            key={`cb${cx}${cz}`}
            ref={(el) => {
              cableRefs.current[idx] = el;
            }}
            geometry={g.cable}
            material={mat.cableMat}
            position={[cx, (TOP_Y + SPREADER_BASE_Y) / 2, cz]}
            scale={[0.013, TOP_Y - SPREADER_BASE_Y, 0.013]}
          />
        ))}

        {/* Animated telescoping container spreader with 4 coral↔cyan twist-lock indicators */}
        <group ref={spreaderRef} position={[0, SPREADER_BASE_Y, 0]}>
          {/* Central spreader beam + end flipper arms */}
          <mesh geometry={g.box} material={mat.steel} scale={[4.16, 0.085, 0.92]} />
          <mesh geometry={g.box} material={mat.steelLight} position={[0, 0.065, 0]} scale={[1.4, 0.07, 0.82]} />
          <mesh geometry={g.box} material={mat.coralBeam} position={[0, 0.052, 0]} scale={[4.02, 0.018, 0.06]} />

          {/* 4 corner twist-lock pods & glowing coral/cyan status indicators */}
          {twistCorners.map(([tx, tz]) => (
            <group key={`tl${tx}${tz}`} position={[tx, -0.035, tz]}>
              <mesh geometry={g.box} material={mat.steelLight} scale={[0.14, 0.075, 0.12]} />
              <mesh geometry={g.box} material={mat.twistLockMat} position={[0, -0.02, Math.sign(tz) * 0.062]} scale={[0.085, 0.035, 0.014]} />
              <mesh geometry={g.box} material={mat.twistLockMat} position={[Math.sign(tx) * 0.072, -0.02, 0]} scale={[0.014, 0.035, 0.075]} />
            </group>
          ))}
        </group>
      </group>

      {/* ==================== VOLUMETRIC 3D CORAL LASER SCAN PLANE ==================== */}
      <group ref={scanRef} position={[0.55, 0.02, 0]}>
        <group rotation-y={Math.PI / 2}>
          {/* Translucent additive volumetric laser slice */}
          <mesh geometry={g.scanPlane} material={mat.scanPlaneMat} renderOrder={4} />

          {/* Crisp glowing outer laser frame rails */}
          <mesh geometry={g.box} material={mat.coralLight} position={[0, SCAN_H / 2, 0]} scale={[SCAN_W + 0.02, 0.018, 0.018]} renderOrder={5} />
          <mesh geometry={g.box} material={mat.coralLight} position={[0, -SCAN_H / 2, 0]} scale={[SCAN_W + 0.02, 0.018, 0.018]} renderOrder={5} />
          <mesh geometry={g.box} material={mat.coralLight} position={[SCAN_W / 2, 0, 0]} scale={[0.018, SCAN_H + 0.02, 0.018]} renderOrder={5} />
          <mesh geometry={g.box} material={mat.coralLight} position={[-SCAN_W / 2, 0, 0]} scale={[0.018, SCAN_H + 0.02, 0.018]} renderOrder={5} />

          {/* 4 corner L-shaped dimensional laser caliper brackets */}
          {[-1, 1].flatMap((sx) =>
            [-1, 1].map((sy) => (
              <group key={`cbk${sx}${sy}`} position={[sx * (SCAN_W / 2 + 0.055), sy * (SCAN_H / 2 + 0.055), 0]}>
                <mesh geometry={g.box} material={mat.coralLight} position={[-sx * 0.075, 0, 0]} scale={[0.17, 0.022, 0.022]} renderOrder={5} />
                <mesh geometry={g.box} material={mat.coralLight} position={[0, -sy * 0.075, 0]} scale={[0.022, 0.17, 0.022]} renderOrder={5} />
              </group>
            )),
          )}
        </group>
      </group>

      {/* Projected laser scan line gliding along the apron floor beneath the scanner */}
      <mesh
        ref={floorLaserRef}
        geometry={g.box}
        material={mat.coralLight}
        position={[0.55, BASE_Y + 0.016, 0]}
        scale={[0.028, 0.008, LEG_Z * 1.75]}
        renderOrder={3}
      />

      {/* ==================== INSTANCED PORT YARD CONTAINER STACKS ==================== */}
      <instancedMesh ref={yardRef} args={[g.yardBox, mat.yardMat, yardSpecs.length]} frustumCulled={false} />
    </group>
  );
}

export default TerminalPortalAct;
