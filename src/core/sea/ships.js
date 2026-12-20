/**
 * Ships generated from a seed, in side profile, for the sea layer. Pure; mm.
 *
 * After shipdraw by niklasprobul (https://github.com/niklasprobul/shipdraw,
 * MIT): the seed decides everything, the kind of vessel included. A hull is a
 * sheer curve with Bézier bow and stern; the kind then builds its rig or its
 * funnels on it. Ours is far simpler, drawn small: no hatching, people, flags
 * or wobble, which at a few millimetres would only be noise.
 *
 * Every part is added only if it leaves a pen width of clear paper to every
 * stroke it does not touch (clearOf), structure first and detail last. So a
 * thicker pen loses portholes and seams first, then sail tiers and funnels;
 * and if even a kind's simplest form will not go, the boat becomes a simpler
 * kind (a ship a brig, a brig a sloop).
 *
 * The anchor (0, 0) is on the waterline at the middle of the hull; y grows
 * down. A boat faces left (bow at -x) unless its seed turns it round.
 */
import { rng, pick, between, tri, fits, mirror, quad, cubic, line, join } from './draw';
import { drawer } from './blob';
import { subtractPolygon } from '../clip';

export const SHIP_KINDS = {
  rowboat: 1.5, sloop: 2, schooner: 2, brig: 1.5, ship: 2, galleon: 1,
  steamer: 2, tug: 1, paddle: 0.8, submarine: 0.8,
};

/** The simpler kind a boat becomes when its own kind will not fit. */
const FALLBACK = { ship: 'brig', galleon: 'brig', brig: 'sloop', schooner: 'sloop', sloop: 'rowboat', steamer: 'tug', paddle: 'tug' };

const SAIL = new Set(['sloop', 'schooner', 'brig', 'ship', 'galleon']);

// ---- polylines ---------------------------------------------------------------

/** y of a polyline whose x only grows, at x; a point made with it lies on the line. */
function yOn(poly, x) {
  const n = poly.length;
  if (x <= poly[0]) return poly[1];
  for (let i = 2; i < n; i += 2) {
    if (x <= poly[i]) {
      const t = (x - poly[i - 2]) / ((poly[i] - poly[i - 2]) || 1);
      return poly[i - 1] + t * (poly[i + 1] - poly[i - 1]);
    }
  }
  return poly[n - 1];
}

/** x where a polyline first crosses height y, or null. */
function xAtY(poly, y) {
  for (let i = 2; i < poly.length; i += 2) {
    const ya = poly[i - 1], yb = poly[i + 1];
    if ((ya - y) * (yb - y) <= 0 && ya !== yb) {
      const t = (y - ya) / (yb - ya);
      return poly[i - 2] + t * (poly[i] - poly[i - 2]);
    }
  }
  return null;
}

/** The same polyline walked the other way. */
function backwards(poly) {
  const out = [];
  for (let i = poly.length - 2; i >= 0; i -= 2) out.push(poly[i], poly[i + 1]);
  return out;
}

const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

// ---- building ------------------------------------------------------------------

/** The hull's shape, as fractions of its length, for a kind. Draws the same randoms whatever the pen. */
function hullShape(kind, r) {
  const base = {
    fb: tri(r, 0.07, 0.09, 0.12), bowRise: between(r, 0.2, 0.6), sternRise: between(r, 0.1, 0.5),
    bowRake: between(r, 0.04, 0.12), sternRake: between(r, 0.01, 0.06), draft: between(r, 0.35, 0.6),
  };
  switch (kind) {
    case 'rowboat': return { ...base, fb: 0.16 + 0.04 * base.draft, bowRise: 0.4 + base.bowRise * 0.4, bowRake: 0.12 + base.bowRake * 0.5, sternRake: 0.05 + base.sternRake };
    case 'steamer': return { ...base, fb: base.fb + 0.025, bowRise: base.bowRise * 0.4, sternRise: base.sternRise * 0.3, bowRake: base.bowRake * 0.5 };
    case 'tug': return { ...base, fb: base.fb + 0.05, bowRise: 0.3 + base.bowRise * 0.3, sternRise: base.sternRise * 0.2, sternRake: 0.06 + base.sternRake * 0.5 };
    case 'paddle': return { ...base, bowRise: base.bowRise * 0.3, sternRise: base.sternRise * 0.3 };
    case 'galleon': return { ...base, fb: base.fb + 0.02, bowRise: 0.4 + base.bowRise * 0.6, sternRise: 0.5 + base.sternRise * 0.8 };
    default: return base;
  }
}

