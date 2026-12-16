import { describe, it, expect } from 'vitest';
import { createHeightField, NODATA, isNoData } from '../heightField';
import { rockAndScree, mulberry32 } from './rockscree';
import { renderTerrain } from './index';
import { sampleGrid, computeGradient, computeSlopeDegrees } from '../derived';

const CELL = 10; // metres a sample
const tan = (deg) => Math.tan((deg * Math.PI) / 180);

/**
 * Level ground, then a 30° slope of scree from x = 20 to 40, a 60° cliff from
 * 40 to 50 and a level top: the ground rises to the east, so downhill is west.
 */
function mountainside(w = 80, h = 50) {
  const profile = (x) => {
    if (x < 20) return 0;
    if (x < 40) return (x - 20) * CELL * tan(30);
    if (x < 50) return 20 * CELL * tan(30) + (x - 40) * CELL * tan(60);
    return 20 * CELL * tan(30) + 10 * CELL * tan(60);
  };
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) data[y * w + x] = profile(x);
  return createHeightField({ width: w, height: h, data });
}

const OPTIONS = { rockSpacing: 2, rockLength: 3, cliffSlope: 45, screeSlope: 20, screeDensity: 0.8, dotLength: 0.3, groundCellSize: CELL };

describe('rockAndScree', () => {
  it('puts rock on the cliff, scree below it, and nothing on level ground', () => {
    const { rock, scree } = rockAndScree(mountainside(), OPTIONS);
    expect(rock.length).toBeGreaterThan(20);
    expect(scree.length).toBeGreaterThan(20);
    // A stroke starts on the cliff, within the jitter of the band's edges.
    for (const line of rock) expect(line[0] >= 39 && line[0] <= 51, `x=${line[0]}`).toBe(true);
    // A dot lies on ground of scree steepness: the slope below the cliff, and the
    // cliff's lip, where the slope runs down through the same range to level.
    const slope = computeSlopeDegrees(computeGradient(mountainside(), { cellSize: CELL }));
    for (const dot of scree) {
      const x = (dot[0] + dot[2]) / 2;
      const s = sampleGrid(slope, x, dot[1]);
      expect(s >= OPTIONS.screeSlope && s < OPTIONS.cliffSlope, `x=${x} slope=${s}`).toBe(true);
      expect(x > 19 && x < 51, `x=${x}`).toBe(true);
    }
  });

  it('runs every rock stroke downhill', () => {
    const { rock } = rockAndScree(mountainside(), OPTIONS);
    for (const line of rock) expect(line[line.length - 2]).toBeLessThan(line[0]);
  });

  it('thickens the scree toward the cliff', () => {
    // Scree that steepens from 20° at x = 20 to 45° at x = 40, under a cliff.
    const w = 80;
    const h = 200;
    const profile = new Float64Array(w);
    for (let x = 1; x < w; ++x) {
      const deg = x <= 20 ? 0 : x <= 40 ? 20 + (25 * (x - 20)) / 20 : x <= 50 ? 60 : 0;
      profile[x] = profile[x - 1] + CELL * tan(deg);
    }
    const field = createHeightField({ width: w, height: h, data: Float32Array.from({ length: w * h }, (_, i) => profile[i % w]) });
    const { scree } = rockAndScree(field, OPTIONS);
    const xs = scree.map((d) => (d[0] + d[2]) / 2);
    const low = xs.filter((x) => x > 20 && x < 30).length;
    const high = xs.filter((x) => x >= 30 && x < 40).length;
    expect(high).toBeGreaterThan(low * 1.5);
  });

  it('draws the same twice, and follows the seed', () => {
    const field = mountainside();
    expect(rockAndScree(field, OPTIONS)).toEqual(rockAndScree(field, OPTIONS));
    expect(rockAndScree(field, { ...OPTIONS, rockSeed: 7 })).not.toEqual(rockAndScree(field, OPTIONS));
  });

  it('draws no scree at no density, and no rock when nothing is steep enough', () => {
    const field = mountainside();
    expect(rockAndScree(field, { ...OPTIONS, screeDensity: 0 }).scree).toEqual([]);
    expect(rockAndScree(field, { ...OPTIONS, cliffSlope: 75 }).rock).toEqual([]);
  });

  it('makes strokes longer on steeper rock', () => {
    const lengthOn = (deg) => {
      const field = createHeightField({ width: 40, height: 40, data: Float32Array.from({ length: 1600 }, (_, i) => (i % 40) * CELL * tan(deg)) });
      const { rock } = rockAndScree(field, { ...OPTIONS, cliffSlope: 45 });
      const lengths = rock.map((l) => Math.hypot(l[l.length - 2] - l[0], l[l.length - 1] - l[1]));
      return lengths.reduce((a, b) => a + b, 0) / lengths.length;
    };
    expect(lengthOn(75)).toBeGreaterThan(lengthOn(50));
  });

  it('keeps strokes on the ground at the edge of the data', () => {
    const field = mountainside();
    for (let y = 0; y < field.height; ++y) for (let x = 0; x < 42; ++x) field.data[y * field.width + x] = NODATA;
    const { rock } = rockAndScree(field, OPTIONS);
    expect(rock.length).toBeGreaterThan(0);
    for (const line of rock) {
      const end = sampleGrid(field, line[line.length - 2], line[line.length - 1]);
      expect(isNoData(end)).toBe(false);
    }
  });
});

describe('mulberry32', () => {
  it('is deterministic and in [0, 1)', () => {
    const a = mulberry32(3);
    const b = mulberry32(3);
    for (let i = 0; i < 100; ++i) {
      const v = a();
      expect(v).toBe(b());
      expect(v >= 0 && v < 1).toBe(true);
    }
  });
});

describe('rock and scree in the registry', () => {
  it('draws rock and scree with their own pens, the scree as dots', () => {
    const groups = renderTerrain(mountainside(), 'rock-scree', { ...OPTIONS });
    expect(groups.map((g) => [g.name, g.slot, Boolean(g.dots)])).toEqual([
      ['rock', 'rock-scree', false],
      ['scree', 'rock-scree-dots', true],
    ]);
  });
});
