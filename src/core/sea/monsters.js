/**
 * Sea monsters, assembled from a seed out of the parts in monsterParts.js.
 * Pure; mm.
 *
 * The seed picks a recipe (a body plan) and every choice in it:
 *
 *   serpent   humps of a body breaking the water, a neck and head in front,
 *             a tail fin rising behind
 *   dolphin   a big head on a thick neck, the body diving and coming up again
 *             behind as a coiled tail with a fan or a fluke
 *   beast     a maned head and shoulders, clawed flippers on the water, a
 *             scaly back behind
 *   kraken    tentacles of different heights, a dome between them sometimes
 *   tail      a single coiled tail with a fin, the old charts' favourite
 *
 * Every part comes in three rungs of detail (silhouette, features, texture),
 * and the ladder adds them in that order over the whole monster: every part's
 * silhouette first, front parts before those behind them, then every part's
 * features, then its texture. A group goes in only if it leaves the pen room
 * (blob.js), so a smaller monster or a thicker pen only ever loses rungs; and
 * a part whose silhouette did not go in gets none of its detail. Parts are
 * listed front to back, and each one drawn hides those after it.
 *
 * The anchor (0, 0) is on the waterline at the middle; y grows down. A monster
 * faces left (head at -x) unless its seed turns it round; the light comes
 * from the upper left of the sheet either way.
 */
import { rng, pick, mirror } from './draw';
import { drawer, trimClear, clearOf } from './blob';
import { subtractPolygon } from '../clip';
import { PARTS, retag } from './monsterParts';
import { SPREAD, SURROUND_WEIGHTS, surroundStrokes } from './surround';

export const RECIPES = ['serpent', 'dolphin', 'beast', 'kraken', 'tail'];

/** The part that says what each recipe is, kept to the smallest monster. */
export const TELLING = { serpent: 'head', dolphin: 'head', beast: 'head', kraken: 'tentacle', tail: 'coil' };

const RECIPE_WEIGHTS = { serpent: 1, dolphin: 1, beast: 1, kraken: 0.7, tail: 0.7 };

/** How many times the layout is corrected to its width at most. */
const FIT_PASSES = 6;

/** The paper left, in pens centre to centre, where a line breaks behind another. */
const BREAK = 2.2;

/** The narrowest body, in pen widths, that is given texture (rung 2). */
const TEXTURE = 30;

/** The tallest a monster stands, as a share of its size (its width). */
const TALLEST = 1.4;

// ---------------------------------------------------------------- recipes
//
// A recipe lays its parts out in units of the body's width W, `a` along (the
// head at -0.5) and `b` up, through `c.at(a, b)` and `c.scale(v)`, and returns
// them front to back, the body before what grows on it, so an ornament never
// takes the room a body needed. `c.make(key, place)` builds a part; parts attached to
// others (a head on a neck, horns on a head, a fin on a tail) are placed from
// the anchors the earlier part gives.

function headOn(c, R, neck, kind, size, tilt) {
  const { head } = neck.anchors;
  return c.make(kind, { at: head.at, dir: tilt, scale: c.scale(size) });
}

function ornaments(c, R, head, { horns, narwhal, tilt }) {
  const out = [];
  const roll = R[8];
  if (roll < horns) {
    const { horn } = head.anchors;
    out.push(c.make('horns.curved', { at: horn.at, dir: horn.dir, scale: c.scale(0.16 + 0.06 * R[20]) }));
  } else if (roll < horns + narwhal) {
    const { horn } = head.anchors;
    out.push(c.make('horns.narwhal', { at: horn.at, dir: tilt + 0.45 + 0.2 * R[21], scale: c.scale(0.38 + 0.12 * R[22]) }));
  }
  return out;
}

function crestOn(c, R, edgePart, kind, height) {
  const { crest, crestSide } = edgePart.anchors;
  if (!crest || crest.length < 4) return [];
  return [c.make(kind, { at: [crest[0], crest[1]], dir: 0, scale: c.scale(height * 4), edge: crest, side: crestSide, height: c.scale(height) })];
}

