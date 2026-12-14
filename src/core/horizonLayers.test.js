import { describe, it, expect } from 'vitest';
import { cameraForTarget, createHorizonRegion, liftWeight } from '../dem/horizonRegion';
import { buildHorizonLayers, HORIZON_DEFAULTS } from './horizon';
import { createPage } from './page';
import { createHeightField, computeRange } from './heightField';
import { createRenderCache } from './renderCache';

/**
 * The camera view drawing a list of layers: a layer's settings are its own
 * (line count, contour interval, tanaka classes, hatching), ids carry the layer,
 * and one layer per technique gives what the old shared bag gave.
 * The scene is the one in horizonGeneric.test.js, kept small: the screen buffers
 * are the expensive part, so they are built at 2 px per mm and kept in a cache.
 */
function hills(region, w, h) {
  const data = new Float32Array(w * h);
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      data[r * w + c] = 800 + 600 * Math.sin(c / 19) * Math.cos(r / 27) + 300 * Math.sin((c + r) / 6);
    }
  }
  return createHeightField({ width: w, height: h, data, region });
}

function scene({ lookDown = 35, altitude = 20500 } = {}) {
  const frameWidth = 30000;
  const cam = cameraForTarget({ lng: -7.6, lat: 40.33, heading: 0, lookDown, altitude, frameWidth });
  const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });
  const liftMm = 26 * liftWeight(cam.pitch);
  const camera = {
    ...HORIZON_DEFAULTS,
    ...cam,
    frameWidth,
    maxDistance: Math.max(40000, cam.targetAhead * 1.6 + frameWidth),
    exaggeration: 1.5,
    smoothing: 0.9 * (frameWidth / page.drawable.width),
    pxPerMm: 2,
  };
  const region = createHorizonRegion({
    lng: cam.lng, lat: cam.lat, heading: 0, fov: cam.fov, pitch: cam.pitch, altitude: cam.altitude,
    aspect: page.drawable.width / page.drawable.height, maxDistance: camera.maxDistance, exaggeration: 1.5,
    liftFraction: liftMm / page.drawable.height, targetAhead: cam.targetAhead,
  });
  const field = hills(region, 100, 150);
  const range = computeRange(field, {});
  camera.liftMmPerMetre = liftMm / range.heightRange;
  camera.liftBase = range.minHeight;
  return { field, region, page, camera };
}

const { field, region, page, camera } = scene();
const cache = createRenderCache();

const PEN_A = { color: '#aa0000', width: 0.3 };
const PEN_B = { color: '#0000aa', width: 0.6 };
const SHEET = { heightScale: 26 };

const layer = (id, technique, options = {}, pen = null) => ({
  id,
  technique,
  options: { ...SHEET, ...options },
  pens: pen ? { [technique]: pen } : {},
});

const draw = (layers, extra = {}) =>
  buildHorizonLayers({
    field, region, page, camera, cache, layers, sheetOptions: SHEET, ...extra,
  }).layers;

const drawLegacy = (ids, options, extra = {}) =>
  buildHorizonLayers({
    field, region, page, camera, cache, algorithmIds: ids, algorithmOptions: options, ...extra,
  }).layers;

const byId = (layers, id) => layers.find((l) => l.id === id);
const lines = (layer) => (layer ? layer.polylines.length : 0);
const withoutSuffix = (id) => id.replace(/@L\d+$/, '');

describe('buildHorizonLayers with a list of layers', () => {
  it('gives two ridge-line layers their own line counts and pens', () => {
    const layers = draw([
      layer('L1', 'ridgeline', { rowCount: 30 }, PEN_A),
      layer('L2', 'ridgeline', { rowCount: 90 }, PEN_B),
    ]).filter((l) => l.id !== 'skyline');
    expect(layers.map((l) => l.id)).toEqual(['ridgeline@L1', 'ridgeline@L2']);
    const [sparse, dense] = layers;
    expect(dense.polylines.length).toBeGreaterThan(sparse.polylines.length);
    expect([sparse.penColor, sparse.penWidth]).toEqual([PEN_A.color, PEN_A.width]);
    expect([dense.penColor, dense.penWidth]).toEqual([PEN_B.color, PEN_B.width]);
    expect(sparse.penRef).toBe('layer:L1/ridgeline');
    expect(dense.penRef).toBe('layer:L2/ridgeline');
  });

  it('reads the spacing of a ridge-line layer from that layer', () => {
    const layers = draw([
      layer('L1', 'ridgeline', { rowCount: 60, ridgeSpacing: 2 }, PEN_A),
      layer('L2', 'ridgeline', { rowCount: 60, ridgeSpacing: 6 }, PEN_B),
    ]);
    expect(lines(byId(layers, 'ridgeline@L1'))).toBeGreaterThan(lines(byId(layers, 'ridgeline@L2')));
  });

  it('shares the work of identical layers: same rows, same lines', () => {
    const layers = draw([
      layer('L1', 'ridgeline', { rowCount: 40 }, PEN_A),
      layer('L2', 'ridgeline', { rowCount: 40 }, PEN_B),
    ]);
    expect(byId(layers, 'ridgeline@L1').polylines).toEqual(byId(layers, 'ridgeline@L2').polylines);
  });

  it('keeps two contours layers apart: own intervals, pens and ids', () => {
    const layers = draw([
      layer('L1', 'contours', { interval: 40 }, PEN_A),
      layer('L2', 'contours', { interval: 160 }, PEN_B),
    ]).filter((l) => l.id !== 'skyline');
    expect(layers.map((l) => l.id)).toEqual(['contours@L1', 'contours@L2']);
    const [fine, coarse] = layers;
    expect(fine.polylines.length).toBeGreaterThan(coarse.polylines.length);
    expect([fine.penColor, coarse.penColor]).toEqual([PEN_A.color, PEN_B.color]);
    expect([fine.penRef, coarse.penRef]).toEqual(['layer:L1/contours', 'layer:L2/contours']);
  });

  it('puts the band before the layer in the id', () => {
    const layers = draw(
      [layer('L2', 'contours-by-level', { interval: 80 }, PEN_A)],
      { camera: { ...camera, depthBands: 2 } },
    ).filter((l) => l.id !== 'skyline');
    expect(layers.length).toBeGreaterThan(0);
    for (const l of layers) {
      expect(l.id).toMatch(/^(contours|index-contours)-(near|far)@L2$/);
      expect(l.label).toBe(l.id);
      expect(l.penRef).toBe('layer:L2/contours-by-level');
    }
    expect(layers.some((l) => l.id.startsWith('index-contours'))).toBe(true);
  });

  it('suffixes the tanaka classes', () => {
    const layers = draw([layer('L3', 'tanaka', { interval: 80, classes: 3 }, PEN_A)])
      .filter((l) => l.id !== 'skyline');
    expect(layers.length).toBeGreaterThan(0);
    for (const l of layers) expect(l.id).toMatch(/^tanaka-\d@L3$/);
  });
});