/** A closed hull `L` long: the sheer from bow to stern, the stern, the keel, the stem. */
function hull(L, s) {
  const fb = s.fb * L, draft = s.draft * fb;
  const B = [-L / 2, -(fb + s.bowRise * fb)];
  const S = [L / 2, -(fb + s.sternRise * fb)];
  // The sheer sags to the freeboard amidships.
  const C = [0, 2 * -fb - 0.5 * (B[1] + S[1])];
  const deck = quad(B, C, S, 24);
  const Ka = [L / 2 - s.sternRake * L, draft];
  const Kf = [-L / 2 + s.bowRake * L, draft];
  const stern = cubic(S, [S[0], S[1] * 0.3], [Ka[0] + s.sternRake * L * 0.4, Ka[1]], Ka, 10);
  const bow = cubic(Kf, [Kf[0] - s.bowRake * L * 0.7, Kf[1]], [B[0] + s.bowRake * L * 0.1, B[1] * 0.4], B, 12);
  return { stroke: join(deck, stern, line(Ka, Kf), bow), deck, B, S, fb, draft, L };
}

function submarineHull(L, r) {
  const fb = L * between(r, 0.05, 0.065), draft = fb * 0.8;
  const B = [-L / 2, -fb * 0.15];
  const deck = join(quad(B, [-L / 2, -fb], [-0.4 * L, -fb], 8), line([-0.4 * L, -fb], [0.3 * L, -fb]), quad([0.3 * L, -fb], [0.45 * L, -fb], [L / 2, -fb * 0.1], 8));
  const S = [L / 2, -fb * 0.1];
  const under = join(line(S, [0.3 * L, draft]), line([0.3 * L, draft], [-0.38 * L, draft]), quad([-0.38 * L, draft], [-L / 2, draft], B, 8));
  return { stroke: join(deck, under), deck, B, S, fb, draft, L };
}

// ---- rigs ---------------------------------------------------------------------

const MASTS = {
  sloop: [[-0.06, 0.95]],
  schooner: [[-0.22, 0.75], [0.12, 0.85]],
  brig: [[-0.2, 0.8], [0.15, 0.85]],
  ship: [[-0.28, 0.8], [-0.02, 0.9], [0.25, 0.7]],
  galleon: [[-0.25, 0.75], [0, 0.8], [0.27, 0.6]],
};
const SQUARE = { brig: [2, 3], ship: [2, 4], galleon: [2, 3] };

/**
 * Sails hide what is behind them, as in shipdraw: they are drawn front to back,
 * each cut by the sails already in front of it, and the masts last, cut by all
 * of them. So overlapping sails read as one in front of another, and a mast
 * shows only where no sail covers it.
 */
function rigging(b) {
  const rings = [];
  const seen = (strokes, upto) => {
    let out = strokes;
    for (let i = 0; i < upto; ++i) out = subtractPolygon(out, rings[i]);
    return out.filter((s) => s.length >= 4);
  };
  return {
    /**
     * Add a sail; the index it hides from, or -1 if it would not go. A sail
     * partly behind others shows in pieces: it goes in if its largest piece
     * does, and a sliver that would blot against a sail in front is left out.
     */
    sail(ring) {
      const parts = seen([ring], rings.length).sort((a, c) => c.length - a.length);
      if (!parts.length || !b.add(parts[0])) return -1;
      for (const part of parts.slice(1)) b.add(part);
      rings.push(ring);
      return rings.length - 1;
    },
    /** Add what shows of strokes behind every sail; whether any of it went in. */
    behind(strokes) {
      let any = false;
      for (const piece of seen(strokes, rings.length)) if (b.add(piece)) any = true;
      return any;
    },
    /** Add a detail drawn on sail `index`, cut by the sails in front of it. */
    on(index, strokes) {
      for (const piece of seen(strokes, index)) b.add(piece);
    },
  };
}