const RECIPE = {
  serpent(c, R) {
    const tilt = -0.1 + 0.35 * R[3];
    const neck = c.make('body.neck', { at: c.at(-0.3 + 0.06 * R[0], 0), dir: 0, scale: c.scale(0.6 + 0.15 * R[1]) });
    const head = headOn(c, R, neck, R[4] < 0.75 ? 'head.serpent' : 'head.dolphin', 0.34 + 0.06 * R[2], tilt);
    const horns = ornaments(c, R, head, { horns: 0.3, narwhal: 0.2, tilt });
    const crest = R[9] < 0.35 ? crestOn(c, R, neck, 'crest.spikes', 0.05) : R[9] < 0.6 ? crestOn(c, R, neck, 'crest.hair', 0.08) : [];
    const count = 2 + Math.floor(R[5] * 2), span = 0.2 + 0.08 * R[6];
    const humps = [], frills = [];
    for (let i = 0; i < count; ++i) {
      const h = c.make('body.hump', { at: c.at(-0.06 + i * span * 1.3, 0), dir: 0, scale: c.scale(span * (1 - 0.12 * i)) });
      humps.push(h);
      if (R[10] < 0.4) frills.push(...crestOn(c, R, h, 'fin.frill', 0.05));
    }
    const back = -0.06 + count * span * 1.3;
    const tail = c.make(R[7] < 0.5 ? 'fin.fluke' : 'fin.fan', { at: c.at(back, 0), dir: Math.PI / 2 + 0.35, scale: c.scale(0.15 + 0.04 * R[11]) });
    return [head, neck, ...humps, tail, ...horns, ...crest, ...frills];
  },

  dolphin(c, R) {
    const tilt = -0.15 + 0.3 * R[3];
    const neck = c.make('body.neck', { at: c.at(-0.22, 0), dir: 0, scale: c.scale(0.4 + 0.1 * R[0]) });
    const head = headOn(c, R, neck, R[4] < 0.8 ? 'head.dolphin' : 'head.serpent', 0.36 + 0.06 * R[2], tilt);
    const horns = ornaments(c, R, head, { horns: 0.12, narwhal: 0.08, tilt });
    const crest = R[9] < 0.5 ? crestOn(c, R, neck, 'fin.frill', 0.06) : R[9] < 0.7 ? crestOn(c, R, neck, 'crest.spikes', 0.05) : [];
    const hump = c.make('body.hump', { at: c.at(0.08, 0), dir: 0, scale: c.scale(0.22 + 0.05 * R[6]) });
    const coil = c.make('body.coil', { at: c.at(0.36, 0), dir: 0, scale: c.scale(0.5 + 0.1 * R[12]) });
    const { tip } = coil.anchors;
    const fin = c.make(R[13] < 0.65 ? 'fin.fan' : 'fin.fluke', { at: tip.at, dir: tip.dir, scale: c.scale(0.2 + 0.05 * R[14]) });
    return [head, neck, hump, fin, coil, ...horns, ...crest];
  },

  beast(c, R) {
    const tilt = -0.1 + 0.25 * R[3];
    const neck = c.make('body.neck', { at: c.at(-0.18, 0), dir: 0, scale: c.scale(0.4 + 0.08 * R[0]) });
    const head = headOn(c, R, neck, 'head.beast', 0.33 + 0.05 * R[2], tilt);
    const horns = ornaments(c, R, head, { horns: 0.4, narwhal: 0.15, tilt });
    const mane = R[9] < 0.7 ? crestOn(c, R, neck, 'crest.mane', 0.14) : crestOn(c, R, neck, 'crest.hair', 0.1);
    // The flippers reach forward from the chest, in front of the neck.
    const flippers = [c.make('limb.flipper', { at: c.at(-0.27, 0.1), dir: 0, scale: c.scale(0.34 + 0.06 * R[15]) })];
    if (R[16] < 0.6) flippers.push(c.make('limb.flipper', { at: c.at(-0.1, 0.06), dir: 0, scale: c.scale(0.3 + 0.06 * R[17]) }));
    const back = c.make('body.hump', { at: c.at(0.2, 0), dir: 0, scale: c.scale(0.3 + 0.06 * R[6]) });
    const rest = [];
    if (R[13] < 0.45) {
      const coil = c.make('body.coil', { at: c.at(0.45, 0), dir: 0, scale: c.scale(0.32 + 0.06 * R[12]) });
      const { tip } = coil.anchors;
      rest.push(c.make('fin.fan', { at: tip.at, dir: tip.dir, scale: c.scale(0.14) }), coil);
    }
    return [head, flippers[0], neck, ...flippers.slice(1), back, ...rest, ...horns, ...mane];
  },

  kraken(c, R) {
    const count = 3 + Math.floor(R[14] * 4);
    const tall = Math.floor(R[15] * count);
    const tentacles = [];
    for (let i = 0; i < count; ++i) {
      const a = -0.42 + (0.84 * (i + 0.5)) / count + 0.04 * (R[24 + i] - 0.5);
      const reach = i === tall ? 0.85 + 0.1 * R[30] : 0.45 + 0.4 * R[31 + i];
      tentacles.push(c.make('tentacle', { at: c.at(a, 0), dir: 0, scale: c.scale(reach) }));
    }
    const dome = R[22] < 0.5 ? [c.make('body.hump', { at: c.at(0.02, 0), dir: 0, scale: c.scale(0.3 + 0.05 * R[23]) })] : [];
    return [...tentacles, ...dome];
  },

  tail(c, R) {
    const coil = c.make('body.coil', { at: c.at(0.08, 0), dir: 0, scale: c.scale(0.85 + 0.1 * R[12]) });
    const { tip } = coil.anchors;
    const fin = c.make(R[13] < 0.6 ? 'fin.fan' : 'fin.fluke', { at: tip.at, dir: tip.dir, scale: c.scale(0.28 + 0.06 * R[14]) });
    const before = R[16] < 0.4 ? [c.make('body.hump', { at: c.at(-0.38, 0), dir: 0, scale: c.scale(0.2) })] : [];
    return [coil, fin, ...before];
  },
};

