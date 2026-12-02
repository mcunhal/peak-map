/**
 * Builds a HeightField for a geographic bounding box from a tiled DEM source.
 *
 * The tile loader is injected. In the browser or a worker it decodes PNGs; in tests
 * it hands back synthetic pixels, which is what lets the sampling arithmetic be
 * checked without a network.
 */
import { createHeightField, NODATA } from '../core/heightField';
import {
  chooseZoom,
  tileRangeForBbox,
  regionFromBbox,
  lngToTileX,
  latToTileY,
} from './tileMath';
import { tileUrl } from './sources';

/**
 * Decoded tiles already seen, by URL, newest last. A tile is 256 KB decoded, so
 * this holds about 80 MB at most: enough for several sheets of the same
 * country, and bounded. It holds the promise, so two renders asking for the
 * same tile at once share one request.
 */
const DECODED_BUDGET_BYTES = 80 * 1024 * 1024;
const decoded = new Map();
let decodedBytes = 0;

function remember(url, promise, bytes) {
  decoded.delete(url);
  decoded.set(url, { promise, bytes });
  decodedBytes += bytes;
  for (const [oldUrl, entry] of decoded) {
    if (decodedBytes <= DECODED_BUDGET_BYTES || oldUrl === url) break;
    decoded.delete(oldUrl);
    decodedBytes -= entry.bytes;
  }
}

const TILE_CACHE = 'peak-map-dem-tiles-v1';

/**
 * Fetch a tile, from the browser's Cache Storage when we have it. The elevation
 * tiles never change for a given URL, and the host does not send headers that let
 * the ordinary HTTP cache keep them, so without this every reload and every
 * render downloaded the same tiles again. Cache Storage is not always there (a
 * private window, an insecure origin), so every use of it is optional.
 */
async function fetchTile(url, signal) {
  let cache = null;
  try {
    cache = typeof caches !== 'undefined' ? await caches.open(TILE_CACHE) : null;
    const hit = cache ? await cache.match(url) : null;
    if (hit) return hit;
  } catch {
    cache = null;
  }
  const response = await fetch(url, { signal });
  if (response.ok && cache) {
    try {
      await cache.put(url, response.clone());
    } catch {
      // Out of quota or similar: carry on without keeping it.
    }
  }
  return response;
}

/** Decode a tile URL to RGBA pixels. Works on a worker thread. */
export function loadTilePixels(url, options = {}) {
  const known = decoded.get(url);
  if (known) {
    // Most recently used goes to the back of the queue.
    decoded.delete(url);
    decoded.set(url, known);
    return known.promise;
  }
  const promise = decodeTile(url, options);
  // Held while in flight so a second request shares it; counted once known.
  decoded.set(url, { promise, bytes: 0 });
  promise.then(
    (pixels) => remember(url, promise, pixels.data.length),
    () => decoded.delete(url)
  );
  return promise;
}

async function decodeTile(url, { signal } = {}) {
  const response = await fetchTile(url, signal);
  if (!response.ok) {
    throw new Error(`Tile request failed with ${response.status}: ${url}`);
  }
  const blob = await response.blob();
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);

  // Read the dimensions before releasing the bitmap. Closing it sets width and
  // height to zero, and reading them afterwards yields a tile that claims to be
  // empty, so every sample indexes out of bounds and becomes nodata.
  const width = bitmap.width;
  const height = bitmap.height;
  bitmap.close();

  return { width, height, data };
}

/**
 * @param {object} options
 * @param {object} options.source      - a DEM source descriptor from ./sources
 * @param {object} options.bbox        - {west, south, east, north}
 * @param {number} options.fieldWidth  - samples across
 * @param {number} options.fieldHeight - samples down
 * @param {number} [options.sheetHeight] - how many of those rows land on the sheet,
 *   when the field is extended below it; see `sheetRows` in core/heightField
 * @param {number} [options.zoom]      - forced zoom; otherwise chosen from the budget
 * @param {number} [options.tileBudget]
 * @param {Function} [options.loadTile] - (url, {signal}) => {width, height, data}
 * @param {Function} [options.onProgress] - ({loaded, total, message})
 * @param {string} [options.interpolation] - 'nearest' (the default) or 'bilinear'.
 *   Nearest is right when a sample covers a DEM pixel or more. When many samples
 *   fall inside one pixel, as they do in the foreground of the horizon view, it
 *   turns the ground into terraces, and bilinear is needed.
 */
