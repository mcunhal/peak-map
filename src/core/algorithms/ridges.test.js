import { describe, it, expect } from 'vitest';
import { createHeightField, NODATA } from '../heightField';
import { planeField, rampField } from '../testFields';
import { ridgesAndValleys, traceCells } from './ridges';
import { renderTerrain } from './index';
import { arcLength } from '../smooth';

const build = (w, h, fn) => {
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) data[y * w + x] = fn(x, y);
  return createHeightField({ width: w, height: h, data });
};

/** A crest along y = 25 and a floor along y = 60, of different widths, on a gentle tilt. */
const crestAndFloor = () => build(120, 90, (x, y) =>
  400 * Math.exp(-((y - 25) ** 2) / (2 * 6 * 6)) - 250 * Math.exp(-((y - 60) ** 2) / (2 * 9 * 9)) + 0.5 * x);

/** A crest that winds: y = 40 + 12 sin(x / 15). */
const windingCrest = () => build(150, 80, (x, y) => {
  const c = 40 + 12 * Math.sin(x / 15);
  return 500 * Math.exp(-((y - c) ** 2) / (2 * 5 * 5));
});

const OPTIONS = { featureScale: 1.5, featureThreshold: 0.3, featureMinLength: 8 };
const ys = (lines) => lines.flatMap((l) => l.filter((_, i) => i % 2 === 1));
const total = (lines) => lines.reduce((s, l) => s + arcLength(l), 0);

describe('traceCells', () => {
  it('traces an L as one line through every cell', () => {
    const w = 10;
    const kept = new Uint8Array(100);
    for (let x = 2; x <= 7; ++x) kept[2 * w + x] = 1;
    for (let y = 3; y <= 7; ++y) kept[y * w + 7] = 1;
    const lines = traceCells(kept, w, 10);
    expect(lines).toHaveLength(1);
    expect(lines[0].length / 2).toBe(11);
  });

  it('closes a ring', () => {
    const w = 12;
    const kept = new Uint8Array(144);
    for (let x = 3; x <= 8; ++x) { kept[3 * w + x] = 1; kept[8 * w + x] = 1; }
    for (let y = 4; y <= 7; ++y) { kept[y * w + 3] = 1; kept[y * w + 8] = 1; }
    const lines = traceCells(kept, w, 12);
    expect(lines).toHaveLength(1);
    const l = lines[0];
    expect([l[0], l[1]]).toEqual([l[l.length - 2], l[l.length - 1]]);
    expect(l.length / 2).toBe(21);
  });

  it('joins a branch onto the line it leaves', () => {
    const w = 12;
    const kept = new Uint8Array(144);
    for (let x = 1; x <= 10; ++x) kept[5 * w + x] = 1;
    for (let y = 6; y <= 10; ++y) kept[y * w + 5] = 1;
    const lines = traceCells(kept, w, 12);
    expect(lines).toHaveLength(2);
    // Every cell is on a line, and the branch ends on the crest it leaves.
    const cells = new Set(lines.flatMap((l) => l.reduce((a, v, i) => (i % 2 ? a : [...a, `${v},${l[i + 1]}`]), [])));
    expect(cells.size).toBe(15);
    const branch = lines.find((l) => l.some((v, i) => i % 2 === 1 && v === 10));
    const touches = (l) => [[l[0], l[1]], [l[l.length - 2], l[l.length - 1]]].some(([x, y]) => y === 5);
    expect(touches(branch)).toBe(true);
  });
});

describe('ridgesAndValleys', () => {
  it('draws the crest and the floor where they are, along their length', () => {
    const { ridges, valleys } = ridgesAndValleys(crestAndFloor(), OPTIONS);
    expect(ridges.length).toBeGreaterThan(0);
    expect(valleys.length).toBeGreaterThan(0);
    for (const y of ys(ridges)) expect(Math.abs(y - 25)).toBeLessThan(2);
    for (const y of ys(valleys)) expect(Math.abs(y - 60)).toBeLessThan(2);
    // Most of the crest's length is drawn.
    expect(total(ridges)).toBeGreaterThan(0.8 * 120);
    expect(total(valleys)).toBeGreaterThan(0.8 * 120);
  });

  it('traces a winding crest as a few long lines on it', () => {
    const { ridges, valleys } = ridgesAndValleys(windingCrest(), OPTIONS);
    expect(ridges.length).toBeLessThanOrEqual(3);
    expect(total(ridges)).toBeGreaterThan(130);
    for (const l of ridges) for (let i = 0; i < l.length; i += 2) {
      expect(Math.abs(l[i + 1] - (40 + 12 * Math.sin(l[i] / 15)))).toBeLessThan(2);
    }
    // The flanks of a lone crest are no valley.
    expect(total(valleys)).toBeLessThan(0.2 * total(ridges));
  });

  it('draws only what it is asked to', () => {
    const field = crestAndFloor();
    expect(ridgesAndValleys(field, { ...OPTIONS, featureShow: 'ridges' }).valleys).toEqual([]);
    expect(ridgesAndValleys(field, { ...OPTIONS, featureShow: 'valleys' }).ridges).toEqual([]);
  });

  it('draws nothing on ground that does not bend', () => {
    for (const field of [planeField(60, 40, 10), rampField(60, 40, 0, 500)]) {
      const { ridges, valleys } = ridgesAndValleys(field, OPTIONS);
      expect(ridges).toEqual([]);
      expect(valleys).toEqual([]);
    }
  });

  it('does not draw the edge of the data as a crest', () => {
    const field = crestAndFloor();
    for (let y = 0; y < field.height; ++y) for (let x = 0; x < 30; ++x) field.data[y * field.width + x] = NODATA;
    const { ridges, valleys } = ridgesAndValleys(field, OPTIONS);
    for (const l of [...ridges, ...valleys]) {
      for (let i = 0; i < l.length; i += 2) expect(l[i]).toBeGreaterThan(29);
      // Lines run along x, never down the cut edge.
      expect(Math.abs(l[l.length - 2] - l[0])).toBeGreaterThan(Math.abs(l[l.length - 1] - l[1]));
    }
    expect(ridges.length).toBeGreaterThan(0);
  });

  it('drops lines shorter than the least length', () => {
    const field = crestAndFloor();
    const lines = ridgesAndValleys(field, { ...OPTIONS, featureMinLength: 60 });
    for (const l of [...lines.ridges, ...lines.valleys]) expect(arcLength(l)).toBeGreaterThanOrEqual(60);
  });
});

describe('ridges and valleys in the registry', () => {
  it('draws ridges and valleys with their own pens', () => {
    const groups = renderTerrain(crestAndFloor(), 'ridges-valleys', OPTIONS);
    expect(groups.map((g) => [g.name, g.slot])).toEqual([
      ['ridges', 'ridges-valleys'],
      ['valleys', 'ridges-valleys-valley'],
    ]);
  });
});
