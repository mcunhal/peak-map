import { describe, it, expect, vi } from 'vitest';
import { groundAtPoints, GROUND_ZOOM } from './groundAtPoints';
import { DEM_SOURCES } from './sources';
import { tileXToLng, tileYToLat } from './tileMath';

const terrarium = DEM_SOURCES.terrarium;

function encode(metres) {
  const v = Math.round((metres + 32768) * 256);
  return [(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
}

/** Tiles synthesised from a function of position, sampled at pixel centres. */
function loader(elevationAt, { fail = () => false, size = 256 } = {}) {
  return vi.fn(async (url) => {
    const [, z, x, y] = url.match(/terrarium\/(\d+)\/(\d+)\/(\d+)\.png/).map(Number);
    if (fail(x, y)) throw new Error('no tile');
    const data = new Uint8ClampedArray(size * size * 4);
    for (let py = 0; py < size; ++py) {
      for (let px = 0; px < size; ++px) {
        const [r, g, b] = encode(elevationAt(tileXToLng(x + (px + 0.5) / size, z), tileYToLat(y + (py + 0.5) / size, z)));
        const o = (py * size + px) * 4;
        data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255;
      }
    }
    return { width: size, height: size, data };
  });
}

const here = { lng: -7.6, lat: 40.33 };

describe('groundAtPoints', () => {
  it('reads a constant surface', async () => {
    const out = await groundAtPoints({ source: terrarium, points: [here, { lng: -7.61, lat: 40.34 }], loadTile: loader(() => 1234) });
    expect(out[0]).toBeCloseTo(1234, 2);
    expect(out[1]).toBeCloseTo(1234, 2);
  });

  it('interpolates a planar surface exactly (bilinear)', async () => {
    const plane = (lng, lat) => 1000 + 20000 * (lng + 8) + 30000 * (lat - 40);
    const out = await groundAtPoints({ source: terrarium, points: [here], loadTile: loader(plane) });
    expect(out[0]).toBeCloseTo(plane(here.lng, here.lat), 1);
  });

  it('reads across a tile boundary', async () => {
    // A point exactly on a tile corner needs the four tiles around it.
    const lng = tileXToLng(4000, GROUND_ZOOM);
    const lat = tileYToLat(3000, GROUND_ZOOM);
    const load = loader(() => 777);
    const out = await groundAtPoints({ source: terrarium, points: [{ lng, lat }], loadTile: load });
    expect(out[0]).toBeCloseTo(777, 2);
    expect(load).toHaveBeenCalledTimes(4);
  });

  it('loads each tile once however many points sit on it', async () => {
    const load = loader(() => 5);
    await groundAtPoints({ source: terrarium, points: [here, { lng: here.lng + 1e-6, lat: here.lat }], loadTile: load });
    expect(load.mock.calls.length).toBeLessThanOrEqual(4);
    const urls = load.mock.calls.map((c) => c[0]);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('is null where the tile failed, and for a point that is not finite', async () => {
    const out = await groundAtPoints({
      source: terrarium,
      points: [here, { lng: NaN, lat: 1 }, null],
      loadTile: loader(() => 1, { fail: () => true }),
    });
    expect(out).toEqual([null, null, null]);
  });

  it('uses the nearest pixel beside a missing tile', async () => {
    const lng = tileXToLng(4000, GROUND_ZOOM) + 1e-7;
    const lat = tileYToLat(3000, GROUND_ZOOM) - 1e-7;
    const out = await groundAtPoints({ source: terrarium, points: [{ lng, lat }], loadTile: loader(() => 321, { fail: (x) => x === 3999 }) });
    expect(out[0]).toBeCloseTo(321, 2);
  });

  it('honours the zoom and the source maximum', async () => {
    const load = loader(() => 1);
    await groundAtPoints({ source: terrarium, points: [here], zoom: 9, loadTile: load });
    expect(load.mock.calls[0][0]).toMatch(/terrarium\/9\//);
    const low = { ...terrarium, maxZoom: 8 };
    const load2 = loader(() => 1);
    await groundAtPoints({ source: low, points: [here], loadTile: load2 });
    expect(load2.mock.calls[0][0]).toMatch(/terrarium\/8\//);
  });

  it('answers an empty list', async () => {
    expect(await groundAtPoints({ source: terrarium, points: [], loadTile: loader(() => 1) })).toEqual([]);
  });
});
