/**
 * Rivers and lakes, from the elevation alone.
 *
 * Water runs downhill, so the drainage network is in the terrain: send every
 * sample to its steepest lower neighbour (D8), add up how much ground drains
 * through each one, and draw the samples whose catchment is large enough. Two
 * things stand in the way, and both are fixed before anything flows:
 *
 *   Pits.  A DEM is full of one-sample hollows, from noise and from bridges and
 *          dams cut out of it. Water reaching one stops, so every river ended
 *          mid-slope in the review's prototype. Priority-flood fills each to its
 *          spill point (Barnes et al. 2014) with a vanishing slope added, so
 *          water crosses the filled ground and leaves by the real outlet.
 *   Flats. A lake surface in a DEM is level, and level ground has no steepest
 *          neighbour. The same epsilon slope routes across it towards the outlet.
 *
 * Lakes are the level surfaces themselves: connected samples where the ground
 * does not change at all over their neighbourhood, larger than `minLake`. That
 * picks out water and not plains, because a real plain at DEM resolution still
 * varies by centimetres; the ocean is already nodata by the time this runs.
 * Rivers are not drawn across them.
 *
 * Catchments are in square metres when the ground a sample covers is known,
 * and the thresholds are a share of the whole sheet's ground, so the same
 * setting gives a similar density of streams on a valley and on a mountain
 * range. Two orders, minor and major, for two weights of line.
 */
import { createHeightField, isNoData } from '../heightField';
import { contourLevels } from './contours';
import { chaikin } from '../smooth';
import { simplifyPolyline } from '../optimize';

const NEIGHBOURS = [
  [-1, -1], [0, -1], [1, -1],
  [-1, 0], [1, 0],
  [-1, 1], [0, 1], [1, 1],
];

/** Ground area of one sample in each row, square metres (or 1 with no geography). */
function rowAreas(height, cellSize) {
  const out = new Float64Array(height).fill(1);
  if (!cellSize) return out;
  if (typeof cellSize === 'number') return out.fill(cellSize * cellSize);
  const { x, y } = cellSize;
  for (let r = 0; r < height; ++r) {
    const a = (x && x[r]) * (y && y[r]);
    out[r] = Number.isFinite(a) && a > 0 ? a : 1;
  }
  return out;
}

/** A binary min-heap of sample indices keyed by a Float64Array. */
function createHeap(keys) {
  const items = [];
  const less = (a, b) => keys[a] < keys[b] || (keys[a] === keys[b] && a < b);
  return {
    get size() {
      return items.length;
    },
    push(i) {
      items.push(i);
      let k = items.length - 1;
      while (k > 0) {
        const p = (k - 1) >> 1;
        if (!less(items[k], items[p])) break;
        [items[k], items[p]] = [items[p], items[k]];
        k = p;
      }
    },
    pop() {
      const top = items[0];
      const last = items.pop();
      if (items.length) {
        items[0] = last;
        let k = 0;
        for (;;) {
          const l = 2 * k + 1;
          const r = l + 1;
          let m = k;
          if (l < items.length && less(items[l], items[m])) m = l;
          if (r < items.length && less(items[r], items[m])) m = r;
          if (m === k) break;
          [items[k], items[m]] = [items[m], items[k]];
          k = m;
        }
      }
      return top;
    },
  };
}

/**
 * Fill every pit to its spill point, with a small slope across what was filled,
 * so every sample has a way down to the edge of the data.
 *
 * @returns {Float64Array} filled elevations, NaN where there is no data
 */
