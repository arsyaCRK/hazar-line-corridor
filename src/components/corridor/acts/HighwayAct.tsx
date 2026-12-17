import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { FreightTruck } from '../../three/models/FreightTruck';
import { CORRIDOR_ACTS } from '../../../lib/corridorCamera';
import { useActPresence, type CorridorActProps } from '../corridorWorldShared';

/* ========================================================================== */
/*  Act 1 · HIGHWAY — FreightTruck + glowing road gantry arches with coral      */
/*  beacons streaming past along −X (matches the truck's road scroll speed).    */
/* ========================================================================== */

const ACT_INDEX = 1;
const ROAD_SPEED = 2.4; // must match FreightTruck ROAD_SPEED for a locked feel
const ARCH_SPACING = 2.6;
const ARCH_COUNT = 9;
const HALF_W = 2.25; // half road width (road plane spans ±3 in Z)
const ARCH_H = 2.05;
const MARKER_COUNT = 16;

export function HighwayAct({ progressRef, isMobile, reducedMotion }: CorridorActProps) {
  const rootRef = useRef<THREE.Group>(null);
  const postsRef = useRef<THREE.InstancedMesh>(null);
  const beamsRef = useRef<THREE.InstancedMesh>(null);
  const beaconsRef = useRef<THREE.InstancedMesh>(null);
  const stripsRef = useRef<THREE.InstancedMesh>(null);
  const markersRef = useRef<THREE.InstancedMesh>(null);
  const offsetRef = useRef(0);
  const timeRef = useRef(0);
  const opacity = useActPresence(ACT_INDEX, progressRef, rootRef);
  const archCount = isMobile ? 7 : ARCH_COUNT;

  const assets = useMemo(() => {
    const box = new THREE.BoxGeometry(1, 1, 1);
    const beacon = new THREE.SphereGeometry(1, 12, 10);
    const steel = new THREE.MeshStandardMaterial({ color: '#0E1F47', roughness: 0.35, metalness: 0.8 });
    const beam = new THREE.MeshStandardMaterial({
      color: '#172E64',
      emissive: '#1E3A7A',
      emissiveIntensity: 0.6,
      roughness: 0.4,
      metalness: 0.6,
    });
    const beaconMat = new THREE.MeshBasicMaterial({ color: '#FF6340', toneMapped: false, transparent: true });
    const stripMat = new THREE.MeshBasicMaterial({ color: '#6BA3FF', toneMapped: false, transparent: true });
    const markerMat = new THREE.MeshBasicMaterial({ color: '#FF6340', toneMapped: false, transparent: true });
    return { box, beacon, steel, beam, beaconMat, stripMat, markerMat };
  }, []);

  useEffect(
    () => () => {
      assets.box.dispose();
      assets.beacon.dispose();
      assets.steel.dispose();
      assets.beam.dispose();
      assets.beaconMat.dispose();
      assets.stripMat.dispose();
      assets.markerMat.dispose();
    },
    [assets],
  );

  const scratch = useMemo(
    () => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3() }),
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
    const { m, q, p, s } = scratch;
    const SPAN = ARCH_SPACING * archCount;
    const posts = postsRef.current;
    const beams = beamsRef.current;
    const beacons = beaconsRef.current;
    const strips = stripsRef.current;
    if (!posts || !beams || !beacons || !strips) return;

    for (let i = 0; i < archCount; i++) {
      // arches stream toward −X, wrapping inside [−SPAN/2, SPAN/2]
      let x = i * ARCH_SPACING - offsetRef.current;
      x = ((x + SPAN / 2) % SPAN + SPAN) % SPAN - SPAN / 2;
      const edge = 1 - THREE.MathUtils.smoothstep(Math.abs(x), SPAN * 0.32, SPAN * 0.5);
      const k = Math.max(edge, 0.0001);

      for (let side = 0; side < 2; side++) {
        const z = side === 0 ? -HALF_W : HALF_W;
        p.set(x, (ARCH_H / 2) * k, z);
        s.set(0.08, ARCH_H * k, 0.08);
        m.compose(p, q, s);
        posts.setMatrixAt(i * 2 + side, m);

        // vertical light strips on the inner face of each post
        p.set(x, (ARCH_H / 2) * k, z + (side === 0 ? 0.045 : -0.045));
        s.set(0.02, ARCH_H * 0.86 * k, 0.012);
        m.compose(p, q, s);
        strips.setMatrixAt(i * 2 + side, m);

        // blinking coral beacons on the beam ends
        const blink = reducedMotion ? 1 : 0.55 + 0.45 * Math.max(0, Math.sin(t * 3.2 - i * 0.9));
        p.set(x, ARCH_H * k + 0.09, z);
        s.setScalar(0.06 * blink * k);
        m.compose(p, q, s);
        beacons.setMatrixAt(i * 2 + side, m);
      }

      p.set(x, ARCH_H * k, 0);
      s.set(0.12, 0.12 * k, HALF_W * 2 + 0.12);
      m.compose(p, q, s);
      beams.setMatrixAt(i, m);
    }
    posts.instanceMatrix.needsUpdate = true;
    beams.instanceMatrix.needsUpdate = true;
    beacons.instanceMatrix.needsUpdate = true;
    strips.instanceMatrix.needsUpdate = true;

    // reflective road-edge markers flowing past
    const markers = markersRef.current;
    if (markers) {
      const mSpan = 1.6 * (MARKER_COUNT / 2);
      for (let i = 0; i < MARKER_COUNT; i++) {
        const side = i % 2;
        const idx = Math.floor(i / 2);
        let x = idx * 1.6 - ((offsetRef.current * 1.0) % mSpan);
        x = ((x + mSpan / 2) % mSpan + mSpan) % mSpan - mSpan / 2;
        x *= 1.75;
        p.set(x, 0.03, side === 0 ? -HALF_W - 0.25 : HALF_W + 0.25);
        s.set(0.22, 0.02, 0.04);
        m.compose(p, q, s);
        markers.setMatrixAt(i, m);
      }
      markers.instanceMatrix.needsUpdate = true;
    }

    assets.beaconMat.opacity = o;
    assets.stripMat.opacity = 0.85 * o;
    assets.markerMat.opacity = 0.9 * o;
  });

  const [ox, oy, oz] = CORRIDOR_ACTS[ACT_INDEX].worldOrigin;

  return (
    <group ref={rootRef} position={[ox, oy, oz]}>
      <FreightTruck reducedMotion={reducedMotion} />
      <group position-x={0.35}>
        <instancedMesh ref={postsRef} args={[assets.box, assets.steel, archCount * 2]} frustumCulled={false} />
        <instancedMesh ref={beamsRef} args={[assets.box, assets.beam, archCount]} frustumCulled={false} />
        <instancedMesh ref={stripsRef} args={[assets.box, assets.stripMat, archCount * 2]} frustumCulled={false} />
        <instancedMesh ref={beaconsRef} args={[assets.beacon, assets.beaconMat, archCount * 2]} frustumCulled={false} />
        <instancedMesh ref={markersRef} args={[assets.box, assets.markerMat, MARKER_COUNT]} frustumCulled={false} />
      </group>
    </group>
  );
}

export default HighwayAct;
