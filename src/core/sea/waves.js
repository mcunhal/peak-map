/**
 * Wave shapes along placed sea lines, in paper millimetres. Pure.
 *
 * One setting, the style, runs from 0 to 1:
 *
 *   0          the line as it is: flat, like a ridge row continued
 *   0 – 1/3    swell: one continuous gentle wave, rising in height
 *   1/3 – 2/3  choppy: the line breaks into separate crests, the gaps widening
 *   2/3 – 1    curly: each crest curls over at the front; beads (single dots)
 *              appear in the gaps, one and then two
 *
 * Crests sit at fixed places along each line, decided by the seed and where the line
 * starts, and never by the style, so moving the style reshapes the sea without
 * shuffling it.
 */

const STEP = 0.25;

function rng(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The pitch crests repeat at, independent of the style. */
const pitchOf = (size) => 4.5 * size;

/**
 * Where each crest starts along a line of length `length`, in millimetres.
 * Depends on the size, the seed and the line's key only.
 */
export function markOffsets(length, size, seed, key) {
  const pitch = pitchOf(size);
  const random = rng(Math.imul(seed + 1, 2654435761) ^ Math.imul(key + 1, 40503));
  const out = [];
  let at = (key & 1) * pitch * 0.5 + random() * pitch * 0.3;
  while (at < length) {
    out.push(at + random() * pitch * 0.15);
    at += pitch;
  }
  return out;
}

/** A polyline measured along its length, oriented left to right. */
function measure(line) {
  let pts = line;
  if (pts.length >= 4 && pts[pts.length - 2] < pts[0]) {
    pts = [];
    for (let i = line.length - 2; i >= 0; i -= 2) pts.push(line[i], line[i + 1]);
  }
  const lengths = [0];
  for (let i = 2; i < pts.length; i += 2) {
    lengths.push(lengths[lengths.length - 1] + Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]));
  }
  const total = lengths[lengths.length - 1];
  let seg = 0;
  /** Point and paper-up normal at arc length s (s may run a little past either end). */
  const at = (s) => {
    const clamped = Math.min(total, Math.max(0, s));
    if (clamped < lengths[seg]) seg = 0;
    while (seg < lengths.length - 2 && lengths[seg + 1] < clamped) ++seg;
    const i = seg * 2;
    const x0 = pts[i], y0 = pts[i + 1], x1 = pts[i + 2], y1 = pts[i + 3];
    const span = lengths[seg + 1] - lengths[seg] || 1;
    const t = (clamped - lengths[seg]) / span;
    const tx = (x1 - x0) / span;
    const ty = (y1 - y0) / span;
    const over = s - clamped;
    return { x: x0 + (x1 - x0) * t + tx * over, y: y0 + (y1 - y0) * t + ty * over, nx: ty, ny: -tx };
  };
  return { total, at, start: [pts[0], pts[1]] };
}

/**
 * A line's key: where it starts, to a quarter millimetre. Not its index in the
 * list, which every cut renumbers: adding a boat would reshuffle every crest
 * after it. A line cut by a boat or by land in front changes only its own.
 */
const keyOf = ([x, y]) => (Math.imul(Math.round(y * 4), 73856093) ^ Math.imul(Math.round(x * 4), 19349663)) >>> 1;

/** Lay local (u along, v up) points onto the line. */
function lay(measured, local) {
  const out = [];
  for (const [u, v] of local) {
    const p = measured.at(u);
    out.push(p.x + p.nx * v, p.y + p.ny * v);
  }
  return out;
}

/** Height multiplier that eases a wave in and out at the ends of its line. */
const easing = (s, total, span) => Math.max(0, Math.min(1, s / span, (total - s) / span));

/**
 * One crest from u = 0 to `len`, height `amp`, curled by `curl` (0..1).
 * At curl 0 it is a plain arch; as curl rises the front folds over into a loop.
 */
