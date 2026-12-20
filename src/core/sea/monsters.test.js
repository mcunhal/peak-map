import { describe, it, expect } from 'vitest';
import { monsterStrokes } from './monsters';
import { motifStrokes } from './motifs';
import { blots } from './blob';

const PENS = [0.3, 0.5, 0.8, 1.0];

describe('sea monsters', () => {
  it('is the same monster for the same seed, size and pen', () => {
    expect(monsterStrokes(9, 12, 0.3)).toEqual(monsterStrokes(9, 12, 0.3));
    expect(monsterStrokes(9, 12, 0.3)).not.toEqual(monsterStrokes(10, 12, 0.3));
  });

  it('builds every part over the seeds, heads with horns and without', () => {
    const parts = new Set();
    const horns = new Set();
    for (let seed = 1; seed <= 300; ++seed) {
      const m = monsterStrokes(seed, 25, 0.3);
      expect(m.plan.length).toBeGreaterThan(0);
      for (const p of m.plan) parts.add(p);
      for (const p of m.drawn) parts.add(p);
      if (m.plan.includes('neck')) horns.add(m.horns);
    }
    for (const p of ['humps', 'neck', 'tentacles', 'scales', 'frill', 'eye']) expect(parts.has(p)).toBe(true);
    expect([...horns].sort()).toEqual([false, true]);
  });

  it('never blobs at 0.3, 0.5, 0.8 or 1.0 mm', () => {
    for (const pen of PENS) for (const size of [8, 12, 25]) for (let seed = 1; seed <= 150; ++seed) {
      const { strokes } = monsterStrokes(seed, size, pen);
      const found = blots(strokes, pen);
      if (found.length) throw new Error(`seed ${seed} size ${size} pen ${pen}: strokes ${found[0][2].toFixed(3)} mm apart`);
    }
  });

  it('loses its scales before its humps as the pen thickens', () => {
    let checked = 0;
    for (let seed = 1; seed <= 200 && checked < 3; ++seed) {
      const thin = monsterStrokes(seed, 15, 0.3);
      if (!thin.drawn.includes('scales')) continue;
      const thick = monsterStrokes(seed, 15, 1.0);
      expect(thick.drawn).not.toContain('scales');
      expect(thick.drawn).toContain('humps');
      ++checked;
    }
    expect(checked).toBe(3);
  });

  it('stands in the water: something above the waterline and at it', () => {
    for (let seed = 1; seed <= 50; ++seed) {
      const { strokes } = monsterStrokes(seed, 15, 0.3);
      const ys = strokes.flatMap((s) => s.filter((_, i) => i % 2));
      expect(Math.min(...ys)).toBeLessThan(-1.5);
      expect(Math.max(...ys)).toBeGreaterThanOrEqual(-1e-9);
    }
  });
});

describe('periscope', () => {
  it('rises from the water and never blobs', () => {
    for (const pen of PENS) for (const size of [3, 5, 8, 10]) {
      const strokes = motifStrokes('periscope', size, { seed: 1, pen });
      expect(strokes.length).toBeGreaterThan(0);
      const ys = strokes.flatMap((s) => s.filter((_, i) => i % 2));
      expect(Math.min(...ys)).toBeLessThan(-size / 2);
      expect(blots(strokes, pen)).toEqual([]);
    }
  });
});
