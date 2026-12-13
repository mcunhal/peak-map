import { describe, it, expect } from 'vitest';
import { buildTerrainLayers } from './composite';
import { buildHorizonLayers, HORIZON_DEFAULTS } from './horizon';
import { listAlgorithms } from './algorithms/index';
import { createPage, createPageMapper } from './page';
import { createHeightField, computeRange } from './heightField';
import { cameraForTarget, createHorizonRegion, liftWeight } from '../dem/horizonRegion';
import { applyPens } from './pens';

/**
 * Restyling the last render must equal rendering again with the new pens. If a
 * layer's pen cannot be expressed as penRef + resolvePen, this is where it shows.
 */
const ids = listAlgorithms().map((a) => a.id);

function pensFor(variant) {
  const hue = variant === 'A' ? 1 : 2;
  const w = variant === 'A' ? 0.2 : 0.6;
  const pen = (n, extra = 0) => ({ color: `#${hue}${n}${hue}${n}${hue}${n}`, width: Number((w + extra).toFixed(2)) });
  const algorithmPens = { skyline: pen(9, 0.15) };
  ids.forEach((id, i) => { algorithmPens[id] = pen(i % 8, i / 100); });
  algorithmPens.ridgeline = pen(7, 0.05);
  return { terrain: pen(8, 0.1), algorithmPens, tracks: [] };
}

function hills(w, h, region) {
  const data = new Float32Array(w * h);
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      data[r * w + c] = 800 + 600 * Math.sin(c / 19) * Math.cos(r / 27) + 300 * Math.sin((c + r) / 6);
    }
  }
  return createHeightField({ width: w, height: h, data, region });
}

const same = (layers) => layers.map(({ id, penColor, penWidth, passes, polylines }) => ({ id, penColor, penWidth, passes, polylines }));

describe('restyling equals re-rendering', () => {
  const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });
  const flatField = hills(90, 90);
  const mapper = createPageMapper(page, flatField);
  const A = pensFor('A');
  const B = pensFor('B');

  for (const weightMode of ['passes', 'pen']) {
    for (const drape of [false, true]) {
      it.each(ids)(`map view ${drape ? 'draped' : 'flat'}, ${weightMode}: %s`, (id) => {
        const run = (pens) =>
          buildTerrainLayers({ field: flatField, mapper, algorithmIds: [id], algorithmOptions: { count: 8, rowCount: 20, separation: 3, spacing: 2 }, pens, drape, weightMode });
        const a = run(A);
        expect(a.length).toBeGreaterThan(0);
        expect(same(applyPens(a, B))).toEqual(same(run(B)));
      });
    }

    // The camera view, with the skyline layer on.
    const frameWidth = 30000;
    const cam = cameraForTarget({ lng: -7.6, lat: 40.33, heading: 0, lookDown: 35, altitude: 20500, frameWidth });
    const liftMm = 26 * liftWeight(cam.pitch);
    const camera = {
      ...HORIZON_DEFAULTS, ...cam, frameWidth, skyline: true,
      maxDistance: Math.max(40000, cam.targetAhead * 1.6 + frameWidth),
      exaggeration: 1.5,
      smoothing: 0.9 * (frameWidth / page.drawable.width),
    };
    const region = createHorizonRegion({
      lng: cam.lng, lat: cam.lat, heading: 0, fov: cam.fov, pitch: cam.pitch, altitude: cam.altitude,
      aspect: page.drawable.width / page.drawable.height, maxDistance: camera.maxDistance, exaggeration: 1.5,
      liftFraction: liftMm / page.drawable.height, targetAhead: cam.targetAhead,
    });
    const field = hills(200, 300, region);
    const range = computeRange(field, {});
    camera.liftMmPerMetre = liftMm / range.heightRange;
    camera.liftBase = range.minHeight;

    it.each(ids)(`camera view, ${weightMode}: %s`, (id) => {
      const run = (pens) =>
        buildHorizonLayers({ field, region, page, algorithmIds: [id], algorithmOptions: { riverCatchment: 0.3 }, camera, pens, tracks: [], weightMode }).layers;
      const a = run(A);
      expect(a.length).toBeGreaterThan(0);
      expect(same(applyPens(a, B))).toEqual(same(run(B)));
    });
  }
});