function crest(len, amp, curl, size) {
  const local = [];
  if (curl <= 0) {
    const n = Math.max(4, Math.ceil(len / STEP));
    for (let i = 0; i <= n; ++i) {
      const u = (i / n) * len;
      local.push([u, amp * Math.sin((Math.PI * u) / len)]);
    }
    return local;
  }
  // The back rises to a crest two thirds along, then the front curls over.
  const uc = len * (0.66 - 0.06 * curl);
  const n = Math.max(4, Math.ceil(uc / STEP));
  for (let i = 0; i <= n; ++i) {
    const u = (i / n) * uc;
    local.push([u, amp * Math.sin((Math.PI / 2) * (u / uc)) ** 1.4]);
  }
  const r = size * 0.38 * (0.5 + 0.5 * curl);
  const sweep = (Math.PI / 2) + 1.6 * Math.PI * curl;
  const cu = uc;
  const cv = amp - r;
  const m = Math.max(6, Math.ceil((sweep * r) / (STEP * 0.6)));
  for (let i = 1; i <= m; ++i) {
    const t = i / m;
    const phi = Math.PI / 2 - sweep * t;
    const rho = r * (1 - 0.45 * t * curl);
    local.push([cu + rho * Math.cos(phi), cv + rho * Math.sin(phi)]);
  }
  // Without much curl the front still runs down toward the water.
  if (curl < 0.5) {
    const last = local[local.length - 1];
    const k = 1 - curl * 2;
    const steps = Math.max(2, Math.ceil(((len - last[0]) * k) / STEP));
    for (let i = 1; i <= steps; ++i) {
      const t = i / steps;
      local.push([last[0] + (len - last[0]) * k * t, last[1] * (1 - t)]);
    }
  }
  return local;
}

/**
 * @param {number[][]} lines - placed sea lines, millimetres
 * @param {object} options
 * @param {number} options.style - 0 flat … 1 curly
 * @param {number} options.size - crest height, millimetres
 * @param {number} options.seed
 * @returns {{waves: number[][], beads: number[][]}}
 */
export function shapeWaves(lines, { style = 0, size = 1.2, seed = 1 } = {}) {
  const s = Math.min(1, Math.max(0, style));
  if (s <= 0) return { waves: lines.map((line) => line.slice()), beads: [] };

  const waves = [];
  const beads = [];
  const pitch = pitchOf(size);
  const wavelength = size * 3;

  lines.forEach((line) => {
    if (line.length < 4) return;
    const measured = measure(line);
    const key = keyOf(measured.start);
    const { total } = measured;
    if (!(total > 0)) return;

    if (s <= 1 / 3) {
      // Swell: the whole line, one gentle wave.
      const amp = (size / 2) * (s * 3);
      const phase = markOffsets(total, size, seed, key)[0] || 0;
      const n = Math.max(2, Math.ceil(total / STEP));
      const local = [];
      for (let i = 0; i <= n; ++i) {
        const u = (i / n) * total;
        local.push([u, amp * easing(u, total, wavelength) * Math.sin((2 * Math.PI * (u - phase)) / wavelength)]);
      }
      waves.push(lay(measured, local));
      return;
    }

    // Choppy and curly: separate crests at fixed places.
    const chop = Math.min(1, (s - 1 / 3) * 3);
    const curl = s > 2 / 3 ? Math.min(1, (s - 2 / 3) * 3) : 0;
    const gap = pitch * (0.08 + 0.32 * chop);
    const len = pitch - gap;
    const amp = size / 2 + (size / 2) * curl;
    for (const start of markOffsets(total, size, seed, key)) {
      if (start + len > total) break;
      const height = amp * Math.min(1, easing(start + len / 2, total, wavelength) + 0.35);
      const local = crest(len, height, curl, size).map(([u, v]) => [start + u, v]);
      waves.push(lay(measured, local));

      // Beads sit in the gap after the crest.
      const count = s > 0.92 ? 2 : s > 0.75 ? 1 : 0;
      for (let b = 1; b <= count; ++b) {
        const u = start + len + (gap * b) / (count + 1);
        if (u > total) break;
        const p = measured.at(u);
        const v = size * 0.25;
        const x = p.x + p.nx * v;
        const y = p.y + p.ny * v;
        beads.push([x - 0.025, y, x + 0.025, y]);
      }
    }
  });

  return { waves, beads };
}
