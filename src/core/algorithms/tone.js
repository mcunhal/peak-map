/**
 * Tone: shading the ground with ink, as hatching or as dots.
 *
 * Both styles read the same darkness grid (`computeDarkness`), which is zero on
 * level ground and on faces turned to the light, so the paper stays white where
 * nothing is in shadow. They differ only in how the tone is laid down:
 *
 *   hatch  lines whose *spacing* follows the tone. They run along the contours
 *          (an engraver's form lines), down the fall line, or at a fixed angle.
 *          Every stroke is long, so the plot is mostly pen-down.
 *   dots   blue-noise stipple whose *density* follows the tone. Every dot is a
 *          pen lowered and lifted, so the plot time follows the dot count rather
 *          than the ink: on a Cricut a sheet of dots takes two to four times as
 *          long as the same tone hatched.
 *
 * The choice is the user's. Neither is hard-wired, because the trade is one only
 * the person at the plotter can make.
 */
import { sampleGrid, sampleGradientInto } from '../derived';
import { isNoData } from '../heightField';
import { arcLength } from '../smooth';

/**
 * Spatial hash of accepted points that remembers which line each belongs to, so
 * a line being traced can avoid the others *and* its own earlier path.
 *
 * Avoiding itself is what the original streamlines lacked: a line following a
 * closed contour round a summit was never tested against its own points, so it
 * circled until the step limit and left a blot of ink. Points within `lag` of the
 * current index on the same line are exempt, since those are simply the line's
 * immediate past.
 */
export function createPointGrid(cellSize, width, height) {
  const cell = Math.max(0.25, cellSize);
  const cols = Math.ceil(width / cell) + 1;
  const rows = Math.ceil(height / cell) + 1;
  const cells = new Array(cols * rows);
  // Lines abandoned after their points went in. Cheaper than removing them, and
  // rare: only a line that comes out too short is withdrawn.
  const withdrawn = new Set();

  return {
    withdraw(id) {
      withdrawn.add(id);
    },

    add(x, y, id = -1, index = 0) {
      const cx = Math.min(cols - 1, Math.max(0, Math.floor(x / cell)));
      const cy = Math.min(rows - 1, Math.max(0, Math.floor(y / cell)));
      const i = cy * cols + cx;
      (cells[i] || (cells[i] = [])).push(x, y, id, index);
    },

    near(x, y, distance, id = -2, index = 0, lag = 0) {
      const cx = Math.floor(x / cell);
      const cy = Math.floor(y / cell);
      const reach = Math.ceil(distance / cell);
      const d2 = distance * distance;
      for (let gy = cy - reach; gy <= cy + reach; ++gy) {
        if (gy < 0 || gy >= rows) continue;
        for (let gx = cx - reach; gx <= cx + reach; ++gx) {
          if (gx < 0 || gx >= cols) continue;
          const bucket = cells[gy * cols + gx];
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i += 4) {
            const owner = bucket[i + 2];
            if (owner === id && Math.abs(bucket[i + 3] - index) <= lag) continue;
            if (withdrawn.size && withdrawn.has(owner)) continue;
            const dx = bucket[i] - x;
            const dy = bucket[i + 1] - y;
            if (dx * dx + dy * dy < d2) return true;
          }
        }
      }
      return false;
    },
  };
}

/**
 * Variable-density hatching after Jobard and Lefer.
 *
 * The separation between neighbouring lines follows the tone: `maxSpacing` where
 * the shadow is faint, `minSpacing` where it is deepest, and no line at all
 * below `threshold`. Direction carries the form and spacing carries the shade.
 *
 * Lines are traced while they stay in tone, so they are long: the measured sheets
 * came out with no strokes under a millimetre, against 15 to 31 percent for the
 * thresholded rules this replaces.
 *
 * @param {object} gradient - in sample units, for direction
 * @param {object} tone     - darkness grid in 0..1
 * @param {object} options  - sizes in samples
 * @param {'contour'|'fall'} [options.direction]
 */