export function fillPits(field, { epsilon = 1e-3 } = {}) {
  const { width: w, height: h, data } = field;
  const n = w * h;
  const filled = new Float64Array(n).fill(NaN);
  const done = new Uint8Array(n);
  const heap = createHeap(filled);

  // Seeds: the edge of the data, which is where water may leave. That is the
  // sheet's border and every sample next to a hole (the sea, mostly).
  for (let y = 0; y < h; ++y) {
    for (let x = 0; x < w; ++x) {
      const i = y * w + x;
      const z = data[i];
      if (isNoData(z)) {
        done[i] = 1;
        continue;
      }
      let edge = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      for (let k = 0; !edge && k < 8; ++k) {
        const j = (y + NEIGHBOURS[k][1]) * w + x + NEIGHBOURS[k][0];
        if (isNoData(data[j])) edge = true;
      }
      if (edge) {
        filled[i] = z;
        done[i] = 1;
        heap.push(i);
      }
    }
  }

  while (heap.size) {
    const i = heap.pop();
    const x = i % w;
    const y = (i - x) / w;
    for (let k = 0; k < 8; ++k) {
      const xx = x + NEIGHBOURS[k][0];
      const yy = y + NEIGHBOURS[k][1];
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const j = yy * w + xx;
      if (done[j]) continue;
      done[j] = 1;
      // Never lower than the way out plus a hair, so the filled ground still
      // slopes, however gently, towards it.
      filled[j] = Math.max(data[j], filled[i] + epsilon);
      heap.push(j);
    }
  }
  return filled;
}

/** The steepest lower neighbour of every sample on the filled surface, or -1. */
function flowDirections(filled, w, h) {
  const n = w * h;
  const down = new Int32Array(n).fill(-1);
  for (let y = 0; y < h; ++y) {
    for (let x = 0; x < w; ++x) {
      const i = y * w + x;
      const z = filled[i];
      if (!Number.isFinite(z)) continue;
      let best = 0;
      let bi = -1;
      for (let k = 0; k < 8; ++k) {
        const xx = x + NEIGHBOURS[k][0];
        const yy = y + NEIGHBOURS[k][1];
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const v = filled[yy * w + xx];
        if (!Number.isFinite(v)) continue;
        const drop = (z - v) / (NEIGHBOURS[k][0] && NEIGHBOURS[k][1] ? Math.SQRT2 : 1);
        if (drop > best) {
          best = drop;
          bi = yy * w + xx;
        }
      }
      down[i] = bi;
    }
  }
  return down;
}

