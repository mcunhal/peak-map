/**
 * Ridge and valley lines: the crests and the floors, as single strokes.
 *
 * After erzberg's Ridge Detection and Valley Detection (https://github.com/sorny/erzberg,
 * MIT, `docs/Draw-Modes.md` §9 and §10, and `src/utils/builders/lines.js`
 * `buildRidgeLines` and `buildTpiFeatures`, read at 7c4c035). erzberg marks
 * cells and joins neighbours into two-point segments, or draws ticks; a pen
 * wants long strokes, so this finds the same cells and traces them.
 *
 * 1. **Shape, from the Hessian** of the ground blurred by `featureScale`. With
 *    eigenvalues λ1 ≤ λ2, a crest bends down hard across itself: its strength
 *    is −λ1. A floor bends up: λ2. Each is measured across the line, along its
 *    eigenvector.
 * 2. **Position, from the topographic position index:** the height above the
 *    mean of the ground around it (a blur four times wider). A crest must sit
 *    high and a floor low, which keeps the shoulder of a broad hill, which bends
 *    like a crest, from being drawn as one.
 * 3. **One line, not a band:** a cell is kept only where the ground is
 *    highest across the line, or lowest for a valley (a height ridge, after
 *    Eberly; the non-maximum suppression an edge detector thins its edges with,
 *    applied to the height).
 * 4. **Hysteresis:** strong cells, at least `featureThreshold` of the sheet's
 *    98th percentile, start a line, and weaker ones down to half that carry
 *    it on, so a crest that dips for a moment is not broken there.
 * 5. **Traced** into polylines, corner-cut, and those shorter than
 *    `featureMinLength` dropped.
 */
import { isNoData } from '../heightField';
import { chaikin, arcLength } from '../smooth';
import { hessianField, eigenInto, quantile, blurLinear } from './hessian';

const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];

/** Bilinear sample of a grid with no holes; outside reads as 0. */
function sample(data, width, height, x, y) {
  if (x < 0 || y < 0 || x > width - 1 || y > height - 1) return 0;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  return data[y0 * width + x0] * (1 - tx) * (1 - ty) + data[y0 * width + x1] * tx * (1 - ty)
    + data[y1 * width + x0] * (1 - tx) * ty + data[y1 * width + x1] * tx * ty;
}

/**
 * Trace a set of cells into polylines: from line ends first, then whatever is
 * left (closed loops), always stepping to an unvisited neighbour, and joining
 * the last step onto a visited one so branches meet the line they leave.
 */
export function traceCells(kept, width, height) {
  const degree = (i) => {
    const x = i % width;
    const y = (i - x) / width;
    let n = 0;
    for (const [dx, dy] of NEIGHBOURS) {
      const xx = x + dx;
      const yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < width && yy < height && kept[yy * width + xx]) n += 1;
    }
    return n;
  };
  const visited = new Uint8Array(kept.length);
  const lines = [];
  const walk = (start) => {
    const line = [start % width, Math.floor(start / width)];
    visited[start] = 1;
    let i = start;
    let previous = -1;
    for (;;) {
      const x = i % width;
      const y = (i - x) / width;
      let next = -1;
      let joined = -1;
      for (const [dx, dy] of NEIGHBOURS) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
        const j = yy * width + xx;
        if (!kept[j]) continue;
        if (!visited[j]) { next = j; break; }
        // A visited cell other than the one just left: the line this one meets,
        // or its own start once it has gone round a loop.
        if (joined < 0 && j !== previous && (j !== start || line.length >= 6)) joined = j;
      }
      if (next < 0) {
        // Close onto the line this one runs into, so a branch meets its trunk.
        if (joined >= 0) line.push(joined % width, Math.floor(joined / width));
        break;
      }
      visited[next] = 1;
      line.push(next % width, Math.floor(next / width));
      previous = i;
      i = next;
    }
    if (line.length >= 4) lines.push(line);
  };
  for (let i = 0; i < kept.length; ++i) if (kept[i] && !visited[i] && degree(i) === 1) walk(i);
  for (let i = 0; i < kept.length; ++i) if (kept[i] && !visited[i]) walk(i);
  return lines;
}

/**
 * One kind of line (ridges or valleys) from its strength and its across direction.
 *
 * `surface` is the blurred ground and `sign` is +1 for ridges, −1 for valleys:
 * a cell is on the line where the ground is highest (or lowest) across it.
 */
