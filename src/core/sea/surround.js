/**
 * What surrounds a sea monster: fog lying on the water round it, a whirlpool
 * under it, ripples, or a splash. Pure, in mm.
 *
 * The surround is one of the seed's choices, like the monster's recipe, and
 * the body makes room for it: with a surround the body takes `size / SPREAD`
 * of the width, whether or not the pen then lets the surround be drawn.
 */
import { between, fits, quad, circle } from './draw';
import { whirlpoolBox } from './whirl';
import { subtractPolygon } from '../clip';

export const SURROUNDS = ['random', 'none', 'fog', 'whirlpool', 'ripples', 'splash'];

/** How much wider than its body a monster is with each surround. */
export const SPREAD = { none: 1, fog: 1.6, whirlpool: 1.4, ripples: 1.3, splash: 1.15 };

/** How often the seed picks each, when the setting leaves it to chance. */
export const SURROUND_WEIGHTS = { none: 35, fog: 25, whirlpool: 15, ripples: 15, splash: 10 };

/**
 * What surrounds a monster, as a part the ladder draws (see monsterParts.js):
 * `{name, rungs, solids, front}`, its strokes relative to the monster's anchor
 * on the waterline. `width` is the whole width it may take, centred on the
 * anchor; `base` is where the body meets the water, [x0, x1]; `body` the
 * body's width.
 *
 *   fog        a low bank of billows over the water, in front of the body and
 *              hiding its foot: the bank's edge first, curls inside its
 *              billows next, streaks of mist last
 *   whirlpool  the whirlpool drawing, flattened onto the water behind the body,
 *              its turns fewer where they would crowd
 *   ripples    broken rings on the water round the body's foot
 *   splash     spray thrown up and out from either side of its foot, drops after
 *
 * @param {string} kind - one of SURROUNDS but 'random'
 * @param {() => number} random
 * @param {{width: number, base: [number, number]}} place
 * @param {number} pen
 */
export function surroundStrokes(kind, random, { width, base, body = width / SPREAD[kind] }, pen) {
  const half = width / 2 - pen;
  const [b0, b1] = base;
  const empty = { name: kind, rungs: [[], [], []], solids: [], front: false };
  if (kind === 'fog') return fog(random, half, body, pen);
  if (kind === 'whirlpool') return whirlpool(random, half, pen);
  if (kind === 'ripples') return ripples(random, half, [b0, b1], pen);
  if (kind === 'splash') return splash(random, [b0, b1], width, pen);
  return empty;
}

function fog(random, half, body, pen) {
  const count = 6 + Math.floor(random() * 4), H = between(random, 0.15, 0.2) * body;
  const jitter = Array.from({ length: 12 }, () => [between(random, -0.2, 0.2), between(random, 0.75, 1.2)]);
  const curls = Array.from({ length: 12 }, () => random());
  const none = { name: 'fog', rungs: [[], [], []], solids: [], front: true };
  // Too small a monster, or too thick a pen, and a bank of fog only buries it.
  if (!fits(0.5 * H, pen) || body < 15 * pen) return none;
  // Puffs along the water, highest over the body, thinning to the ends, each
  // one partly behind the one drawn before it.
  const step = (2 * half) / count;
  const puffs = [];
  for (let i = 0; i < count; ++i) {
    const cx = -half + step * (i + 0.5 + jitter[i][0]);
    const r = Math.min(step * 0.85 * jitter[i][1], half - Math.abs(cx));
    const e = Math.sqrt(Math.max(0, 1 - (cx / half) ** 2));
    const h = H * (0.35 + 0.65 * e) * jitter[(i + 5) % 12][1];
    if (r < 2 * pen || h < 2 * pen) continue;
    const arc = [];
    for (let q = 0; q <= 16; ++q) {
      const t = Math.PI * (1 - q / 16);
      arc.push(cx + r * Math.cos(t), -h * Math.sin(t));
    }
    puffs.push({ cx, r, h, arc, ring: [...arc, arc[0], arc[1]] });
  }
  // The middle puffs in front: drawn first, they hide their neighbours.
  puffs.sort((p, q) => Math.abs(p.cx) - Math.abs(q.cx));
  const rungs = [[], [], []];
  const solids = [];
  puffs.forEach((p, i) => {
    let shown = [p.arc];
    for (const ring of solids) shown = subtractPolygon(shown, ring).filter((x) => x.length >= 4);
    if (shown.length) rungs[0].push(shown);
    solids.push(p.ring);
    // A curl inside the puff, in from its left foot, as the old charts draw cloud.
    if (curls[i % 12] > 0.35 && fits(0.45 * p.h, pen)) {
      const c = quad([p.cx - 0.55 * p.r, -0.1 * p.h], [p.cx - 0.45 * p.r, -0.75 * p.h], [p.cx + 0.05 * p.r, -0.55 * p.h], 8);
      let inner = [c];
      for (const ring of solids.slice(0, -1)) inner = subtractPolygon(inner, ring).filter((x) => x.length >= 4);
      if (inner.length) rungs[1].push(inner);
    }
    // And, big enough, a second, smaller one.
    if (fits(0.3 * p.h, pen) && p.r > 8 * pen) {
      const c = quad([p.cx + 0.1 * p.r, -0.2 * p.h], [p.cx + 0.25 * p.r, -0.6 * p.h], [p.cx + 0.5 * p.r, -0.4 * p.h], 8);
      let inner = [c];
      for (const ring of solids.slice(0, -1)) inner = subtractPolygon(inner, ring).filter((x) => x.length >= 4);
      if (inner.length) rungs[2].push(inner);
    }
  });
  return { name: 'fog', rungs, solids, front: true };
}

