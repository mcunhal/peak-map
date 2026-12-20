import { describe, it, expect } from 'vitest';
import { shipStrokes, SHIP_KINDS } from './ships';
import { blots } from './blob';
import { solidsOf } from './motifs';

const PENS = [0.3, 0.5, 0.8, 1.0];
const pointsOf = (strokes) => strokes.reduce((n, s) => n + s.length / 2, 0);
const closed = (s) => Math.hypot(s[0] - s[s.length - 2], s[1] - s[s.length - 1]) < 1e-9;
const bounds = (strokes) => {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const s of strokes) for (let i = 0; i < s.length; i += 2) {
    x0 = Math.min(x0, s[i]); x1 = Math.max(x1, s[i]); y0 = Math.min(y0, s[i + 1]); y1 = Math.max(y1, s[i + 1]);
  }
  return { x0, x1, y0, y1 };
};

describe('generated ships', () => {
  it('draws a house, a tower or a paddle box only if it stands two pens tall', () => {
    // An open stroke rising from the deck and back: shorter than two pens, its
    // two sides and its top plot as one lump.
    const kinds = new Set(['steamer', 'tug', 'paddle', 'submarine']);
    let seen = 0;
    for (const pen of [0.5, 0.8, 1]) for (const size of [6, 8, 10, 14]) for (let seed = 1; seed <= 150; ++seed) {
      const { kind, strokes } = shipStrokes(seed, size, pen);
      if (!kinds.has(kind)) continue;
      for (const s of strokes) {
        const n = s.length;
        if (n < 8 || (s[0] === s[n - 2] && s[1] === s[n - 1])) continue;
        let top = Infinity;
        for (let i = 1; i < n; i += 2) top = Math.min(top, s[i]);
        const rise = Math.min(s[1], s[n - 1]) - top;
        if (rise < 0.05) continue;
        seen++;
        expect(rise, `${kind} seed ${seed}, ${size} mm, pen ${pen}`).toBeGreaterThanOrEqual(2 * pen - 1e-6);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('is the same drawing for the same seed, size and pen', () => {
    expect(shipStrokes(42, 12, 0.3)).toEqual(shipStrokes(42, 12, 0.3));
    expect(shipStrokes(42, 12, 0.3)).not.toEqual(shipStrokes(43, 12, 0.3));
  });

  it('draws every kind over the seeds', () => {
    const kinds = new Set();
    for (let seed = 1; seed <= 400; ++seed) kinds.add(shipStrokes(seed, 30, 0.3).kind);
    expect([...kinds].sort()).toEqual(Object.keys(SHIP_KINDS).sort());
  });

  it('never blobs at 0.3, 0.5, 0.8 or 1.0 mm', () => {
    for (const pen of PENS) for (const size of [6, 10, 20, 30]) for (let seed = 1; seed <= 150; ++seed) {
      const { strokes } = shipStrokes(seed, size, pen);
      const found = blots(strokes, pen);
      if (found.length) throw new Error(`seed ${seed} size ${size} pen ${pen}: strokes ${found[0][2].toFixed(3)} mm apart`);
    }
  });

  it('drops detail before structure as the pen thickens', () => {
    for (const seed of [5, 11, 23]) {
      const drawn = PENS.map((pen) => shipStrokes(seed, 15, pen));
      const counts = drawn.map((d) => pointsOf(d.strokes));
      // While the kind holds, a thicker pen only takes away; a simpler kind may
      // be drawn with a few more points (a sloop's curved sail), which is fine.
      for (let i = 1; i < counts.length; ++i) {
        if (drawn[i].kind === drawn[i - 1].kind) expect(counts[i]).toBeLessThanOrEqual(counts[i - 1]);
      }
      expect(counts[0]).toBeGreaterThan(counts[3]);
    }
  });

  it('a 6 mm boat with a 1.0 mm pen is still a hull', () => {
    for (let seed = 1; seed <= 40; ++seed) {
      const { strokes } = shipStrokes(seed, 6, 1.0);
      const hulls = strokes.filter(closed);
      expect(hulls.length).toBeGreaterThan(0);
      const b = bounds(hulls);
      expect(b.x1 - b.x0).toBeGreaterThanOrEqual(5);
    }
  });

  it('sits on the waterline and is about its size across', () => {
    for (let seed = 1; seed <= 60; ++seed) {
      const { strokes } = shipStrokes(seed, 20, 0.3);
      const b = bounds(strokes);
      expect(b.y0).toBeLessThan(0);
      expect(b.y1).toBeGreaterThanOrEqual(0);
      expect(b.x1 - b.x0).toBeGreaterThan(14);
      expect(b.x1 - b.x0).toBeLessThan(26);
    }
  });

  it('faces either way, and a right-facing boat still has closed solids', () => {
    const facing = new Set();
    for (let seed = 1; seed <= 40; ++seed) {
      const { strokes, facesRight } = shipStrokes(seed, 15, 0.3);
      facing.add(facesRight);
      if (!facesRight) continue;
      const solids = solidsOf(strokes, 15);
      expect(solids.length).toBeGreaterThan(0);
    }
    expect([...facing].sort()).toEqual([false, true]);
  });
});
