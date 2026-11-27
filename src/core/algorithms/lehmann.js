/**
 * Banded hachures, the way Lehmann built them.
 *
 * Auxiliary contours cut the slope into bands. Strokes start at even spacing
 * along each contour and run down the fall line to the next one, stopping a
 * little short of both, so the bands read as rows. A stroke's length *is* the
 * horizontal distance between two contours, so it reports the slope by itself;
 * the density stays constant (Imhof's rule), and ground flatter than
 * `minSlopeDeg` is left white. Strokes on the shadowed side go to a second
 * group, for a heavier pen or extra passes.
 *
 * The review's prototype grew starbursts on every summit: the topmost contours
 * are small rings, and strokes started evenly round a small ring fan out like a
 * star. Engraved maps leave the summit cap white. So rings shorter than
 * `minRing` start no strokes, and strokes from larger rings still stop where
 * they would crowd the ones beside them.
 */
import { computeRange, isNoData } from '../heightField';
import { contourLevels } from './contours';
import { sampleGrid, sampleGradientInto } from '../derived';
import { createPointGrid } from './tone';

const NICE_INTERVALS = [5, 10, 20, 25, 50, 100, 200, 250, 500];

function isClosed(line) {
  const n = line.length;
  return n >= 6 && Math.hypot(line[0] - line[n - 2], line[1] - line[n - 1]) < 1e-6;
}

function lineLength(line) {
  let s = 0;
  for (let i = 2; i < line.length; i += 2) s += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
  return s;
}

/**
 * The contour interval that makes a stroke on the median slope about
 * `targetLength` samples long.
 *
 * @param {object} slopeDeg - slope grid in degrees
 * @param {number} metresPerSample
 * @param {number} targetLength - samples
 */
export function lehmannInterval(slopeDeg, metresPerSample, targetLength) {
  const values = [];
  const step = Math.max(1, Math.floor(slopeDeg.data.length / 20000));
  for (let i = 0; i < slopeDeg.data.length; i += step) {
    const v = slopeDeg.data[i];
    if (!isNoData(v) && v > 1) values.push(v);
  }
  if (!values.length) return NICE_INTERVALS[NICE_INTERVALS.length - 1];
  values.sort((a, b) => a - b);
  const median = values[values.length >> 1];
  const rough = targetLength * metresPerSample * Math.tan((median * Math.PI) / 180);
  return NICE_INTERVALS.find((v) => v >= rough) || NICE_INTERVALS[NICE_INTERVALS.length - 1];
}

/**
 * @param {object} field     - elevations
 * @param {object} gradient  - in sample units, for the fall line
 * @param {object} slopeDeg  - slope in degrees
 * @param {object} darkness  - 0..1, for the shadow group
 * @param {object} options   - sizes in samples, interval in metres
 * @returns {{light: Array, shadow: Array}}
 */
export function lehmannHachures(field, gradient, slopeDeg, darkness, options = {}) {
  const {
    interval,
    spacing,
    minSlopeDeg = 3,
    maxLength = spacing * 8,
    gapFraction = 0.1,
    shadowAt = 0.3,
    minRing = spacing * 8,
  } = options;
  const range = computeRange(field);
  if (range.isEmpty || !(interval > 0) || !(spacing > 0)) return { light: [], shadow: [] };

  const levels = [];
  for (let L = Math.ceil(range.minHeight / interval) * interval + interval; L < range.maxHeight; L += interval) {
    levels.push(L);
  }
  if (levels.length > 400) return { light: [], shadow: [] };
  const groups = contourLevels(field, { levels });
  const grid = createPointGrid(spacing * 0.5, field.width, field.height);
  const scratch = { dx: 0, dy: 0 };
  const light = [];
  const shadow = [];
  const step = 0.25;
  const turnLimit = Math.cos(Math.PI / 4);
  let id = 0;

  groups.forEach((group, gi) => {
    const top = group.level - interval * gapFraction;
    const bottom = group.level - interval * (1 - gapFraction);
    for (const line of group.polylines) {
      // A summit cap: leave it white rather than fan strokes out of it.
      if (isClosed(line) && lineLength(line) < minRing) continue;
      // Alternate rows are staggered by half a spacing, as engravers did.
      let carry = gi % 2 ? spacing / 2 : 0;
      for (let i = 2; i < line.length; i += 2) {
        const x0 = line[i - 2];
        const y0 = line[i - 1];
        const seg = Math.hypot(line[i] - x0, line[i + 1] - y0);
        let t = carry;
        while (t < seg) {
          const sx = x0 + ((line[i] - x0) * t) / seg;
          const sy = y0 + ((line[i + 1] - y0) * t) / seg;
          t += spacing;
          const sl = sampleGrid(slopeDeg, sx, sy);
          if (isNoData(sl) || sl < minSlopeDeg) continue;

          const pts = [];
          let x = sx;
          let y = sy;
          let len = 0;
          let ux = null;
          let uy = null;
          const mine = id++;
          for (let k = 0; k < 4000; ++k) {
            if (!sampleGradientInto(gradient, x, y, scratch)) break;
            const m = Math.hypot(scratch.dx, scratch.dy);
            if (m < 1e-9) break;
            const dx = -scratch.dx / m;
            const dy = -scratch.dy / m;
            // A stroke is straight-ish: one that turns hard has found a valley floor.
            if (ux === null) {
              ux = dx;
              uy = dy;
            } else if (dx * ux + dy * uy < turnLimit) break;
            x += dx * step;
            y += dy * step;
            len += step;
            const z = sampleGrid(field, x, y);
            if (isNoData(z) || len > maxLength) {
              pts.length = 0;
              break;
            }
            if (z > top) continue; // still in the gap under the contour
            if (z < bottom) break;
            if (grid.near(x, y, spacing * 0.45, mine, 0, 1e9)) break;
            pts.push(x, y);
          }
          if (pts.length < 6) continue;
          for (let p = 0; p < pts.length; p += 2) grid.add(pts[p], pts[p + 1], mine, 0);
          const mid = (pts.length / 4) | 0;
          const dk = sampleGrid(darkness, pts[mid * 2], pts[mid * 2 + 1]);
          (!isNoData(dk) && dk > shadowAt ? shadow : light).push(pts);
        }
        carry = t - seg;
      }
    }
  });
  return { light, shadow };
}
