/**
 * Clearing paper round lettering and symbols by following their strokes.
 *
 * A box round a word leaves a slab of empty paper; this cuts the drawing only
 * where it comes within `distance` of a stroke, so the lines run up to every
 * letter, dip over the short ones and close in under the tails. The cleared
 * shape is the strokes grown by `distance` (each segment a capsule), and a
 * segment of the drawing keeps exactly the part of it outside every capsule.
 *
 * Pure; page millimetres throughout.
 */
import { subtractPolygon } from './clip';

const EPS = 1e-12;

/** Segments [x0, y0, x1, y1] of every stroke; a single point is a segment of no length. */
function segmentsOf(strokes) {
  const out = [];
  for (const line of strokes) {
    if (!line || line.length < 2) continue;
    if (line.length < 4) {
      out.push([line[0], line[1], line[0], line[1]]);
      continue;
    }
    for (let i = 0; i + 3 < line.length; i += 2) out.push([line[i], line[i + 1], line[i + 2], line[i + 3]]);
  }
  return out;
}

/** Where the line A + t·(B - A) is inside the disc (cx, cy, r): [t0, t1], or null. */
function discSpan(ax, ay, ux, uy, cx, cy, r) {
  const a = ux * ux + uy * uy;
  const fx = ax - cx;
  const fy = ay - cy;
  const b = 2 * (fx * ux + fy * uy);
  const c = fx * fx + fy * fy - r * r;
  if (a < EPS) return c < 0 ? [-Infinity, Infinity] : null;
  const disc = b * b - 4 * a * c;
  if (disc <= 0) return null;
  const root = Math.sqrt(disc);
  return [(-b - root) / (2 * a), (-b + root) / (2 * a)];
}

/** Where v0 + t·v1 lies in [lo, hi]: [t0, t1], or null. */
function linearSpan(v0, v1, lo, hi) {
  if (Math.abs(v1) < EPS) return v0 >= lo && v0 <= hi ? [-Infinity, Infinity] : null;
  const a = (lo - v0) / v1;
  const b = (hi - v0) / v1;
  return a < b ? [a, b] : [b, a];
}

/**
 * Where the segment A→B is within `r` of the segment C→D, as [t0, t1] on A→B
 * (clamped to [0, 1]), or null. The capsule is convex, so this is one span: the
 * union of the spans through its two end discs and its middle rectangle.
 */
export function capsuleSpan(ax, ay, bx, by, [cx, cy, dx, dy], r) {
  const ux = bx - ax;
  const uy = by - ay;
  let t0 = Infinity;
  let t1 = -Infinity;
  const take = (span) => {
    if (!span) return;
    if (span[0] < t0) t0 = span[0];
    if (span[1] > t1) t1 = span[1];
  };
  take(discSpan(ax, ay, ux, uy, cx, cy, r));
  const ex = dx - cx;
  const ey = dy - cy;
  const length = Math.hypot(ex, ey);
  if (length > EPS) {
    take(discSpan(ax, ay, ux, uy, dx, dy, r));
    const tx = ex / length;
    const ty = ey / length;
    // Along C→D, and across it, as linear functions of t.
    const along = linearSpan((ax - cx) * tx + (ay - cy) * ty, ux * tx + uy * ty, 0, length);
    const across = linearSpan(-(ax - cx) * ty + (ay - cy) * tx, -ux * ty + uy * tx, -r, r);
    if (along && across) {
      const lo = Math.max(along[0], across[0]);
      const hi = Math.min(along[1], across[1]);
      if (lo < hi) take([lo, hi]);
    }
  }
  const lo = Math.max(0, t0);
  const hi = Math.min(1, t1);
  return lo < hi ? [lo, hi] : null;
}

function pathLength(line) {
  let total = 0;
  for (let i = 0; i + 3 < line.length; i += 2) total += Math.hypot(line[i + 2] - line[i], line[i + 3] - line[i + 1]);
  return total;
}

