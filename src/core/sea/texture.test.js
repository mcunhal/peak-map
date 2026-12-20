import { describe, it, expect } from 'vitest';
import { spine } from './spine';
import { scaleRows, suckers, hatch, ribs } from './texture';
import { blots } from './blob';
import { pointInPolygon } from '../clip';

const PENS = [0.3, 0.5, 0.8, 1];
const body = (width = 6, length = 30) => spine([0, 0, length, 0], () => width, { caps: ['flat', 'flat'] });

/** Distance from a point to a closed ring's edge. */
function edgeDistance(ring, x, y) {
  let best = Infinity;
  for (let i = 0; i + 3 < ring.length; i += 2) {
    const ax = ring[i], ay = ring[i + 1], dx = ring[i + 2] - ax, dy = ring[i + 3] - ay;
    const L = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L));
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return best;
}

const all = (pen, sp = body()) => ({
  scales: scaleRows(sp, { from: 0, to: 1, rows: 3, pen }),
  suckers: suckers(sp, { side: 1, from: 0, to: 1, pen }),
  hatch: hatch(sp, { side: -1, from: 0, to: 1, pen }),
});

describe('texture along a spine', () => {
  it('texture stays inside the body', () => {
    const sp = body();
    for (const pen of PENS) {
      for (const [name, groups] of Object.entries(all(pen, sp))) {
        if (pen === 0.3) expect(groups.length, `${name} at ${pen}`).toBeGreaterThan(0);
        for (const s of groups.flat()) {
          for (let i = 0; i < s.length; i += 2) {
            const inside = pointInPolygon(sp.outline, s[i], s[i + 1]) || edgeDistance(sp.outline, s[i], s[i + 1]) <= pen;
            expect(inside, `${name} at ${pen}`).toBe(true);
          }
        }
      }
    }
  });

  it('texture never blots', () => {
    for (const pen of PENS) {
      for (const [name, groups] of Object.entries(all(pen))) {
        expect(blots(groups.flat(), pen), `${name} at ${pen}`).toEqual([]);
      }
    }
  });

  it('more texture on a bigger body', () => {
    // Bigger as a monster grows: longer and wider together.
    const count = (k) => Object.values(all(0.3, body(6 * k, 30 * k))).reduce((n, g) => n + g.length, 0);
    expect(count(2)).toBeGreaterThan(count(1));
  });

  it('none when the pen is too thick', () => {
    expect(scaleRows(body(1), { from: 0, to: 1, rows: 3, pen: 1 })).toEqual([]);
  });

  it('ribs fan out without crowding', () => {
    const tips = Array.from({ length: 9 }, (_, i) => [10, -1 + (2 * i) / 8]);
    const groups = ribs([0, 0], tips, 0.5);
    const ends = groups.flat().map((s) => [s[s.length - 2], s[s.length - 1]]);
    expect(ends.length).toBeGreaterThan(1);
    for (let i = 0; i < ends.length; ++i) {
      for (let j = i + 1; j < ends.length; ++j) {
        expect(Math.hypot(ends[i][0] - ends[j][0], ends[i][1] - ends[j][1])).toBeGreaterThanOrEqual(1 - 1e-9);
      }
    }
  });
});