function linesOf(strength, ax, ay, valid, width, height, { threshold, minLength, surface, sign }) {
  const reference = quantile(strength, valid.map((v, i) => (v && strength[i] > 0 ? 1 : 0)), 0.98);
  if (!(reference > 0)) return [];
  const high = threshold * reference;
  const low = high / 2;

  // Thin: the crest of the ground across the line (its floor, for a valley),
  // and at least the low threshold. The test is on the height, not on the
  // strength: the bending peaks at the foot of a slope too, where the ground
  // still falls across the line, and that is no valley floor.
  const candidate = new Uint8Array(strength.length);
  for (let y = 1; y < height - 1; ++y) {
    for (let x = 1; x < width - 1; ++x) {
      const i = y * width + x;
      const s = strength[i];
      if (!valid[i] || !(s >= low) || !(s > 0)) continue;
      const here = sign * surface[i];
      const before = sign * sample(surface, width, height, x - ax[i], y - ay[i]);
      const after = sign * sample(surface, width, height, x + ax[i], y + ay[i]);
      if ((here >= before && here > after) || (here > before && here >= after)) candidate[i] = 1;
    }
  }

  // Grow from the strong cells through the candidates.
  const kept = new Uint8Array(strength.length);
  const stack = [];
  for (let i = 0; i < strength.length; ++i) {
    if (candidate[i] && strength[i] >= high) {
      kept[i] = 1;
      stack.push(i);
    }
  }
  while (stack.length) {
    const i = stack.pop();
    const x = i % width;
    const y = (i - x) / width;
    for (const [dx, dy] of NEIGHBOURS) {
      const xx = x + dx;
      const yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
      const j = yy * width + xx;
      if (candidate[j] && !kept[j]) {
        kept[j] = 1;
        stack.push(j);
      }
    }
  }

  return traceCells(kept, width, height)
    .map((line) => chaikin(line, 2))
    .filter((line) => arcLength(line) >= minLength);
}

/**
 * @param {object} field - the smoothed surface
 * @param {object} options - sizes in samples
 * @param {number} [options.featureScale] - blur before the Hessian (the size of the forms found)
 * @param {number} [options.featureThreshold] - share of the 98th percentile that starts a line
 * @param {number} [options.featureMinLength] - shorter lines are dropped
 * @param {'both'|'ridges'|'valleys'} [options.featureShow]
 * @returns {{ridges: Array, valleys: Array}}
 */
export function ridgesAndValleys(field, options = {}) {
  const {
    featureScale = 2,
    featureThreshold = 0.3,
    featureMinLength = 8,
    featureShow = 'both',
  } = options;
  const { width, height } = field;
  const hessian = hessianField(field, Math.max(0, featureScale));
  const { hxx, hxy, hyy, valid, smoothed } = hessian;
  const around = blurLinear(smoothed, width, height, Math.max(1, featureScale) * 4);

  const n = width * height;
  const ridge = new Float32Array(n);
  const valley = new Float32Array(n);
  const rx = new Float32Array(n);
  const ry = new Float32Array(n);
  const vx = new Float32Array(n);
  const vy = new Float32Array(n);
  const eig = { lo: 0, hi: 0, x: 0, y: 0 };
  for (let i = 0; i < n; ++i) {
    if (!valid[i] || isNoData(around[i])) continue;
    const tpi = smoothed[i] - around[i];
    if (tpi > 0) {
      eigenInto(hxx[i], hxy[i], hyy[i], 'lo', eig);
      ridge[i] = Math.max(0, -eig.lo);
      rx[i] = eig.x;
      ry[i] = eig.y;
    } else if (tpi < 0) {
      eigenInto(hxx[i], hxy[i], hyy[i], 'hi', eig);
      valley[i] = Math.max(0, eig.hi);
      vx[i] = eig.x;
      vy[i] = eig.y;
    }
  }

  const settings = { threshold: Math.max(0, featureThreshold), minLength: Math.max(0, featureMinLength), surface: smoothed };
  return {
    ridges: featureShow === 'valleys' ? [] : linesOf(ridge, rx, ry, valid, width, height, { ...settings, sign: 1 }),
    valleys: featureShow === 'ridges' ? [] : linesOf(valley, vx, vy, valid, width, height, { ...settings, sign: -1 }),
  };
}
