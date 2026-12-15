import { describe, it, expect } from 'vitest';
import { clearAroundStrokes, capsuleSpan } from './wrap';

/** The least distance from any point of `lines` to the segment set of `strokes`, sampled finely. */
function nearest(lines, strokes) {
  let min = Infinity;
  for (const line of lines) {
    for (let k = 0; k + 3 < line.length; k += 2) {
      for (let s = 0; s <= 20; ++s) {
        const px = line[k] + ((line[k + 2] - line[k]) * s) / 20;
        const py = line[k + 1] + ((line[k + 3] - line[k + 1]) * s) / 20;
        for (const st of strokes) {
          for (let i = 0; i + 3 < st.length; i += 2) {
            const [ax, ay, bx, by] = [st[i], st[i + 1], st[i + 2], st[i + 3]];
            const l2 = (bx - ax) ** 2 + (by - ay) ** 2;
            const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / l2)) : 0;
            min = Math.min(min, Math.hypot(ax + t * (bx - ax) - px, ay + t * (by - ay) - py));
          }
        }
      }
    }
  }
  return min;
}

const rows = (y0, y1, step, x0 = 0, x1 = 100) => {
  const out = [];
  for (let y = y0; y <= y1 + 1e-9; y += step) out.push([x0, y, x1, y]);
  return out;
};

describe('capsuleSpan', () => {
  it('a line straight through a segment is cut for the segment plus the distance each side', () => {
    // A vertical stroke at x = 50 from y = 0 to 10; the line y = 5 from x = 0 to 100.
    const [t0, t1] = capsuleSpan(0, 5, 100, 5, [50, 0, 50, 10], 1);
    expect(t0 * 100).toBeCloseTo(49);
    expect(t1 * 100).toBeCloseTo(51);
  });
  it('past the end of the stroke it is the round cap', () => {
    // The line y = 10.6 passes 0.6 above the stroke's end (50, 10): half-chord sqrt(1 - 0.36) = 0.8.
    const [t0, t1] = capsuleSpan(0, 10.6, 100, 10.6, [50, 0, 50, 10], 1);
    expect(t0 * 100).toBeCloseTo(49.2);
    expect(t1 * 100).toBeCloseTo(50.8);
  });
  it('misses a line further away, and handles a point', () => {
    expect(capsuleSpan(0, 11.5, 100, 11.5, [50, 0, 50, 10], 1)).toBe(null);
    const [t0, t1] = capsuleSpan(0, 0, 100, 0, [30, 0, 30, 0], 2);
    expect([t0 * 100, t1 * 100].map((v) => +v.toFixed(6))).toEqual([28, 32]);
  });
});

describe('clearAroundStrokes', () => {
  // An "L" and a ring, like a letter and a symbol.
  const ring = [];
  for (let i = 0; i <= 36; ++i) ring.push(70 + 4 * Math.cos((i * Math.PI) / 18), 50 + 4 * Math.sin((i * Math.PI) / 18));
  const strokes = [[30, 44, 30, 56, 38, 56], ring];

  it('keeps every kept line at least the distance from every stroke', () => {
    const kept = clearAroundStrokes(rows(30, 70, 0.5), strokes, 1.2);
    expect(nearest(kept, strokes)).toBeGreaterThanOrEqual(1.2 - 1e-6);
  });

  it('follows the strokes rather than a box: lines run into the open corner of the L and through the ring', () => {
    const kept = clearAroundStrokes(rows(30, 70, 0.5), strokes, 1.2);
    // y = 48 inside the L's open side (x from 31.2 to 38): a box round the L would clear it.
    const at48 = kept.filter((l) => l[1] === 48 && l[3] === 48);
    expect(at48.some((l) => l[0] <= 32 && l[2] >= 37)).toBe(true);
    // The middle of the ring, 4 mm across, keeps a line: 4 - 1.2 = 2.8 mm from the stroke.
    expect(kept.some((l) => l[1] === 50 && l[0] < 70 && l[2] > 70)).toBe(true);
  });

  it('leaves lines that never come close untouched, the same arrays', () => {
    const far = [[0, 0, 100, 0]];
    expect(clearAroundStrokes(far, strokes, 1)[0]).toBe(far[0]);
  });

  it('cuts a line that crosses a stroke into two, without a gap in the rest of it', () => {
    const kept = clearAroundStrokes([[0, 50, 20, 50, 50, 50]], [[30, 40, 30, 60]], 1);
    expect(kept).toEqual([[0, 50, 20, 50, 29, 50], [31, 50, 50, 50]]);
  });

  it('does nothing with no strokes or no distance', () => {
    const lines = rows(0, 2, 1);
    expect(clearAroundStrokes(lines, [], 1)).toBe(lines);
    expect(clearAroundStrokes(lines, strokes, 0)).toBe(lines);
  });
});

describe('clearAroundStrokes, short pieces', () => {
  // Two upright strokes 4 mm apart: a line across them leaves a 1.6 mm piece between.
  const strokes = [[10, 0, 10, 10], [14, 0, 14, 10]];
  it('drops a piece the cut made that is shorter than minPiece', () => {
    const kept = clearAroundStrokes([[0, 5, 30, 5]], strokes, 1.2, { minPiece: 3 });
    expect(kept.map((l) => l.map((v) => +v.toFixed(9)))).toEqual([[0, 5, 8.8, 5], [15.2, 5, 30, 5]]);
  });
  it('keeps it when it is long enough, or with no minPiece', () => {
    expect(clearAroundStrokes([[0, 5, 30, 5]], strokes, 1.2, { minPiece: 1 })).toHaveLength(3);
    expect(clearAroundStrokes([[0, 5, 30, 5]], strokes, 1.2)).toHaveLength(3);
  });
  it('drops a short stub the cut left of a line, but leaves a short line it does not touch', () => {
    const kept = clearAroundStrokes([[11.5, 5, 30, 5], [20, 20, 21, 20]], strokes, 1.2, { minPiece: 3 });
    expect(kept.map((l) => l.map((v) => +v.toFixed(9)))).toEqual([[15.2, 5, 30, 5], [20, 20, 21, 20]]);
  });
});