/** A grid of the stroke segments, each in every cell its capsule touches. */
function segmentGrid(segments, r) {
  const cell = Math.max(2 * r, 1);
  const cells = new Map();
  segments.forEach(([x0, y0, x1, y1], index) => {
    const i0 = Math.floor((Math.min(x0, x1) - r) / cell);
    const i1 = Math.floor((Math.max(x0, x1) + r) / cell);
    const j0 = Math.floor((Math.min(y0, y1) - r) / cell);
    const j1 = Math.floor((Math.max(y0, y1) + r) / cell);
    for (let i = i0; i <= i1; ++i) {
      for (let j = j0; j <= j1; ++j) {
        const key = `${i},${j}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(index);
      }
    }
  });
  return { cell, cells };
}

/**
 * The drawing with every part within `distance` of a stroke removed.
 *
 * A piece the cut made (cut at either end) that is shorter than `minPiece` is
 * dropped too: the dashes left between two letters, inside a counter, over a
 * short letter between tall ones, or a broken line's stub ending by a letter,
 * are noise and break up the word. Lines the cut does not touch are kept as
 * they are, however short.
 *
 * @param {number[][]} polylines - the drawing, flat [x0, y0, x1, y1, ...]
 * @param {number[][]} strokes - the lettering or symbol strokes to keep clear of
 * @param {number} distance - mm from a stroke's centre line to a kept line's centre line
 * @param {object} [options]
 * @param {number} [options.minPiece] - mm; 0 keeps every piece
 * @returns {number[][]}
 */
export function clearAroundStrokes(polylines, strokes, distance, { minPiece = 0 } = {}) {
  const r = Number(distance);
  const segments = segmentsOf(strokes || []);
  if (!(r > 0) || !segments.length) return polylines;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x0, y0, x1, y1] of segments) {
    minX = Math.min(minX, x0, x1);
    maxX = Math.max(maxX, x0, x1);
    minY = Math.min(minY, y0, y1);
    maxY = Math.max(maxY, y0, y1);
  }
  minX -= r; minY -= r; maxX += r; maxY += r;
  const { cell, cells } = segmentGrid(segments, r);
  const seen = new Int32Array(segments.length).fill(-1);
  let stamp = 0;

  const out = [];
  for (const points of polylines) {
    if (!points || points.length < 4) continue;
    let pMinX = Infinity, pMinY = Infinity, pMaxX = -Infinity, pMaxY = -Infinity;
    for (let i = 0; i < points.length; i += 2) {
      if (points[i] < pMinX) pMinX = points[i];
      if (points[i] > pMaxX) pMaxX = points[i];
      if (points[i + 1] < pMinY) pMinY = points[i + 1];
      if (points[i + 1] > pMaxY) pMaxY = points[i + 1];
    }
    if (pMaxX < minX || pMinX > maxX || pMaxY < minY || pMinY > maxY) {
      out.push(points);
      continue;
    }

    let run = [];
    // Whether the run began where a cut ended.
    let cutBefore = false;
    const flush = (cutAfter) => {
      if (run.length >= 4 && !((cutBefore || cutAfter) && pathLength(run) < minPiece)) out.push(run);
      run = [];
      cutBefore = cutAfter;
    };
    const push = (x, y) => {
      const n = run.length;
      if (n >= 2 && run[n - 2] === x && run[n - 1] === y) return;
      run.push(x, y);
    };

    for (let k = 0; k + 3 < points.length; k += 2) {
      const ax = points[k], ay = points[k + 1], bx = points[k + 2], by = points[k + 3];
      // The stroke segments whose capsules this segment's box reaches.
      const spans = [];
      if (!(Math.max(ax, bx) < minX || Math.min(ax, bx) > maxX || Math.max(ay, by) < minY || Math.min(ay, by) > maxY)) {
        ++stamp;
        const i0 = Math.floor(Math.min(ax, bx) / cell), i1 = Math.floor(Math.max(ax, bx) / cell);
        const j0 = Math.floor(Math.min(ay, by) / cell), j1 = Math.floor(Math.max(ay, by) / cell);
        for (let i = i0; i <= i1; ++i) {
          for (let j = j0; j <= j1; ++j) {
            const list = cells.get(`${i},${j}`);
            if (!list) continue;
            for (const index of list) {
              if (seen[index] === stamp) continue;
              seen[index] = stamp;
              const span = capsuleSpan(ax, ay, bx, by, segments[index], r);
              if (span) spans.push(span);
            }
          }
        }
      }
      if (!spans.length) {
        push(ax, ay);
        push(bx, by);
        continue;
      }
      // What is left of [0, 1] once the spans are taken out.
      spans.sort((p, q) => p[0] - q[0]);
      let from = 0;
      const at = (t) => [ax + (bx - ax) * t, ay + (by - ay) * t];
      for (const [t0, t1] of spans) {
        if (t1 <= from) continue;
        if (t0 > from) {
          push(...at(from));
          push(...at(t0));
        }
        // The cleared stretch breaks the line.
        flush(true);
        from = t1;
      }
      if (from < 1) {
        push(...at(from));
        push(bx, by);
      }
    }
    flush(false);
  }
  return out;
}

/** Paper left between the ink of lettering or a symbol and the ink round it, mm, unless the sheet says. */
export const LETTERING_GAP = 0.5;

/**
 * Every layer cleared round each group of strokes, so that the group's `gap` of
 * paper is left between the inks: each layer keeps `gap` plus half its own pen
 * and half the group's pen from the group's centre lines. No `gap` (or a bad
 * one) is LETTERING_GAP. A layer emptied is dropped.
 *
 * @param {Array} layers - {polylines, penWidth, ...}
 * A group's `solid` strokes are shapes as well: each of three points or more,
 * closed by its ends, has its inside cleared too, so a symbol drawn as an
 * outline (a circle, a pin's head, a flag's pennant) is opaque rather than a
 * window onto the drawing.
 *
 * A group's `size` (mm, its letters' cap height) is the shortest piece left
 * hemmed in between its strokes (`minPiece` of clearAroundStrokes).
 *
 * @param {Array<{strokes: number[][], width: number, gap?: number, solid?: number[][], size?: number}>} groups
 */
export function clearAround(layers, groups) {
  let out = layers;
  for (const { strokes, width, gap, solid, size } of groups) {
    const minPiece = Number(size) > 0 ? Number(size) : 0;
    const shapes = (solid || []).filter((line) => line.length >= 6);
    const g = gap !== null && gap !== '' && Number.isFinite(Number(gap)) && Number(gap) >= 0 ? Number(gap) : LETTERING_GAP;
    out = out.map((layer) => {
      const distance = g + (Number(width) || 0.3) / 2 + (Number(layer.penWidth) || 0.3) / 2;
      let polylines = clearAroundStrokes(layer.polylines, strokes, distance, { minPiece });
      for (const shape of shapes) polylines = subtractPolygon(polylines, shape);
      return polylines === layer.polylines ? layer : { ...layer, polylines };
    });
  }
  return out.filter((layer) => layer.polylines.length > 0);
}
