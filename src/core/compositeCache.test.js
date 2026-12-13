import { describe, it, expect } from 'vitest';
import { buildTerrainLayers, ALGORITHM_OPTION_KEYS, algorithmCacheKey } from './composite';
import { buildHorizonLayers } from './horizon';
import { createRenderCache } from './renderCache';
import { createPage, createPageMapper } from './page';
import { createHeightField } from './heightField';
import { listAlgorithms, renderTerrain, getAlgorithm } from './algorithms/index';
import { createHorizonRegion } from '../dem/horizonRegion';

function terrain(w, h) {
  const data = new Float32Array(w * h);
  const bump = (x, y, cx, cy, s, p) => p * Math.exp(-(((x - cx) ** 2 + (y - cy) ** 2) / (2 * s * s)));
  for (let y = 0; y < h; ++y) {
    for (let x = 0; x < w; ++x) {
      data[y * w + x] =
        bump(x, y, w * 0.6, h * 0.35, w * 0.14, 1300) +
        bump(x, y, w * 0.3, h * 0.62, w * 0.11, 900) +
        60 * Math.sin(x / 9) * Math.cos(y / 11);
    }
  }
  return createHeightField({ width: w, height: h, data });
}

const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });
const ids = listAlgorithms().map((a) => a.id);

function build(field, extra) {
  return buildTerrainLayers({ field, mapper: createPageMapper(page, field), ...extra });
}

describe('buildTerrainLayers with a cache', () => {
  const field = terrain(70, 50);

  for (const drape of [false, true]) {
    it(`cached output equals uncached, every algorithm, ${drape ? 'draped' : 'flat'}`, () => {
      for (const id of ids) {
        const args = { algorithmIds: [id, id === 'contours' ? 'hachures' : 'contours'], drape };
        const plain = build(field, args);
        const cache = createRenderCache();
        const first = build(field, { ...args, cache });
        const again = build(field, { ...args, cache });
        expect(first, id).toEqual(plain);
        expect(again, id).toEqual(plain);
        expect(cache.stats().hits, id).toBeGreaterThan(0);
      }
    });
  }

  it('changing one algorithm\'s option re-runs only that algorithm', () => {
    for (const drape of [false, true]) {
      const cache = createRenderCache();
      const args = { algorithmIds: ['contours', 'hachures'], drape };
      const first = build(field, { ...args, algorithmOptions: { interval: 100 }, cache });
      const before = cache.stats();
      const second = build(field, { ...args, algorithmOptions: { interval: 200 }, cache });
      const after = cache.stats();
      // contours re-ran; the blur and the hachures did not.
      expect(after.misses - before.misses).toBe(1);
      expect(after.hits - before.hits).toBe(2);
      const hachures = (layers) => layers.filter((l) => l.id === 'hachures');
      expect(hachures(second)).toEqual(hachures(first));
      expect(second).toEqual(build(field, { ...args, algorithmOptions: { interval: 200 } }));
      expect(second).not.toEqual(first);
    }
  });

  it('a different smoothing is a different surface', () => {
    const cache = createRenderCache();
    const args = { algorithmIds: ['contours'] };
    const a = build(field, { ...args, algorithmOptions: { smoothing: 0.5 }, cache });
    const b = build(field, { ...args, algorithmOptions: { smoothing: 2 }, cache });
    expect(b).toEqual(build(field, { ...args, algorithmOptions: { smoothing: 2 } }));
    expect(b).not.toEqual(a);
  });

  it('a different field never reuses another\'s lines', () => {
    const cache = createRenderCache();
    const other = terrain(70, 50);
    other.data[100] += 500;
    const a = build(field, { algorithmIds: ['contours'], cache });
    const b = build(other, { algorithmIds: ['contours'], cache });
    expect(b).toEqual(build(other, { algorithmIds: ['contours'] }));
    expect(a).toEqual(build(field, { algorithmIds: ['contours'] }));
  });

  it('options that are not plain data are computed uncached, not shared', () => {
    const cache = createRenderCache();
    const args = { algorithmIds: ['contours'], algorithmOptions: { interval: 100, onProgress: () => {} } };
    // `onProgress` is not read by the algorithm key, so it must not break caching...
    build(field, { ...args, cache });
    const { misses } = cache.stats();
    build(field, { ...args, cache });
    expect(cache.stats().misses).toBe(misses);
    // ...but an option the algorithm does read that holds a typed array must not be cached.
    const levels = new Float32Array([100, 300]);
    expect(algorithmCacheKey('contours', { interval: 100, levels })).toBeNull();
    expect(algorithmCacheKey('contours', { interval: 100, levels: [100] })).not.toBeNull();
  });

  it('does not change the cached lines when layers are made from them', () => {
    const cache = createRenderCache();
    const args = { algorithmIds: ['contours', 'ridgeline'], drape: true };
    const first = build(field, { ...args, cache });
    const frozen = JSON.stringify(first);
    // Deface the first result as a downstream step might; the cache must not feel it.
    for (const layer of first) for (const line of layer.polylines) line.fill(0);
    first.length = 0;
    expect(JSON.stringify(build(field, { ...args, cache }))).toBe(frozen);
  });
});

