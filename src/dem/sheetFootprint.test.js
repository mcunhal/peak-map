import { describe, it, expect } from 'vitest';
import { cameraForTarget, createHorizonRegion, sheetFootprint } from './horizonRegion';
import { rasteriseHorizon } from '../core/horizon';
import { createHeightField, isNoData } from '../core/heightField';

/**
 * The outline on the map must be the ground that lands on the sheet. It was the
 * outline of the ground sampled instead, which is padded for relief: looking 20
 * degrees down from 8 km it was half the width at the near edge and started
 * 3.7 km too close.
 */
const drawable = { x: 10, y: 10, width: 277, height: 190 };
const aspect = drawable.width / drawable.height;
const centre = { lng: -7.6, lat: 40.33 };

function view(lookDown, altitude, frameWidth = 50000, heading = 0) {
  const camera = cameraForTarget({ ...centre, heading, lookDown, altitude, frameWidth });
  const maxDistance = Math.max(40000, camera.targetAhead * 1.6 + frameWidth);
  return { camera, maxDistance, footprint: sheetFootprint({ ...camera, aspect, maxDistance }) };
}

/** Where a ground point on flat land at the target's level lands, in sheet fractions. */
function projector({ camera, maxDistance }) {
  const region = createHorizonRegion({ ...camera, aspect, maxDistance, exaggeration: 1 });
  const W = 120;
  const H = 180;
  const field = createHeightField({ width: W, height: H, data: new Float32Array(W * H), region });
  const buffers = rasteriseHorizon(field, region, { drawable, altitude: camera.altitude, exaggeration: 1, pxPerMm: 2 });
  const place = ({ lng, lat }) => {
    const s = region.sampleFromLngLat(W, H, lng, lat);
    const p = buffers.project(s.x, s.y, 0);
    return { x: p.u / (buffers.width - 1), y: p.v / (buffers.height - 1) };
  };
  return { region, buffers, place };
}

describe('sheetFootprint', () => {
  for (const [lookDown, altitude] of [[75, 40000], [60, 30000], [45, 20000], [89, 60000]]) {
    it(`puts its corners on the sheet's corners, looking ${lookDown} degrees down`, () => {
      const v = view(lookDown, altitude, 50000, 30);
      const { place } = projector(v);
      const [nearLeft, nearRight, farRight, farLeft] = v.footprint.ring;
      const expected = [[nearLeft, 0, 1], [nearRight, 1, 1], [farRight, 1, 0], [farLeft, 0, 0]];
      for (const [point, x, y] of expected) {
        const at = place(point);
        // Within one percent: earth curvature moves far ground a little.
        expect(Math.abs(at.x - x)).toBeLessThan(0.01);
        expect(Math.abs(at.y - y)).toBeLessThan(0.015);
      }
      expect(v.footprint.farClipped).toBe(false);
    });
  }

  it('frames the map zoom width through the aim point', () => {
    const v = view(45, 20000);
    const { place } = projector(v);
    const halfLng = 25000 / (111320 * Math.cos((centre.lat * Math.PI) / 180));
    expect(place(centre).x).toBeCloseTo(0.5, 2);
    expect(place(centre).y).toBeCloseTo(0.5, 2);
    expect(place({ lng: centre.lng + halfLng, lat: centre.lat }).x).toBeCloseTo(1, 2);
    expect(v.footprint.aim.lng).toBeCloseTo(centre.lng, 6);
    expect(v.footprint.aim.lat).toBeCloseTo(centre.lat, 6);
  });

  it('stops at the max distance when the sheet reaches the horizon, and says so', () => {
    const v = view(10, 3000);
    expect(v.footprint.farClipped).toBe(true);
    const north = v.footprint.ring[2].lat;
    expect((north - v.camera.lat) * 110574).toBeCloseTo(v.maxDistance, 0);
    // The side edges still run down the sides of the sheet.
    const { place } = projector(v);
    for (const [point, x] of [[v.footprint.ring[1], 1], [v.footprint.ring[2], 1], [v.footprint.ring[3], 0]]) {
      expect(Math.abs(place(point).x - x)).toBeLessThan(0.01);
    }
  });

  it('covers the ground the rasteriser actually puts on the sheet', () => {
    const v = view(40, 15000);
    const { region, buffers } = projector(v);
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < buffers.D.length; ++i) {
      if (isNoData(buffers.D[i])) continue;
      const ahead = buffers.D[i] - region.camera.pivot;
      min = Math.min(min, ahead);
      max = Math.max(max, ahead);
    }
    const ahead = (p) => (p.lat - v.camera.lat) * 110574;
    expect(ahead(v.footprint.ring[0]) / 1000).toBeCloseTo(min / 1000, 0);
    expect(Math.abs(ahead(v.footprint.ring[2]) / max - 1)).toBeLessThan(0.03);
  });
});
