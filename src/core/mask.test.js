import { describe, it, expect } from 'vitest';
import { maskBitmap, maskedField, maskCriteria, maskForRequest } from './mask';
import { buildTerrainLayers } from './composite';
import { createRenderCache } from './renderCache';
import { createPage, createPageMapper } from './page';
import { coneField, rampField } from './testFields';
import { isNoData, computeRange } from './heightField';
import { chooseLevels } from './algorithms/contours';

const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });

const SIZE = 41;
const CENTRE = (SIZE - 1) / 2;
const CONE_RADIUS = CENTRE; // coneField: 100 m at the centre, 0 at this many samples out

/** One contour layer on its own, with no smoothing so the cone keeps its exact rings. */
function contourLayer(mask, id = 'L1') {
  return { id, technique: 'contours', options: { interval: 10 }, pens: {}, ...(mask === undefined ? {} : { mask }) };
}

function build(field, layers, extra = {}) {
  const mapper = createPageMapper(page, field);
  const out = buildTerrainLayers({ field, mapper, layers, sheetOptions: { smoothing: 0 }, ...extra });
  return { out, mapper };
}

/** Distances from the cone's centre, in samples, of every point drawn. */
function radii(out, mapper) {
  const [cx, cy] = mapper.toMm(CENTRE, CENTRE);
  const result = [];
  for (const layer of out) {
    for (const line of layer.polylines) {
      for (let i = 0; i < line.length; i += 2) result.push(Math.hypot(line[i] - cx, line[i + 1] - cy) / mapper.scale);
    }
  }
  return result;
}

// Elevation e on the cone sits CONE_RADIUS * (1 - e / 100) samples from the centre.
const radiusOf = (elevation) => CONE_RADIUS * (1 - elevation / 100);

describe('maskCriteria', () => {
  it('is null for no mask and for one that limits nothing', () => {
    expect(maskCriteria(null)).toBe(null);
    expect(maskCriteria({ mode: 'include', elevation: null, slope: null, polygons: [] })).toBe(null);
    expect(maskCriteria({ mode: 'include', elevation: [null, ''], slope: [], polygons: [] })).toBe(null);
  });

  it('keeps a half-open range, with the open end as null', () => {
    expect(maskCriteria({ mode: 'exclude', elevation: [500, null] }).elevation).toEqual([500, null]);
    expect(maskCriteria({ mode: 'exclude', elevation: [500, null] }).exclude).toBe(true);
  });

  it('puts only a mask that limits something into the request', () => {
    expect(maskForRequest({ mode: 'include', elevation: [null, null], slope: null, polygons: [] })).toBe(null);
    expect(maskForRequest({ mode: 'include', elevation: ['100', ''], slope: null, polygons: [] })).toEqual({
      mode: 'include', elevation: [100, null], slope: null, polygons: [],
    });
  });
});

