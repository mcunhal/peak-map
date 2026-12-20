/**
 * Sea monsters generated from a seed, in side profile. Pure; mm.
 *
 * The seed picks a body plan, humps of a serpent breaking the water, a long
 * neck and head, tentacles, or several of them, and then the parts: a head
 * with jaw, eye and maybe horns, a crest of spikes or hair along the neck,
 * scales on the humps, suckers on the tentacles. Each part goes in only if it
 * leaves a pen width of paper to every stroke it does not join (see blob.js),
 * so a thick pen loses scales and suckers first and the body last.
 *
 * The anchor (0, 0) is on the waterline at the middle; y grows down. A monster
 * faces left (head at -x) unless its seed turns it round.
 */
import { rng, between, fits, mirror, quad, cubic, join, circle } from './draw';
import { drawer } from './blob';

export const MONSTER_PARTS = ['humps', 'neck', 'tentacles'];

// ---- bands -------------------------------------------------------------------

/**
 * The two edges of a band laid along a centre line, `width(t)` wide at the
 * fraction t of the way along it: [left, right], each from start to end.
 */
function edges(center, width) {
  const n = center.length / 2;
  const left = [], right = [];
  for (let i = 0; i < n; ++i) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    let tx = center[2 * b] - center[2 * a], ty = center[2 * b + 1] - center[2 * a + 1];
    const len = Math.hypot(tx, ty) || 1;
    tx /= len; ty /= len;
    const w = width(n > 1 ? i / (n - 1) : 0) / 2;
    left.push(center[2 * i] - ty * w, center[2 * i + 1] + tx * w);
    right.push(center[2 * i] + ty * w, center[2 * i + 1] - tx * w);
  }
  return [left, right];
}

/** A smooth curve through `points` (Catmull-Rom), `per` segments between each two; it passes through every one. */
function smooth(points, per) {
  const out = [];
  const at = (i) => points[Math.max(0, Math.min(points.length - 1, i))];
  for (let i = 0; i + 1 < points.length; ++i) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    for (let k = i ? 1 : 0; k <= per; ++k) {
      const t = k / per, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3);
      out.push(f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1]));
    }
  }
  return out;
}

function backwards(poly) {
  const out = [];
  for (let i = poly.length - 2; i >= 0; i -= 2) out.push(poly[i], poly[i + 1]);
  return out;
}

/** A ring: the stroke with its first point repeated at the end, unless it is there already. */
const closeRing = (s) => (s[0] === s[s.length - 2] && s[1] === s[s.length - 1] ? s : s.concat(s[0], s[1]));

/** A zigzag of spikes standing out from an edge, every other point on it. */
function spikes(edge, from, to, height, outward) {
  const out = [];
  for (let i = from; i <= to; ++i) {
    const x = edge[2 * i], y = edge[2 * i + 1];
    if ((i - from) % 2 === 0) { out.push(x, y); continue; }
    const a = Math.max(0, i - 1), b = Math.min(edge.length / 2 - 1, i + 1);
    let tx = edge[2 * b] - edge[2 * a], ty = edge[2 * b + 1] - edge[2 * a + 1];
    const len = Math.hypot(tx, ty) || 1;
    out.push(x + outward * (ty / len) * height, y - outward * (tx / len) * height);
  }
  if ((to - from) % 2 === 1) out.splice(-2, 2);
  return out;
}

/**
 * A row of little arcs whose ends sit on an edge, bulging `depth` off it:
 * towards `toward` (a point on the side they should bulge to) when given,
 * else to the side `side` of the edge's direction. Scales hang from a body's
 * outer edge like this, suckers stand off a tentacle's.
 */
function scallop(edge, from, to, step, depth, side) {
  const out = [];
  for (let i = from; i + step <= to; i += step) {
    const a = [edge[2 * i], edge[2 * i + 1]], b = [edge[2 * (i + step)], edge[2 * (i + step) + 1]];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const n = [-(b[1] - a[1]) / len * side, (b[0] - a[0]) / len * side];
    const m = [(a[0] + b[0]) / 2 + n[0] * 2 * depth, (a[1] + b[1]) / 2 + n[1] * 2 * depth];
    const arc = quad(a, m, b, 6);
    out.push(...(out.length ? arc.slice(2) : arc));
  }
  return out;
}

