import { describe, it, expect } from 'vitest';
import { buildTerrainLayers } from './composite';
import { buildHorizonLayers, HORIZON_DEFAULTS } from './horizon';
import { createPage, createPageMapper } from './page';
import { createHeightField, computeRange } from './heightField';
import { defaultLayerOptions } from './layerOptions';
import { ALGORITHMS } from './algorithms';
import { cameraForTarget, createHorizonRegion, liftWeight } from '../dem/horizonRegion';

/**
 * The five techniques that came with the layer stack (curvature, cast shadow,
 * cross-hatch, rock and scree, ridges and valleys), each driven the way the app
 * drives a layer: request-form options in millimetres, one distinct pen per slot,
 * in the map view, the draped map view and the camera view.
 */
const TECHNIQUES = ['curvature', 'cast-shadow', 'cross-hatch', 'rock-scree', 'ridges-valleys'];

const SHEET = { heightScale: 25, smoothSteps: 1, occlude: true, azimuth: 315 };

// Per-technique overrides, chosen so that each one draws something on the fields below.
const OVERRIDES = {
  curvature: { separation: 2 },
  'cast-shadow': { shadowAltitude: 8, shadowSpacing: 1 },
  'cross-hatch': { crossSpacing: 1.5 },
  // Real degrees need real ground cell sizes, which the fields have through their bbox/region.
  'rock-scree': { screeSlope: 12, cliffSlope: 25, rockSpacing: 1 },
  'ridges-valleys': { featureMinLength: 3, featureThreshold: 0.1 },
};

// The setting each technique's camera-view test changes, and to what.
const MAIN = {
  curvature: ['separation', 2, 6],
  'cast-shadow': ['shadowSpacing', 1, 3],
  'cross-hatch': ['crossSpacing', 1.5, 5],
  'rock-scree': ['rockSpacing', 1, 4],
  // Camera-view ridge lines are long: 3 and 40 mm drop nothing (10 ridges, 11 valleys either way), 200 mm drops some.
  'ridges-valleys': ['featureMinLength', 3, 200],
};

const penFor = (slot, i) => ({ color: `#${(0x110000 * (i + 1) + 0x0000aa).toString(16).padStart(6, '0')}`, width: 0.2 + 0.1 * (i + 1) });

/** A request-form layer with every one of the technique's slots in a distinct pen. */
function layerFor(technique, overrides = {}, extra = {}) {
  const slots = ALGORITHMS[technique].pens.map((p) => p.slot);
  const pens = {};
  slots.forEach((slot, i) => { pens[slot] = penFor(slot, i); });
  return {
    id: 'L1',
    technique,
    options: { ...SHEET, ...defaultLayerOptions(technique), ...OVERRIDES[technique], ...overrides },
    pens,
    ...extra,
  };
}

const slotsOf = (technique) => ALGORITHMS[technique].pens.map((p) => p.slot);

/** Every coordinate, as [x, y] pairs; polylines are flat [x, y, x, y, ...]. */
function* points(layers) {
  for (const layer of layers) {
    for (const line of layer.polylines) {
      for (let i = 0; i + 1 < line.length; i += 2) yield [line[i], line[i + 1]];
    }
  }
}

const ink = (layers) => {
  let n = 0;
  for (const layer of layers) for (const line of layer.polylines) n += line.length;
  return n;
};

const signature = (layers) =>
  JSON.stringify(layers.map((l) => [l.id, l.polylines.map((p) => Array.from(p, (v) => Math.round(v * 100)))]));

function extent(layers) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of points(layers)) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return { width: x1 - x0, height: y1 - y0 };
}

function expectInside(layers, page, slack = 0.5) {
  const { x, y, width, height } = page.drawable;
  let bad = null;
  for (const [px, py] of points(layers)) {
    if (px < x - slack || px > x + width + slack || py < y - slack || py > y + height + slack) { bad = [px, py]; break; }
  }
  expect(bad, `a point outside the drawable area ${JSON.stringify(page.drawable)}`).toBeNull();
}

/** Each output layer carries one of the technique's slots, with that slot's pen. */
function expectPens(layers, layer, technique) {
  const slots = slotsOf(technique);
  expect(layers.length).toBeGreaterThan(0);
  for (const out of layers) {
    expect(out.id.endsWith('@L1'), out.id).toBe(true);
    const slot = slots.find((s) => out.penRef === `layer:L1/${s}`);
    expect(slot, `penRef ${out.penRef}`).toBeDefined();
    expect(out.penColor).toBe(layer.pens[slot].color);
    expect(out.penWidth).toBe(layer.pens[slot].width);
    expect(out.passes ?? 1).toBeLessThanOrEqual(1);
  }
}

// ---------------------------------------------------------------------------
// Map view
// ---------------------------------------------------------------------------

/**
 * Two lopsided hills on a swell, 120 x 90 samples over a small box (about 10 km
 * across) so the ground cells are real and the slopes are tens of degrees.
 */
function mapField(w = 120, h = 90) {
  const data = new Float32Array(w * h);
  const bump = (x, y, cx, cy, sx, sy, p) => p * Math.exp(-(((x - cx) / sx) ** 2 + ((y - cy) / sy) ** 2) / 2);
  for (let y = 0; y < h; ++y) {
    for (let x = 0; x < w; ++x) {
      data[y * w + x] =
        400 + bump(x, y, w * 0.6, h * 0.35, w * 0.16, h * 0.1, 1000) +
        bump(x, y, w * 0.3, h * 0.62, w * 0.08, h * 0.17, 700) +
        60 * Math.sin(x / 7) * Math.cos(y / 9) + 2 * x;
    }
  }
  return createHeightField({ width: w, height: h, data, bbox: { west: -8.05, south: 40.0, east: -7.95, north: 40.075 } });
}

