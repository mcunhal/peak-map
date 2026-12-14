/**
 * The pure parts of the worker's `frame` job (the worker itself cannot be
 * imported by a test): how big the two fields are, what they are memoised
 * under, and the shape of the reply.
 *
 * Request: `{ sourceId, camera, area, layers, sheetOptions, mmPerSample,
 * drawableHeightMm }`. `area` is a `frameArea()` result. `mmPerSample` is paper
 * millimetres per NEAR-field sample, computed by the caller as
 * (near metres per sample) * drawable.width / camera.frameWidth, where the
 * near field samples are (ground pixel at near.zoom) * `downsample` wide; the
 * worker passes it through to `composeFrame`.
 *
 * Reply: `{ near: {bbox, width, height, heights, downsample}, far: {bbox, width,
 * height, heights}, layers, range: {min, max}, key }`. `layers` is
 * `composeFrame`'s output in near-field coordinates.
 */
import { cacheKey, GEOMETRY_PRECISION } from '../core/renderCache';

export const TILE_PX = 256;
/** Longest side, in samples, of the near field before it is downsampled. */
export const MAX_NEAR_SIDE = 1536;
export const FAR_ACROSS = 256;

const tilesAcross = (r) => r.x1 - r.x0 + 1;
const tilesDown = (r) => r.y1 - r.y0 + 1;

/** The near field's samples: the range's own pixels, by an integer factor if too many. */
export function sampleDims(range, maxSide = MAX_NEAR_SIDE) {
  const w = tilesAcross(range) * TILE_PX;
  const h = tilesDown(range) * TILE_PX;
  const factor = Math.max(1, Math.ceil(Math.max(w, h) / maxSide));
  return { width: Math.floor(w / factor), height: Math.floor(h / factor), factor };
}

/** The far field: 256 samples across, the height by the range's pixel aspect. */
export function farDims(range, across = FAR_ACROSS) {
  const height = Math.max(2, Math.round((across * tilesDown(range)) / tilesAcross(range)));
  return { width: across, height };
}

const part = (r) => [r.zoom, r.x0, r.x1, r.y0, r.y1];

/** `fieldMemo` keys for the two frame fields. */
export function frameFieldKeys(sourceId, area) {
  const key = (kind, r, dims) =>
    cacheKey(['frame', kind, sourceId, part(r), dims.width, dims.height], { precision: GEOMETRY_PRECISION }) ??
    JSON.stringify(['frame', kind, sourceId, part(r), dims]);
  return {
    near: key('near', area.near, sampleDims(area.near)),
    far: key('far', area.far, farDims(area.far)),
  };
}

/**
 * The reply, with new copies of the heights: the memoised fields stay attached
 * to their buffers while the copies are transferred. `transfer` lists them.
 */
export function buildFrameResponse({ near, far, layers, range, key, factor = 1 }) {
  const heights = (f) => new Float32Array(f.data);
  const nearHeights = heights(near);
  const farHeights = heights(far);
  return {
    result: {
      near: { bbox: near.bbox, width: near.width, height: near.height, heights: nearHeights, downsample: factor },
      far: { bbox: far.bbox, width: far.width, height: far.height, heights: farHeights },
      layers,
      range: { min: range.minHeight, max: range.maxHeight },
      key,
    },
    transfer: [nearHeights.buffer, farHeights.buffer],
  };
}