export async function buildHeightField({
  source,
  bbox,
  region: suppliedRegion = null,
  fieldWidth,
  fieldHeight,
  sheetHeight = null,
  zoom = null,
  tileBudget = 64,
  loadTile = loadTilePixels,
  onProgress = null,
  signal = null,
  interpolation = 'nearest',
}) {
  if (!source) throw new Error('An elevation source is required');
  if (!(fieldWidth > 0) || !(fieldHeight > 0)) {
    throw new Error('Field dimensions must be positive');
  }

  // A plain bounding box is just a region that happens to be north-up.
  const region = suppliedRegion || regionFromBbox(bbox);
  const coverage = region.bbox;

  const chosenZoom =
    zoom === null
      ? chooseZoom(coverage, { maxZoom: source.maxZoom ?? 15, tileBudget })
      : Math.min(zoom, source.maxZoom ?? 15);

  const range = tileRangeForBbox(coverage, chosenZoom);
  const report = (loaded, message) =>
    onProgress && onProgress({ loaded, total: range.count, message });

  report(0, `Downloading ${range.count} elevation tiles`);

  // Fetch every tile, keeping failures as gaps rather than failing the whole render.
  const tiles = new Map();
  let loaded = 0;
  await Promise.all(
    Array.from({ length: range.count }, (_, i) => {
      const tx = range.minX + (i % range.width);
      const ty = range.minY + Math.floor(i / range.width);
      return loadTile(tileUrl(source, chosenZoom, tx, ty), { signal })
        .then((pixels) => {
          // A tile with no dimensions is unusable, and must be counted as missing
          // rather than quietly turning its whole area into nodata.
          const usable = pixels && pixels.width > 0 && pixels.height > 0 && pixels.data;
          tiles.set(`${tx},${ty}`, usable ? pixels : null);
        })
        .catch(() => tiles.set(`${tx},${ty}`, null))
        .finally(() => report(++loaded, `Downloaded ${loaded} of ${range.count} tiles`));
    })
  );

  if (![...tiles.values()].some(Boolean)) {
    throw new Error(
      `No elevation tiles could be loaded for this region from ${source.name}`
    );
  }

  report(range.count, 'Sampling elevation');

  const data = new Float32Array(fieldWidth * fieldHeight);
  const { decode } = source;

  /** Elevation of a pixel by its global pixel index at the chosen zoom, or null. */
  const pixelAt = (gx, gy) => {
    const tx = Math.floor(gx / tileSize);
    const ty = Math.floor(gy / tileSize);
    const tile = tiles.get(`${tx},${ty}`);
    if (!tile) return null;
    const px = gx - tx * tile.width;
    const py = gy - ty * tile.height;
    if (px < 0 || py < 0 || px >= tile.width || py >= tile.height) return null;
    const offset = (py * tile.width + px) * 4;
    return decode(tile.data[offset], tile.data[offset + 1], tile.data[offset + 2]);
  };
  const tileSize = (() => {
    for (const tile of tiles.values()) if (tile) return tile.width;
    return 256;
  })();

  for (let y = 0; y < fieldHeight; ++y) {
    for (let x = 0; x < fieldWidth; ++x) {
      // Sample at pixel centres so the field is not biased half a cell north-west.
      const { lng, lat } = region.sampleToLngLat(fieldWidth, fieldHeight, x, y);

      const globalX = lngToTileX(lng, chosenZoom);
      const globalY = latToTileY(lat, chosenZoom);
      const tx = Math.floor(globalX);
      const ty = Math.floor(globalY);

      if (interpolation === 'bilinear') {
        // Pixel centres sit half a pixel in from their corners.
        const gx = globalX * tileSize - 0.5;
        const gy = globalY * tileSize - 0.5;
        const x0 = Math.floor(gx);
        const y0 = Math.floor(gy);
        const fx = gx - x0;
        const fy = gy - y0;
        const a = pixelAt(x0, y0);
        const b = pixelAt(x0 + 1, y0);
        const c = pixelAt(x0, y0 + 1);
        const d = pixelAt(x0 + 1, y0 + 1);
        if (a !== null && b !== null && c !== null && d !== null) {
          data[y * fieldWidth + x] =
            (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
          continue;
        }
        // Beside a missing tile, fall through to the nearest pixel.
      }

      const tile = tiles.get(`${tx},${ty}`);
      if (!tile) {
        data[y * fieldWidth + x] = NODATA;
        continue;
      }

      const px = Math.min(tile.width - 1, Math.floor((globalX - tx) * tile.width));
      const py = Math.min(tile.height - 1, Math.floor((globalY - ty) * tile.height));
      const offset = (py * tile.width + px) * 4;

      data[y * fieldWidth + x] = decode(
        tile.data[offset],
        tile.data[offset + 1],
        tile.data[offset + 2]
      );
    }
  }

  return {
    field: createHeightField({
      width: fieldWidth,
      height: fieldHeight,
      data,
      // Report the box that was asked for when one was; deriving it back from
      // the region round-trips through the projection and changes the last few
      // digits for no reason. A rotated region has no such box of its own.
      bbox: suppliedRegion ? coverage : bbox,
      region,
      sheetHeight,
    }),
    zoom: chosenZoom,
    tileCount: range.count,
    missingTiles: [...tiles.values()].filter((t) => !t).length,
  };
}
