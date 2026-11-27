import { describe, it, expect } from 'vitest';
import { cameraForTarget, createHorizonRegion, liftWeight } from '../dem/horizonRegion';
import { buildHorizonLayers, HORIZON_DEFAULTS } from './horizon';
import { createPage } from './page';
import { createHeightField, computeRange } from './heightField';

/**
 * Looking nearly straight down, the pivot the rows are measured from is
 * thousands of kilometres behind the camera. A margin taken as a share of that
 * distance, rather than of the span the sheet covers, once stopped the ridge
 * lines hundreds of kilometres short: from high up the sheet came out empty, and
 * from lower down its top quarter blank.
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

function render(lookDown, altitude) {
  const frameWidth = 50000;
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
  };
  const region = createHorizonRegion({
    lng: cam.lng, lat: cam.lat, heading: 0, fov: cam.fov, pitch: cam.pitch, altitude: cam.altitude,
    aspect: page.drawable.width / page.drawable.height, maxDistance: camera.maxDistance, exaggeration: 1.5,
    liftFraction: liftMm / page.drawable.height, targetAhead: cam.targetAhead,
  });
  const field = hills(region, 160, 240);
  const range = computeRange(field, {});
  camera.liftMmPerMetre = liftMm / range.heightRange;
  camera.liftBase = range.minHeight;
  const { layers } = buildHorizonLayers({
    field, region, page, algorithmIds: ['ridgeline'],
    algorithmOptions: { rowCount: 40, heightScale: 26 }, camera, pens: {}, tracks: [],
  });
  let lines = 0;
  let minY = Infinity;
  for (const layer of layers) {
    for (const p of layer.polylines) {
      lines += 1;
      for (let i = 1; i < p.length; i += 2) minY = Math.min(minY, p[i]);
    }
  }
  return { lines, minY, page };
}

describe('a camera looking nearly straight down', () => {
  for (const altitude of [8000, 100000]) {
    it(`draws ridge lines to the top of the sheet from ${altitude / 1000} km`, () => {
      const { lines, minY, page } = render(89, altitude);
      expect(lines).toBeGreaterThan(20);
      expect(minY).toBeLessThan(page.drawable.y + 0.1 * page.drawable.height);
    });
  }
});
