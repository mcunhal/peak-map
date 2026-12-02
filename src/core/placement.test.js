import { describe, it, expect } from 'vitest';
import { buildTerrainLayers } from './composite';
import { buildHorizonLayers, HORIZON_DEFAULTS } from './horizon';
import { createPage, createPageMapper } from './page';
import { createHeightField } from './heightField';
import { fieldToLngLat } from '../dem/tileMath';
import { cameraForTarget, createHorizonRegion, autoAltitude } from '../dem/horizonRegion';

/**
 * Where a symbol lands: on the ground as drawn, and known to be hidden when
 * nearer ground stands in front of it.
 */
const BBOX = { west: -10, south: 40, east: -8, north: 42 };
const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });

/** Level ground with one wall across the middle, near the bottom of the sheet. */
function walled(w = 200, h = 140) {
  const data = new Float32Array(w * h).fill(100);
  for (let y = 88; y <= 92; ++y) for (let x = 0; x < w; ++x) data[y * w + x] = 1100;
  return createHeightField({ width: w, height: h, data, bbox: BBOX });
}

const at = (field, x, y) => {
  const { lng, lat } = fieldToLngLat(BBOX, field.width, field.height, x + 0.5, y + 0.5);
  return { lat, lon: lng };
};

describe('points on a sheet seen from above', () => {
  const field = walled();
  const mapper = createPageMapper(page, field);
  const draw = (extra, points) => {
    let placed = null;
    buildTerrainLayers({
      field, mapper, points, onPoints: (p) => { placed = p; },
      algorithmOptions: { heightScale: 30, rowCount: 70, smoothing: 0 }, ...extra,
    });
    return placed;
  };

  it('lie where they are, flat, when there is no relief', () => {
    const [p] = draw({ algorithmIds: ['contours'] }, [at(field, 50, 40)]);
    const [x, y] = mapper.toMm(50, 40);
    expect(p.x).toBeCloseTo(x, 3);
    expect(p.y).toBeCloseTo(y, 3);
    expect(p.visible).toBe(true);
    expect(p.elevation).toBeCloseTo(100, 3);
  });

  it('ride the relief, and are hidden behind a ridge', () => {
    const [near, crest, behind] = draw({ algorithmIds: ['ridgeline'] }, [
      at(field, 50, 120), at(field, 50, 90), at(field, 50, 80),
    ]);
    expect(near.visible).toBe(true);
    expect(near.y).toBeCloseTo(mapper.toMm(50, 120)[1], 3);
    // The top of the wall is lifted the full relief height, and can be seen.
    expect(crest.visible).toBe(true);
    expect(mapper.toMm(50, 90)[1] - crest.y).toBeCloseTo(30, 0);
    expect(crest.elevation).toBeCloseTo(1100, 3);
    expect(behind.visible).toBe(false);
  });

  it('ride a draped relief too', () => {
    const [crest] = draw({ algorithmIds: ['contours'], drape: true }, [at(field, 50, 90)]);
    expect(mapper.toMm(50, 90)[1] - crest.y).toBeCloseTo(30, 0);
  });

  it('are null off the field', () => {
    expect(draw({ algorithmIds: ['ridgeline'] }, [{ lat: 50, lon: 0 }])).toEqual([null]);
    expect(draw({ algorithmIds: ['contours'] }, [{ lat: 50, lon: 0 }])).toEqual([null]);
  });

  it('stay on the water, which is drawn flat and not at all', () => {
    const [p] = draw({ algorithmIds: ['ridgeline'], algorithmOptions: { oceanLevel: 100, heightScale: 30, rowCount: 70 } }, [at(field, 50, 120)]);
    expect(p.visible).toBe(true);
    expect(p.y).toBeCloseTo(mapper.toMm(50, 120)[1], 3);
  });
});

describe('points in the camera view', () => {
  const frameWidth = 30000;
  const centre = { lng: -7.6, lat: 40.33 };
  const camera = {
    ...HORIZON_DEFAULTS,
    ...cameraForTarget({ ...centre, lookDown: 20, altitude: autoAltitude(frameWidth, 20), frameWidth }),
    frameWidth,
    maxDistance: 90000,
    exaggeration: 1,
    smoothing: 0,
  };
  const region = createHorizonRegion({ ...camera, aspect: page.drawable.width / page.drawable.height });
  const W = 200;
  const H = 300;
  const field = (heightAhead) => {
    const data = new Float32Array(W * H);
    for (let y = 0; y < H; ++y) {
      const ahead = region.depthAt(H, y) - camera.targetAhead;
      data.fill(heightAhead(ahead), y * W, (y + 1) * W);
    }
    return createHeightField({ width: W, height: H, data, region });
  };
  const draw = (f, points) =>
    buildHorizonLayers({ field: f, region, page, algorithmIds: ['ridgeline'], camera, points }).points;
  const target = { lat: centre.lat, lon: centre.lng };

  it('put the point the camera aims at in the middle of the sheet', () => {
    const [p] = draw(field(() => 200), [target]);
    expect(p.x).toBeCloseTo(page.drawable.x + page.drawable.width / 2, 0);
    // Within a millimetre: the Earth's curve drops ground 34 km out by 80 m.
    expect(Math.abs(p.y - (page.drawable.y + page.drawable.height / 2))).toBeLessThan(1);
    expect(p.visible).toBe(true);
    expect(p.elevation).toBeCloseTo(200, 3);
  });

  it('hide it behind a ridge in front of it', () => {
    // A 2 km wall 4 km short of the target.
    const wall = field((ahead) => (ahead > -4600 && ahead < -3400 ? 2000 : 0));
    expect(draw(wall, [target])[0].visible).toBe(false);
  });

  it('see a summit that stands against the sky', () => {
    const ridge = field((ahead) => 1500 * Math.exp(-((ahead / 1500) ** 2)));
    expect(draw(ridge, [target])[0].visible).toBe(true);
  });

  it('are null off the sheet or behind the camera', () => {
    const out = draw(field(() => 200), [{ lat: centre.lat, lon: centre.lng + 3 }, { lat: centre.lat - 2, lon: centre.lng }]);
    expect(out).toEqual([null, null]);
  });
});