/**
 * Yard heights shared by every square-rigged mast of a ship, from the tallest
 * mast: courses, topsails, topgallants... Sails of two masts at one height then
 * line up, as on a real ship, instead of running a hair apart and blotting.
 */
function yardLevels(tallest, tiers) {
  const { deck, h } = tallest;
  const bottom = deck - 0.14 * h, top = deck - h + 0.06 * h;
  const ratios = Array.from({ length: tiers }, (_, k) => 0.72 ** k);
  const sum = ratios.reduce((a, v) => a + v, 0);
  const levels = [bottom];
  for (const ratio of ratios) levels.push(levels[levels.length - 1] - (bottom - top) * ratio / sum);
  return levels;
}

function squareSails(rig, mast, width, levels, pen, details) {
  const { x, deck, h } = mast;
  const masthead = deck - h + 0.06 * h;
  let below = null, added = 0;
  for (let k = 0; k + 1 < levels.length; ++k) {
    const y = levels[k], yt = levels[k + 1];
    // A shorter mast carries the lower sails only.
    if (yt < masthead - 1e-9) break;
    const hk = y - yt;
    const wk = width * 0.82 ** k;
    if (!fits(hk, pen) || !fits(wk, pen)) break;
    const wb = below ? Math.min(wk * 1.06, below) : wk * 1.06;
    // The foot is cut up in a curve, as a square sail's is.
    const sag = fits(0.12 * hk, pen) ? 0.12 * hk : 0;
    const foot = quad([x + wb / 2, y], [x, y - 2 * sag], [x - wb / 2, y], 8);
    const index = rig.sail(join(line([x - wk / 2, yt], [x + wk / 2, yt], [x + wb / 2, y]), foot, line([x - wb / 2, y], [x - wk / 2, yt])));
    if (index < 0) break;
    details.push(() => {
      if (!fits(wk / 4, pen) || !fits(hk / 2, pen)) return;
      const rising = backwards(foot);
      rig.on(index, [x - wk / 4, x + wk / 4].map((sx) => line([sx, yt], [sx, yOn(rising, sx)])));
    });
    below = wk;
    ++added;
  }
  return added;
}

function foreAftSail(rig, H, mast, boomLen, gaff, pen, details) {
  const { x, deck, h } = mast;
  const lift = Math.max(0.08 * h, 2.05 * pen);
  const yb = deck - lift;
  const head = deck - (gaff ? 0.66 : 0.92) * h;
  if (!fits(boomLen, pen) || !fits(yb - head, pen)) return false;
  // The boom cocks up with the sheer, so its end clears the deck aft as well.
  const clew = [x + boomLen, Math.min(yb, yOn(H.deck, x + boomLen) - lift)];
  let sail, leech;
  if (gaff) {
    const peak = [x + 0.75 * boomLen, deck - 0.95 * h];
    leech = quad(peak, [x + 1.05 * boomLen, (peak[1] + clew[1]) / 2], clew, 10);
    sail = join(line([x, yb], [x, head], peak), leech, line(clew, [x, yb]));
  } else {
    leech = quad([x, head], [x + 0.75 * boomLen, (head + clew[1]) / 2], clew, 12);
    sail = join(line([x, yb], [x, head]), leech, line(clew, [x, yb]));
  }
  const index = rig.sail(sail);
  if (index < 0) return false;
  details.push(() => {
    const step = (yb - head) / 3;
    if (!fits(step, pen)) return;
    for (const yy of [yb - step, yb - 2 * step]) {
      const xe = xAtY(leech, yy);
      if (xe !== null && fits(xe - x, pen)) rig.on(index, [line([x, yy], [xe, yy])]);
    }
  });
  return true;
}