describe('maskBitmap', () => {
  it('is null for a null mask', () => {
    const field = coneField(SIZE, SIZE);
    expect(maskBitmap(field, field, null, 1)).toBe(null);
  });

  it('includes an elevation band, and exclude is the reverse', () => {
    const field = coneField(SIZE, SIZE);
    const band = { mode: 'include', elevation: [25, 65], slope: null, polygons: [] };
    const inside = maskBitmap(field, field, band, 1);
    const outside = maskBitmap(field, field, { ...band, mode: 'exclude' }, 1);
    let drawn = 0;
    for (let i = 0; i < inside.length; ++i) {
      expect(inside[i] + outside[i]).toBe(1);
      expect(inside[i] === 1).toBe(field.data[i] >= 25 && field.data[i] <= 65);
      drawn += inside[i];
    }
    expect(drawn).toBeGreaterThan(0);
    expect(drawn).toBeLessThan(inside.length);
  });

  it('takes a lower or an upper bound alone', () => {
    const field = coneField(SIZE, SIZE);
    const above = maskBitmap(field, field, { mode: 'include', elevation: [50, null] }, 1);
    const centre = CENTRE * SIZE + CENTRE;
    expect(above[centre]).toBe(1);
    expect(above[0]).toBe(0);
    const below = maskBitmap(field, field, { mode: 'include', elevation: [null, 50] }, 1);
    expect(below[centre]).toBe(0);
    expect(below[0]).toBe(1);
  });

  it('is all or nothing for a slope mask on a ramp', () => {
    // 100 m over 40 samples of 1 m: a constant 68 degrees.
    const field = rampField(SIZE, SIZE, 0, 100);
    const steep = maskBitmap(field, field, { mode: 'include', slope: [60, 80] }, 1);
    const gentle = maskBitmap(field, field, { mode: 'include', slope: [0, 30] }, 1);
    expect(steep.every((v) => v === 1)).toBe(true);
    expect(gentle.every((v) => v === 0)).toBe(true);
    const notSteep = maskBitmap(field, field, { mode: 'exclude', slope: [60, 80] }, 1);
    expect(notSteep.every((v) => v === 0)).toBe(true);
  });

  it('needs every criterion that is set', () => {
    const field = coneField(SIZE, SIZE);
    const both = maskBitmap(field, field, { mode: 'include', elevation: [25, 65], slope: [0, 5] }, 1);
    // The cone is 5 m of rise per 1 m of run on its flanks, so no slope this gentle is left on it.
    expect(both.every((v) => v === 0)).toBe(true);
  });

  it('limits a layer to a polygon through the region', () => {
    const field = coneField(SIZE, SIZE);
    // A region that maps (lng, lat) straight onto samples: x = lng, y = lat.
    const region = { sampleFromLngLat: (w, h, lng, lat) => ({ x: lng, y: lat }) };
    const square = [[5, 5], [20, 5], [20, 20], [5, 20]];
    const bitmap = maskBitmap(field, field, { mode: 'include', polygons: [square] }, 1, region);
    expect(bitmap[10 * SIZE + 10]).toBe(1);
    expect(bitmap[30 * SIZE + 30]).toBe(0);
    const reverse = maskBitmap(field, field, { mode: 'exclude', polygons: [square] }, 1, region);
    expect(reverse[10 * SIZE + 10]).toBe(0);
    expect(reverse[30 * SIZE + 30]).toBe(1);
  });

  it('limits nothing when its only polygons cannot be placed', () => {
    const field = coneField(SIZE, SIZE);
    const square = [[5, 5], [20, 5], [20, 20], [5, 20]];
    // No region, or one that puts the ring behind the camera: an exclude mask must not rule out the sheet.
    expect(maskBitmap(field, field, { mode: 'exclude', polygons: [square] }, 1, null)).toBe(null);
    const behind = { sampleFromLngLat: () => ({ x: NaN, y: NaN }) };
    expect(maskBitmap(field, field, { mode: 'exclude', polygons: [square] }, 1, behind)).toBe(null);
  });
});

describe('maskedField', () => {
  it('cuts the masked samples to nodata and leaves the rest', () => {
    const field = coneField(SIZE, SIZE);
    const bitmap = maskBitmap(field, field, { mode: 'include', elevation: [50, null] }, 1);
    const cut = maskedField(field, bitmap);
    for (let i = 0; i < bitmap.length; ++i) {
      if (bitmap[i]) expect(cut.data[i]).toBe(field.data[i]);
      else expect(isNoData(cut.data[i])).toBe(true);
    }
    expect(field.data[0]).toBe(0);
  });

  it('keeps the whole surface\'s range, so auto contours keep their levels', () => {
    const field = coneField(SIZE, SIZE);
    const cut = maskedField(field, maskBitmap(field, field, { mode: 'include', elevation: [50, null] }, 1));
    expect(computeRange(cut)).toEqual(computeRange(field));
    expect(chooseLevels(cut, { count: 10 })).toEqual(chooseLevels(field, { count: 10 }));
  });
});