/** Samples whose 3x3 neighbourhood is exactly level, as connected regions large enough. */
function lakeMask(field, areas, { flatTolerance, minLake }) {
  const { width: w, height: h, data } = field;
  const n = w * h;
  const flat = new Uint8Array(n);
  for (let y = 1; y < h - 1; ++y) {
    for (let x = 1; x < w - 1; ++x) {
      const i = y * w + x;
      const z = data[i];
      if (isNoData(z)) continue;
      let ok = true;
      for (let k = 0; ok && k < 8; ++k) {
        const v = data[i + NEIGHBOURS[k][1] * w + NEIGHBOURS[k][0]];
        if (isNoData(v) || Math.abs(v - z) > flatTolerance) ok = false;
      }
      if (ok) flat[i] = 1;
    }
  }

  // Keep only regions with the area of a lake; a few level samples in a field
  // are not one. Flood fill, 8-connected like the flow.
  const mask = new Uint8Array(n);
  const seen = new Uint8Array(n);
  const stack = [];
  const region = [];
  for (let s = 0; s < n; ++s) {
    if (!flat[s] || seen[s]) continue;
    region.length = 0;
    stack.push(s);
    seen[s] = 1;
    let area = 0;
    while (stack.length) {
      const i = stack.pop();
      region.push(i);
      const x = i % w;
      const y = (i - x) / w;
      area += areas[y];
      for (let k = 0; k < 8; ++k) {
        const xx = x + NEIGHBOURS[k][0];
        const yy = y + NEIGHBOURS[k][1];
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = yy * w + xx;
        if (flat[j] && !seen[j]) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    if (area >= minLake) for (const i of region) mask[i] = 1;
  }
  return mask;
}

/**
 * The drainage network and lakes.
 *
 * @param {object} field
 * @param {object} [options]
 * @param {number} [options.riverCatchment] - smallest catchment drawn, as a percentage of the sheet's ground
 * @param {number} [options.majorFactor]    - catchment, as a multiple of that, drawn as a major river
 * @param {boolean} [options.lakes]         - outline level water surfaces
 * @param {number} [options.minLakeShare]   - smallest lake, as a percentage of the sheet's ground
 * @param {number} [options.minRiverLength] - shortest river stretch kept, in samples
 * @param {object|number} [options.groundCellSize] - ground a sample covers, metres
 * @returns {{minor: Array, major: Array, lakes: Array}} polylines in sample coordinates
 */
export function drainage(field, options = {}) {
  const {
    riverCatchment = 0.1,
    majorFactor = 15,
    lakes = true,
    minLakeShare = 0.02,
    flatTolerance = 0.02,
    minRiverLength = 6,
    groundCellSize = null,
    smoothing = 3,
  } = options;
  const { width: w, height: h, data } = field;
  const n = w * h;
  const areas = rowAreas(h, groundCellSize);

  let total = 0;
  for (let i = 0; i < n; ++i) if (!isNoData(data[i])) total += areas[(i / w) | 0];
  if (!(total > 0)) return { minor: [], major: [], lakes: [] };
  const minArea = (total * Math.max(1e-4, riverCatchment)) / 100;
  const majorArea = minArea * Math.max(1, majorFactor);

  const filled = fillPits(field);
  const down = flowDirections(filled, w, h);

  // Accumulate from the top down: every sample after everything that drains to it.
  const order = [];
  for (let i = 0; i < n; ++i) if (Number.isFinite(filled[i])) order.push(i);
  order.sort((a, b) => filled[b] - filled[a]);
  const acc = new Float64Array(n);
  for (const i of order) {
    acc[i] += areas[(i / w) | 0];
    if (down[i] >= 0) acc[down[i]] += acc[i];
  }

  const water = lakes ? lakeMask(field, areas, { flatTolerance, minLake: (total * minLakeShare) / 100 }) : new Uint8Array(n);

  // A sample is on a river when enough drains through it and it is not lake.
  const river = new Uint8Array(n);
  for (const i of order) if (acc[i] >= minArea && !water[i]) river[i] = 1;

  // How many river samples flow into each: a head has none, a confluence two or more.
  const inflow = new Uint8Array(n);
  for (let i = 0; i < n; ++i) if (river[i] && down[i] >= 0 && river[down[i]]) inflow[down[i]] += 1;

  const point = (i) => [i % w, (i / w) | 0];
  const minor = [];
  const major = [];
  const push = (line, isMajor) => {
    if (line.length < 4) return;
    let length = 0;
    for (let k = 2; k < line.length; k += 2) length += Math.hypot(line[k] - line[k - 2], line[k + 1] - line[k - 1]);
    if (!isMajor && length < minRiverLength) return;
    // D8 moves in eighths of a turn, so a course is a staircase of diagonal and
    // straight steps. Simplifying to within most of a sample before rounding the
    // corners leaves the course and loses the zig-zag; the ends, which are
    // confluences and shores, stay put.
    const course = smoothing > 0 ? chaikin(simplifyPolyline(line, 0.8), smoothing) : line;
    (isMajor ? major : minor).push(course);
  };

  // Trace from each head, and from each confluence, down to the next
  // confluence, the sea or a lake. Splitting at the major threshold keeps a
  // stretch on one pen; the shared sample joins the two.
  const starts = [];
  for (let i = 0; i < n; ++i) if (river[i] && inflow[i] !== 1) starts.push(i);
  for (const s of starts) {
    let i = s;
    let isMajor = acc[i] >= majorArea;
    let line = [...point(i)];
    for (;;) {
      const j = down[i];
      if (j < 0) break;
      const [x, y] = point(j);
      line.push(x, y);
      // Running into a lake: stop on its shore.
      if (!river[j]) break;
      const nowMajor = acc[j] >= majorArea;
      if (nowMajor !== isMajor) {
        push(line, isMajor);
        line = [x, y];
        isMajor = nowMajor;
      }
      if (inflow[j] !== 1) break;
      i = j;
    }
    push(line, isMajor);
  }

  let lakeLines = [];
  if (lakes) {
    const maskField = createHeightField({ width: w, height: h, data: Float32Array.from(water) });
    lakeLines = contourLevels(maskField, { levels: [0.5] })
      .flatMap((group) => group.polylines)
      .map((line) => (smoothing > 0 ? chaikin(line, 2) : line));
  }

  return { minor, major, lakes: lakeLines };
}