/** Jibs from the bow to the foremast: one, or an outer one too whose clew is on the inner one's stay. */
function jibs(rig, H, bowsprit, fore, count, pen) {
  const tack = bowsprit ? lerp(bowsprit[0], bowsprit[1], 0.4) : H.B;
  const head = [fore.x, fore.deck - 0.78 * fore.h];
  const cx = tack[0] + 0.55 * (fore.x - tack[0]);
  const clew = [cx, yOn(H.deck, cx) - Math.max(0.1 * fore.h, 2.05 * pen)];
  if (!fits(clew[0] - tack[0], pen)) return;
  const leech = quad(head, lerp(head, clew, 0.5).map((v, i) => v + (i ? 0 : 0.06 * (fore.x - tack[0]))), clew, 8);
  if (rig.sail(join(line(tack, head), leech, line(clew, tack))) < 0) return;
  if (count < 2 || !bowsprit) return;
  const tip = bowsprit[1];
  const top = [fore.x, fore.deck - 0.92 * fore.h];
  const c2 = lerp(tack, head, 0.35);
  rig.sail(join(line(tip, top), quad(top, lerp(top, c2, 0.5).map((v, i) => v + (i ? 0 : -0.03 * fore.h)), c2, 8), line(c2, tip)));
}

// ---- kinds ---------------------------------------------------------------------

function buildSail(kind, r, b, H, L, bsFrac, pen, details) {
  const plan = MASTS[kind].map(([fx, fh]) => ({ fx: fx + between(r, -0.03, 0.03), fh: fh * between(r, 0.9, 1.08) }));
  const [lo, hi] = SQUARE[kind] || [0, 0];
  const tiers = lo + Math.floor(r() * (hi - lo + 1));
  const gaff = r() < 0.5;
  const jibCount = 1 + (r() < 0.5 ? 1 : 0);
  const boomDesign = between(r, 0.3, 0.45);
  const castle = between(r, 0.6, 1);
  const squareWidth = between(r, 0.3, 0.4);

  let bowsprit = null;
  if (bsFrac > 0) {
    const tip = [H.B[0] - bsFrac * L, H.B[1] - 0.3 * bsFrac * L];
    if (b.add(line(H.B, tip))) bowsprit = [H.B, tip];
  }
  if (kind === 'galleon') {
    const c = castle * H.fb;
    const xa = 0.22 * L;
    b.add(line([xa, yOn(H.deck, xa)], [xa, yOn(H.deck, xa) - c], [H.S[0], H.S[1] - c], H.S));
    const xf = -0.3 * L, xb = H.B[0] + 0.06 * L;
    b.add(line([xf, yOn(H.deck, xf)], [xf, yOn(H.deck, xf) - 0.5 * c], [xb, yOn(H.deck, xb) - 0.5 * c], [xb, yOn(H.deck, xb)]));
    details.push(() => {
      const w = 0.25 * c;
      if (!fits(w, pen)) return;
      for (let i = 0; i < 3; ++i) {
        const x0 = xa + 0.05 * L + i * 2.2 * w, y0 = yOn(H.deck, x0) - 0.7 * c;
        b.add(line([x0, y0], [x0 + w, y0], [x0 + w, y0 + w], [x0, y0 + w], [x0, y0]));
      }
    });
  }

  const masts = plan.map(({ fx, fh }) => {
    const x = fx * L;
    return { x, deck: yOn(H.deck, x), h: fh * L };
  });
  const rig = rigging(b);
  jibs(rig, H, bowsprit, masts[0], jibCount, pen);

  const squared = SQUARE[kind] ? masts.filter((_, i) => !(kind === 'galleon' && i === masts.length - 1)) : [];
  const levels = squared.length ? yardLevels(squared.reduce((a, m) => (m.deck - m.h < a.deck - a.h ? m : a)), tiers) : [];
  let core = false;
  masts.forEach((mast, i) => {
    const gaps = [];
    if (masts[i - 1]) gaps.push(mast.x - masts[i - 1].x);
    if (masts[i + 1]) gaps.push(masts[i + 1].x - mast.x);
    const room = gaps.length ? Math.min(...gaps) : L * 0.6;
    // A galleon's mizzen carries a fore-and-aft sail, not square ones.
    const mizzen = kind === 'galleon' && i === masts.length - 1;
    if (SQUARE[kind] && !mizzen) {
      if (squareSails(rig, mast, Math.min(squareWidth * L, 1.15 * room), levels, pen, details) > 0) core = true;
    } else {
      // Never past the stern (the leech bellies a little beyond the clew), so the boat is its size across.
      const aft = masts[i + 1] ? masts[i + 1].x - mast.x : (L / 2 - mast.x) / 1.06;
      if (foreAftSail(rig, H, mast, Math.min(boomDesign * L, aft), gaff && !mizzen, pen, details)) core = true;
    }
  });
  let stepped = 0;
  for (const mast of masts) if (rig.behind([line([mast.x, mast.deck], [mast.x, mast.deck - mast.h])])) ++stepped;
  return core && stepped > 0;
}

