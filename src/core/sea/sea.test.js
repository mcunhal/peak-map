import { describe, it, expect } from 'vitest';
import { shapeWaves, markOffsets } from './waves';
import { motifStrokes, placeMotifs, cutMotifs, MOTIF_KINDS } from './motifs';

const straight = (y, x0 = 0, x1 = 100) => {
  const out = [];
  for (let x = x0; x <= x1; x += 0.5) out.push(x, y);
  return out;
};
const sheet = () => Array.from({ length: 20 }, (_, i) => straight(10 + i * 3));
const extent = (strokes) => {
  const xs = strokes.flatMap((s) => s.filter((_, i) => i % 2 === 0));
  const ys = strokes.flatMap((s) => s.filter((_, i) => i % 2 === 1));
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
};

describe('shapeWaves', () => {
  it('leaves the lines flat at style 0', () => {
    const lines = sheet();
    expect(shapeWaves(lines, { style: 0 }).waves).toEqual(lines);
  });

  it('swells as one stroke per line, and breaks up when choppy', () => {
    const lines = sheet();
    const swell = shapeWaves(lines, { style: 0.25, size: 1.2 }).waves;
    expect(swell.length).toBe(lines.length);
    const ys = swell[3].filter((_, i) => i % 2 === 1);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.5);
    expect(shapeWaves(lines, { style: 0.5, size: 1.2 }).waves.length).toBeGreaterThan(lines.length * 5);
  });

  it('adds beads only toward the curly end', () => {
    expect(shapeWaves(sheet(), { style: 0.6 }).beads).toEqual([]);
    const curly = shapeWaves(sheet(), { style: 1, size: 1.2 });
    expect(curly.beads.length).toBeGreaterThan(20);
    expect(curly.beads.every((b) => b.length === 4)).toBe(true);
  });

  it('is the same for the same seed, and the style does not move the crests', () => {
    expect(shapeWaves(sheet(), { style: 0.8, seed: 3 })).toEqual(shapeWaves(sheet(), { style: 0.8, seed: 3 }));
    expect(shapeWaves(sheet(), { style: 0.8, seed: 3 })).not.toEqual(shapeWaves(sheet(), { style: 0.8, seed: 4 }));
    expect(markOffsets(100, 1.2, 3, 5)).toEqual(markOffsets(100, 1.2, 3, 5));
    const starts = (style) => shapeWaves([straight(10)], { style, size: 1.2, seed: 3 }).waves.map((w) => w[0]);
    expect(starts(0.45)).toEqual(starts(0.55));
  });

  it('curls the crest back over itself when curly', () => {
    const [first] = shapeWaves([straight(10)], { style: 1, size: 2, seed: 1 }).waves;
    const xs = first.filter((_, i) => i % 2 === 0);
    // A curl doubles back: x is not monotonic along the stroke.
    expect(xs.some((x, i) => i > 0 && x < xs[i - 1] - 0.05)).toBe(true);
  });
});

describe('motifs', () => {
  it('draws every kind within its size', () => {
    for (const kind of MOTIF_KINDS) {
      const strokes = motifStrokes(kind, 8, {});
      expect(strokes.length, kind).toBeGreaterThan(0);
      const { w, h } = extent(strokes);
      expect(w, kind).toBeLessThanOrEqual(8.01);
      expect(h, kind).toBeLessThanOrEqual(8.01);
    }
  });

  it('generates a whirlpool from turns and arms', () => {
    expect(motifStrokes('whirlpool', 10, { arms: 3 }).length).toBe(3);
    const few = motifStrokes('whirlpool', 10, { turns: 2 })[0].length;
    const many = motifStrokes('whirlpool', 10, { turns: 5 })[0].length;
    expect(many).toBeGreaterThan(few);
    expect(motifStrokes('whirlpool', 10, { seed: 1 })).not.toEqual(motifStrokes('whirlpool', 10, { seed: 2 }));
  });

  it('places motifs on open water, apart', () => {
    // A gap in the middle of the sheet stands for an island: its line ends.
    const lines = [];
    for (let i = 0; i < 20; ++i) {
      const y = 10 + i * 3;
      if (i >= 6 && i <= 12) { lines.push(straight(y, 0, 40), straight(y, 60, 100)); } else lines.push(straight(y));
    }
    const ends = lines.flatMap((l) => [[l[0], l[1]], [l[l.length - 2], l[l.length - 1]]]);
    const placed = placeMotifs(lines, [{ kind: 'sailboat', count: 3, size: 8 }, { kind: 'whirlpool', count: 2, size: 10 }], { seed: 2 });
    expect(placed.length).toBe(5);
    const box = (m) => {
      const f = m.footprint;
      return { x0: f[0], y0: f[1], x1: f[2], y1: f[5] };
    };
    for (const m of placed) {
      const b = box(m);
      expect(ends.some(([x, y]) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1)).toBe(false);
    }
    for (let i = 0; i < placed.length; ++i) {
      for (let j = i + 1; j < placed.length; ++j) {
        const a = box(placed[i]), b = box(placed[j]);
        expect(a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0).toBe(false);
      }
    }
  });

  it('places as many as fit when asked for too many', () => {
    const placed = placeMotifs(sheet(), [{ kind: 'shark', count: 500, size: 8 }], { seed: 1 });
    expect(placed.length).toBeGreaterThan(3);
    expect(placed.length).toBeLessThan(500);
  });

  it('cuts the lines away under each motif', () => {
    const placed = placeMotifs(sheet(), [{ kind: 'sailboat', count: 1, size: 8 }], { seed: 1 });
    const [m] = placed;
    const f = m.footprint;
    const inside = (x, y) => x > f[0] + 0.01 && x < f[2] - 0.01 && y > f[1] + 0.01 && y < f[5] - 0.01;
    for (const l of cutMotifs(sheet(), placed)) {
      for (let i = 0; i < l.length; i += 2) expect(inside(l[i], l[i + 1])).toBe(false);
    }
  });
});
