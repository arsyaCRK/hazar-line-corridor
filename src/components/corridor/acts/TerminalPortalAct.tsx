import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { IsoContainer } from '../../three/models/IsoContainer';
import { CORRIDOR_ACTS } from '../../../lib/corridorCamera';
import { useActPresence, type CorridorActProps } from '../corridorWorldShared';

/* ========================================================================== */
/*  Act 2 · TERMINAL — IsoContainer inside a monumental procedural gantry crane */
/*  (#0E1F47 steel, coral clearance beams), a rotating coral laser scan ring    */
/*  sweeping the box, corner light brackets and a faded apron grid.             */
/* ========================================================================== */

const ACT_INDEX = 2;

const LEG_X = 2.95;
const LEG_Z = 1.4;
const BASE_Y = -0.82;
const TOP_Y = 2.35;
const LEG_H = TOP_Y - BASE_Y;
const SPREADER_Y = 0.8;
const SCAN_R = 0.8;

const SCAN_VERTEX = /* glsl */ `
  varying vec2 vPos;
  void main() {
    vPos = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SCAN_RING_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vPos;
  void main() {
    float ang = atan(vPos.y, vPos.x) / 6.28318 + 0.5;
    float dash = step(0.38, fract(ang * 36.0 + uTime * 0.6));
    float head = fract(ang - uTime * 0.35);
    float sweep = pow(head, 10.0);
    float a = (0.35 * dash + sweep * 1.4) * uOpacity;
    gl_FragColor = vec4(uColor * (1.0 + sweep), a);
  }
`;

const SCAN_SHEET_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vPos;
  void main() {
    float r = length(vPos) / ${SCAN_R.toFixed(3)};
    float a = (0.04 + 0.12 * smoothstep(0.55, 1.0, r)) * uOpacity;
    gl_FragColor = vec4(uColor, a);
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
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    vec2 p = (vUv - 0.5) * vec2(18.0, 12.0);
    vec2 g = abs(fract(p * 1.25) - 0.5) / fwidth(p * 1.25);
    float line = 1.0 - min(min(g.x, g.y), 1.0);
    float fade = 1.0 - smoothstep(2.5, 8.5, length(p * vec2(0.75, 1.0)));
    // coral rail lanes under the crane legs
    float lane = (1.0 - smoothstep(0.02, 0.06, abs(abs(p.y) - ${LEG_Z.toFixed(2)})));
    vec3 col = mix(uLine, uCoral, lane);
    float a = (line * 0.55 + lane * 0.7) * fade * uOpacity;
    gl_FragColor = vec4(col, a);
  }