function whirlpool(random, half, pen) {
  const seed = 1 + Math.floor(random() * 1e6), want = between(random, 2, 3), arms = random() < 0.3 ? 2 : 1;
  const k = half / 4.65, flat = 0.6;
  // The turns that keep a pen's room between them, the tightest way across.
  let turns = want;
  while (turns > 0.75 && !fits((4.4 * k * 0.5 * flat) / (turns * arms), pen)) turns -= 0.25;
  if (!fits((4.4 * k * 0.5 * flat) / (turns * arms), pen)) return { name: 'whirlpool', rungs: [[], [], []], solids: [], front: false };
  const strokes = whirlpoolBox({ turns, arms, openness: 1.2, seed }).map((s) => s.map((v, i) => (i % 2 ? (v - 5.5) * k * flat : (v - 5) * k)));
  // The outer turn alone first, the inner ones as detail.
  const rungs = [[], [], []];
  for (const s of strokes) {
    const n = s.length / 2, cut = Math.floor(n * 0.55);
    rungs[0].push([s.slice(2 * cut)]);
    rungs[1].push([s.slice(0, 2 * cut + 2)]);
  }
  return { name: 'whirlpool', rungs, solids: [], front: false };
}

function ripples(random, half, [b0, b1], pen) {
  const count = 2 + Math.floor(random() * 3), gaps = Array.from({ length: 24 }, () => random());
  const inner = Math.max(Math.abs(b0), Math.abs(b1)) * 1.08;
  const rungs = [[], [], []];
  for (let i = 0; i < count; ++i) {
    const a = inner + ((half - inner) * (i + 1)) / count, b = 0.16 * a;
    if (!fits(b - 0.16 * (inner + ((half - inner) * i) / count), pen) && i > 0) break;
    // A broken ring: arcs with gaps, the gaps where the seed puts them.
    const pieces = [];
    const n = 4 + i * 2;
    for (let j = 0; j < n; ++j) {
      const t0 = ((j + 0.15 * gaps[(i * 5 + j) % 24]) / n) * 2 * Math.PI, t1 = ((j + 0.75 + 0.1 * gaps[(i * 7 + j) % 24]) / n) * 2 * Math.PI;
      const pts = [];
      for (let q = 0; q <= 10; ++q) {
        const t = t0 + ((t1 - t0) * q) / 10;
        pts.push(a * Math.cos(t), b * Math.sin(t));
      }
      pieces.push([pts]);
    }
    (i === 0 ? rungs[0] : rungs[1]).push(...pieces);
  }
  return { name: 'ripples', rungs, solids: [], front: false };
}

function splash(random, [b0, b1], width, pen) {
  const h = between(random, 0.1, 0.16) * width, n = 2 + Math.floor(random() * 2);
  const lean = Array.from({ length: 8 }, () => between(random, 0.6, 1.2));
  const rungs = [[], [], []];
  for (const [x, dir] of [[b0, -1], [b1, 1]]) {
    for (let i = 0; i < n; ++i) {
      const start = [x - dir * i * 2.5 * pen, 0];
      // Spray and its drop stay inside the width, a pen from its edge.
      const room = (width / 2 - pen - dir * start[0]) / 1.32;
      const reach = Math.min(h * lean[i + (dir > 0 ? 4 : 0)] * (1 - 0.25 * i), room);
      const top = [start[0] + dir * 0.35 * reach, -reach];
      const end = [start[0] + dir * reach, -0.35 * reach];
      if (reach < 2 * pen) continue;
      rungs[0].push([quad(start, top, end, 10)]);
      // A drop flung beyond the spray's end.
      const d = [end[0] + dir * 0.3 * reach, end[1] - 0.15 * reach];
      const r = 0.06 * reach;
      rungs[1].push(fits(2 * r, pen) ? [circle(d[0], d[1], r, 10)] : [[d[0] - 0.01, d[1], d[0] + 0.01, d[1]]]);
    }
  }
  return { name: 'splash', rungs, solids: [], front: false };
}
