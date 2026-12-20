/**
 * Texture laid out in a spine's own frame (spine.js): scale rows, suckers,
 * hatching, and the ribs of a fin. Pure, in mm.
 *
 * Every function returns stroke groups, each one `drawer.add` unit, already
 * clear of one another for the pen: candidates are proposed densely and a
 * drawer of the pen's own keeps those that leave it room. Sizes come from the
 * body's local width, so scales shrink where it narrows and stop where they no
 * longer fit the pen.
 */
import { drawer } from './blob';
import { fits, circle } from './draw';

/** The full local width at t. */
const widthAt = (sp, t) => {
  const [l, r] = sp.half(t);
  return l + r;
};

/** Steps of about `mm` along the spine from `from` to `to` (fractions). */
function* along(sp, from, to, mm) {
  const dt = Math.max(1e-4, mm / Math.max(1e-6, sp.length));
  for (let t = from; t <= to + 1e-9; t += dt) yield Math.min(1, t);
}

/** Keep the groups a pen's drawer accepts, in order. */
function keep(pen, candidates) {
  const d = drawer(pen);
  const out = [];
  for (const group of candidates) if (d.add(...group)) out.push(group);
  return out;
}

/** A curve through points given in the spine's (t, u) frame. */
const inFrame = (sp, tu) => tu.flatMap(([t, u]) => sp.at(Math.min(1, Math.max(0, t)), Math.max(-1, Math.min(1, u))));

/**
 * Rows of overlapping scales: small arcs, open towards the head (t = 0),
 * each row offset half a scale from the next.
 *
 * @param {object} sp - a spine
 * @param {{from: number, to: number, rows: number, pen: number}} options
 */
export function scaleRows(sp, { from = 0, to = 1, rows = 3, pen }) {
  const candidates = [];
  const band = 2 / (rows + 1);
  for (let r = 0; r < rows; ++r) {
    const u = 1 - band * (r + 1);
    let t = from + (r % 2 ? 0.5 : 0) * (widthAt(sp, from) / (rows + 1)) / Math.max(1e-6, sp.length);
    while (t <= to) {
      const w = widthAt(sp, t) / (rows + 1);
      if (!(w > 0)) break;
      const dt = w / Math.max(1e-6, sp.length);
      if (fits(w / 2, pen) && t - dt / 2 >= from) {
        const reach = 0.45 * band;
        const pts = [];
        for (let i = 0; i <= 8; ++i) {
          const a = Math.PI * (i / 8);
          pts.push([t - (dt / 2) * Math.sin(a), u + reach * Math.cos(a)]);
        }
        candidates.push([inFrame(sp, pts)]);
      }
      t += dt;
    }
  }
  return keep(pen, candidates);
}

/**
 * Suckers along one edge of a tentacle: circles inset a pen from the edge,
 * a radius of 0.18 of the local width, ending where the pen cannot draw them.
 *
 * @param {{side: 1 | -1, from: number, to: number, pen: number}} options
 */
export function suckers(sp, { side = 1, from = 0, to = 1, pen }) {
  const candidates = [];
  let t = from;
  while (t <= to) {
    const w = widthAt(sp, t);
    const r = 0.18 * w;
    if (!fits(r, pen)) {
      t += pen / Math.max(1e-6, sp.length);
      continue;
    }
    const half = sp.half(t)[side > 0 ? 0 : 1];
    const inset = (r + pen) / Math.max(1e-6, half);
    // A sucker's own radius in from the ends too, or it hangs off a blunt tip.
    const room = (r + pen) / Math.max(1e-6, sp.length);
    if (inset < 1 && t >= room && t <= 1 - room) {
      const [cx, cy] = sp.at(t, side * (1 - inset));
      candidates.push([circle(cx, cy, r, 14)]);
    }
    t += (2 * r + 2 * pen) / Math.max(1e-6, sp.length);
  }
  return keep(pen, candidates);
}

/**
 * Short hatching strokes across one edge, for shade: from the edge 0.35 of the
 * half-width inwards, about two pens apart.
 *
 * @param {{side: 1 | -1, from: number, to: number, pen: number}} options
 */
export function hatch(sp, { side = -1, from = 0, to = 1, pen }) {
  const candidates = [];
  for (const t of along(sp, from, to, pen / 2)) {
    const half = sp.half(t)[side > 0 ? 0 : 1];
    // Shorter than two pens, a hatch is a dot.
    if (!fits(0.35 * half, pen)) continue;
    const group = [inFrame(sp, [[t, side], [t, side * 0.65]])];
    // Tagged, so a monster can tell its shading from its other texture.
    group.hatch = true;
    candidates.push(group);
  }
  return keep(pen, candidates);
}

/**
 * The ribs of a fan fin, one line from the root to each tip; neighbouring tips
 * closer than two pens drop every other rib until they are not.
 *
 * @param {[number, number]} root
 * @param {[number, number][]} tips - in order round the fan
 */
export function ribs(root, tips, pen) {
  let kept = tips.slice();
  const crowded = (list) => list.some((p, i) => i > 0 && Math.hypot(p[0] - list[i - 1][0], p[1] - list[i - 1][1]) < 2 * pen);
  while (kept.length > 2 && crowded(kept)) kept = kept.filter((_, i) => i % 2 === 0);
  if (kept.length === 2 && crowded(kept)) kept = [kept[0]];
  return kept.map((tip) => [[root[0], root[1], tip[0], tip[1]]]);
}
