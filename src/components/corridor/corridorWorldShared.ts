import { useRef, type MutableRefObject, type RefObject } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { getActVisibility } from '../../lib/corridorCamera';

/* -------------------------------------------------------------------------- */
/*  Shared helpers for the single-canvas HAZAR LINE corridor world             */
/* -------------------------------------------------------------------------- */

export const CORRIDOR_BG = '#060E24';
export const CORRIDOR_FOG_DENSITY = 0.034;

/** Frame-rate independent exponential smoothing. */
export const damp = (current: number, target: number, lambda: number, dt: number): number =>
  THREE.MathUtils.lerp(current, target, 1 - Math.exp(-lambda * dt));

/** Props shared by every act rendered inside the corridor canvas. */
export interface CorridorActProps {
  /** Damped 0..1 corridor progress, written by the camera rig every frame. */
  progressRef: MutableRefObject<number>;
  isMobile: boolean;
  reducedMotion: boolean;
}

/**
 * Per-frame visibility culling for an act group. Sets `group.visible` from
 * `getActVisibility(progress, actIndex)`, applies a gentle presence scale
 * (0.94 → 1) and exposes the eased opacity through the returned ref so
 * procedural materials can fade in/out. No React state is touched.
 */
export function useActPresence(
  actIndex: number,
  progressRef: MutableRefObject<number>,
  groupRef: RefObject<THREE.Group>,
  baseScale = 1,
): MutableRefObject<number> {
  const opacityRef = useRef(0);
  useFrame(() => {
    const vis = getActVisibility(progressRef.current, actIndex);
    // smoothstep the linear buffer fade for a softer cinematic hand-off
    const o = vis.opacity * vis.opacity * (3 - 2 * vis.opacity);
    opacityRef.current = o;
    const group = groupRef.current;
    if (!group) return;
    group.visible = vis.visible;
    if (vis.visible) group.scale.setScalar(baseScale * (0.94 + 0.06 * o));
  }, -0.5);
  return opacityRef;
}

/** GLSL snippet: exp2 fog factor matching `scene.fog` for custom shaders. */
export const GLSL_FOG = /* glsl */ `
  float corridorFog(float dist, float density) {
    float f = density * dist;
    return clamp(exp(-f * f), 0.0, 1.0);
  }
`;