export function toneHatching(gradient, tone, options = {}) {
  const {
    minSpacing,
    maxSpacing = minSpacing * 4,
    threshold = 0.06,
    direction = 'contour',
    minLength = minSpacing * 2,
    maxLength = Infinity,
    maxLines = 40000,
  } = options;
  if (!(minSpacing > 0)) throw new Error('Hatching spacing must be positive');

  const { width, height } = gradient;
  const step = minSpacing / 4;
  const grid = createPointGrid(minSpacing * 0.5, width, height);
  const scratch = { dx: 0, dy: 0 };
  const k1 = { x: 0, y: 0 };
  const k2 = { x: 0, y: 0 };
  const along = { x: 0, y: 0 };

  const spacingAt = (x, y) => {
    const t = sampleGrid(tone, x, y);
    if (isNoData(t) || t < threshold) return null;
    const depth = Math.min(1, (t - threshold) / (1 - threshold));
    return maxSpacing + (minSpacing - maxSpacing) * depth;
  };

  const directionAt = (x, y, out) => {
    if (!sampleGradientInto(gradient, x, y, scratch)) return false;
    const m = Math.hypot(scratch.dx, scratch.dy);
    if (m < 1e-9) return false;
    if (direction === 'contour') {
      out.x = -scratch.dy / m;
      out.y = scratch.dx / m;
    } else {
      out.x = -scratch.dx / m;
      out.y = -scratch.dy / m;
    }
    return true;
  };

  // A line may not come back within this many points of itself before the
  // proximity test applies: two spacings of arc, which is its own wake.
  const lag = Math.ceil((maxSpacing * 2) / step);

  const trace = (sx, sy, sign, id) => {
    const points = [];
    let x = sx;
    let y = sy;
    let px = null;
    let py = null;
    let travelled = 0;
    for (let n = 0, index = 1; n < 20000; ++n) {
      if (!directionAt(x, y, k1)) break;
      // The contour field has no sign of its own; keep the heading continuous.
      if (px !== null && k1.x * px + k1.y * py < 0) {
        k1.x = -k1.x;
        k1.y = -k1.y;
      }
      const mx = x + sign * k1.x * step * 0.5;
      const my = y + sign * k1.y * step * 0.5;
      if (!directionAt(mx, my, k2)) break;
      if (k2.x * k1.x + k2.y * k1.y < 0) {
        k2.x = -k2.x;
        k2.y = -k2.y;
      }
      const nx = x + sign * k2.x * step;
      const ny = y + sign * k2.y * step;
      if (nx < 0 || ny < 0 || nx > width - 1 || ny > height - 1) break;
      const spacing = spacingAt(nx, ny);
      if (spacing === null) break;
      if (grid.near(nx, ny, spacing * 0.5, id, sign * index, lag)) break;
      // Recorded as it is traced, not once accepted, so the line can meet its
      // own earlier path and stop there instead of circling.
      grid.add(nx, ny, id, sign * index);
      points.push(nx, ny);
      px = k2.x;
      py = k2.y;
      x = nx;
      y = ny;
      travelled += step;
      index += 1;
      if (travelled > maxLength) break;
    }
    return points;
  };

  const lines = [];
  const queue = [];
  let nextId = 0;

  const grow = (sx, sy) => {
    const spacing = spacingAt(sx, sy);
    if (spacing === null || grid.near(sx, sy, spacing * 0.5)) return;
    const id = nextId++;
    grid.add(sx, sy, id, 0);
    const forward = trace(sx, sy, +1, id);
    const backward = trace(sx, sy, -1, id);
    const line = [];
    for (let i = backward.length - 2; i >= 0; i -= 2) line.push(backward[i], backward[i + 1]);
    line.push(sx, sy, ...forward);
    if (line.length < 6 || arcLength(line) < minLength) {
      grid.withdraw(id);
      return;
    }
    lines.push(line);
    queue.push(line);
  };

  // Seeds darkest first, so the deepest shadow sets the pattern.
  const candidates = [];
  const seedStep = Math.max(1, Math.floor(minSpacing));
  for (let y = 1; y < height - 1; y += seedStep) {
    for (let x = 1; x < width - 1; x += seedStep) {
      const t = sampleGrid(tone, x, y);
      if (!isNoData(t) && t >= threshold) candidates.push([x, y, t]);
    }
  }
  candidates.sort((a, b) => b[2] - a[2]);

  let next = 0;
  while (lines.length < maxLines) {
    if (!queue.length) {
      while (next < candidates.length && !queue.length) {
        const [x, y] = candidates[next++];
        grow(x, y);
      }
      if (!queue.length) break;
    }
    const line = queue.shift();
    for (let i = 0; i < line.length; i += 8) {
      const x = line[i];
      const y = line[i + 1];
      if (!directionAt(x, y, along)) continue;
      const spacing = spacingAt(x, y);
      if (spacing === null) continue;
      grow(x - along.y * spacing, y + along.x * spacing);
      grow(x + along.y * spacing, y - along.x * spacing);
    }
  }
  return lines;
}