// ---------------------------------------------------------------- the ladder

/** Bounds of a set of strokes. */
function boundsOf(strokes) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const s of strokes) for (let i = 0; i < s.length; i += 2) {
    x0 = Math.min(x0, s[i]); x1 = Math.max(x1, s[i]);
    y0 = Math.min(y0, s[i + 1]); y1 = Math.max(y1, s[i + 1]);
  }
  return { x0, x1, y0, y1 };
}

/**
 * Add the parts' rungs in ladder order: rung 0 of every part, front to back,
 * then rung 1, then rung 2. A part's detail goes in only if some of its
 * silhouette did; parts drawn earlier and marked `front` hide what follows.
 */
function ladder(parts, pen, textured) {
  const d = drawer(pen);
  const state = parts.map(() => ({ drawn: false, top: -1, hiders: [], seen: false }));
  const hatched = [];
  for (let rung = 0; rung < 3; ++rung) {
    parts.forEach((p, i) => {
      if (rung > 0 && !state[i].drawn) return;
      if (rung === 2 && !textured) return;
      if (rung === 0) {
        // Recipes list parts front to back: what is drawn hides what follows.
        for (let j = 0; j < i; ++j) if (state[j].drawn) state[i].hiders.push(...parts[j].solids);
      }
      for (const group of p.rungs[rung]) {
        let g = group;
        for (const ring of state[i].hiders) g = retag(group, subtractPolygon(g, ring).filter((s) => s.length >= 4));
        let added = g.length > 0 && d.add(...g);
        if (added) state[i].seen = true;
        // A silhouette that crowds what is in front of it is broken where it
        // passes behind, leaving paper between, rather than lost.
        if (!added && rung === 0 && g.length) {
          // Longest first; a piece that crowds another piece of it is left out.
          const broken = trimClear(g, d.strokes, BREAK * pen).sort((a, b) => b.length - a.length);
          // Pieces left once broken: it shows, if only in part. None: all of
          // it is within a break of what is in front, as good as behind it.
          if (broken.length) state[i].seen = true;
          const kept = [];
          for (const piece of broken) if (clearOf([piece], d.strokes.concat(kept), pen)) kept.push(piece);
          added = kept.length > 0 && d.add(...kept);
          if (added) g = kept;
        }
        // A group may offer something smaller in its place (an eye's dot for its ring).
        if (!added && group.fallback && group.fallback.length) {
          let f = group.fallback;
          for (const ring of state[i].hiders) f = subtractPolygon(f, ring).filter((s) => s.length >= 4);
          added = f.length > 0 && d.add(...f);
          if (added) g = f;
        }
        if (!added) continue;
        if (rung === 0) state[i].drawn = true;
        state[i].top = Math.max(state[i].top, rung);
        if (group.hatch) hatched.push({ part: i, strokes: g });
      }
    });
  }
  return { strokes: d.strokes, state, hatched: hatched.flatMap((h) => h.strokes) };
}

// ---------------------------------------------------------------- monster

/**
 * A sea monster from its seed, `size` mm across, for a pen `pen` mm wide.
 *
 * @param {number} seed
 * @param {number} size - mm across, its surround included
 * @param {number} [pen]
 * @param {{surround?: string}} [options] - 'random' leaves it to the seed
 * @returns {{recipe, facesRight, surround, drawn: Set<string>, hidden: Set<string>, rungs: Map<string, number>,
 *   strokes: number[][], solids: number[][], bodyWidth: number, hatchCentre: [number, number] | null}}
 *   `bodyWidth` is the width the body was laid out to, its surround apart.
 *   `hatchCentre` is the way the hatching faces, out from the body: a unit
 *   vector, null when none was drawn.
 */
