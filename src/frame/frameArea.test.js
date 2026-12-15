import { describe, it, expect } from 'vitest';
import { frameArea, contains } from './frameArea';
import { cameraForTarget, autoAltitude, sheetFootprint } from '../dem/horizonRegion';

const LNG = -7.6136;
const LAT = 40.3217;
const FRAME = 30000;
const MAX_DISTANCE = 40000;

/** A camera in the shape of main.js cameraSettings(), and its footprint. */
function fixture({ lookDown = 30, lng = LNG, lat = LAT, frameWidth = FRAME, heading = 0 } = {}) {
  const cam = cameraForTarget({
    lng, lat, heading, lookDown, altitude: autoAltitude(frameWidth, lookDown), frameWidth,
  });
  const camera = { ...cam, frameWidth, maxDistance: MAX_DISTANCE };
  const footprint = sheetFootprint({ ...cam, aspect: 1.5, maxDistance: MAX_DISTANCE });
  return { camera, footprint };
}

const area = (f, extra = {}) =>
  frameArea({ camera: f.camera, footprint: f.footprint, maxDistance: MAX_DISTANCE, sourceMaxZoom: 15, ...extra });
const count = (r) => (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);

describe('frameArea', () => {
  for (const lookDown of [30, 90]) {
    describe(`look-down ${lookDown}`, () => {
      const f = fixture({ lookDown });

      it('picks the lowest zoom whose pixel is within frameWidth / detail', () => {
        const a = area(f);
        const pixel = (z) => (40075016.686 * Math.cos((LAT * Math.PI) / 180)) / (256 * 2 ** z);
        expect(pixel(a.near.zoom)).toBeLessThanOrEqual(FRAME / 600);
        expect(pixel(a.near.zoom - 1)).toBeGreaterThan(FRAME / 600);
      });

      it('contains its own footprint, and not one moved well outside', () => {
        const a = area(f);
        expect(contains(a, f.footprint)).toBe(true);
        const moved = fixture({ lookDown, lng: LNG + 1 });
        expect(contains(a, moved.footprint)).toBe(false);
      });

      it('keeps both ranges within budget', () => {
        const a = area(f);
        expect(count(a.near)).toBeLessThanOrEqual(64);
        expect(count(a.far)).toBeLessThanOrEqual(64);
        const tight = area(f, { budget: 9 });
        expect(count(tight.near)).toBeLessThanOrEqual(9);
        expect(count(tight.far)).toBeLessThanOrEqual(9);
        expect(tight.near.zoom).toBeLessThanOrEqual(a.near.zoom);
      });

      it('puts the far range at a lower zoom than the near one', () => {
        const a = area(f);
        expect(a.far.zoom).toBeLessThan(a.near.zoom);
        expect(a.far.zoom).toBeGreaterThanOrEqual(5);
      });

      it('covers the far square around the camera foot', () => {
        const a = area(f);
        const { bbox } = a.far;
        expect(bbox.west).toBeLessThan(f.camera.lng);
        expect(bbox.east).toBeGreaterThan(f.camera.lng);
        expect(bbox.south).toBeLessThan(f.camera.lat);
        expect(bbox.north).toBeGreaterThan(f.camera.lat);
        const halfLat = MAX_DISTANCE / 111320;
        expect(bbox.north - f.camera.lat).toBeGreaterThanOrEqual(halfLat - 1e-9);
      });
    });
  }

  it('gives the same key for a 30 px pan (1% of the frame) at Serra da Estrela', () => {
    const perFrame = FRAME / (111320 * Math.cos((LAT * Math.PI) / 180));
    const ka = area(fixture({ lookDown: 30 })).key;
    expect(typeof ka).toBe('string');
    // The grid is fixed, so a pan that does not cross a tile edge keeps the key.
    expect(area(fixture({ lookDown: 30, lng: LNG - 0.01 * perFrame })).key).toBe(ka);
    expect(area(fixture({ lookDown: 30, lng: LNG - 0.005 * perFrame })).key).toBe(ka);
  });

  it('keeps the key for most small pans; only a crossed tile edge changes it', () => {
    const perFrame = FRAME / (111320 * Math.cos((LAT * Math.PI) / 180));
    const ka = area(fixture({ lookDown: 30 })).key;
    let same = 0;
    for (let i = -10; i < 10; i++) {
      if (area(fixture({ lookDown: 30, lng: LNG + i * 0.01 * perFrame * 0.5 })).key === ka) same++;
    }
    expect(same).toBeGreaterThanOrEqual(10);
  });

  it('gives a different key for a pan beyond the area', () => {
    expect(area(fixture({ lng: LNG + 1 })).key).not.toBe(area(fixture()).key);
  });

  it('caps the near zoom at the source maximum', () => {
    const f = fixture({ frameWidth: 600 });
    expect(area(f, { sourceMaxZoom: 15 }).near.zoom).toBeLessThanOrEqual(15);
    expect(area(f, { sourceMaxZoom: 10 }).near.zoom).toBe(10);
  });

  it('adds a 25% margin on each side of the footprint bbox', () => {
    const f = fixture({ lookDown: 90 });
    const a = area(f);
    const lngs = f.footprint.ring.map((p) => p.lng);
    const w = Math.min(...lngs);
    const e = Math.max(...lngs);
    const span = e - w;
    // Tiles are whole, so the area reaches at least the margin on every side.
    expect(a.near.bbox.west).toBeLessThanOrEqual(w - 0.25 * span + 1e-9);
    expect(a.near.bbox.east).toBeGreaterThanOrEqual(e + 0.25 * span - 1e-9);
    // ...and no more than a tile further.
    const tile = 360 / 2 ** a.near.zoom;
    expect(a.near.bbox.west).toBeGreaterThan(w - 0.25 * span - tile - 1e-9);
  });

  it('describes whole tiles: the bbox is on the tile grid', () => {
    const a = area(fixture());
    const tile = 360 / 2 ** a.near.zoom;
    expect((a.near.bbox.west + 180) / tile).toBeCloseTo(a.near.x0, 6);
    expect((a.near.bbox.east + 180) / tile).toBeCloseTo(a.near.x1 + 1, 6);
  });

  it('does not wrap the antimeridian (documented limit)', () => {
    // Not a supported case: the range is built from min/max longitude, so a
    // footprint straddling +-180 would span the whole world and be lowered to fit.
    const f = fixture({ lng: 179.9, lat: 0 });
    const a = area(f);
    expect(count(a.near)).toBeLessThanOrEqual(64);
  });
});