// ---- parts -------------------------------------------------------------------

/** A hump of the body arching out of the water and back, its inside open to the sea. */
function hump(x0, x1, height, thick) {
  const xm = (x0 + x1) / 2;
  const outer = quad([x0, 0], [xm, -2 * height], [x1, 0], 18);
  if (!thick) return { ring: outer, outer, inner: null };
  const inner = quad([x1 - thick, 0], [xm, -2 * (height - thick)], [x0 + thick, 0], 18);
  return { ring: closeRing(join(outer, [x1, 0, x1 - thick, 0], inner, [x0 + thick, 0, x0, 0])), outer, inner };
}

function build(seed, size, pen) {
  const r = rng(seed * 101 + 13);
  const W = size;
  // Every random number is drawn here, before the pen decides anything, so a
  // thicker pen only takes parts away and never reshuffles the monster.
  const facesRight = r() < 0.5;
  let neck = r() < 0.6, humps = r() < 0.6, tentacles = r() < 0.38;
  if (!neck && !humps && !tentacles) humps = true;
  const humpCount = 2 + Math.floor(r() * 3);
  const humpHeight = between(r, 0.12, 0.22);
  const bodyThick = between(r, 0.08, 0.12);
  const scales = r() < 0.7, frillOnHumps = r() < 0.5;
  const neckHeight = between(r, 0.5, 0.85), neckLean = between(r, 0.02, 0.12), neckBase = between(r, 0.09, 0.13), neckSway = between(r, 0.08, 0.2);
  const headLength = between(r, 0.2, 0.28), headHeight = between(r, 0.1, 0.14);
  const horns = r() < 0.5, hornCount = r() < 0.5 ? 1 : 2, mouthOpen = r() < 0.5;
  const crest = r() < 0.6 ? (r() < 0.5 ? 'spikes' : 'hair') : 'none';
  const tentacleCount = 2 + Math.floor(r() * 4);
  const tentacleRandom = Array.from({ length: 6 }, () => [r(), r(), r(), r(), r()]);
  const suckers = r() < 0.6;

  const b = drawer(pen);
  const drawn = new Set();
  const details = [];
  const fit = (w) => fits(w * W, pen);

  // Where the body goes: the neck rises at the front, the humps trail behind it,
  // tentacles take what is left (all of it, alone).
  const neckX = -0.5 * W + 0.32 * W;
  const humpsFrom = neck ? neckX + 0.1 * W : -0.45 * W;
  const humpsTo = tentacles && !neck ? 0.05 * W : 0.5 * W;

  if (humps) {
    const span = (humpsTo - humpsFrom) / humpCount;
    for (let i = 0; i < humpCount; ++i) {
      const x0 = humpsFrom + i * span + 0.1 * span, x1 = humpsFrom + (i + 1) * span - 0.1 * span;
      const h = humpHeight * W * (1 - 0.18 * i);
      const thick = fit(bodyThick) && fits(x1 - x0 - 2 * bodyThick * W, pen) ? bodyThick * W : 0;
      const hp = hump(x0, x1, h, thick);
      if (!b.add(hp.ring)) continue;
      drawn.add('humps');
      if (thick && scales) details.push(() => {
        // Scales hang from the top of the body in a scalloped row, half the
        // body deep, so the inner edge keeps a pen width of paper below them.
        const depth = 0.5 * thick, step = 2;
        const spacing = Math.hypot(hp.outer[2 * step] - hp.outer[0], hp.outer[2 * step + 1] - hp.outer[1]);
        if (!fits(depth, pen) || !fits(spacing, pen) || !fits(thick - depth, pen)) return;
        if (b.add(scallop(hp.outer, 2, 16, step, depth, 1))) drawn.add('scales');
      });
      if (frillOnHumps) details.push(() => {
        const f = 0.35 * h;
        if (!fits(f, pen) || !fits((x1 - x0) / 9, pen)) return;
        if (b.add(spikes(hp.outer, 4, 14, f, 1))) drawn.add('frill');
      });
    }
  }

  if (neck) {
    const H = neckHeight * W;
    const base = [neckX, 0];
    const top = [neckX - neckLean * W, -H];
    // The neck sways back, then forward, like a swan's.
    const center = cubic(base, [neckX + 0.1 * W, -0.35 * H], [neckX - neckSway * W, -0.75 * H], top, 24);
    const tb = neckBase * W, tt = 0.55 * neckBase * W;
    const hl = headLength * W, hh = headHeight * W;
    if (fits(tt, pen) && fits(hh, pen)) {
      // Going up the neck, the first edge is on the +x side: the back of it.
      const [back, front] = edges(center, (t) => tb + (tt - tb) * t);
      const F = [front[front.length - 2], front[front.length - 1]];
      const Bk = [back[back.length - 2], back[back.length - 1]];
      const [tx, ty] = top;
      const PER = 5;
      const points = [
        Bk, [tx + 0.05 * hl, ty - 0.85 * hh], [tx - 0.45 * hl, ty - 0.8 * hh], [tx - 0.92 * hl, ty - 0.45 * hh],
        [tx - hl, ty - 0.1 * hh], [tx - 0.85 * hl, ty + 0.2 * hh], [tx - 0.45 * hl, ty + 0.3 * hh], F,
      ];
      const head = smooth(points, PER);
      const vertex = (k) => [head[2 * k * PER], head[2 * k * PER + 1]];
      const ring = closeRing(join(back, head, backwards(front)));
      if (b.add(ring)) {
        drawn.add('neck');
        details.push(() => {
          const re = 0.12 * hh;
          if (fits(2 * re, pen) && b.add(circle(tx - 0.5 * hl, ty - 0.4 * hh, re, 12))) drawn.add('eye');
        });
        if (mouthOpen) details.push(() => {
          const tip = vertex(4);
          if (fits(0.3 * hh, pen) && b.add([tip[0], tip[1], tx - 0.4 * hl, ty + 0.02 * hh])) drawn.add('jaw');
        });
        if (horns) details.push(() => {
          for (let k = 0; k < hornCount; ++k) {
            const at = vertex(1 - 0.4 * k);
            const tip = [at[0] + 0.08 * W, at[1] - 0.06 * W];
            if (fits(0.03 * W, pen) && b.add(quad(at, [at[0] + 0.01 * W, tip[1]], tip, 6))) drawn.add('horns');
          }
        });
        if (crest !== 'none') details.push(() => {
          const f = 0.45 * tt;
          if (!fits(f, pen)) return;
          if (crest === 'spikes') {
            if (b.add(spikes(back, 4, back.length / 2 - 4, f, -1))) drawn.add('frill');
          } else {
            for (let i = 4; i < back.length / 2 - 3; i += 3) {
              const at = [back[2 * i], back[2 * i + 1]];
              const strand = quad(at, [at[0] + 1.6 * f, at[1] - 0.2 * f], [at[0] + 2.2 * f, at[1] + 0.8 * f], 6);
              if (b.add(strand)) drawn.add('frill');
            }
          }
        });
      }
    } else if (b.add(center)) {
      // Too thin for two edges: the neck is one line, and the head, if it has
      // room, a shape of its own on top of it.
      drawn.add('neck');
      const [tx, ty] = top;
      if (fits(hh, pen) && fits(0.45 * hl, pen)) {
        const head = smooth([
          top, [tx + 0.05 * hl, ty - 0.85 * hh], [tx - 0.45 * hl, ty - 0.8 * hh], [tx - 0.92 * hl, ty - 0.45 * hh],
          [tx - hl, ty - 0.1 * hh], [tx - 0.85 * hl, ty + 0.2 * hh], [tx - 0.45 * hl, ty + 0.3 * hh], top,
        ], 5);
        b.add(head);
      } else {
        b.add([tx, ty, tx - 0.12 * W, ty + 0.04 * W]);
      }
    }
  }

  // A kraken with no neck shows the dome of its head between the arms.
  let tentaclesFrom = neck ? neckX + 0.1 * W : -0.45 * W, tentaclesTo = humps ? 0.05 * W : 0.45 * W;
  if (!neck && humps) { tentaclesFrom = 0.08 * W; tentaclesTo = 0.48 * W; }
  if (tentacles && !neck && !humps) {
    const dome = closeRing(quad([-0.14 * W, 0], [0, -0.55 * W], [0.14 * W, 0], 16));
    if (b.add(dome)) details.push(() => {
      const re = 0.025 * W;
      if (!fits(2 * re, pen)) return;
      for (const ex of [-0.06, 0.04]) if (b.add(circle(ex * W, -0.16 * W, re, 12))) drawn.add('eye');
    });
  }
  if (tentacles) {
    for (let i = 0; i < tentacleCount; ++i) {
      const [ra, rb, rc, rd, re] = tentacleRandom[i];
      const xs = tentaclesFrom + (tentaclesTo - tentaclesFrom) * (i + 0.5) / tentacleCount;
      if (!neck && !humps && Math.abs(xs) < 0.16 * W) continue;
      const ht = (0.3 + 0.35 * ra) * W, lean = (rb - 0.5) * 0.3 * W, curl = rc < 0.5 ? 1 : -1;
      const tw = (0.04 + 0.04 * rd) * W;
      const sway = (re - 0.5) * 0.25 * W;
      const rise = cubic([xs, 0], [xs + sway, -0.35 * ht], [xs + lean - sway, -0.7 * ht], [xs + lean, -ht], 16);
      const spiral = [];
      const r0 = 0.07 * W;
      // A full turn and more comes back within half its radius of itself: with
      // no room for that the arm just hooks over, so the curl cannot blot.
      const turns = fits(0.5 * r0, pen) ? 1.2 : 0.6;
      const cx = xs + lean + curl * r0, cy = -ht;
      for (let k = 1; k <= 14; ++k) {
        // Turning on from the way the arm was going: up, then over and in.
        const ang = (curl > 0 ? Math.PI : 0) + curl * (k / 14) * turns * 2 * Math.PI;
        const rr = r0 * (1 - 0.6 * k / 14);
        spiral.push(cx + rr * Math.cos(ang), cy + rr * Math.sin(ang));
      }
      const center = rise.concat(spiral);
      let ok;
      if (fits(tw, pen)) {
        const [left, right] = edges(center, (t) => tw * (1 - t));
        ok = b.add(closeRing(join(left, backwards(right))));
        if (ok && suckers) details.push(() => {
          // Suckers stand off the inside of the curl's rising arm.
          const depth = 0.25 * tw;
          const spacing = Math.hypot(left[8] - left[4], left[9] - left[5]);
          if (!fits(depth, pen) || !fits(spacing, pen)) return;
          const side = curl > 0 ? left : right;
          if (b.add(scallop(side, 2, 11, 2, depth, curl > 0 ? 1 : -1))) drawn.add('suckers');
        });
      } else {
        ok = b.add(center);
      }
      if (ok) drawn.add('tentacles');
    }
  }

  for (const detail of details) detail();
  const plan = MONSTER_PARTS.filter((p) => ({ humps, neck, tentacles })[p]);
  return { plan, horns: neck && horns, drawn: [...drawn], facesRight, strokes: b.strokes };
}

/**
 * A sea monster for a seed, `size` mm across, drawn for a pen `pen` mm wide.
 *
 * @returns {{plan: string[], horns: boolean, drawn: string[], strokes: number[][]}}
 *   `plan` is the body plan the seed chose; `drawn` the parts that fitted the pen
 */
export function monsterStrokes(seed, size, pen = 0.3) {
  const m = build(seed, size, pen);
  return { plan: m.plan, horns: m.horns, drawn: m.drawn, strokes: m.facesRight ? mirror(m.strokes) : m.strokes };
}
