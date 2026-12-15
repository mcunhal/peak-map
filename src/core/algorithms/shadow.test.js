import { describe, it, expect } from 'vitest';
import { createHeightField, NODATA, isNoData } from '../heightField';
import { planeField } from '../testFields';
import { litField, castShadow } from './shadow';
import { renderTerrain } from './index';
import { sampleGrid } from '../derived';

const build = (w, h, fn) => {
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) data[y * w + x] = fn(x, y);
  return createHeightField({ width: w, height: h, data });
};

/** A wall 100 m high across the field at columns 20 to 22, on level ground. */
const wallAcross = () => build(80, 20, (x) => (x >= 20 && x <= 22 ? 100 : 0));
/** The same wall along the field at rows 20 to 22. */
const wallAlong = () => build(20, 90, (_, y) => (y >= 20 && y <= 22 ? 100 : 0));

const at = (lit, x, y) => lit.data[y * lit.width + x];

describe('litField', () => {
  it('lights all of level ground under any sun above the horizon', () => {
    const lit = litField(planeField(30, 20, 50), { azimuth: 123, altitude: 10, cellSize: 30 });
    expect(Array.from(lit.data).every((v) => v === 1)).toBe(true);
  });

  it('lights nothing with the sun on or below the horizon, and keeps the holes', () => {
    const field = planeField(10, 10, 5);
    field.data[3] = NODATA;
    const lit = litField(field, { azimuth: 90, altitude: 0 });
    expect(isNoData(lit.data[3])).toBe(true);
    expect(Array.from(lit.data).filter((v) => !isNoData(v)).every((v) => v === 0)).toBe(true);
  });

  it('throws a shadow as long as the wall is high over the tangent of the sun', () => {
    // Sun from the west at 45°, 10 m a sample: a 100 m wall shades 100 m, ten
    // samples, of the ground east of it.
    const lit = litField(wallAcross(), { azimuth: 270, altitude: 45, cellSize: 10 });
    const row = 10;
    expect(at(lit, 10, row)).toBe(1); // west of the wall, in the sun
    expect(at(lit, 20, row)).toBe(1); // the wall's top
    for (let x = 23; x <= 31; ++x) expect(at(lit, x, row), `x=${x}`).toBe(0);
    for (let x = 34; x < 80; ++x) expect(at(lit, x, row), `x=${x}`).toBe(1);
  });

  it('throws the shadow the other way when the sun moves', () => {
    const lit = litField(wallAcross(), { azimuth: 90, altitude: 45, cellSize: 10 });
    expect(at(lit, 15, 10)).toBe(0);
    expect(at(lit, 30, 10)).toBe(1);
  });

  it('measures a step by its row when the cells are not square', () => {
    // Sun from the north (the top of the field) at 45°. Rows are 5 m deep and
    // columns 40 m wide, so the 100 m shadow runs 20 rows south of the wall.
    const rows = new Float64Array(90).fill(5);
    const cols = new Float64Array(90).fill(40);
    const lit = litField(wallAlong(), { azimuth: 0, altitude: 45, cellSize: { x: cols, y: rows } });
    for (let y = 24; y <= 41; ++y) expect(at(lit, 10, y), `y=${y}`).toBe(0);
    for (let y = 45; y < 90; ++y) expect(at(lit, 10, y), `y=${y}`).toBe(1);
    expect(at(lit, 10, 10)).toBe(1);
  });

  it('follows the cell size of each row', () => {
    // Rows twice as deep south of row 30: the shadow covers 100 m, which is
    // 8 rows of 5 m (to row 30) and then 30 m more, 3 rows of 10 m.
    const rows = new Float64Array(90).map((_, y) => (y < 31 ? 5 : 10));
    const lit = litField(wallAlong(), { azimuth: 0, altitude: 45, cellSize: { x: 40, y: rows } });
    for (let y = 24; y <= 32; ++y) expect(at(lit, 10, y), `y=${y}`).toBe(0);
    for (let y = 36; y < 90; ++y) expect(at(lit, 10, y), `y=${y}`).toBe(1);
  });

  it('shades a slope turned from the sun even where nothing blocks it', () => {
    // A ramp rising to the east faces west: lit by a low sun from the west, and
    // turned away from one in the east, steeper than the sun is high.
    const ramp = build(40, 10, (x) => x * 6); // 6 m rise in 10 m: about 31°
    expect(at(litField(ramp, { azimuth: 270, altitude: 10, cellSize: 10 }), 20, 5)).toBe(1);
    expect(at(litField(ramp, { azimuth: 90, altitude: 10, cellSize: 10 }), 20, 5)).toBe(0);
  });

  it('lets light through a hole', () => {
    const field = wallAcross();
    for (let y = 0; y < 20; ++y) for (let x = 20; x <= 22; ++x) field.data[y * 80 + x] = NODATA;
    const lit = litField(field, { azimuth: 270, altitude: 45, cellSize: 10 });
    expect(isNoData(at(lit, 21, 10))).toBe(true);
    expect(at(lit, 25, 10)).toBe(1);
  });
});