describe('the five techniques in the map view', () => {
  const field = mapField();
  const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });
  const mapper = createPageMapper(page, field);
  const draw = (layers, extra = {}) =>
    buildTerrainLayers({ field, mapper, layers, sheetOptions: SHEET, weightMode: 'passes', weightPasses: 3, ...extra });

  for (const technique of TECHNIQUES) {
    describe(technique, () => {
      const layer = layerFor(technique);
      const flat = draw([layer]);

      it('draws in the layer\'s pens, unweighted, inside the sheet', () => {
        expect(ink(flat)).toBeGreaterThan(0);
        expectPens(flat, layer, technique);
        expectInside(flat, page);
      });

      it('is lifted onto the relief when draped, and still inside the sheet', () => {
        const ridge = { id: 'L0', technique: 'ridgeline', options: { ...SHEET, rowCount: 30 }, pens: { ridgeline: { color: '#000000', width: 0.3 } } };
        const draped = draw([ridge, layer], { drape: true }).filter((l) => l.id.endsWith('@L1'));
        expect(ink(draped)).toBeGreaterThan(0);
        expect(signature(draped)).not.toBe(signature(flat));
        expectInside(draped, page);
      });

      it('draws less ink with an elevation band excluded', () => {
        const masked = draw([{ ...layer, mask: { mode: 'exclude', elevation: [0, 800], slope: null, polygons: [] } }]);
        expect(ink(masked)).toBeLessThan(ink(flat));
      });
    });
  }

  it('keeps the scree as dots and the rock as strokes', () => {
    const out = draw([layerFor('rock-scree')]);
    const scree = out.find((l) => l.penRef === 'layer:L1/rock-scree-dots');
    const rock = out.find((l) => l.penRef === 'layer:L1/rock-scree');
    expect(scree?.polylines.length).toBeGreaterThan(0);
    expect(scree.dots).toBe(true);
    expect(rock?.polylines.length).toBeGreaterThan(0);
    expect(rock.dots).toBeFalsy();
  });

  for (const technique of ['cast-shadow', 'cross-hatch']) {
    it(`${technique} follows the light`, () => {
      const at = (azimuth) => draw([layerFor(technique, { azimuth })]);
      expect(signature(at(45))).not.toBe(signature(at(225)));
    });
  }
});

// ---------------------------------------------------------------------------
// Camera view
// ---------------------------------------------------------------------------

function hills(region, w, h) {
  const data = new Float32Array(w * h);
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      data[r * w + c] = 800 + 600 * Math.sin(c / 19) * Math.cos(r / 27) + 300 * Math.sin((c + r) / 6);
    }
  }
  return createHeightField({ width: w, height: h, data, region });
}

function scene() {
  const frameWidth = 30000;
  const cam = cameraForTarget({ lng: -7.6, lat: 40.33, heading: 0, lookDown: 35, altitude: 20500, frameWidth });
  const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });
  const liftMm = 26 * liftWeight(cam.pitch);
  const camera = {
    ...HORIZON_DEFAULTS, ...cam, frameWidth,
    maxDistance: Math.max(40000, cam.targetAhead * 1.6 + frameWidth),
    exaggeration: 1.5,
    smoothing: 0.9 * (frameWidth / page.drawable.width),
  };
  const region = createHorizonRegion({
    lng: cam.lng, lat: cam.lat, heading: 0, fov: cam.fov, pitch: cam.pitch, altitude: cam.altitude,
    aspect: page.drawable.width / page.drawable.height, maxDistance: camera.maxDistance, exaggeration: 1.5,
    liftFraction: liftMm / page.drawable.height, targetAhead: cam.targetAhead,
  });
  const field = hills(region, 200, 300);
  const range = computeRange(field, {});
  camera.liftMmPerMetre = liftMm / range.heightRange;
  camera.liftBase = range.minHeight;
  return { field, region, page, camera };
}

describe('the five techniques in the camera view', () => {
  const { field, region, page, camera } = scene();
  const draw = (layers, sheetOptions = SHEET) =>
    buildHorizonLayers({ field, region, page, layers, sheetOptions, camera, pens: {}, tracks: [] })
      .layers.filter((l) => l.id !== 'skyline');

  for (const technique of TECHNIQUES) {
    describe(technique, () => {
      const layer = layerFor(technique);
      const out = draw([layer]);

      it('spans the sheet, in the layer\'s pens', () => {
        expectPens(out, layer, technique);
        const { width, height } = extent(out);
        expect(width).toBeGreaterThan(0.8 * page.drawable.width);
        expect(height).toBeGreaterThan(0.5 * page.drawable.height);
      });

      it('draws less ink with an elevation band excluded', () => {
        const masked = draw([{ ...layer, mask: { mode: 'exclude', elevation: [600, 1000], slope: null, polygons: [] } }]);
        expect(ink(masked)).toBeLessThan(ink(out));
      });

      it('answers to its main millimetre setting', () => {
        const [key, a, b] = MAIN[technique];
        const drawn = (v) => draw([layerFor(technique, { [key]: v })]);
        expect(signature(drawn(a))).not.toBe(signature(drawn(b)));
      });
    });
  }

  it('keeps the scree as dots', () => {
    const scree = draw([layerFor('rock-scree')]).find((l) => l.penRef === 'layer:L1/rock-scree-dots');
    expect(scree?.polylines.length).toBeGreaterThan(0);
    expect(scree.dots).toBe(true);
  });

  for (const technique of ['cast-shadow', 'cross-hatch']) {
    it(`${technique} follows the light`, () => {
      const at = (azimuth) => draw([layerFor(technique, { azimuth })], { ...SHEET, azimuth });
      expect(signature(at(45))).not.toBe(signature(at(225)));
    });
  }
});
