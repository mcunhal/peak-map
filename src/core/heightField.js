/**
 * A HeightField is elevation sampled on a regular grid, in field coordinates.
 *
 * This is the single input every algorithm takes. It carries no DOM, no map and no
 * tile plumbing, which is what makes the algorithms testable against synthetic
 * terrain.
 */

/**
 * Sentinel for a sample with no elevation: a tile that failed to load, a void in
 * the source data, or a point outside the selected boundary.
 *
 * Negative infinity is deliberate. The renderer's `height <= oceanLevel` test then
 * breaks the line at a gap rather than drawing a false sea-level plateau.
 */
export const NODATA = Number.NEGATIVE_INFINITY;

export function isNoData(value) {
  return !(value > NODATA) || Number.isNaN(value);
}

/**
 * @param {object} options
 * @param {number} options.width  - samples across
 * @param {number} options.height - samples down
 * @param {Float32Array} options.data - row-major, length width*height
 * @param {object} [options.bbox] - geographic extent {west,south,east,north}
 * @param {number} [options.sheetHeight] - how many rows land on the sheet, when
 *   the field extends past it. See `sheetRows` below.
 */
export function createHeightField({
  width,
  height,
  data,
  bbox = null,
  region = null,
  sheetHeight = null,
}) {
  if (!(width > 0) || !(height > 0)) {
    throw new Error('Height field needs a positive width and height');
  }
  if (!data || data.length !== width * height) {
    throw new Error(
      `Height field data length ${data ? data.length : 0} does not match ${width}x${height}`
    );
  }

  return {
    width,
    height,
    data,
    bbox,
    // How field coordinates relate to the Earth. Carries the sheet's rotation,
    // which a bounding box cannot express.
    region,
    // Null unless the field runs past the bottom of the sheet; see `sheetRows`.
    sheetHeight,

    get(x, y) {
      if (x < 0 || y < 0 || x >= width || y >= height) return NODATA;
      return data[y * width + x];
    },

    hasData(x, y) {
      if (x < 0 || y < 0 || x >= width || y >= height) return false;
      return !isNoData(data[y * width + x]);
    },
  };
}

/**
 * How many of a field's rows land on the sheet.
 *
 * The bottom of the page is over-plotted: ground nearer than the sheet's own
 * near edge is sampled and drawn, so that a peak on that edge, which is lifted
 * up the page, does not leave blank paper beneath it. Those rows are cut off at
 * the page edge once drawn.
 *
 * Everything that has to know where the sheet actually ends — the page mapper,
 * and the row that normalises perspective foreshortening — asks here, so a field
 * without over-plot behaves exactly as it always did.
 */
export function sheetRows(field) {
  return Number.isFinite(field.sheetHeight) && field.sheetHeight > 0
    ? field.sheetHeight
    : field.height;
}

/**
 * The same field with everything at or below `level` removed.
 *
 * The ocean is a property of the ground, not of one way of drawing it. Left as a
 * per-algorithm option it has to be re-implemented eight times, and it was
 * implemented twice: the ridge lines cut at the coast while the hachures,
 * streamlines and hillshade hatching drew five kilometres of Atlantic seabed,
 * because everything they see arrives through `computeGradient`, which knows only
 * about nodata. Cutting the field once, at the boundary, is what makes one
 * setting mean the same thing to all of them.
 *
 * Nodata is the right sentinel rather than a new one: every algorithm already
 * handles it, which is exactly why this works without touching any of them.
 */
export function cutBelow(field, level) {
  // No ocean set: hand back the same field rather than copying it for nothing.
  if (!Number.isFinite(level)) return field;

  const data = new Float32Array(field.data);
  for (let i = 0; i < data.length; ++i) {
    if (data[i] <= level) data[i] = NODATA;
  }

  return createHeightField({
    width: field.width,
    height: field.height,
    data,
    bbox: field.bbox,
    region: field.region,
    sheetHeight: field.sheetHeight,
  });
}

/**
 * Elevation range over the samples that actually have data.
 *
 * `rowWithHighestPoint` is what the ridgeline iterator aligns its rows to, so the
 * summit always falls on a drawn line rather than between two of them.
 *
 * A masked copy (`core/mask.js`) carries `rangeFrom`, the field it was cut from,
 * and takes its range from that: a mask decides where a layer draws, never how
 * its contours are spaced or its rows scaled.
 */
export function computeRange(field, { floor = NODATA } = {}) {
  if (field.rangeFrom) return computeRange(field.rangeFrom, { floor });
  const { width, height, data } = field;

  let minHeight = Infinity;
  let maxHeight = -Infinity;
  let rowWithHighestPoint = -1;
  let validSamples = 0;

  for (let y = 0; y < height; ++y) {
    const rowOffset = y * width;
    for (let x = 0; x < width; ++x) {
      const value = data[rowOffset + x];
      // A sample the renderer will not draw must not set the range the drawing
      // is positioned and scaled by. `floor` is the ocean level, and the test
      // matches how the rows are cut: at or below it is water, not ground.
      if (isNoData(value) || value <= floor) continue;
      validSamples += 1;
      if (value < minHeight) minHeight = value;
      if (value > maxHeight) {
        maxHeight = value;
        rowWithHighestPoint = y;
      }
    }
  }

  const isEmpty = validSamples === 0;
  return {
    minHeight: isEmpty ? 0 : minHeight,
    maxHeight: isEmpty ? 0 : maxHeight,
    heightRange: isEmpty ? 0 : maxHeight - minHeight,
    rowWithHighestPoint: isEmpty ? 0 : rowWithHighestPoint,
    validSamples,
    isEmpty,
  };
}

