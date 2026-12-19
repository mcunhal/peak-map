/**
 * Coastline: one line round the land, where it meets the sea.
 *
 * The sea arrives here as nodata (composite.js cuts it before any algorithm
 * runs), so the coast is the edge of the data, not a level: a contour at the
 * ocean level finds nothing, because every cell beside the water touches a
 * hole and marching squares skips it. Instead the land is made a mask (1 land,
 * 0 sea), softened with a Gaussian so the line takes the shape of the coast and
 * not of every rock and sandbar, and traced at one half.
 *
 * Its use is beside the ridge lines: every row starts and stops at the coast,
 * and a plotter lands and lifts the pen there, so a line along the coast both
 * covers those marks and gives the land a firm edge. Each point is therefore
 * pulled onto the last land sample when it falls just over the water, so a
 * drape lifts it with the land (projectFieldPolyline drops a point over a hole)
 * and it lies on the ends of the rows rather than half a sample off them.
 *
 * Land that reaches the edge of the sheet is closed along the edge; which edges
 * keep that line is a setting. Islands smaller than the smallest size are left
 * out entirely.
 */
import { isNoData } from '../heightField';
import { blurGrid, chaikin } from '../smooth';
import { marchSquaresMulti } from './contours';
import { mergePolylines } from '../optimize';

export const COAST_EDGES = ['sides', 'coast', 'frame'];

const TRACE_LEVEL = 0.6;

/**
 * @param {object} field - a HeightField, sea as nodata
 * @param {object} [options]
 * @param {number} [options.coastSmoothing] - samples, the Gaussian sigma of the mask
 * @param {number} [options.coastMinSize] - samples: land whose longer side is
 *   shorter than this is not outlined
 * @param {string} [options.coastEdges] - 'frame' (every edge, the default),
 *   'sides' (the left and right edges only), 'coast' (only where land meets sea)
 * @returns {Array<Array<number>>} flat polylines in field coordinates
 */
export function coastline(field, options = {}) {
  const { coastSmoothing = 1.5, coastMinSize = 30, coastEdges = 'frame' } = options;
  if (!COAST_EDGES.includes(coastEdges)) {
    throw new Error(`Unknown coast edges "${coastEdges}"; expected one of ${COAST_EDGES.join(', ')}`);
  }
  const { width, height } = field;

  const land = new Uint8Array(width * height);
  let any = false;
  for (let y = 0; y < height; ++y) {
    for (let x = 0; x < width; ++x) {
      if (!isNoData(field.get(x, y))) {
        land[y * width + x] = 1;
        any = true;
      }
    }
  }
  if (!any) return [];

  const soft = blurGrid(Float32Array.from(land), width, height, coastSmoothing);

  // A ring of sea round the sheet, so land at an edge is closed along it.
  // Padded after the blur, which renormalises at the sheet's edge: land there
  // stays land, and the line runs on the edge rather than inside it.
  const W = width + 2;
  const H = height + 2;
  const padded = new Float32Array(W * H);
  for (let y = 0; y < height; ++y) {
    padded.set(soft.subarray(y * width, (y + 1) * width), (y + 1) * W + 1);
  }

  // Traced a little inland of one half, so less of the line falls over the
  // water and has to be pulled back onto the land, which roughens it.
  const [segments] = marchSquaresMulti({ width: W, height: H, data: padded }, [TRACE_LEVEL]);
  const rings = mergePolylines(segments, 0.01);

  const last = { x: width - 1, y: height - 1 };
  const out = [];
  for (const ring of rings) {
    const points = new Array(ring.length);
    for (let i = 0; i < ring.length; i += 2) {
      // Back into field coordinates, and the padding's half sample onto the edge.
      points[i] = Math.min(last.x, Math.max(0, ring[i] - 1));
      points[i + 1] = Math.min(last.y, Math.max(0, ring[i + 1] - 1));
    }
    if (longerSide(points) < coastMinSize) continue;

    for (const piece of dropEdges(points, coastEdges, last)) {
      // Smooth, pull onto the land, smooth the pull out, and pull again: the
      // second smoothing moves a point by a quarter of a step at most.
      const smooth = chaikin(piece, 2);
      onLand(smooth, field);
      const final = chaikin(smooth, 1);
      onLand(final, field);
      if (final.length >= 4) out.push(final);
    }
  }
  return out;
}

function longerSide(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < points.length; i += 2) {
    if (points[i] < minX) minX = points[i];
    if (points[i] > maxX) maxX = points[i];
    if (points[i + 1] < minY) minY = points[i + 1];
    if (points[i + 1] > maxY) maxY = points[i + 1];
  }
  return Math.max(maxX - minX, maxY - minY);
}

/**
 * Split a ring where it runs along an edge that is not to be drawn. A segment
 * goes when both its ends lie on the same such edge.
 */
function dropEdges(points, edges, last) {
  if (edges === 'frame') return [points];
  const unwanted = (x, y) => {
    const out = [];
    if (y <= 0) out.push('top');
    if (y >= last.y) out.push('bottom');
    if (edges === 'coast') {
      if (x <= 0) out.push('left');
      if (x >= last.x) out.push('right');
    }
    return out;
  };

  const pieces = [];
  let current = [points[0], points[1]];
  for (let i = 2; i < points.length; i += 2) {
    const a = unwanted(points[i - 2], points[i - 1]);
    const b = unwanted(points[i], points[i + 1]);
    if (a.some((edge) => b.includes(edge))) {
      if (current.length >= 4) pieces.push(current);
      current = [points[i], points[i + 1]];
    } else {
      current.push(points[i], points[i + 1]);
    }
  }
  if (current.length >= 4) pieces.push(current);

  // A ring cut open somewhere other than its seam: join its two ends again.
  const closed = points[0] === points[points.length - 2] && points[1] === points[points.length - 1];
  if (closed && pieces.length > 1) {
    const first = pieces[0];
    const final = pieces[pieces.length - 1];
    const n = final.length;
    if (final[n - 2] === first[0] && final[n - 1] === first[1]) {
      pieces[0] = final.concat(first.slice(2));
      pieces.pop();
    }
  }
  return pieces;
}

/**
 * Pull each point that lies over the sea onto the nearest land sample within a
 * sample and a half, to within 0.45 of it, so that rounding it finds land.
 */
function onLand(points, field) {
  const { width, height } = field;
  const isLand = (x, y) => x >= 0 && y >= 0 && x < width && y < height && !isNoData(field.get(x, y));
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i];
    const y = points[i + 1];
    const rx = Math.round(x);
    const ry = Math.round(y);
    if (isLand(rx, ry)) continue;

    let best = null;
    let bestDistance = Infinity;
    for (let dy = -2; dy <= 2; ++dy) {
      for (let dx = -2; dx <= 2; ++dx) {
        const sx = rx + dx;
        const sy = ry + dy;
        if (!isLand(sx, sy)) continue;
        const d = Math.hypot(sx - x, sy - y);
        if (d < bestDistance) {
          bestDistance = d;
          best = [sx, sy];
        }
      }
    }
    if (!best || bestDistance > 1.5) continue;
    const t = Math.min(1, 0.45 / bestDistance);
    points[i] = best[0] + (x - best[0]) * t;
    points[i + 1] = best[1] + (y - best[1]) * t;
  }
}