export function monsterStrokes(seed, size, pen = 0.3, { surround = 'random' } = {}) {
  const r = rng(seed * 101 + 13);
  // Every choice is drawn here, before the pen or the size decide anything.
  const facesRight = r() < 0.5;
  const recipe = pick(r, RECIPE_WEIGHTS);
  const chosen = pick(r, SURROUND_WEIGHTS);
  const R = Array.from({ length: 48 }, () => r());
  const resolved = surround && surround !== 'random' && SPREAD[surround] ? surround : chosen;
  const W = size / SPREAD[resolved];
  // Built facing left; a right-facing monster is mirrored at the end, so its
  // light, from the sheet's upper left, comes from the upper right as built.
  const light = facesRight ? [1, -1] : [-1, -1];

  const build = (f, dx) => {
    let k = 0;
    const c = {
      at: (a, b) => [dx + f * a * W, -f * b * W],
      scale: (v) => f * v * W,
      make: (key, place) => PARTS[key](rng(seed * 101 + 7919 * ++k + 17), { ...place, light }, pen),
    };
    return RECIPE[recipe](c, R);
  };
  // Laid out once, then scaled and centred to fit its width and height. The
  // layout is linear in its scale but for the pen's choices (a part turning
  // to a centre line as it shrinks), so a few corrections bring it in, the
  // later ones erring narrow so a layout that swings settles inside. Its
  // detail counts, as claws reach past a paw. What is returned is measured.
  let f = 1, dx = 0, parts = build(f, dx), laid = 0;
  // The widest layout so far that fits, kept for a layout that never settles.
  let best = null;
  for (let pass = 0; ; ++pass) {
    const b = boundsOf(parts.flatMap((p) => p.rungs.flat(2)));
    if (!Number.isFinite(b.x0)) break;
    const width = b.x1 - b.x0, height = -Math.min(0, b.y0);
    const centre = (b.x0 + b.x1) / 2;
    laid = width;
    const k = Math.min(width > 0 ? W / width : 1, height > 0 ? (TALLEST * size) / height : 1);
    const inside = width <= W * 1.001 && height <= TALLEST * size * 1.001 && Math.abs(centre) < 0.001 * W;
    if (width <= W * 1.001 && height <= TALLEST * size * 1.001 && (!best || width > best.laid)) best = { parts, laid: width };
    if (inside && k < 1.002) break;
    if (pass === FIT_PASSES) {
      if (best) ({ parts, laid } = best);
      break;
    }
    f *= k * (pass >= 2 ? 0.995 : 1);
    dx = (dx - centre) * k * (pass >= 2 ? 0.995 : 1);
    parts = build(f, dx);
  }

  // The surround, round where the body meets the water: fog in front of it,
  // the rest behind.
  let b0 = Infinity, b1 = -Infinity;
  for (const s of parts.flatMap((p) => p.rungs[0].flat())) {
    for (let i = 0; i < s.length; i += 2) if (s[i + 1] > -0.05 * W) { b0 = Math.min(b0, s[i]); b1 = Math.max(b1, s[i]); }
  }
  if (!(b1 > b0)) [b0, b1] = [-W / 2, W / 2];
  const around = surroundStrokes(resolved, rng(seed * 101 + 7919 * 97 + 17), { width: size, base: [b0, b1], body: W }, pen);
  if (resolved !== 'none') parts = around.front ? [around, ...parts] : [...parts, around];

  // Texture only once the body is wide enough for it to read as texture:
  // smaller, scales and hatching only clot what the features already say.
  const { strokes, state, hatched } = ladder(parts, pen, W >= TEXTURE * pen);
  const drawn = new Set(), rungs = new Map(), hidden = new Set();
  parts.forEach((p, i) => {
    // Wholly behind what is in front of it (a neck in fog): not drawn, not lost.
    if (!state[i].seen && p.rungs[0].length) hidden.add(p.name);
    if (!state[i].drawn) return;
    drawn.add(p.name);
    rungs.set(p.name, Math.max(rungs.get(p.name) ?? 0, state[i].top));
  });
  const solids = parts.filter((p, i) => state[i].drawn).flatMap((p) => p.solids);
  const out = facesRight ? mirror(strokes) : strokes;
  const hatch = facesRight ? mirror(hatched) : hatched;
  // Each hatch stroke runs in from the edge it shades: the way they face, on
  // average, is the side of the body the shading is on.
  let shade = null;
  if (hatch.length) {
    let x = 0, y = 0;
    for (const h of hatch) { x += h[0] - h[h.length - 2]; y += h[1] - h[h.length - 1]; }
    const n = Math.hypot(x, y) || 1;
    shade = [x / n, y / n];
  }

  return {
    recipe,
    facesRight,
    surround: resolved,
    drawn,
    hidden,
    rungs,
    strokes: out,
    solids: facesRight ? mirror(solids) : solids,
    // The width the body was laid out to: set by the size and the surround
    // chosen, whatever the pen then leaves out.
    bodyWidth: laid,
    hatchCentre: shade,
  };
}
