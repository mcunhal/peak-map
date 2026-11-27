import { describe, it, expect } from 'vitest';
import { createHeightField, NODATA } from '../heightField';
import { drainage, fillPits } from './drainage';
import { renderTerrain } from './index';

/** A valley running down the sheet: sides rise away from x = cx, floor falls to the bottom edge. */
function valley(w = 80, h = 120, { pit = false, lake = null } = {}) {
  const cx = w / 2;
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; ++y) {
    for (let x = 0; x < w; ++x) {
      data[y * w + x] = 200 + Math.abs(x - cx) * 4 + (h - y) * 1.5 + Math.sin(x * 1.7 + y) * 0.3;
    }
  }
  if (pit) {
    // A hollow on the valley floor, where an unfilled flow would stop.
    for (let y = 58; y <= 62; ++y) for (let x = cx - 2; x <= cx + 2; ++x) data[y * w + x] -= 20;
  }
  if (lake) {
    const { x0, x1, y0, y1, z } = lake;
    for (let y = y0; y <= y1; ++y) for (let x = x0; x <= x1; ++x) data[y * w + x] = z;
  }
  return createHeightField({ width: w, height: h, data });
}

const nearestDistance = (lines, x, y) => {
  let best = Infinity;
  for (const l of lines) for (let i = 0; i < l.length; i += 2) best = Math.min(best, Math.hypot(l[i] - x, l[i + 1] - y));
  return best;
};

describe('fillPits', () => {
  it('leaves every sample with a way down to the edge', () => {
    const field = valley(80, 120, { pit: true });
    const filled = fillPits(field);
    // The hollow is raised to at least its spill level.
    const i = 60 * 80 + 40;
    expect(filled[i]).toBeGreaterThanOrEqual(field.data[i]);
    expect(filled[i]).toBeGreaterThan(field.data[i] + 15);
  });

  it('treats holes in the data as outlets', () => {
    const field = valley(30, 30);
    field.data[15 * 30 + 15] = NODATA;
    const filled = fillPits(field);
    expect(Number.isNaN(filled[15 * 30 + 15])).toBe(true);
    expect(Number.isFinite(filled[14 * 30 + 15])).toBe(true);
  });
});

describe('drainage', () => {
  it('draws a river down the valley floor', () => {
    const field = valley();
    const { minor, major } = drainage(field, { riverCatchment: 1, majorFactor: 5 });
    const all = [...minor, ...major];
    expect(all.length).toBeGreaterThan(0);
    // The river reaches the bottom edge on the floor.
    expect(nearestDistance(all, 40, 119)).toBeLessThan(3);
    // The biggest catchment is the floor, near the outlet, and it is major.
    expect(nearestDistance(major, 40, 115)).toBeLessThan(3);
  });

  it('carries the river through a pit instead of ending in it', () => {
    const field = valley(80, 120, { pit: true });
    const { minor, major } = drainage(field, { riverCatchment: 1, majorFactor: 5 });
    const all = [...minor, ...major];
    // Floor below the pit still has its river.
    expect(nearestDistance(all, 40, 80)).toBeLessThan(3);
    expect(nearestDistance(all, 40, 119)).toBeLessThan(3);
  });

  it('outlines a level water surface as a lake and draws no river across it', () => {
    const lake = { x0: 30, x1: 50, y0: 40, y1: 70, z: 250 };
    const field = valley(80, 120, { lake });
    const { minor, major, lakes } = drainage(field, { riverCatchment: 1, majorFactor: 5, minLakeShare: 1 });
    expect(lakes.length).toBeGreaterThan(0);
    // The outline runs round the lake's edge.
    expect(nearestDistance(lakes, 30, 55)).toBeLessThan(2);
    expect(nearestDistance(lakes, 50, 55)).toBeLessThan(2);
    // Nothing of the river inside it.
    for (const l of [...minor, ...major]) {
      for (let i = 0; i < l.length; i += 2) {
        const inside = l[i] > 32 && l[i] < 48 && l[i + 1] > 42 && l[i + 1] < 68;
        expect(inside).toBe(false);
      }
    }
  });

  it('draws no lakes on sloping ground', () => {
    const { lakes } = drainage(valley(), { riverCatchment: 1 });
    expect(lakes).toEqual([]);
  });

  it('draws fewer rivers for a larger catchment', () => {
    const field = valley();
    const count = (c) => {
      const { minor, major } = drainage(field, { riverCatchment: c });
      return [...minor, ...major].reduce((n, l) => n + l.length, 0);
    };
    expect(count(5)).toBeLessThan(count(0.5));
  });

  it('runs through the registry as three groups', () => {
    const groups = renderTerrain(valley(), 'drainage', { riverCatchment: 1 });
    expect(groups.map((g) => g.name)).toEqual(['rivers', 'rivers-major', 'lakes']);
  });
});