`;

export function TerminalPortalAct({ progressRef, isMobile, reducedMotion }: CorridorActProps) {
  const rootRef = useRef<THREE.Group>(null);
  const scanRef = useRef<THREE.Group>(null);
  const trolleyRef = useRef<THREE.Group>(null);
  const timeRef = useRef(0);
  const opacity = useActPresence(ACT_INDEX, progressRef, rootRef);

  const assets = useMemo(() => {
    const box = new THREE.BoxGeometry(1, 1, 1);
    const cable = new THREE.CylinderGeometry(1, 1, 1, 6);
    const ring = new THREE.RingGeometry(SCAN_R - 0.02, SCAN_R + 0.02, 128, 1);
    const sheet = new THREE.CircleGeometry(SCAN_R, 64);
    const apron = new THREE.PlaneGeometry(18, 12, 1, 1);

    const steel = new THREE.MeshStandardMaterial({ color: '#0E1F47', roughness: 0.38, metalness: 0.85 });
    const steelLight = new THREE.MeshStandardMaterial({ color: '#172E64', roughness: 0.3, metalness: 0.8 });
    const coralBeam = new THREE.MeshStandardMaterial({
      color: '#FF6340',
      emissive: '#FF6340',
      emissiveIntensity: 1.4,
      roughness: 0.4,
      metalness: 0.2,
      transparent: true,
    });
    const blueStrip = new THREE.MeshBasicMaterial({ color: '#6BA3FF', toneMapped: false, transparent: true });
    const coralLight = new THREE.MeshBasicMaterial({ color: '#FF6340', toneMapped: false, transparent: true });
    const cableMat = new THREE.MeshStandardMaterial({ color: '#9FB3D9', roughness: 0.3, metalness: 0.9 });

    const ringMat = new THREE.ShaderMaterial({
      vertexShader: SCAN_VERTEX,
      fragmentShader: SCAN_RING_FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: { uColor: { value: new THREE.Color('#FF6340') }, uTime: { value: 0 }, uOpacity: { value: 1 } },
    });
    const sheetMat = new THREE.ShaderMaterial({
      vertexShader: SCAN_VERTEX,
      fragmentShader: SCAN_SHEET_FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: { uColor: { value: new THREE.Color('#FF6340') }, uOpacity: { value: 1 } },
    });
    const apronMat = new THREE.ShaderMaterial({
      vertexShader: APRON_VERTEX,
      fragmentShader: APRON_FRAGMENT,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uLine: { value: new THREE.Color('#1E3A7A') },
        uCoral: { value: new THREE.Color('#FF6340') },
        uOpacity: { value: 1 },
      },
    });

    return {
      geometries: { box, cable, ring, sheet, apron },
      materials: { steel, steelLight, coralBeam, blueStrip, coralLight, cableMat, ringMat, sheetMat, apronMat },
    };
  }, []);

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

    if (scanRef.current) {
      // laser ring sweeps the full 40ft length and slowly rolls
      scanRef.current.position.x = reducedMotion ? 0.6 : Math.sin(t * 0.55) * 2.05;
      scanRef.current.rotation.x = t * 0.4;
    }
    if (trolleyRef.current && !reducedMotion) {
      trolleyRef.current.position.x = Math.sin(t * 0.25) * 0.06;
    }

    m.ringMat.uniforms.uTime.value = t;
    m.ringMat.uniforms.uOpacity.value = o;
    m.sheetMat.uniforms.uOpacity.value = o;
    m.apronMat.uniforms.uOpacity.value = o;
    m.coralBeam.opacity = o;
    m.blueStrip.opacity = 0.9 * o;
    m.coralLight.opacity = (reducedMotion ? 1 : 0.6 + 0.4 * Math.sin(t * 2.4)) * o;
  });

  const { geometries: g, materials: mat } = assets;
  const [ox, oy, oz] = CORRIDOR_ACTS[ACT_INDEX].worldOrigin;
  const legs: [number, number][] = [
    [-LEG_X, -LEG_Z],
    [-LEG_X, LEG_Z],
    [LEG_X, -LEG_Z],
    [LEG_X, LEG_Z],
  ];

  return (
    <group ref={rootRef} position={[ox, oy, oz]}>
      <IsoContainer reducedMotion={reducedMotion} />

      {/* Apron grid with coral crane rail lanes */}
      <mesh
        geometry={g.apron}
        material={mat.apronMat}
        rotation-x={-Math.PI / 2}
        position={[0, BASE_Y + 0.005, 0]}
        renderOrder={-1}
      />

      {/* ---------------- Gantry crane frame ---------------- */}
      {legs.map(([x, z]) => (
        <group key={`leg${x}${z}`} position={[x, 0, z]}>
          <mesh geometry={g.box} material={mat.steel} position={[0, BASE_Y + LEG_H / 2, 0]} scale={[0.16, LEG_H, 0.16]} />
          {/* inner light strip facing the container */}
          <mesh
            geometry={g.box}
            material={mat.blueStrip}
            position={[x < 0 ? 0.085 : -0.085, BASE_Y + LEG_H / 2, 0]}
            scale={[0.012, LEG_H * 0.9, 0.04]}
          />
          {/* bogie / wheel truck */}
          <mesh geometry={g.box} material={mat.steelLight} position={[0, BASE_Y + 0.09, 0]} scale={[0.62, 0.18, 0.26]} />
          {/* corner light bracket */}
          <mesh geometry={g.box} material={mat.coralLight} position={[0, BASE_Y + 0.2, 0]} scale={[0.66, 0.02, 0.02]} />
          <mesh geometry={g.box} material={mat.coralLight} position={[0, BASE_Y + 0.2, 0]} scale={[0.02, 0.02, 0.3]} />
          {/* aviation beacon on top */}
          <mesh geometry={g.box} material={mat.coralLight} position={[0, TOP_Y + 0.2, 0]} scale={[0.07, 0.07, 0.07]} />
        </group>
      ))}

      {/* longitudinal top girders (along X) + coral clearance beams beneath */}
      {[-LEG_Z, LEG_Z].map((z) => (
        <group key={`gird${z}`}>
          <mesh geometry={g.box} material={mat.steel} position={[0, TOP_Y, z]} scale={[LEG_X * 2 + 0.5, 0.24, 0.2]} />
          <mesh
            geometry={g.box}
            material={mat.coralBeam}
            position={[0, TOP_Y - 0.135, z]}
            scale={[LEG_X * 2 + 0.3, 0.03, 0.08]}
          />
          {/* diagonal bracing */}
          {[-1, 1].map((sx) => (
            <mesh
              key={sx}
              geometry={g.box}
              material={mat.steelLight}
              position={[sx * (LEG_X - 0.55), TOP_Y - 0.45, z]}
              rotation-z={sx * 0.9}
              scale={[0.07, 1.25, 0.07]}
            />
          ))}
        </group>
      ))}

      {/* cross beams (along Z) */}
      {[-LEG_X, LEG_X].map((x) => (
        <group key={`cross${x}`}>
          <mesh geometry={g.box} material={mat.steel} position={[x, TOP_Y, 0]} scale={[0.22, 0.26, LEG_Z * 2 + 0.3]} />
          <mesh geometry={g.box} material={mat.coralBeam} position={[x, TOP_Y - 0.145, 0]} scale={[0.08, 0.03, LEG_Z * 2]} />
          <mesh geometry={g.box} material={mat.steelLight} position={[x, BASE_Y + 1.2, 0]} scale={[0.1, 0.1, LEG_Z * 2]} />
        </group>
      ))}

      {/* trolley + spreader + hoist cables */}
      <group ref={trolleyRef}>
        <mesh geometry={g.box} material={mat.steelLight} position={[0, TOP_Y + 0.02, 0]} scale={[0.9, 0.3, LEG_Z * 2 - 0.1]} />
        <mesh geometry={g.box} material={mat.coralLight} position={[0, TOP_Y + 0.19, 0]} scale={[0.92, 0.02, 0.06]} />
        {[-1.7, 1.7].map((x) =>
          [-0.32, 0.32].map((z) => (
            <mesh
              key={`c${x}${z}`}
              geometry={g.cable}
              material={mat.cableMat}
              position={[x * 0.25, (TOP_Y + SPREADER_Y) / 2, z]}
              scale={[0.012, TOP_Y - SPREADER_Y, 0.012]}
            />
          )),
        )}
        <mesh geometry={g.box} material={mat.steel} position={[0, SPREADER_Y, 0]} scale={[4.15, 0.07, 0.9]} />
        <mesh geometry={g.box} material={mat.coralBeam} position={[0, SPREADER_Y + 0.045, 0]} scale={[4.0, 0.015, 0.05]} />
      </group>

      {/* rotating laser scan ring (YZ plane) sweeping along the container */}
      <group ref={scanRef} position-y={0.1}>
        <group rotation-y={Math.PI / 2}>
          <mesh geometry={g.ring} material={mat.ringMat} />
          {!isMobile && <mesh geometry={g.sheet} material={mat.sheetMat} />}
        </group>
      </group>
    </group>
  );
}

export default TerminalPortalAct;
