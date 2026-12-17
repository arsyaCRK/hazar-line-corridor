import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { ContainerShip } from '../../three/models/ContainerShip';
import { CORRIDOR_ACTS } from '../../../lib/corridorCamera';
import { useActPresence, type CorridorActProps } from '../corridorWorldShared';

/* ========================================================================== */
/*  Act 3 · SEA — ContainerShip on the procedural Caspian swell, framed by a    */
/*  channel of glowing navigation buoys (#FF6340 port / #6BA3FF starboard)      */
/*  that sets the perspective of the trans-Caspian lane.                        */
/* ========================================================================== */

const ACT_INDEX = 3;
const CORAL = new THREE.Color('#FF6340');
const BLUE = new THREE.Color('#6BA3FF');

interface Buoy {
  x: number;
  z: number;
  color: THREE.Color;
  seed: number;
}

function createBuoys(isMobile: boolean): Buoy[] {
  const list: Buoy[] = [];
  const xs = isMobile ? [-5.2, -2.2, 0.8, 3.8] : [-6.0, -3.6, -1.2, 1.2, 3.6, 6.0];
  xs.forEach((x, i) => {
    list.push({ x, z: -2.35 - (i % 2) * 0.25, color: CORAL, seed: i * 1.7 });
    list.push({ x: x + 1.2, z: 2.35 + (i % 2) * 0.25, color: BLUE, seed: i * 2.3 + 0.6 });
  });
  return list;
}

export function SeaAct({ progressRef, isMobile, reducedMotion }: CorridorActProps) {
  const rootRef = useRef<THREE.Group>(null);
  const bodyRef = useRef<THREE.InstancedMesh>(null);
  const ringRef = useRef<THREE.InstancedMesh>(null);
  const lampRef = useRef<THREE.InstancedMesh>(null);
  const haloRef = useRef<THREE.InstancedMesh>(null);
  const timeRef = useRef(0);
  const opacity = useActPresence(ACT_INDEX, progressRef, rootRef);

  const buoys = useMemo(() => createBuoys(isMobile), [isMobile]);

  const assets = useMemo(() => {
    const body = new THREE.CylinderGeometry(0.07, 0.11, 0.34, 12);
    const ring = new THREE.TorusGeometry(0.13, 0.018, 8, 32);
    const lamp = new THREE.SphereGeometry(0.035, 10, 8);
    const halo = new THREE.RingGeometry(0.16, 0.36, 40, 1);
    const bodyMat = new THREE.MeshStandardMaterial({ color: '#0E1F47', roughness: 0.4, metalness: 0.6 });
    const ringMat = new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true });
    const lampMat = new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true });
    const haloMat = new THREE.MeshBasicMaterial({
      toneMapped: false,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    return { geometries: { body, ring, lamp, halo }, materials: { bodyMat, ringMat, lampMat, haloMat } };
  }, []);

  useEffect(
    () => () => {
      Object.values(assets.geometries).forEach((g) => g.dispose());
      Object.values(assets.materials).forEach((m) => m.dispose());
    },
    [assets],
  );

  useLayoutEffect(() => {
    [ringRef.current, lampRef.current, haloRef.current].forEach((mesh) => {
      if (!mesh) return;
      buoys.forEach((b, i) => mesh.setColorAt(i, b.color));
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    });
  }, [buoys]);

  const scratch = useMemo(
    () => ({
      m: new THREE.Matrix4(),
      q: new THREE.Quaternion(),
      e: new THREE.Euler(),
      p: new THREE.Vector3(),
      s: new THREE.Vector3(1, 1, 1),
      flat: new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)),
    }),
    [],
  );

  useFrame((_, delta) => {
    const root = rootRef.current;
    if (!root || !root.visible) return;
    if (!reducedMotion) timeRef.current += Math.min(delta, 0.1);
    const t = timeRef.current;
    const o = opacity.current;
    const body = bodyRef.current;
    const ring = ringRef.current;
    const lamp = lampRef.current;
    const halo = haloRef.current;
    if (!body || !ring || !lamp || !halo) return;
    const { m, q, e, p, s, flat } = scratch;

    buoys.forEach((b, i) => {
      const bob = reducedMotion ? 0 : 0.035 * Math.sin(t * 1.3 + b.seed) + 0.015 * Math.sin(t * 2.1 + b.seed * 2);
      e.set(
        reducedMotion ? 0 : 0.08 * Math.sin(t * 1.1 + b.seed),
        0,
        reducedMotion ? 0 : 0.08 * Math.cos(t * 0.9 + b.seed),
      );
      q.setFromEuler(e);
      s.set(1, 1, 1);

      p.set(b.x, 0.12 + bob, b.z);
      m.compose(p, q, s);
      body.setMatrixAt(i, m);

      p.set(b.x, 0.04 + bob, b.z);
      m.compose(p, flat, s);
      ring.setMatrixAt(i, m);

      const blink = reducedMotion ? 1 : 0.5 + 0.5 * Math.max(0, Math.sin(t * 2.6 + b.seed * 3));
      p.set(b.x, 0.33 + bob, b.z);
      s.setScalar(0.6 + 0.6 * blink);
      m.compose(p, q, s);
      lamp.setMatrixAt(i, m);

      // expanding light halo on the water surface
      const phase = reducedMotion ? 0.4 : (t * 0.45 + b.seed * 0.37) % 1;
      p.set(b.x, 0.02, b.z);
      s.setScalar(0.7 + phase * 1.4);
      m.compose(p, flat, s);
      halo.setMatrixAt(i, m);
    });
    body.instanceMatrix.needsUpdate = true;
    ring.instanceMatrix.needsUpdate = true;
    lamp.instanceMatrix.needsUpdate = true;
    halo.instanceMatrix.needsUpdate = true;

    assets.materials.ringMat.opacity = o;
    assets.materials.lampMat.opacity = o;
    assets.materials.haloMat.opacity = 0.26 * o;
  });

  const { geometries: g, materials: mat } = assets;
  const [ox, oy, oz] = CORRIDOR_ACTS[ACT_INDEX].worldOrigin;
  const n = buoys.length;

  return (
    <group ref={rootRef} position={[ox, oy, oz]}>
      <ContainerShip isMobile={isMobile} reducedMotion={reducedMotion} />
      <group key={n}>
        <instancedMesh ref={bodyRef} args={[g.body, mat.bodyMat, n]} frustumCulled={false} />
        <instancedMesh ref={ringRef} args={[g.ring, mat.ringMat, n]} frustumCulled={false} />
        <instancedMesh ref={lampRef} args={[g.lamp, mat.lampMat, n]} frustumCulled={false} />
        <instancedMesh ref={haloRef} args={[g.halo, mat.haloMat, n]} frustumCulled={false} />
      </group>
    </group>
  );
}

export default SeaAct;