/**
 * The same field with the sea removed, told apart from low land by what it is
 * rather than by being at or below `level`.
 *
 * `cutBelow` takes everything at or under the level, which also takes beaches,
 * tidal flats and reclaimed ground that really sit at about 0 m, so low coastal
 * places vanish into the sea. The sea has a signature the land lacks. In the
 * elevation tiles open water is perfectly flat (exactly 0 at high zoom), while
 * land, even at sea level, varies by centimetres to metres from sample to
 * sample. Measured on Terrarium at False Bay: sea is 0.00 throughout, and the
 * shore reads 7, 0.98, -0.48, -0.03, 0.00 — a fringe of resampling blur, then
 * flat sea.
 *
 * So, among samples at or below `level`:
 *  - Water is any that is flat (every neighbour within `flatTolerance`), or
 *    clearly below the level (`clearlyBelow`: bathymetry, where the tiles carry
 *    it, is smooth but not flat).
 *  - Water counts only if connected to a seed: a flat sample, or one more than
 *    `deep` below the level. A textured hollow below sea level inland — a polder,
 *    a quarry — is not connected to the sea, so it stays.
 *  - Two samples of fringe around the water are cut with it, which is the blur.
 * Low ground that is none of these stays land and is drawn.
 *
 * Limits, as heuristics: a flat salt pan or reservoir at or below the level
 * reads as water, and land that is flat at exactly the level for several
 * samples (a runway, a reclaimed quay) is cut with it.
 */
export function cutSea(field, level, { flatTolerance = 0.05, clearlyBelow = 1.5, deep = 50, fringe = 2 } = {}) {
  if (!Number.isFinite(level)) return field;

  const { width: w, height: h, data } = field;
  const n = w * h;
  const wet = new Uint8Array(n);
  const seed = new Uint8Array(n);
  let anySeed = false;

  for (let y = 0; y < h; ++y) {
    for (let x = 0; x < w; ++x) {
      const i = y * w + x;
      const v = data[i];
      if (isNoData(v) || v > level) continue;

      let flat = true;
      let neighbours = 0;
      for (let k = 0; k < 4 && flat; ++k) {
        const xx = x + (k === 0 ? -1 : k === 1 ? 1 : 0);
        const yy = y + (k === 2 ? -1 : k === 3 ? 1 : 0);
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const u = data[yy * w + xx];
        if (isNoData(u)) continue;
        neighbours++;
        if (Math.abs(u - v) > flatTolerance) flat = false;
      }

      if (flat && neighbours > 0) {
        wet[i] = 1;
        seed[i] = 1;
        anySeed = true;
      } else if (v < level - clearlyBelow) {
        wet[i] = 1;
        if (v < level - deep) {
          seed[i] = 1;
          anySeed = true;
        }
      }
    }
  }

  // No sea on the sheet: nothing to cut.
  if (!anySeed) return field;

  // Keep only the water connected to a seed (8-neighbour components).
  const sea = new Uint8Array(n);
  const queue = new Int32Array(n);
  const seen = new Uint8Array(n);
  for (let start = 0; start < n; ++start) {
    if (!wet[start] || seen[start]) continue;
    let head = 0;
    let tail = 0;
    let seeded = false;
    queue[tail++] = start;
    seen[start] = 1;
    while (head < tail) {
      const i = queue[head++];
      if (seed[i]) seeded = true;
      const x = i % w;
      const y = (i - x) / w;
      for (let dy = -1; dy <= 1; ++dy) {
        for (let dx = -1; dx <= 1; ++dx) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (!wet[j] || seen[j]) continue;
          seen[j] = 1;
          queue[tail++] = j;
        }
      }
    }
    if (seeded) for (let q = 0; q < tail; ++q) sea[queue[q]] = 1;
  }

  // The fringe: low ground within `fringe` samples of the sea, which is how far
  // the resampling blur at a shore reaches.
  let cut = sea;
  for (let pass = 0; pass < fringe; ++pass) {
    const next = new Uint8Array(cut);
    for (let y = 0; y < h; ++y) {
      for (let x = 0; x < w; ++x) {
        const i = y * w + x;
        if (cut[i]) continue;
        const v = data[i];
        if (isNoData(v) || v > level) continue;
        grow: for (let dy = -1; dy <= 1; ++dy) {
          for (let dx = -1; dx <= 1; ++dx) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
            if (cut[yy * w + xx]) {
              next[i] = 1;
              break grow;
            }
          }
        }
      }
    }
    cut = next;
  }

  const out = new Float32Array(data);
  for (let i = 0; i < n; ++i) if (cut[i]) out[i] = NODATA;

  return createHeightField({
    width: w,
    height: h,
    data: out,
    bbox: field.bbox,
    region: field.region,
    sheetHeight: field.sheetHeight,
  });
}