describe('what an algorithm\'s cache key leaves out', () => {
  // Leaving an option out of an algorithm's key is only safe if the algorithm
  // never reads it. Set every option the key omits to something else and the
  // lines must not move.
  const small = terrain(44, 36);
  // The options to try come from the algorithms' own defaults and from what their
  // code reads, not from the table under test: a key dropped from the table must
  // still be tried, or the check could not notice the drop.
  const every = [
    ...new Set([
      ...ids.flatMap((id) => Object.keys(getAlgorithm(id).defaults)),
      ...Object.values(ALGORITHM_OPTION_KEYS).flat(),
      'base', 'levels', 'chainTolerance', 'oceanLevel', 'testFactor', 'maxSteps', 'minMagnitude', 'maxLines',
      'recordSpacing', 'minSlope', 'maxSlope', 'gapFraction', 'shadowAt', 'maxLength', 'minRing',
      'minLakeShare', 'flatTolerance', 'minRiverLength', 'smoothing', 'minStroke', 'maxStroke', 'gap',
    ]),
  ].filter((key) => key !== 'groundCellSize');
  const candidates = [7, false, 'dots'];
  const bases = [{}, { toneStyle: 'dots' }, { hatchDirection: 'angle', useHillshade: false }];

  for (const id of ids) {
    it(`${id}: no omitted option changes its lines`, () => {
      const own = new Set(ALGORITHM_OPTION_KEYS[id]);
      for (const base of bases) {
        const baseline = JSON.stringify(renderTerrain(small, id, base));
        for (const key of every) {
          if (own.has(key)) continue;
          for (const value of candidates) {
            const changed = JSON.stringify(renderTerrain(small, id, { ...base, [key]: value }));
            expect(changed, `${id} read ${key}=${value}`).toBe(baseline);
          }
        }
      }
    });
  }
});

describe('buildHorizonLayers with a cache', () => {
  const region = createHorizonRegion({ lng: -7.6, lat: 40.3, heading: 30, fov: 60, nearDistance: 200, farDistance: 20000 });
  const W = 100;
  const H = 150;
  const data = new Float32Array(W * H);
  for (let y = 0; y < H; ++y) {
    const depth = region.depthAt(H, y);
    const e = region.pivotAt(H, y);
    for (let x = 0; x < W; ++x) {
      const across = e * region.slopeAt(W, x);
      data[y * W + x] =
        500 + 400 * Math.exp(-((depth - 6000) ** 2 + (across - 500) ** 2) / 2.5e6) +
        900 * Math.exp(-((depth - 14000) ** 2 + (across + 2000) ** 2) / 1.5e7);
    }
  }
  const field = createHeightField({ width: W, height: H, data });
  const horizonPage = { drawable: { x: 10, y: 10, width: 180, height: 120 } };
  const run = (extra) => buildHorizonLayers({ field, region, page: horizonPage, ...extra });

  it('cached output equals uncached', () => {
    const args = { algorithmIds: ['ridgeline', 'contours', 'hachures'], algorithmOptions: { oceanLevel: 520 } };
    const plain = run(args);
    const cache = createRenderCache();
    run({ ...args, cache });
    const again = run({ ...args, cache });
    expect(again.layers).toEqual(plain.layers);
    expect(again.points).toEqual(plain.points);
    expect(cache.stats().hits).toBeGreaterThan(0);
  });

  it('camera view reuses the buffers when only the contour interval changes', () => {
    const cache = createRenderCache();
    const args = { algorithmIds: ['contours', 'ridgeline'] };
    const first = run({ ...args, algorithmOptions: { interval: 100 }, cache });
    const before = cache.stats();
    const second = run({ ...args, algorithmOptions: { interval: 250 }, cache });
    const after = cache.stats();
    expect(after.misses).toBe(before.misses);
    expect(after.hits - before.hits).toBe(before.misses);
    expect(second.buffers).toBe(first.buffers);
    const ridge = (r) => r.layers.filter((l) => l.id === 'ridgeline');
    expect(ridge(second)).toEqual(ridge(first));
    const contours = (r) => r.layers.filter((l) => l.id === 'contours');
    expect(contours(second)).toEqual(contours(run({ ...args, algorithmOptions: { interval: 250 } })));
    expect(contours(second)).not.toEqual(contours(first));
  });

  it('moving the camera, or the sea level, makes new buffers', () => {
    const cache = createRenderCache();
    const first = run({ algorithmIds: ['ridgeline'], camera: { pitch: 20 }, cache });
    const tilted = run({ algorithmIds: ['ridgeline'], camera: { pitch: 35 }, cache });
    expect(tilted.buffers).not.toBe(first.buffers);
    expect(tilted.layers).toEqual(run({ algorithmIds: ['ridgeline'], camera: { pitch: 35 } }).layers);
    const sea = run({ algorithmIds: ['ridgeline'], algorithmOptions: { oceanLevel: 600 }, camera: { pitch: 20 }, cache });
    expect(sea.layers).toEqual(run({ algorithmIds: ['ridgeline'], algorithmOptions: { oceanLevel: 600 }, camera: { pitch: 20 } }).layers);
  });

  it('a camera setting that is not plain data is drawn uncached', () => {
    const cache = createRenderCache();
    const camera = { pitch: 20, onFrame: () => {} };
    const a = run({ algorithmIds: ['ridgeline'], camera, cache });
    const b = run({ algorithmIds: ['ridgeline'], camera, cache });
    expect(b.buffers).not.toBe(a.buffers);
    expect(b.layers).toEqual(a.layers);
  });
});