/** A house on the deck, or null when the pen cannot draw it that tall or that wide (its sides would merge). */
function deckhouse(b, H, x0, x1, height, pen) {
  if (!fits(height, pen) || !fits(x1 - x0, pen)) return null;
  const y0 = yOn(H.deck, x0), y1 = yOn(H.deck, x1);
  const top = Math.min(y0, y1) - height;
  return b.add(line([x0, y0], [x0, top], [x1, top], [x1, y1])) ? { x0, x1, top } : null;
}

function funnel(b, x, base, w, h, rake, pen, details) {
  const s = line([x - w / 2, base], [x - w / 2 + rake, base - h], [x + w / 2 + rake, base - h], [x + w / 2, base]);
  if (!fits(w, pen) || !b.add(s)) return false;
  details.push(() => {
    const band = 0.2 * h;
    if (!fits(band, pen)) return;
    const t = 1 - band / h;
    b.add(line([x - w / 2 + rake * t, base - h * t], [x + w / 2 + rake * t, base - h * t]));
  });
  return true;
}

function buildSteam(kind, r, b, H, L, pen, details) {
  const decks = 1 + Math.floor(r() * 3);
  const funnels = 1 + Math.floor(r() * 4);
  const fw = between(r, 0.045, 0.07) * L, fh = between(r, 0.14, 0.24) * L, rake = between(r, 0, 0.25);
  const hx0 = between(r, -0.26, -0.18) * L, hx1 = between(r, 0.12, 0.22) * L;
  const poles = r() < 0.7;
  const dh = between(r, 0.6, 0.9) * H.fb;
  const box = between(r, 1.4, 1.9);

  if (kind === 'tug') {
    // Too small a tug for its house is still a tug: a hull and a funnel.
    const house = deckhouse(b, H, -0.2 * L, 0.02 * L, 1.1 * H.fb, pen);
    if (house) {
      const w = 0.55 * (house.x1 - house.x0);
      deckhouse(b, { deck: line([house.x0, house.top], [house.x1, house.top]) }, house.x0 + 0.1 * w, house.x0 + 1.1 * w, 0.7 * H.fb, pen);
    }
    const fx = 0.14 * L;
    funnel(b, fx, yOn(H.deck, fx), 0.1 * L, 0.16 * L, rake * 0.02 * L, pen, details);
    return true;
  }

  let x0 = hx0, x1 = hx1, base = null, houses = 0;
  if (kind === 'paddle') {
    x0 = -0.3 * L; x1 = 0.3 * L;
    const rb = box * H.fb, y0 = yOn(H.deck, -rb), y1 = yOn(H.deck, rb), hub = [0, yOn(H.deck, 0)];
    const arc = quad([-rb, y0], [0, hub[1] - 2 * rb], [rb, y1], 14);
    // The box stands about rb above the deck; lower, it would plot as a lump.
    if (!fits(rb, pen) || !b.add(arc)) return false;
    details.push(() => {
      if (!fits(rb * 0.45, pen)) return;
      for (const t of [0.2, 0.35, 0.5, 0.65, 0.8]) b.add(line(hub, [arc[Math.round(t * 14) * 2], arc[Math.round(t * 14) * 2 + 1]]));
    });
  }
  const levels = kind === 'paddle' ? 1 : decks;
  let deckLine = H.deck;
  for (let k = 0; k < levels; ++k) {
    const house = deckhouse(b, { deck: deckLine }, x0, x1, (kind === 'paddle' ? 0.5 : 1) * dh, pen);
    if (!house) break;
    base = house;
    ++houses;
    deckLine = line([house.x0, house.top], [house.x1, house.top]);
    const inset = 0.15 * (x1 - x0);
    x0 += inset; x1 -= inset;
    if (!fits(x1 - x0, pen)) break;
  }
  if (!base) return false;
  const n = kind === 'paddle' ? Math.min(2, funnels) : funnels;
  let made = 0;
  for (let i = 0; i < n; ++i) {
    const fx = base.x0 + (base.x1 - base.x0) * (i + 1) / (n + 1) - fw / 2;
    if (funnel(b, fx, base.top, fw, kind === 'paddle' ? fh * 1.3 : fh, rake * fh, pen, details)) ++made;
  }
  if (poles) {
    for (const fx of [-0.36, 0.33]) {
      const x = fx * L;
      b.add(line([x, yOn(H.deck, x)], [x, yOn(H.deck, x) - 0.35 * L]));
    }
  }
  details.push(() => portholes(b, H, L, pen));
  return made > 0 && houses > 0;
}