/**
 * Straight rules at a fixed angle, their spacing following the tone.
 *
 * Kept for the look of an etched plate. Each rule is one of `levels` interleaved
 * passes, drawn once the darkness reaches its share of the range, so deeper
 * shadow gets more rules. A run must hold for `minRun` samples before it is
 * kept, which is what stops the thresholds chopping the rules into dashes.
 */
export function ruledHatching(tone, options = {}) {
  const { angle = 45, spacing = 2, levels = 4, threshold = 0.06, minRun = 0, stepSize = 0.5 } = options;
  if (!(spacing > 0)) throw new Error('Hatching spacing must be positive');
  const { width, height } = tone;
  const radians = (angle * Math.PI) / 180;
  const dx = Math.cos(radians);
  const dy = Math.sin(radians);
  const nx = -dy;
  const ny = dx;
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const half = Math.hypot(width, height) / 2;
  const rules = Math.ceil((half * 2) / spacing);
  const out = [];

  for (let r = 0; r <= rules; ++r) {
    const offset = -half + r * spacing;
    const pass = ((r % levels) + levels) % levels;
    // The first pass starts at the threshold, the rest share the range above it.
    const due = threshold + (pass / levels) * (1 - threshold);
    const ox = cx + nx * offset;
    const oy = cy + ny * offset;
    let run = [];
    const flush = () => {
      if (run.length >= 4 && arcLength(run) >= minRun) out.push(run);
      run = [];
    };
    for (let t = -half; t <= half; t += stepSize) {
      const x = ox + dx * t;
      const y = oy + dy * t;
      if (x < 0 || y < 0 || x > width - 1 || y > height - 1) {
        flush();
        continue;
      }
      const d = sampleGrid(tone, x, y);
      if (isNoData(d) || d < due) {
        flush();
        continue;
      }
      run.push(x, y);
    }
    flush();
  }
  return out;
}

/**
 * Stipple: blue-noise dots whose spacing follows the tone.
 *
 * Variable-radius dart throwing — a cheap stand-in for Secord's weighted
 * Voronoi stippling that keeps the property that matters on paper, no two dots
 * closer than the local spacing. Deterministic for a given seed, so the same
 * sheet gives the same dots twice.
 *
 * @param {object} tone - darkness grid in 0..1
 * @param {object} options - sizes in samples
 * @param {number} options.spacing - dot pitch at full darkness
 * @returns {Array<[number, number]>} dot centres
 */
export function stipple(tone, { spacing, threshold = 0.05, seed = 1, maxDots = 200000 } = {}) {
  if (!(spacing > 0)) throw new Error('Dot spacing must be positive');
  const { width, height } = tone;
  let state = seed >>> 0 || 1;
  const random = () => ((state = (state * 1664525 + 1013904223) >>> 0) / 4294967296);
  const widest = spacing / Math.sqrt(threshold);
  const grid = createPointGrid(spacing, width, height);
  const dots = [];
  const attempts = Math.ceil(((width * height) / (spacing * spacing)) * 3);
  for (let n = 0; n < attempts && dots.length < maxDots; ++n) {
    const x = random() * (width - 1);
    const y = random() * (height - 1);
    const t = sampleGrid(tone, x, y);
    if (isNoData(t) || t < threshold) continue;
    const r = Math.min(widest, spacing / Math.sqrt(t));
    if (grid.near(x, y, r)) continue;
    grid.add(x, y);
    dots.push([x, y]);
  }
  return dots;
}

/**
 * Dots as polylines a plotter will actually mark.
 *
 * A zero-length path is dropped by most viewers and some drivers, so each dot
 * is a dash `length` long. On a Cricut the pen pools ink when it lowers, so the
 * mark comes out as a dot whatever the length is, within reason.
 */
export function dotsAsPolylines(dots, length) {
  const half = Math.max(1e-3, length) / 2;
  return dots.map(([x, y]) => [x - half, y, x + half, y]);
}
