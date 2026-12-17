import { describe, expect, it } from 'vitest';
import {
  CORRIDOR_ACTS,
  getActVisibility,
  sampleCorridorCamera,
} from './corridorCamera';

function distance3(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

describe('corridorCamera', () => {
  it('defines 5 contiguous acts along the -z corridor covering [0, 1]', () => {
    expect(CORRIDOR_ACTS).toHaveLength(5);
    expect(CORRIDOR_ACTS.map((a) => a.id)).toEqual([
      'orbit',
      'highway',
      'terminal',
      'sea',
      'command',
    ]);
    expect(CORRIDOR_ACTS.map((a) => a.worldOrigin)).toEqual([
      [0, 0, 0],
      [0, -4, -18],
      [0, -2, -38],
      [0, -5, -60],
      [0, -1, -80],
    ]);
    expect(CORRIDOR_ACTS[0].range[0]).toBe(0);
    expect(CORRIDOR_ACTS[4].range[1]).toBe(1);
    for (let i = 1; i < CORRIDOR_ACTS.length; i++) {
      expect(CORRIDOR_ACTS[i].range[0]).toBeCloseTo(
        CORRIDOR_ACTS[i - 1].range[1],
        6,
      );
    }
  });

  it('clamps NaN, negative, and >1 progress values safely into [0, 1]', () => {
    const atZero = sampleCorridorCamera(0, false);
    const atOne = sampleCorridorCamera(1, false);

    expect(sampleCorridorCamera(Number.NaN, false)).toEqual(atZero);
    expect(sampleCorridorCamera(-1, false)).toEqual(atZero);
    expect(sampleCorridorCamera(Number.NEGATIVE_INFINITY, false)).toEqual(atZero);
    expect(sampleCorridorCamera(2, false)).toEqual(atOne);
    expect(sampleCorridorCamera(Number.POSITIVE_INFINITY, false)).toEqual(atOne);

    for (const val of [Number.NaN, -1, 0, 0.5, 1, 2]) {
      const sample = sampleCorridorCamera(val, false);
      for (const n of [...sample.position, ...sample.lookAt, sample.fov, sample.actProgress]) {
        expect(Number.isFinite(n)).toBe(true);
      }
    }
  });

  it('starts Act 0 at orbit position [0, 0.8, 6.8] and offsets desktop lookAt left of globe', () => {
    const start = sampleCorridorCamera(0, false);
    expect(start.activeActIndex).toBe(0);
    expect(start.actProgress).toBeCloseTo(0, 5);
    expect(start.position[0]).toBeCloseTo(0, 2);
    expect(start.position[1]).toBeCloseTo(0.8, 2);
    expect(start.position[2]).toBeCloseTo(6.8, 2);
    expect(start.lookAt[0]).toBeLessThan(-0.4);
  });

  it('flies low past FreightTruck in Act 1 from left to right with right-biased desktop lookAt', () => {
    const early = sampleCorridorCamera(0.26, false);
    const mid = sampleCorridorCamera(0.32, false);
    const late = sampleCorridorCamera(0.39, false);

    expect(mid.activeActIndex).toBe(1);
    expect(early.position[0]).toBeLessThan(late.position[0]);
    expect(mid.position[1]).toBeLessThan(-1.5);
    expect(mid.lookAt[0]).toBeGreaterThan(0.4);
  });

  it('orbits around IsoContainer in Act 2 across a wide azimuthal sweep (~150 deg)', () => {
    const origin = CORRIDOR_ACTS[2].worldOrigin;
    const angles: number[] = [];
    for (let p = 0.44; p <= 0.62 + 1e-6; p += 0.02) {
      const s = sampleCorridorCamera(p, false);
      const angle = Math.atan2(s.position[0] - origin[0], s.position[2] - origin[2]);
      angles.push(angle);
    }

    let totalSweepRad = 0;
    for (let i = 1; i < angles.length; i++) {
      let delta = angles[i] - angles[i - 1];
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      totalSweepRad += Math.abs(delta);
    }
    const sweepDeg = (totalSweepRad * 180) / Math.PI;
    expect(sweepDeg).toBeGreaterThanOrEqual(115);
    expect(sweepDeg).toBeLessThanOrEqual(195);
  });

  it('frames ContainerShip at water level in Act 3 and rises to a panoramic view in Act 4', () => {
    const sea = sampleCorridorCamera(0.74, false);
    const command = sampleCorridorCamera(0.96, false);

    expect(sea.activeActIndex).toBe(3);
    expect(sea.position[1]).toBeLessThan(-2.5);
    expect(sea.lookAt[0]).toBeGreaterThan(0.4);

    expect(command.activeActIndex).toBe(4);
    expect(command.position[1]).toBeGreaterThan(2.0);
    expect(command.lookAt[2]).toBeLessThan(-78);
  });

  it('maintains smooth continuous trajectory with step deltas strictly < 1.5 units per 0.01 step', () => {
    for (const isMobile of [false, true]) {
      let prev = sampleCorridorCamera(0, isMobile);
      let maxPosStep = 0;

      for (let i = 1; i <= 100; i++) {
        const p = i / 100;
        const curr = sampleCorridorCamera(p, isMobile);
        const step = distance3(prev.position, curr.position);
        if (step > maxPosStep) maxPosStep = step;
        expect(
          step,
          `Jump of ${step.toFixed(3)} at progress=${p.toFixed(2)} (isMobile=${String(isMobile)})`,
        ).toBeLessThan(1.5);
        prev = curr;
      }

      expect(maxPosStep).toBeGreaterThan(0.2);
    }
  });

  it('applies wider fov (50 vs 42) and downward lookAt.y offset (~0.55) on mobile', () => {
    for (const p of [0, 0.12, 0.32, 0.54, 0.74, 0.94]) {
      const desktop = sampleCorridorCamera(p, false);
      const mobile = sampleCorridorCamera(p, true);

      expect(desktop.fov).toBe(42);
      expect(mobile.fov).toBe(50);
      expect(desktop.lookAt[1] - mobile.lookAt[1]).toBeCloseTo(0.55, 2);
    }
  });

  it('culls acts so at most 2 acts are visible at any progress from 0 to 1', () => {
    for (let i = 0; i <= 50; i++) {
      const p = Number((i * 0.02).toFixed(4));
      const visibilities = CORRIDOR_ACTS.map((_, idx) => getActVisibility(p, idx));
      const activeCount = visibilities.filter((v) => v.visible).length;

      expect(
        activeCount,
        `Expected 1..2 active acts at progress=${p}, got ${activeCount}`,
      ).toBeGreaterThanOrEqual(1);
      expect(
        activeCount,
        `Expected <=2 active acts at progress=${p}, got ${activeCount}`,
      ).toBeLessThanOrEqual(2);

      for (const v of visibilities) {
        expect(v.opacity).toBeGreaterThanOrEqual(0);
        expect(v.opacity).toBeLessThanOrEqual(1);
        if (!v.visible) {
          expect(v.opacity).toBe(0);
        } else {
          expect(v.opacity).toBeGreaterThan(0);
        }
      }
    }
  });

  it('handles getActVisibility buffer edges, clamping, and out-of-bounds actIndex', () => {
    expect(getActVisibility(0.1, 0)).toEqual({ visible: true, opacity: 1 });
    expect(getActVisibility(0.25, 0).visible).toBe(true);
    expect(getActVisibility(0.25, 0).opacity).toBeCloseTo(0.5, 4);
    expect(getActVisibility(0.31, 0)).toEqual({ visible: false, opacity: 0 });

    expect(getActVisibility(Number.NaN, 0)).toEqual({ visible: true, opacity: 1 });
    expect(getActVisibility(2, 4)).toEqual({ visible: true, opacity: 1 });
    expect(getActVisibility(0.5, -1)).toEqual({ visible: false, opacity: 0 });
    expect(getActVisibility(0.5, 5)).toEqual({ visible: false, opacity: 0 });
  });
});