function portholes(b, H, L, pen) {
  const rp = 0.13 * H.fb;
  if (!fits(2 * rp, pen)) return;
  for (let x = -0.36 * L; x <= 0.38 * L; x += 5 * rp) {
    const cy = yOn(H.deck, x) + 0.45 * H.fb;
    const ring = [];
    for (let i = 0; i <= 10; ++i) ring.push(x + rp * Math.cos(i * Math.PI / 5), cy + rp * Math.sin(i * Math.PI / 5));
    b.add(ring);
  }
}

function buildRowboat(r, b, H, L, pen) {
  const lean = between(r, 0.18, 0.3);
  const second = r() < 0.6;
  const x = between(r, -0.12, 0.02) * L;
  // Oars from their oarlocks on the gunwale, the handles just inboard and up,
  // the blades out and down into the water; a second pair further aft runs
  // parallel to the first, so the two never cross.
  const oar = (at) => {
    const lock = [at, yOn(H.deck, at)];
    return line([lock[0] + 0.06 * L, lock[1] - 0.04 * L], lock, [lock[0] - lean * L, H.draft + 0.1 * L]);
  };
  b.add(oar(x));
  if (second) b.add(oar(x + 0.24 * L));
  return true;
}

function buildSubmarine(r, b, H, L, pen, details) {
  const x0 = between(r, -0.16, -0.08) * L, w = between(r, 0.12, 0.18) * L, ht = between(r, 0.07, 0.11) * L;
  const scopes = 1 + (r() < 0.5 ? 1 : 0);
  const gun = r() < 0.5;
  const top = -H.fb - ht;
  // The tower stands ht above the deck; too low for the pen, the boat is a bare
  // hull with a periscope, which is still a submarine.
  const tower = fits(ht, pen) && fits(w, pen);
  if (tower && !b.add(line([x0, yOn(H.deck, x0)], [x0 + 0.02 * L, top], [x0 + w, top], [x0 + w + 0.01 * L, yOn(H.deck, x0 + w + 0.01 * L)]))) return false;
  if (!tower) {
    const px = x0 + w / 2;
    b.add(line([px, yOn(H.deck, px)], [px, yOn(H.deck, px) - 0.07 * L]));
  }
  details.push(() => {
    if (!tower) return;
    // Spread along the tower, each a pen's room from its sides and the next.
    const room = w / (scopes + 1) - 0.02 * L;
    for (let i = 0; i < (fits(room, pen) ? scopes : 0); ++i) {
      const px = x0 + 0.02 * L + (w - 0.02 * L) * (i + 1) / (scopes + 1);
      const head = 0.02 * L;
      b.add(fits(head, pen)
        ? line([px, top], [px, top - 0.07 * L], [px - head, top - 0.07 * L])
        : line([px, top], [px, top - 0.07 * L]));
    }
    if (gun && fits(0.03 * L, pen)) {
      const gx = -0.28 * L;
      b.add(line([gx, yOn(H.deck, gx)], [gx, yOn(H.deck, gx) - 0.03 * L], [gx - 0.07 * L, yOn(H.deck, gx) - 0.04 * L]));
    }
    if (fits(0.02 * L, pen)) b.add(line(H.S, [H.S[0] - 0.02 * L, -H.fb * 1.6]));
  });
  return true;
}

