/**
 * Layer masks: where on the sheet a layer is allowed to draw.
 *
 * A mask is `{ mode: 'include' | 'exclude', elevation, slope, polygons }`:
 * `elevation` is `[min, max]` in metres, `slope` is `[min, max]` in degrees, and
 * `polygons` are rings of `[lng, lat]`. Any of them may be null or empty, and a
 * null bound inside a range is open-ended. A sample is "inside" the mask when it
 * meets every criterion that is set; `include` draws inside, `exclude` draws
 * outside.
 *
 * A masked layer is drawn from a copy of the field where the masked samples are
 * nodata (`maskedField`), which every technique already handles, so none of them
 * knows about masks. The camera view reads the same bitmap through its screen
 * buffers instead; see `buildHorizonLayers`.
 */
import { createHeightField, isNoData, NODATA } from './heightField';
import { computeGradient, computeSlopeDegrees } from './derived';

/** A bound as a number, or null when blank (null, undefined, '' or not a number). */
function bound(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** `[min, max]` with blank bounds as null, or null when both are blank (or it is not a pair). */
function range(pair) {
  if (!Array.isArray(pair)) return null;
  const lo = bound(pair[0]);
  const hi = bound(pair[1]);
  return lo === null && hi === null ? null : [lo, hi];
}

/**
 * The mask as its criteria, or null when it limits nothing (so no bitmap is
 * built and the layer draws as it always did).
 */
export function maskCriteria(mask) {
  if (!mask) return null;
  const elevation = range(mask.elevation);
  const slope = range(mask.slope);
  const polygons = (mask.polygons || []).filter((ring) => Array.isArray(ring) && ring.length >= 3);
  if (!elevation && !slope && !polygons.length) return null;
  return { exclude: mask.mode === 'exclude', elevation, slope, polygons };
}

/**
 * The mask as the request carries it: bounds as numbers (blank as null), and
 * null when it limits nothing, so a layer with an empty mask asks for what a
 * layer without one does.
 */
export function maskForRequest(mask) {
  const criteria = maskCriteria(mask);
  if (!criteria) return null;
  return {
    mode: criteria.exclude ? 'exclude' : 'include',
    elevation: criteria.elevation,
    slope: criteria.slope,
    polygons: criteria.polygons,
  };
}

/** Whether `value` lies in `[lo, hi]`, a null bound being open. A nodata value is never in. */
function within(value, [lo, hi]) {
  if (isNoData(value)) return false;
  return (lo === null || value >= lo) && (hi === null || value <= hi);
}

/** Even-odd test of the point (x, y) against a ring of `[x, y]` vertices. */
function insideRing(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * The samples a mask lets a layer draw on.
 *
 * @param {object} field  - the cut field: elevation is read from here
 * @param {object} surface - the smoothed field the slope is taken from; same size as `field`
 * @param {object|null} mask
 * @param {number|{x,y}} groundCellSize - metres a sample covers, as `computeGradient` takes it
 * @param {object} [region] - how samples relate to the Earth, for polygons; the field's own by default
 * @returns {Uint8Array|null} one byte per sample, 1 = draw; null for a mask that limits nothing,
 *   including one whose only criterion is polygons that cannot be placed (an exclude
 *   mask would otherwise rule out the whole sheet)
 */
export function maskBitmap(field, surface, mask, groundCellSize, region = field.region) {
  const criteria = maskCriteria(mask);
  if (!criteria) return null;
  const { width, height } = field;
  const inside = new Uint8Array(width * height).fill(1);
  let limited = false;

  if (criteria.elevation) {
    limited = true;
    for (let i = 0; i < inside.length; ++i) {
      if (!within(field.data[i], criteria.elevation)) inside[i] = 0;
    }
  }

  if (criteria.slope) {
    limited = true;
    const slope = computeSlopeDegrees(computeGradient(surface, { cellSize: groundCellSize }));
    for (let i = 0; i < inside.length; ++i) {
      if (!within(slope.data[i], criteria.slope)) inside[i] = 0;
    }
  }

  if (criteria.polygons.length) {
    // The rings in sample coordinates. Without a region there is nothing to
    // place them with, so they limit nothing; a ring with a vertex off the
    // region (NaN: behind the camera) is left out.
    const rings = region
      ? criteria.polygons
          .map((ring) => ring.map(([lng, lat]) => {
            const at = region.sampleFromLngLat(width, height, lng, lat);
            return [at.x, at.y];
          }))
          .filter((ring) => ring.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y)))
      : [];
    if (rings.length) {
      limited = true;
      for (let y = 0; y < height; ++y) {
        for (let x = 0; x < width; ++x) {
          const i = y * width + x;
          if (inside[i] && !rings.some((ring) => insideRing(ring, x, y))) inside[i] = 0;
        }
      }
    }
  }

  if (!limited) return null;
  if (criteria.exclude) {
    for (let i = 0; i < inside.length; ++i) inside[i] = inside[i] ? 0 : 1;
  }
  return inside;
}

/** `surface` with every sample the bitmap rules out set to nodata, keeping its range; `surface` itself for a null bitmap. */
export function maskedField(surface, bitmap) {
  if (!bitmap) return surface;
  const data = new Float32Array(surface.data);
  for (let i = 0; i < data.length; ++i) if (!bitmap[i]) data[i] = NODATA;
  const masked = createHeightField({
    width: surface.width,
    height: surface.height,
    data,
    bbox: surface.bbox,
    region: surface.region,
    sheetHeight: surface.sheetHeight,
  });
  // Scaled as the whole surface is (see computeRange), as the camera view's
  // clipped lines are: the mask only takes lines away.
  masked.rangeFrom = surface.rangeFrom || surface;
  return masked;
}
