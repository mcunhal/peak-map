import { describe, it, expect } from 'vitest';
import { shapeWaves, markOffsets } from './waves';
import { motifStrokes, placeMotifs, cutMotifs, clearMotifs, solidsOf, MOTIF_KINDS, MOTIF_GAP } from './motifs';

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
    // A size is how wide a motif is; a tall ship or a long neck may stand
    // higher than that, the fixed drawings never do.
    const tall = { boat: 1.4, monster: 1.4 };
    for (const kind of MOTIF_KINDS) {
      for (let seed = 1; seed <= 20; ++seed) {
        const strokes = motifStrokes(kind, 8, { seed });
        expect(strokes.length, kind).toBeGreaterThan(0);
        const { w, h } = extent(strokes);
        expect(w, kind).toBeLessThanOrEqual(8.01);
        expect(h, kind).toBeLessThanOrEqual(8 * (tall[kind] || 1) + 0.01);
      }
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
    const placed = placeMotifs(lines, [{ kind: 'shark', count: 3, size: 8 }, { kind: 'whirlpool', count: 2, size: 10 }], { seed: 2 });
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
    const placed = placeMotifs(sheet(), [{ kind: 'shark', count: 1, size: 8 }], { seed: 1 });
    const [m] = placed;
    const f = m.footprint;
    const inside = (x, y) => x > f[0] + 0.01 && x < f[2] - 0.01 && y > f[1] + 0.01 && y < f[5] - 0.01;
    for (const l of cutMotifs(sheet(), placed)) {
      for (let i = 0; i < l.length; i += 2) expect(inside(l[i], l[i + 1])).toBe(false);
    }
  });

  it('clears by the real pens: the gap plus half of each pen', () => {
    const placed = placeMotifs(sheet(), [{ kind: 'shark', count: 1, size: 8 }], { seed: 1 });
    const [m] = placed;
    const strokes = motifStrokes(m.kind, m.size).map((s) => s.map((v, i) => v + (i % 2 ? m.y : m.x)));
    const kept = clearMotifs(sheet(), strokes, { motifPen: 1, wavePen: 0.5 });
    const clear = MOTIF_GAP + (1 + 0.5) / 2;
    let nearest = Infinity;
    for (const l of kept) for (let i = 0; i < l.length; i += 2) for (const s of strokes) {
      for (let j = 0; j + 3 < s.length; j += 2) {
        const [ax, ay, bx, by] = [s[j], s[j + 1], s[j + 2], s[j + 3]];
        const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((l[i] - ax) * dx + (l[i + 1] - ay) * dy) / L));
        nearest = Math.min(nearest, Math.hypot(l[i] - ax - t * dx, l[i + 1] - ay - t * dy));
      }
    }
    expect(nearest).toBeGreaterThan(clear - 0.01);
    expect(nearest).toBeLessThan(clear + 1);
  });

  it('clears the waves round the drawing, not its box', () => {
    const placed = placeMotifs(sheet(), [{ kind: 'shark', count: 1, size: 8 }], { seed: 1 });
    const [m] = placed;
    const strokes = motifStrokes(m.kind, m.size).map((s) => s.map((v, i) => v + (i % 2 ? m.y : m.x)));
    const kept = clearMotifs(sheet(), strokes);
    const f = m.footprint;
    const inBox = (x, y) => x > f[0] && x < f[2] && y > f[1] && y < f[5];
    // Waves still run into the box, beside the mast, above the hull...
    const inside = kept.reduce((n, l) => { for (let i = 0; i < l.length; i += 2) if (inBox(l[i], l[i + 1])) n++; return n; }, 0);
    expect(inside).toBeGreaterThan(0);
    // ...but none comes nearer a stroke than the gap plus the pen.
    const near = (x, y) => strokes.some((s) => {
      for (let i = 0; i + 3 < s.length; i += 2) {
        const [ax, ay, bx, by] = [s[i], s[i + 1], s[i + 2], s[i + 3]];
        const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L));
        if (Math.hypot(x - ax - t * dx, y - ay - t * dy) < MOTIF_GAP + 0.3 - 0.01) return true;
      }
      return false;
    });
    for (const l of kept) for (let i = 0; i < l.length; i += 2) expect(near(l[i], l[i + 1])).toBe(false);
  });

  it('clears the water inside a fin, closed along the waterline', () => {
    const size = 8;
    const strokes = motifStrokes('shark', size);
    const solids = solidsOf(strokes, size);
    expect(solids.length).toBeGreaterThan(0);
    // A wave just under the fin's tip, inside it, far from any of its strokes.
    const fin = strokes.reduce((a, b) => (b.length > a.length ? b : a));
    let minY = Infinity, tipX = 0;
    for (let i = 0; i < fin.length; i += 2) if (fin[i + 1] < minY) { minY = fin[i + 1]; tipX = fin[i]; }
    const y = minY * 0.25;
    const wave = [[-20, y, 20, y]];
    const kept = clearMotifs(wave, strokes, { solids });
    const xs = kept.flatMap((l) => l.filter((_, i) => i % 2 === 0));
    const between = xs.filter((x) => x > tipX - 0.5 && x < tipX + 0.5);
    expect(between).toEqual([]);
    expect(kept.length).toBe(2);
  });
});