describe('a masked layer on the map view', () => {
  const field = coneField(SIZE, SIZE);
  const band = { mode: 'include', elevation: [25, 65], slope: null, polygons: [] };

  it('draws a band of rings and nothing outside it', () => {
    const { out, mapper } = build(field, [contourLayer(band)]);
    const r = radii(out, mapper);
    expect(r.length).toBeGreaterThan(0);
    // 25 m is 15 samples out and 65 m is 7: contours at 30..60 m, in between.
    for (const d of r) {
      expect(d).toBeGreaterThan(radiusOf(65) - 0.7);
      expect(d).toBeLessThan(radiusOf(25) + 0.7);
    }
  });

  it('draws the rings outside the band when it is excluded', () => {
    const { out, mapper } = build(field, [contourLayer({ ...band, mode: 'exclude' })]);
    const r = radii(out, mapper);
    expect(r.length).toBeGreaterThan(0);
    expect(r.some((d) => d < radiusOf(65) - 1)).toBe(true);
    expect(r.some((d) => d > radiusOf(25) + 1)).toBe(true);
    for (const d of r) {
      expect(d <= radiusOf(65) + 0.7 || d >= radiusOf(25) - 0.7).toBe(true);
    }
  });

  it('draws the whole of a ramp or none of it for a slope mask', () => {
    const ramp = rampField(SIZE, SIZE, 0, 100);
    const all = build(ramp, [contourLayer(null)]).out;
    const steep = build(ramp, [contourLayer({ mode: 'include', slope: [60, 80] })]).out;
    const gentle = build(ramp, [contourLayer({ mode: 'include', slope: [0, 30] })]).out;
    expect(all.length).toBeGreaterThan(0);
    expect(steep).toEqual(all);
    expect(gentle).toEqual([]);
  });

  it('draws exactly what it did before when the mask is null, or limits nothing', () => {
    const plain = build(field, [contourLayer(undefined)]).out;
    expect(build(field, [contourLayer(null)]).out).toEqual(plain);
    expect(build(field, [contourLayer({ mode: 'exclude', elevation: null, slope: null, polygons: [] })]).out).toEqual(plain);
  });

  it('masks one layer and not another of the same technique', () => {
    const { out, mapper } = build(field, [contourLayer(band, 'L1'), contourLayer(null, 'L2')]);
    const masked = out.filter((l) => l.id.endsWith('@L1'));
    const free = out.filter((l) => l.id.endsWith('@L2'));
    expect(Math.min(...radii(masked, mapper))).toBeGreaterThan(radiusOf(65) - 0.7);
    expect(Math.min(...radii(free, mapper))).toBeLessThan(radiusOf(65) - 1);
  });

  it('masks a layer draped on the relief, and leaves the ridge lines alone', () => {
    const ridges = { id: 'L1', technique: 'ridgeline', options: { rowCount: 10 }, pens: {} };
    const points = (out, suffix) =>
      out.filter((l) => l.id.endsWith(suffix)).reduce((n, l) => n + l.polylines.reduce((m, p) => m + p.length, 0), 0);
    const free = build(field, [ridges, contourLayer(null, 'L2')], { drape: true }).out;
    const masked = build(field, [ridges, contourLayer(band, 'L2')], { drape: true }).out;
    expect(points(masked, '@L2')).toBeGreaterThan(0);
    expect(points(masked, '@L2')).toBeLessThan(points(free, '@L2'));
    expect(masked.filter((l) => l.id.endsWith('@L1'))).toEqual(free.filter((l) => l.id.endsWith('@L1')));
  });
});

describe('a masked layer with a render cache', () => {
  const field = coneField(SIZE, SIZE);
  const mask = (lo, hi) => ({ mode: 'include', elevation: [lo, hi], slope: null, polygons: [] });

  it('does not return the lines of another mask', () => {
    const cache = createRenderCache();
    const first = build(field, [contourLayer(mask(25, 65))], { cache }).out;
    const second = build(field, [contourLayer(mask(65, 95))], { cache }).out;
    expect(second).not.toEqual(first);
    expect(second).toEqual(build(field, [contourLayer(mask(65, 95))]).out);
    // Back to the first: from the cache, and still right.
    expect(build(field, [contourLayer(mask(25, 65))], { cache }).out).toEqual(first);
  });

  it('keeps every masked layer of a sheet, not just the last two', () => {
    const cache = createRenderCache();
    const layers = [[5, 25], [25, 45], [45, 65], [65, 85], [85, 100]]
      .map(([lo, hi], i) => contourLayer(mask(lo, hi), `L${i + 1}`));
    build(field, layers, { cache });
    const warm = cache.stats();
    // An unchanged sheet, as after a change to something else: nothing drawn again.
    build(field, layers, { cache });
    expect(cache.stats().misses).toBe(warm.misses);
  });

  it('keeps lines for the same mask and runs again for a changed one', () => {
    const cache = createRenderCache();
    build(field, [contourLayer(mask(25, 65))], { cache });
    const before = cache.stats();
    build(field, [contourLayer(mask(25, 65))], { cache });
    const same = cache.stats();
    expect(same.misses).toBe(before.misses);
    build(field, [contourLayer(mask(25, 60))], { cache });
    expect(cache.stats().misses).toBeGreaterThan(same.misses);
  });

  it('adds nothing to the cache for a null mask', () => {
    const a = createRenderCache();
    const b = createRenderCache();
    build(field, [contourLayer(undefined)], { cache: a });
    build(field, [contourLayer(null)], { cache: b });
    expect(b.stats()).toEqual(a.stats());
  });
});
