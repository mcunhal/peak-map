import { describe, it, expect } from 'vitest';
import { cameraForTarget, createHorizonRegion, liftWeight } from '../dem/horizonRegion';
import { buildHorizonLayers, HORIZON_DEFAULTS } from './horizon';
import { createPage } from './page';
import { createHeightField, computeRange } from './heightField';

/**
 * Algorithms the camera view has no special case for are computed on the
 * ground and kept where they are seen. Their visible runs were once converted
 * to millimetres twice, which drew them a quarter size in the sheet's top-left
 * corner while the special-cased ones (contours, ridge lines) filled it.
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

function scene() {
  const frameWidth = 30000;
  const cam = cameraForTarget({ lng: -7.6, lat: 40.33, heading: 0, lookDown: 35, altitude: 20500, frameWidth });
  const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });
  const liftMm = 26 * liftWeight(cam.pitch);
  const camera = {
    ...HORIZON_DEFAULTS,
    ...cam,
    frameWidth,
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

function extent(layers) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const layer of layers) {
    for (const p of layer.polylines) {
      for (let i = 0; i + 1 < p.length; i += 2) {
        x0 = Math.min(x0, p[i]);
        x1 = Math.max(x1, p[i]);
        y0 = Math.min(y0, p[i + 1]);
        y1 = Math.max(y1, p[i + 1]);
      }
    }
  }
  return { width: x1 - x0, height: y1 - y0 };
}

describe('ground-computed algorithms in the camera view', () => {
  const { field, region, page, camera } = scene();
  for (const id of ['hachures', 'hachures-lehmann', 'drainage']) {
    it(`${id} spans the sheet, not a corner of it`, () => {
      const { layers } = buildHorizonLayers({
        field, region, page, algorithmIds: [id], algorithmOptions: {}, camera, pens: {}, tracks: [],
      });
      const { width, height } = extent(layers);
      expect(width).toBeGreaterThan(0.8 * page.drawable.width);
      expect(height).toBeGreaterThan(0.5 * page.drawable.height);
    });
  }
});

/**
 * The weighted algorithms draw two or three groups, the heavier ones with more
 * ink. The camera view once poured them all into one layer, so "Heavier lines
 * by" and the light on the Lehmann hachures were controls that did nothing.
 */
describe('weighted ground-computed algorithms in the camera view', () => {
  const { field, region, page, camera } = scene();
  const draw = (id, extra = {}) =>
    buildHorizonLayers({
      field, region, page, algorithmIds: [id], camera, pens: {}, tracks: [],
      algorithmOptions: { riverCatchment: 0.3, ...extra.options }, ...extra.args,
    }).layers.filter((l) => l.id !== 'skyline');

  it('draws shadowed hachures with more passes than lit ones', () => {
    const layers = draw('hachures-lehmann');
    expect(layers.map((l) => l.id)).toEqual(['hachures-light', 'hachures-shadow']);
    expect(layers[1].passes).toBeGreaterThan(layers[0].passes);
  });

  it('follows the light', () => {
    const ink = (azimuth) => draw('hachures-lehmann', { options: { azimuth } })[1].polylines.length;
    expect(ink(45)).not.toBe(ink(225));
  });

  it('takes a wider pen for major rivers when asked', () => {
    const layers = draw('drainage', { args: { weightMode: 'pen' } });
    const width = (id) => layers.find((l) => l.id === id).penWidth;
    expect(width('rivers-major')).toBeGreaterThan(width('rivers'));
  });

  it('keeps one layer, named for the algorithm, where there is one group', () => {
    expect(draw('hachures').map((l) => l.id)).toEqual(['hachures']);
  });
});