describe('castShadow', () => {
  const hill = () => build(120, 90, (x, y) => {
    // An uneven ridge, so direction matters.
    const d = (x - 50) / (x < 50 ? 6 : 14);
    return 600 * Math.exp(-(d * d) / 2) * (0.7 + 0.3 * Math.sin(y / 15));
  });
  const OPTIONS = { azimuth: 270, shadowAltitude: 25, zFactor: 1, groundCellSize: 30, shadowSpacing: 3 };

  it('hatches inside the shadow and outlines it', () => {
    const field = hill();
    const { hatch, line } = castShadow(field, OPTIONS);
    expect(hatch.length).toBeGreaterThan(5);
    expect(line.length).toBeGreaterThan(0);
    // Every hatch vertex is in the shadow (the lit field blurred, under a half).
    const lit = litField(field, { azimuth: 270, altitude: 25, cellSize: 30 });
    let inShadow = 0;
    let total = 0;
    for (const l of hatch) {
      for (let i = 0; i < l.length; i += 2) {
        total += 1;
        if (sampleGrid(lit, l[i], l[i + 1]) < 0.75) inShadow += 1;
      }
    }
    expect(inShadow / total).toBeGreaterThan(0.97);
    // The shadow falls east of the crest at x = 50.
    const xs = hatch.flatMap((l) => l.filter((_, i) => i % 2 === 0));
    expect(xs.reduce((a, b) => a + b, 0) / xs.length).toBeGreaterThan(50);
  });

  it('draws only the line with no fill, and only the fill with no line', () => {
    const field = hill();
    const lineOnly = castShadow(field, { ...OPTIONS, shadowFill: 'none' });
    expect(lineOnly.hatch).toEqual([]);
    expect(lineOnly.line.length).toBeGreaterThan(0);
    const fillOnly = castShadow(field, { ...OPTIONS, shadowLine: false });
    expect(fillOnly.line).toEqual([]);
    expect(fillOnly.hatch.length).toBeGreaterThan(0);
  });

  it('rules at a fixed angle in the map view, and follows the ground in the camera view', () => {
    const field = hill();
    const ruled = castShadow(field, { ...OPTIONS, shadowFill: 'angle', shadowAngle: 0 }).hatch;
    expect(ruled.length).toBeGreaterThan(0);
    for (const l of ruled) expect(l[l.length - 1]).toBeCloseTo(l[1], 6); // horizontal rules
    const camera = castShadow(field, { ...OPTIONS, shadowFill: 'angle', shadowAngle: 0, cameraView: true }).hatch;
    expect(camera).toEqual(castShadow(field, { ...OPTIONS, shadowFill: 'contour' }).hatch);
  });

  it('is in the registry as two pens', () => {
    const groups = renderTerrain(hill(), 'cast-shadow', { groundCellSize: 30, shadowAltitude: 25 });
    expect(groups.map((g) => [g.name, g.slot])).toEqual([
      ['shadow-hatch', 'cast-shadow'],
      ['shadow-line', 'cast-shadow-line'],
    ]);
    expect(groups.every((g) => g.weight === undefined)).toBe(true);
  });
});