describe('frameArea for a fly camera, which has no frameWidth', () => {
  it('takes the width from the footprint and picks a finite zoom', () => {
    const f = fixture({ lookDown: 45 });
    const { frameWidth: _w, targetAhead: _a, targetLat: _t, targetLng: _g, ...fly } = f.camera;
    const a = frameArea({ camera: fly, footprint: f.footprint, maxDistance: MAX_DISTANCE, sourceMaxZoom: 15 });
    expect(Number.isFinite(a.near.zoom)).toBe(true);
    expect(a.near.zoom).toBeGreaterThan(5);
    expect(Math.abs(a.near.zoom - area(f).near.zoom)).toBeLessThanOrEqual(2);
  });
});

describe('frameArea for a camera set above sea level', () => {
  it('has the camera foot in the near area, which a map camera need not', () => {
    const f = fixture({ lookDown: 30 });
    const mapArea = frameArea({ camera: f.camera, footprint: f.footprint, maxDistance: MAX_DISTANCE, sourceMaxZoom: 15 });
    const sea = frameArea({ camera: { ...f.camera, altitudeReference: 'sea' }, footprint: f.footprint, maxDistance: MAX_DISTANCE, sourceMaxZoom: 15 });
    const inside = (b) => f.camera.lng >= b.west && f.camera.lng <= b.east && f.camera.lat >= b.south && f.camera.lat <= b.north;
    expect(inside(sea.near.bbox)).toBe(true);
    expect(inside(mapArea.near.bbox)).toBe(false);
  });
});
