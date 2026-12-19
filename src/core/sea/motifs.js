/**
 * Nautical motifs for the sea layer, in paper millimetres. Pure.
 *
 * Each drawing is made in a 10-unit box and scaled to its size, with the anchor
 * (0, 0) on the waterline, so a boat sits on the wave line it was placed on.
 * The whirlpool is generated rather than drawn: arms, turns and openness shape
 * it, and the seed makes each one a little different.
 */
import { subtractPolygon } from '../clip';

export const MOTIF_KINDS = ['sailboat', 'rowboat', 'steamship', 'shark', 'whirlpool', 'whale'];

// ---- drawing helpers, in box units --------------------------------------

const N = 16;
const line = (...pts) => pts.flat();
function quad(a, c, b, n = N) {
  const out = [];
  for (let i = 0; i <= n; ++i) {
    const t = i / n, s = 1 - t;
    out.push(s * s * a[0] + 2 * s * t * c[0] + t * t * b[0], s * s * a[1] + 2 * s * t * c[1] + t * t * b[1]);
  }
  return out;
}
function cubic(a, c1, c2, b, n = N) {
  const out = [];
  for (let i = 0; i <= n; ++i) {
    const t = i / n, s = 1 - t;
    const w = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
    out.push(w[0] * a[0] + w[1] * c1[0] + w[2] * c2[0] + w[3] * b[0], w[0] * a[1] + w[1] * c1[1] + w[2] * c2[1] + w[3] * b[1]);
  }
  return out;
}
function circle(cx, cy, r, n = 20) {
  const out = [];
  for (let i = 0; i <= n; ++i) {
    const a = (i / n) * 2 * Math.PI;
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return out;
}
/** Join pieces into one stroke, dropping each piece's repeated first point. */
function join(...pieces) {
  const out = pieces[0].slice();
  for (const piece of pieces.slice(1)) out.push(...piece.slice(2));
  return out;
}

// Waterline of each drawing in its box.
const WATERLINE = { sailboat: 8.3, rowboat: 7.6, steamship: 7.9, shark: 8, whirlpool: 5.5, whale: 8 };

const DRAWINGS = {
  sailboat: () => [
    line([0.8, 7.4], [9.2, 7.4], [7.9, 8.9], [2.1, 8.9], [0.8, 7.4]),
    line([5, 7.4], [5, 0.9], [6.1, 1.2], [5, 1.5]),
    join(quad([5.2, 1.6], [7.4, 4.2], [8.3, 7]), line([8.3, 7], [5.2, 7], [5.2, 1.6])),
    line([4.8, 2.2], [4.8, 7], [1.9, 7], [4.8, 2.2]),
    quad([0.2, 9.4], [1.2, 9.0], [2.2, 9.3]),
    quad([7.8, 9.3], [8.8, 9.0], [9.8, 9.4]),
  ],
  rowboat: () => [
    join(line([1.2, 6.6], [8.8, 6.6]), quad([8.8, 6.6], [8.4, 8.7], [5, 8.8]), quad([5, 8.8], [1.6, 8.7], [1.2, 6.6])),
    circle(5, 3.4, 0.6),
    line([5, 4], [5, 6.6]),
    // Arms to the oarlocks on the gunwale, and the oars out into the water.
    line([5, 4.9], [1.4, 6.6], [0.3, 8.5]),
    line([5, 4.9], [8.6, 6.6], [9.7, 8.5]),
    line([0, 8.2], [0.6, 8.8]),
    line([10, 8.2], [9.4, 8.8]),
  ],
  steamship: () => [
    line([0.5, 6.8], [9.5, 6.8], [8.6, 8.6], [1.6, 8.6], [0.5, 6.8]),
    line([2.5, 6.8], [2.5, 5.6], [7, 5.6], [7, 6.8]),
    line([4.2, 5.6], [4.4, 3.4], [5.6, 3.4], [5.8, 5.6]),
    join(quad([5, 3.0], [4.2, 2.2], [5.2, 1.6]), quad([5.2, 1.6], [6.4, 1.0], [7.4, 1.4]), quad([7.4, 1.4], [8.4, 1.8], [9.2, 1.2])),
    circle(2.2, 7.6, 0.25, 10),
    circle(3.7, 7.6, 0.25, 10),
    circle(5.2, 7.6, 0.25, 10),
    circle(6.7, 7.6, 0.25, 10),
  ],
  // Dorsal fin in side profile, swimming left: a strongly convex leading edge
  // up and back to a tip that points aft, then a near-straight, slightly
  // hollow trailing edge down to the water.
  shark: () => [
    cubic([2.2, 8], [3.0, 5.4], [4.4, 3.0], [7.6, 1.6]).concat(cubic([7.6, 1.6], [7.0, 3.6], [6.9, 5.6], [7.6, 8]).slice(2)),
    quad([0.2, 8.2], [1.2, 7.7], [2.2, 8]),
    quad([7.6, 8], [8.8, 8.35], [9.9, 8.1]),
    quad([3.4, 9.0], [6.2, 8.6], [9.4, 9.1]),
  ],
  // A whale's back breaking the water, its spout, and the tail fluke behind.
  whale: () => [
    join(line([0.6, 8]), cubic([0.6, 8], [1.8, 6.0], [6.4, 5.4], [7.8, 7.4]), line([7.8, 7.4], [8.4, 8])),
    line([3.6, 5.9], [3.6, 4.3]),
    quad([3.6, 5.9], [3.3, 4.6], [2.5, 3.9]),
    quad([3.6, 5.9], [3.9, 4.6], [4.7, 3.9]),
    join(quad([8.6, 8], [9.2, 6.8], [9.0, 5.6]), quad([9.0, 5.6], [8.4, 5.0], [7.8, 5.0])),
    quad([9.0, 5.6], [9.5, 5.0], [10, 5.0]),
    quad([0, 8.4], [1.5, 8.1], [3, 8.4]),
  ],
};

/**
 * A generated whirlpool in box units, centred at (5, 5.5).
 *
 * @param {object} options
 * @param {number} options.turns - how many times each arm winds round
 * @param {number} options.arms - interleaved spiral arms, 1 to 3
 * @param {number} options.openness - 1 even spacing; higher, a tight eye and wide rim
 * @param {number} options.seed
 */
export function whirlpoolBox({ turns = 3, arms = 1, openness = 1.4, seed = 1 } = {}) {
  let state = (Math.abs(Math.round(seed)) * 9301 + 49297) % 233280;
  const random = () => (state = (state * 9301 + 49297) % 233280) / 233280;
  const strokes = [];
  const armCount = Math.max(1, Math.min(3, Math.round(arms)));
  const wobble = 0.02 + 0.04 * random();
  for (let a = 0; a < armCount; ++a) {
    const phase = (a / armCount) * 2 * Math.PI + random() * 0.6;
    const pts = [];
    const n = Math.max(24, Math.round(90 * turns));
    for (let i = 0; i <= n; ++i) {
      const t = i / n;
      const angle = phase + t * turns * 2 * Math.PI;
      const r = 0.25 + 4.4 * Math.pow(t, Math.max(0.3, openness)) * (1 + wobble * Math.sin(angle * 3 + a));
      pts.push(5 + r * Math.cos(angle), 5.5 + 0.5 * r * Math.sin(angle));
    }
    strokes.push(pts);
  }
  return strokes;
}

/**
 * A motif's strokes in millimetres, anchored at (0, 0) on its waterline.
 *
 * @param {string} kind - one of MOTIF_KINDS
 * @param {number} size - millimetres across
 * @param {object} [options] - the whirlpool's turns, arms, openness and seed
 */
export function motifStrokes(kind, size, options = {}) {
  const box = kind === 'whirlpool' ? whirlpoolBox(options) : (DRAWINGS[kind] || (() => []))();
  const k = size / 10;
  const water = WATERLINE[kind] ?? 8;
  return box.map((stroke) => {
    const out = new Array(stroke.length);
    for (let i = 0; i < stroke.length; i += 2) {
      out[i] = (stroke[i] - 5) * k;
      out[i + 1] = (stroke[i + 1] - water) * k;
    }
    return out;
  });
}

/** The box a motif needs clear, relative to its anchor. */
function boxOf(kind, size) {
  if (kind === 'whirlpool') return { left: -size / 2, right: size / 2, top: -0.32 * size, bottom: 0.32 * size };
  const water = WATERLINE[kind] ?? 8;
  return { left: -size / 2, right: size / 2, top: (0.6 - water) / 10 * size, bottom: (9.6 - water) / 10 * size };
}

function rng(seed) {
  let a = (Math.imul(Math.round(seed) + 7, 2246822519) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ATTEMPTS = 200;

/**
 * Scatter motifs over the sea lines.
 *
 * A motif is put on a line, and kept only where its box holds no line end and
 * lines run right across it at its top, middle and bottom. Line ends are where
 * the sea stops: the coast, land in front hiding it, the sheet's edge. So a box
 * with none in it and lines through it is open water, whatever the view.
 *
 * @param {number[][]} lines - placed sea lines, millimetres
 * @param {Array<{kind, count, size}>} requests
 * @returns {Array<{kind, x, y, size, footprint: number[]}>}
 */
export function placeMotifs(lines, requests, { seed = 1, margin = 0.8, spacing = 1 } = {}) {
  const usable = lines.filter((l) => l.length >= 4);
  if (!usable.length || !requests.length) return [];

  const ends = [];
  const lengths = [];
  let total = 0;
  for (const l of usable) {
    ends.push([l[0], l[1]], [l[l.length - 2], l[l.length - 1]]);
    let len = 0;
    for (let i = 2; i < l.length; i += 2) len += Math.hypot(l[i] - l[i - 2], l[i + 1] - l[i - 1]);
    lengths.push(len);
    total += len;
  }

  const random = rng(seed);
  const pick = () => {
    let r = random() * total;
    let i = 0;
    while (i < lengths.length - 1 && r > lengths[i]) r -= lengths[i++];
    const l = usable[i];
    for (let j = 2; j < l.length; j += 2) {
      const seg = Math.hypot(l[j] - l[j - 2], l[j + 1] - l[j - 1]);
      if (r <= seg || j === l.length - 2) {
        const t = seg > 0 ? Math.min(1, r / seg) : 0;
        return [l[j - 2] + (l[j] - l[j - 2]) * t, l[j - 1] + (l[j + 1] - l[j - 1]) * t];
      }
      r -= seg;
    }
    return [l[0], l[1]];
  };

  /** Whether some line runs across [x0, x1] near height y. */
  const crossed = (x0, x1, y, tolerance) => usable.some((l) => {
    let left = false, right = false;
    for (let i = 0; i < l.length; i += 2) {
      if (Math.abs(l[i + 1] - y) > tolerance) continue;
      if (l[i] <= x0) left = true;
      if (l[i] >= x1) right = true;
    }
    return left && right;
  });

  const placed = [];
  const boxes = [];
  for (const { kind, count, size } of requests) {
    for (let n = 0; n < count; ++n) {
      const b = boxOf(kind, size);
      for (let attempt = 0; attempt < ATTEMPTS; ++attempt) {
        const [x, y] = pick();
        const box = { x0: x + b.left - margin, x1: x + b.right + margin, y0: y + b.top - margin, y1: y + b.bottom + margin };
        if (ends.some(([ex, ey]) => ex >= box.x0 && ex <= box.x1 && ey >= box.y0 && ey <= box.y1)) continue;
        if (boxes.some((o) => box.x0 < o.x1 + spacing && box.x1 > o.x0 - spacing && box.y0 < o.y1 + spacing && box.y1 > o.y0 - spacing)) continue;
        const tolerance = Math.max(1.5, (box.y1 - box.y0) * 0.3);
        if (!crossed(box.x0, box.x1, box.y0, tolerance) || !crossed(box.x0, box.x1, box.y1, tolerance) ||
            !crossed(box.x0, box.x1, (box.y0 + box.y1) / 2, tolerance)) continue;
        boxes.push(box);
        placed.push({
          kind, x, y, size,
          footprint: [box.x0, box.y0, box.x1, box.y0, box.x1, box.y1, box.x0, box.y1],
        });
        break;
      }
    }
  }
  return placed;
}

/** Cut the lines away under each placed motif. */
export function cutMotifs(lines, placed) {
  let out = lines;
  for (const motif of placed) out = subtractPolygon(out, motif.footprint);
  return out;
}