/** A line along the hull below the sheer, shortened at the ends until it clears the stem and stern. */
function wale(b, H, L, shape, pen) {
  const o = 0.38 * H.fb;
  if (!fits(o, pen)) return;
  for (let trim = 1; trim <= 6; ++trim) {
    const xa = -L / 2 + shape.bowRake * L + trim * pen, xb = L / 2 - shape.sternRake * L - trim * pen;
    if (xb - xa < 4 * pen) return;
    const pts = [];
    for (let i = 0; i <= 16; ++i) {
      const x = xa + (xb - xa) * i / 16;
      pts.push(x, yOn(H.deck, x) + o);
    }
    if (b.add(pts)) return;
  }
}

function build(kind, seed, size, pen) {
  const r = rng(seed);
  r(); // the kind
  const facesRight = r() < 0.5;
  const bsFrac = SAIL.has(kind) ? between(r, 0.08, 0.2) : 0;
  const shape = hullShape(kind, r);
  const minimal = size < 6 * pen;
  const L = minimal ? size : size / (1 + bsFrac);
  const H = kind === 'submarine' ? submarineHull(L, r) : hull(L, shape);
  const b = drawer(pen);
  b.add(H.stroke);

  if (minimal) {
    const x = -0.05 * L;
    const tall = kind === 'rowboat' ? 0 : kind === 'submarine' ? 0.12 : SAIL.has(kind) ? 0.7 : 0.25;
    if (tall) b.add(line([x, yOn(H.deck, x)], [x, yOn(H.deck, x) - tall * L]));
    return { ok: true, strokes: b.strokes, facesRight };
  }

  const details = [];
  let ok;
  if (SAIL.has(kind)) ok = buildSail(kind, r, b, H, L, bsFrac, pen, details);
  else if (kind === 'rowboat') ok = buildRowboat(r, b, H, L, pen);
  else if (kind === 'submarine') ok = buildSubmarine(r, b, H, L, pen, details);
  else ok = buildSteam(kind, r, b, H, L, pen, details);
  if (kind !== 'submarine') wale(b, H, L, shape, pen);
  for (const detail of details) detail();
  return { ok, strokes: b.strokes, facesRight };
}

/**
 * A ship for a seed, `size` mm across, drawn for a pen `pen` mm wide.
 *
 * @returns {{kind: string, facesRight: boolean, strokes: number[][]}} strokes in
 *   mm about the anchor on the waterline; `kind` is the kind drawn, which a
 *   thick pen on a small boat can make simpler than the seed's own
 */
export function shipStrokes(seed, size, pen = 0.3) {
  let kind = pick(rng(seed), SHIP_KINDS);
  for (;;) {
    const result = build(kind, seed, size, pen);
    if (result.ok || !FALLBACK[kind]) {
      return { kind, facesRight: result.facesRight, strokes: result.facesRight ? mirror(result.strokes) : result.strokes };
    }
    kind = FALLBACK[kind];
  }
}
