/**
 * The ground's elevation at a few places, read straight from the DEM tiles.
 *
 * The fly camera has to know how high the ground is under its foot before any
 * field can be built (the field's extent depends on the eye's height above it),
 * and the panel wants the same answer for the foot it is typing. This loads
 * only the tiles those points sit on and interpolates between the four nearest
 * pixels, as `buildHeightField`'s bilinear sampling does.
 *
 * Pure apart from `loadTile`, which is injected like `buildHeightField`'s.
 */
import { lngToTileX, latToTileY } from './tileMath';
import { tileUrl } from './sources';

/**
 * The zoom the ground is read at. Finer than the horizon field's own (which
 * spreads a 128-tile budget over tens of kilometres), so the foot's ground is
 * never lower than the ground the render draws there: the clamp errs towards
 * keeping the camera above the terrain.
 */
export const GROUND_ZOOM = 13;

/**
 * @param {object} p
 * @param {object} p.source   - a DEM source descriptor
 * @param {Array<{lng:number,lat:number}>} p.points
 * @param {number} [p.zoom]   - default `GROUND_ZOOM`, capped at the source's maximum
 * @param {Function} p.loadTile - (url, {signal}) => {width, height, data}
 * @param {AbortSignal} [p.signal]
 * @returns {Promise<Array<number|null>>} metres, or null where there is no data
 *   (a tile that failed to load, or a point that is not finite)
 */
export async function groundAtPoints({ source, points, zoom = GROUND_ZOOM, loadTile, signal = null }) {
  if (!source) throw new Error('An elevation source is required');
  const z = Math.min(zoom, source.maxZoom ?? 15);
  const size = source.tilePixels || 256;

  // Each point's four pixels, by global pixel index, and weights.
  const plans = points.map((point) => {
    if (!point || !Number.isFinite(point.lng) || !Number.isFinite(point.lat)) return null;
    const gx = lngToTileX(point.lng, z) * size - 0.5;
    const gy = latToTileY(point.lat, z) * size - 0.5;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    return { x0, y0, fx: gx - x0, fy: gy - y0 };
  });

  const wanted = new Set();
  for (const p of plans) {
    if (!p) continue;
    for (const dx of [0, 1]) {
      for (const dy of [0, 1]) wanted.add(`${Math.floor((p.x0 + dx) / size)},${Math.floor((p.y0 + dy) / size)}`);
    }
  }

  const tiles = new Map();
  await Promise.all(
    [...wanted].map((key) => {
      const [tx, ty] = key.split(',').map(Number);
      return Promise.resolve()
        .then(() => loadTile(tileUrl(source, z, tx, ty), { signal }))
        .then((pixels) => {
          const usable = pixels && pixels.width > 0 && pixels.height > 0 && pixels.data;
          tiles.set(key, usable ? pixels : null);
        })
        .catch(() => tiles.set(key, null));
    })
  );

  const { decode } = source;
  const pixelAt = (gx, gy) => {
    const tx = Math.floor(gx / size);
    const ty = Math.floor(gy / size);
    const tile = tiles.get(`${tx},${ty}`);
    if (!tile) return null;
    const px = gx - tx * size;
    const py = gy - ty * size;
    if (px >= tile.width || py >= tile.height) return null;
    const o = (py * tile.width + px) * 4;
    return decode(tile.data[o], tile.data[o + 1], tile.data[o + 2]);
  };

  return plans.map((p) => {
    if (!p) return null;
    const { x0, y0, fx, fy } = p;
    const a = pixelAt(x0, y0);
    const b = pixelAt(x0 + 1, y0);
    const c = pixelAt(x0, y0 + 1);
    const d = pixelAt(x0 + 1, y0 + 1);
    if (a !== null && b !== null && c !== null && d !== null) {
      return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
    }
    // Beside a missing tile, the nearest pixel that exists (as the field does).
    return pixelAt(Math.round(x0 + fx), Math.round(y0 + fy));
  });
}
