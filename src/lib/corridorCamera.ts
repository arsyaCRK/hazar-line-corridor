import * as THREE from 'three';
import { CORRIDOR_ACTS } from '../data/corridorActs';
import type { ActVisibility, CameraSample } from '../types/corridor';

export { CORRIDOR_ACTS };

const VISIBILITY_BUFFER = 0.1;
const VISIBILITY_EPSILON = 1e-6;
const DESKTOP_FOV = 42;
const MOBILE_FOV = 50;
const MOBILE_LOOKAT_Y_OFFSET = -0.55;

// 21 evenly-spaced keyframes (t = 0.00, 0.05, ..., 1.00) so CatmullRomCurve3.getPoint(t)
// hits each act's cinematic framing smoothly while staying well below 1.5 units per 0.01 step.
const POSITION_KEYFRAMES: readonly [number, number, number][] = [
  // Act 0 (0.00..0.20): Orbit over Globe at [0, 0, 0]
  [0.0, 0.8, 6.8], // 0.00
  [0.7, 0.3, 6.1], // 0.05
  [0.9, -0.4, 5.4], // 0.10
  [0.6, -1.0, 4.7], // 0.15
  [0.3, -1.5, 4.3], // 0.20

  // Act 1 (0.20..0.42): Low flyby past FreightTruck at [0, -4, -18] (left -> right)
  [-1.2, -2.0, -0.3], // 0.25
  [-1.8, -2.3, -4.8], // 0.30
  [-0.5, -2.5, -10.0], // 0.35
  [2.5, -2.4, -15.9], // 0.40

  // Act 2 (0.42..0.64): ~150 deg orbit around IsoContainer at [0, -2, -38]
  [4.4, -2.0, -22.2], // 0.45
  [4.6, -1.3, -28.2], // 0.50
  [2.8, -0.8, -33.2], // 0.55
  [-2.4, -0.9, -35.0], // 0.60
  [-4.6, -1.8, -40.2], // 0.65

  // Act 3 (0.64..0.84): Water-level sweep around ContainerShip at [0, -5, -60]
  [-3.8, -2.9, -46.0], // 0.70
  [-2.4, -3.6, -51.8], // 0.75
  [1.4, -3.4, -55.8], // 0.80

  // Act 4 (0.84..1.00): Calm high panoramic angle over Command Grid at [0, -1, -80]
  [2.4, -1.0, -61.2], // 0.85
  [1.4, 1.4, -66.4], // 0.90
  [0.4, 3.0, -70.4], // 0.95
  [0.0, 3.6, -72.2], // 1.00
];

// Desktop lookAt targets include gentle horizontal offsets to frame each 3D model
// opposite its glass narrative card (left card -> negative lookAt.x; right card -> positive).
const LOOKAT_DESKTOP_KEYFRAMES: readonly [number, number, number][] = [
  // Act 0: card on left -> globe sits right
  [-1.1, 0.0, 0.0], // 0.00
  [-1.0, -0.1, 0.0], // 0.05
  [-0.9, -0.2, -0.2], // 0.10
  [-0.6, -0.6, -1.8], // 0.15
  [-0.1, -1.6, -7.5], // 0.20

  // Act 1: card on right -> truck + cab + headlight beams sit cleanly in left half
  [2.3, -3.3, -16.0], // 0.25
  [3.1, -3.5, -18.0], // 0.30
  [3.0, -3.5, -18.0], // 0.35
  [1.8, -3.2, -23.0], // 0.40

  // Act 2: card on left -> container sits right
  [-0.6, -2.4, -33.0], // 0.45
  [-1.1, -2.0, -37.8], // 0.50
  [-1.1, -1.9, -38.0], // 0.55
  [-0.9, -2.0, -38.2], // 0.60
  [-0.2, -3.0, -45.5], // 0.65

  // Act 3: card on right -> ship sits left
  [0.8, -4.4, -56.0], // 0.70
  [1.4, -4.7, -60.0], // 0.75
  [1.2, -4.4, -61.0], // 0.80

  // Act 4: centered panoramic command bridge
  [0.6, -2.8, -71.0], // 0.85
  [0.2, -1.8, -78.0], // 0.90
  [0.0, -1.4, -80.5], // 0.95
  [0.0, -1.3, -81.5], // 1.00
];

const positionCurve = new THREE.CatmullRomCurve3(
  POSITION_KEYFRAMES.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
  false,
  'centripetal',
  0.5,
);

const lookAtCurve = new THREE.CatmullRomCurve3(
  LOOKAT_DESKTOP_KEYFRAMES.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
  false,
  'centripetal',
  0.5,
);

const scratchPos = new THREE.Vector3();
const scratchLook = new THREE.Vector3();

function clampProgress(progress: number): number {
  if (!Number.isFinite(progress)) {
    return progress === Number.POSITIVE_INFINITY ? 1 : 0;
  }
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  return progress;
}

function resolveAct(p: number): { activeActIndex: number; actProgress: number } {
  for (let i = 0; i < CORRIDOR_ACTS.length; i++) {
    const [start, end] = CORRIDOR_ACTS[i].range;
    const isLast = i === CORRIDOR_ACTS.length - 1;
    if (p < end || isLast) {
      const span = Math.max(1e-6, end - start);
      const local = Math.max(0, Math.min(1, (p - start) / span));
      return { activeActIndex: i, actProgress: local };
    }
  }
  return { activeActIndex: CORRIDOR_ACTS.length - 1, actProgress: 1 };
}

export function sampleCorridorCamera(
  progress: number,
  isMobile: boolean,
): CameraSample {
  const p = clampProgress(progress);
  positionCurve.getPoint(p, scratchPos);
  lookAtCurve.getPoint(p, scratchLook);

  const { activeActIndex, actProgress } = resolveAct(p);

  const lookAtX = isMobile ? scratchLook.x * 0.25 : scratchLook.x;
  const lookAtY = isMobile
    ? scratchLook.y + MOBILE_LOOKAT_Y_OFFSET
    : scratchLook.y;

  return {
    position: [scratchPos.x, scratchPos.y, scratchPos.z],
    lookAt: [lookAtX, lookAtY, scratchLook.z],
    fov: isMobile ? MOBILE_FOV : DESKTOP_FOV,
    activeActIndex,
    actProgress,
  };
}

export function getActVisibility(
  progress: number,
  actIndex: number,
): ActVisibility {
  if (!Number.isInteger(actIndex) || actIndex < 0 || actIndex >= CORRIDOR_ACTS.length) {
    return { visible: false, opacity: 0 };
  }

  const p = clampProgress(progress);
  const [start, end] = CORRIDOR_ACTS[actIndex].range;

  if (p >= start && p <= end) {
    return { visible: true, opacity: 1 };
  }

  const distance = p < start ? start - p : p - end;
  if (distance >= VISIBILITY_BUFFER - VISIBILITY_EPSILON) {
    return { visible: false, opacity: 0 };
  }

  const opacity = Math.max(0, Math.min(1, 1 - distance / VISIBILITY_BUFFER));
  return {
    visible: opacity > 0,
    opacity,
  };
}
