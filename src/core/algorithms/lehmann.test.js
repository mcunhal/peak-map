import { describe, it, expect } from 'vitest';
import { createHeightField } from '../heightField';
import { renderTerrain } from './index';

/** A cone: summit at the centre, slope rising inwards. */
function cone(n = 120, peak = 1200, slopePerSample = 12) {
  const data = new Float32Array(n * n);
  const c = (n - 1) / 2;
  for (let y = 0; y < n; ++y) {
    for (let x = 0; x < n; ++x) data[y * n + x] = Math.max(0, peak - Math.hypot(x - c, y - c) * slopePerSample);
  }
  return createHeightField({ width: n, height: n, data });
}

const run = (field, options = {}) =>
  renderTerrain(field, 'hachures-lehmann', { hachureSpacing: 1.5, groundCellSize: 30, bandInterval: 100, ...options });

describe('banded hachures', () => {
  it('draws strokes in two groups, light and shadow', () => {
    const groups = run(cone());
    expect(groups.map((g) => g.name)).toEqual(['hachures-light', 'hachures-shadow']);
    expect(groups[0].polylines.length).toBeGreaterThan(20);
    expect(groups[1].polylines.length).toBeGreaterThan(20);
  });

  it('runs every stroke downhill, away from the summit', () => {
    const field = cone();
    const c = (field.width - 1) / 2;
    for (const group of run(field)) {
      for (const l of group.polylines) {
        const r0 = Math.hypot(l[0] - c, l[1] - c);
        const r1 = Math.hypot(l[l.length - 2] - c, l[l.length - 1] - c);
        expect(r1).toBeGreaterThan(r0);
      }
    }
  });

  it('keeps each stroke inside one band', () => {
    // 100 m bands on a slope of 12 m per sample: a band is 8.3 samples deep.
    for (const group of run(cone())) {
      for (const l of group.polylines) {
        const len = Math.hypot(l[l.length - 2] - l[0], l[l.length - 1] - l[1]);
        expect(len).toBeLessThan(100 / 12);
      }
    }
  });

  it('leaves the summit cap white instead of fanning strokes out of it', () => {
    const field = cone();
    const c = (field.width - 1) / 2;
    const startRadius = (options) =>
      Math.min(...run(field, { hachureSpacing: 3, bandInterval: 25, ...options }).flatMap((g) => g.polylines.map((l) => Math.hypot(l[0] - c, l[1] - c))));
    // 25 m bands at 12 m per sample: the 1175 m ring is 2.1 samples out and 13
    // round, under the 24-sample cap limit at a 3-sample spacing, so it starts
    // nothing; the 1150 m ring, 4.2 out and 26 round, is the first that does.
    expect(startRadius({})).toBeGreaterThan(3.5);
    // With no cap the summit ring fans out, which is the starburst.
    expect(startRadius({ minRing: 0 })).toBeLessThan(3);
  });

  it('chooses a band interval from the terrain when none is set', () => {
    const groups = run(cone(), { bandInterval: null });
    expect(groups[0].polylines.length + groups[1].polylines.length).toBeGreaterThan(20);
  });

  it('leaves level ground blank', () => {
    const flat = createHeightField({ width: 60, height: 60, data: new Float32Array(3600).fill(100) });
    const groups = run(flat);
    expect(groups.every((g) => g.polylines.length === 0)).toBe(true);
  });
});