describe('skyline pen', () => {
  // Looking out near level, so there is sky above the ground and a skyline to draw.
  const low = scene({ lookDown: 6, altitude: 2500 });
  const lowCache = createRenderCache();
  const skylinePen = (layers, pens = {}) => {
    const sky = byId(
      draw(layers, { ...low, cache: lowCache, pens }),
      'skyline'
    );
    expect(sky).toBeTruthy();
    expect(sky.penRef).toBe('skyline');
    return [sky.penColor, sky.penWidth];
  };
  const ridge = (id, pen) => layer(id, 'ridgeline', { rowCount: 20 }, pen);
  const contours = layer('L9', 'contours', { interval: 100 }, { color: '#999999', width: 0.2 });

  it('is the sheet skyline pen first', () => {
    const own = { color: '#123456', width: 0.8 };
    expect(skylinePen([ridge('L1', PEN_A)], { skyline: own, algorithmPens: { skyline: PEN_B } }))
      .toEqual([own.color, own.width]);
  });

  it('then the old skyline pen', () => {
    expect(skylinePen([ridge('L1', PEN_A)], { algorithmPens: { skyline: PEN_B } }))
      .toEqual([PEN_B.color, PEN_B.width]);
  });

  it('then the first ridge-line layer', () => {
    expect(skylinePen([contours, ridge('L2', PEN_B), ridge('L3', PEN_A)]))
      .toEqual([PEN_B.color, PEN_B.width]);
  });

  it('then the terrain pen, with no ridge-line layer', () => {
    expect(skylinePen([contours], { terrain: PEN_A })).toEqual([PEN_A.color, PEN_A.width]);
  });
});

/**
 * One layer per technique, with the old shared bag as the layer's options, draws
 * the old lines. Only ids and pen references differ.
 */
describe('one layer per technique matches the old input', () => {
  const bag = { ...SHEET, rowCount: 40, interval: 90, count: 12, classes: 3, spacing: 1.6, dotSpacing: 1.4, dotLength: 0.3, toneLevels: 3 };
  const strip = (layers) => layers.map((l) => ({
    id: withoutSuffix(l.id),
    polylines: l.polylines,
    penWidth: l.penWidth,
    passes: l.passes,
    dots: l.dots,
  }));
  const cases = [
    ['ridgeline', 'ridgeline', {}],
    ['contours', 'contours', {}],
    ['contours-by-level', 'contours-by-level', {}],
    ['tanaka', 'tanaka', {}],
    ['hillshade-hatching, hatch', 'hillshade-hatching', { toneStyle: 'hatch' }],
    ['hillshade-hatching, dots', 'hillshade-hatching', { toneStyle: 'dots' }],
  ];
  for (const [name, technique, extra] of cases) {
    it(name, () => {
      const options = { ...bag, ...extra };
      const legacy = drawLegacy([technique], options);
      const layers = draw([{ id: 'L1', technique, options, pens: {} }]);
      expect(layers.filter((l) => l.id !== 'skyline').length).toBeGreaterThan(0);
      expect(strip(layers)).toEqual(strip(legacy));
      expect(legacy.find((l) => l.penRef === `algorithm:${technique}`)).toBeTruthy();
      for (const l of layers.filter((x) => x.id !== 'skyline')) {
        expect(l.penRef).toBe(`layer:L1/${technique}`);
        expect(l.id.endsWith('@L1')).toBe(true);
      }
    });
  }
});
