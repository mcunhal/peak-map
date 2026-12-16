import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ALGORITHMS } from './algorithms/index';
import { buildTerrainLayers } from './composite';
import { buildHorizonLayers, HORIZON_DEFAULTS } from './horizon';
import { createPage, createPageMapper } from './page';
import { createHeightField, computeRange } from './heightField';
import { applyPens } from './pens';
import { cameraForTarget, createHorizonRegion, liftWeight } from '../dem/horizonRegion';

/**
 * A technique may have more than one pen: each group names its slot and is
 * drawn with that slot's pen, unweighted, in both views, and a restyle finds it
 * by its own penRef. Registered here for the test only.
 */
const ID = 'test-two-pens';

beforeAll(() => {
  ALGORITHMS[ID] = {
    id: ID,
    name: 'Two pens',
    description: 'test',
    planar: true,
    family: 'lines',
    pens: [{ slot: ID, label: 'First' }, { slot: `${ID}-second`, label: 'Second' }],
    options: [],
    defaults: {},
    run(field) {
      const { width: w, height: h } = field;
      const across = [];
      const down = [];
      // A vertex every sample, as real strokes have: the camera view keeps the
      // runs of vertices it can see.
      const run = (n, at) => Array.from({ length: n }, (_, i) => at(i + 1)).flat();
      for (let y = 2; y < h - 2; y += 4) across.push(run(w - 2, (x) => [x, y]));
      for (let x = 2; x < w - 2; x += 4) down.push(run(h - 2, (y) => [x, y]));
      return [
        { name: 'first', slot: ID, polylines: across },
        { name: 'second', slot: `${ID}-second`, polylines: down },
      ];
    },
  };
});

afterAll(() => {
  delete ALGORITHMS[ID];
});

const PEN_A = { color: '#aa0000', width: 0.3 };
const PEN_B = { color: '#0000aa', width: 0.7 };
const layer = { id: 'L4', technique: ID, options: {}, pens: { [ID]: PEN_A, [`${ID}-second`]: PEN_B } };

function plainField(w = 60, h = 40) {
  const data = new Float32Array(w * h);
  for (let i = 0; i < data.length; ++i) data[i] = 100 + (i % w);
  return createHeightField({ width: w, height: h, data, bbox: { west: -10, south: 40, east: -9, north: 41 } });
}

const expectTwoPens = (out) => {
  const first = out.find((l) => l.id.startsWith('first'));
  const second = out.find((l) => l.id.startsWith('second'));
  expect(first).toMatchObject({ penColor: PEN_A.color, penWidth: PEN_A.width, penRef: `layer:L4/${ID}` });
  expect(second).toMatchObject({ penColor: PEN_B.color, penWidth: PEN_B.width, penRef: `layer:L4/${ID}-second` });
  // Unweighted: one pass each, whatever "Heavier lines by" says.
  expect(first.passes ?? 1).toBe(1);
  expect(second.passes ?? 1).toBe(1);
  return { first, second };
};

describe('a technique with two pens', () => {
  it('draws each group in its own pen in the map view', () => {
    const field = plainField();
    const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });
    const out = buildTerrainLayers({ field, mapper: createPageMapper(page, field), layers: [layer], sheetOptions: {} });
    const { first, second } = expectTwoPens(out);
    expect(first.id).toBe('first@L4');
    expect(second.id).toBe('second@L4');
  });

  it('restyles each group from its own slot', () => {
    const field = plainField();
    const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });
    const out = buildTerrainLayers({ field, mapper: createPageMapper(page, field), layers: [layer], sheetOptions: {} });
    const green = { color: '#00aa00', width: 0.5 };
    const restyled = applyPens(out, { layers: [{ id: 'L4', pens: { [ID]: PEN_A, [`${ID}-second`]: green } }] });
    expect(restyled.find((l) => l.id === 'first@L4').penColor).toBe(PEN_A.color);
    expect(restyled.find((l) => l.id === 'second@L4')).toMatchObject({ penColor: green.color, penWidth: green.width });
  });

  it('draws each group in its own pen in the camera view', () => {
    const frameWidth = 30000;
    const cam = cameraForTarget({ lng: -7.6, lat: 40.33, heading: 0, lookDown: 35, altitude: 20500, frameWidth });
    const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });
    const liftMm = 26 * liftWeight(cam.pitch);
    const camera = {
      ...HORIZON_DEFAULTS, ...cam, frameWidth,
      maxDistance: Math.max(40000, cam.targetAhead * 1.6 + frameWidth), exaggeration: 1.5,
      smoothing: 0.9 * (frameWidth / page.drawable.width),
    };
    const region = createHorizonRegion({
      lng: cam.lng, lat: cam.lat, heading: 0, fov: cam.fov, pitch: cam.pitch, altitude: cam.altitude,
      aspect: page.drawable.width / page.drawable.height, maxDistance: camera.maxDistance, exaggeration: 1.5,
      liftFraction: liftMm / page.drawable.height, targetAhead: cam.targetAhead,
    });
    const w = 200;
    const h = 300;
    const data = new Float32Array(w * h);
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) data[r * w + c] = 800 + 300 * Math.sin(c / 19) * Math.cos(r / 27);
    const field = createHeightField({ width: w, height: h, data, region });
    const range = computeRange(field, {});
    camera.liftMmPerMetre = liftMm / range.heightRange;
    camera.liftBase = range.minHeight;
    const { layers: out } = buildHorizonLayers({ field, region, page, layers: [layer], sheetOptions: {}, camera, pens: {}, tracks: [] });
    expectTwoPens(out.filter((l) => l.id !== "skyline"));
  });
});
