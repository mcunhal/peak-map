/**
 * The drawing kit the sea's motifs share: a seeded random stream, seeds read
 * from text, the curves strokes are made of, and the rule that decides whether
 * a detail is drawn at all with the pen in hand. Pure; any units.
 */

/** A repeatable stream of numbers in [0, 1) for a seed. */
export function rng(seed) {
  let a = (Math.imul(Math.round(seed) + 7, 2246822519) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A seed from what the user typed: a number is used as it is, any other text
 * (a ship's name, say) is hashed, so `Victory` is always the same ship.
 */
export function seedOf(token) {
  if (typeof token === 'number' && Number.isFinite(token)) return Math.round(token);
  const text = String(token ?? '').trim();
  if (/^-?\d+(\.\d+)?$/.test(text)) return Math.round(Number(text));
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; ++i) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 1000000007;
}

/** One key of `weights`, chosen in proportion to its weight. */
export function pick(random, weights) {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  let r = random() * total;
  for (const [key, w] of entries) {
    if (r < w) return key;
    r -= w;
  }
  return entries[entries.length - 1][0];
}

export const between = (random, lo, hi) => lo + (hi - lo) * random();

/** A triangular draw: most often near `mode`, never outside [lo, hi]. */
export function tri(random, lo, mode, hi) {
  const u = random();
  const f = (mode - lo) / (hi - lo || 1);
  return u < f
    ? lo + Math.sqrt(u * (hi - lo) * (mode - lo))
    : hi - Math.sqrt((1 - u) * (hi - lo) * (hi - mode));
}

/**
 * Whether a detail whose strokes are `spacing` apart, centre to centre, can be
 * drawn with a pen `pen` wide: it needs a pen width of clear paper between the
 * inks, or the strokes run together into a blot.
 */
export const fits = (spacing, pen) => spacing >= 2 * pen;

/** Flip strokes left to right about x = 0. */
export const mirror = (strokes) => strokes.map((s) => s.map((v, i) => (i % 2 ? v : -v)));

// ---- curves ----------------------------------------------------------------

const N = 16;
export const line = (...pts) => pts.flat();

export function quad(a, c, b, n = N) {
  const out = [];
  for (let i = 0; i <= n; ++i) {
    const t = i / n, s = 1 - t;
    out.push(s * s * a[0] + 2 * s * t * c[0] + t * t * b[0], s * s * a[1] + 2 * s * t * c[1] + t * t * b[1]);
  }
  return out;
}

export function cubic(a, c1, c2, b, n = N) {
  const out = [];
  for (let i = 0; i <= n; ++i) {
    const t = i / n, s = 1 - t;
    const w = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
    out.push(w[0] * a[0] + w[1] * c1[0] + w[2] * c2[0] + w[3] * b[0], w[0] * a[1] + w[1] * c1[1] + w[2] * c2[1] + w[3] * b[1]);
  }
  return out;
}

export function circle(cx, cy, r, n = 20) {
  const out = [];
  for (let i = 0; i <= n; ++i) {
    const a = (i / n) * 2 * Math.PI;
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return out;
}

/** Join pieces into one stroke, dropping each later piece's repeated first point. */
export function join(...pieces) {
  const out = pieces[0].slice();
  for (const piece of pieces.slice(1)) out.push(...piece.slice(2));
  return out;
}

/** Close a stroke by repeating its first point, if it is not closed already. */
export function close(stroke) {
  const n = stroke.length;
  if (n >= 4 && (stroke[0] !== stroke[n - 2] || stroke[1] !== stroke[n - 1])) return stroke.concat(stroke[0], stroke[1]);
  return stroke;
}
