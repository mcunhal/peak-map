/**
 * The parts sea monsters are assembled from (monsters.js), each built on a
 * spine (spine.js) and drawn in three rungs of detail. Pure, in mm, y down,
 * the water at y = 0.
 *
 *   rung 0  the silhouette: the part's outline, or its centre line when the
 *           pen is too thick for two edges; this alone must read
 *   rung 1  what says what it is: eyes, jaws and teeth, ribs, claws, suckers,
 *           horn ridges, a narwhal's spiral
 *   rung 2  texture: scales, hatching on the shade side, fin webs
 *
 * Every builder is `(random, place, pen)`. `place` is `{at, dir, scale, light}`:
 * the root in sheet mm; `dir` the part's heading, 0 forward (towards -x, the way
 * the monster faces) and positive turning up; `scale` its size in mm; `light`
 * the direction the light comes from, in the same frame. Builders that follow
 * an edge (crests, frills) also take `edge`, a polyline on the body, `side`,
 * which side of it is outside, and `height`. All randoms are drawn first, so
 * the pen only takes rungs away.
 *
 * Each returns `{name, rungs: [groups, groups, groups], solids, front, anchors}`.
 * A group is the strokes one `drawer.add` takes together; `solids` are closed
 * rings above the water that hide the waves; `anchors` say where other parts
 * attach.
 */
import { spine, cutAtWater, waterSolid, selfCrossings } from './spine';
import { scaleRows, suckers, hatch, ribs } from './texture';
import { fits, between, quad, circle } from './draw';
import { subtractPolygon } from '../clip';

// ---------------------------------------------------------------- the frame

/** A part's own frame: (a forward, b up) in units of its scale, to sheet mm. */
function frameOf(place) {
  const d = place.dir || 0, s = place.scale;
  const F = [-Math.cos(d), -Math.sin(d)], U = [Math.sin(d), -Math.cos(d)];
  const [ox, oy] = place.at;
  const P = (a, b) => [ox + s * (a * F[0] + b * U[0]), oy + s * (a * F[1] + b * U[1])];
  return { P, F, U, s };
}

/** Local [a, b] points to a flat sheet polyline. */
const mapped = (P, pts) => pts.flatMap(([a, b]) => P(a, b));

/** A heading `dir` (as in `place`) pointing along a sheet direction. */
export const dirOf = (dx, dy) => Math.atan2(-dy, -dx);

/**
 * A Catmull-Rom curve through points, `per` samples a span. A point given as
 * [a, b, true] is a sharp corner (an ear's tip, a jaw's): the curve meets it
 * on both sides instead of rounding it.
 */
function catmull(input, per = 8, closed = false) {
  const pts = input.flatMap((p) => (p[2] === true ? [[p[0], p[1]], [p[0], p[1]]] : [[p[0], p[1]]]));
  const n = pts.length;
  if (n < 2) return pts.slice();
  const at = (i) => (closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  const out = [];
  const spans = closed ? n : n - 1;
  for (let i = 0; i < spans; ++i) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    // A doubled point is a corner: no span between its two copies.
    if (p1[0] === p2[0] && p1[1] === p2[1]) continue;
    for (let k = 0; k < per; ++k) {
      const t = k / per, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((j) => 0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3)));
    }
  }
  out.push(closed ? out[0] : pts[n - 1]);
  return out;
}

/** The side (1 left, -1 right) of a spine away from the light, at t. */
function shadeAt(sp, light, t) {
  const { normal } = sp.frame(t);
  return normal[0] * light[0] + normal[1] * light[1] > 0 ? -1 : 1;
}

/**
 * Hatching on the side of a spine away from the light, from `from` to `to`:
 * where the spine turns (a loop, an S) the shaded side changes with it, so the
 * span is cut where it does and each stretch hatched on its own side.
 */
function shade(sp, light, from, to, pen) {
  const out = [];
  const steps = Math.max(1, Math.ceil((to - from) / 0.02));
  let start = from, side = shadeAt(sp, light, from);
  for (let i = 1; i <= steps; ++i) {
    const t = from + ((to - from) * i) / steps;
    const here = i === steps ? null : shadeAt(sp, light, t);
    if (here !== side) {
      if (t - start > 0.02) out.push(...hatch(sp, { side, from: start, to: t, pen }));
      start = t;
      side = here;
    }
  }
  return out;
}

/** A group's strokes replaced, its tags (a hatching's) kept. */
export const retag = (from, strokes) => {
  if (from.hatch) strokes.hatch = true;
  if (from.fallback) strokes.fallback = from.fallback;
  return strokes;
};

/** The strokes of a group above the water; empty groups dropped. */
const aboveWater = (groups) => groups.map((g) => {
  const out = retag(g, g.flatMap((s) => cutAtWater(s)));
  if (g.fallback) out.fallback = g.fallback.flatMap((s) => cutAtWater(s));
  return out;
}).filter((g) => g.length);

/** Cut every stroke of every group by a ring that hides it. */
export const hiddenBy = (groups, ring) => (ring ? groups.map((g) => retag(g, subtractPolygon(g, ring).filter((s) => s.length >= 4))).filter((g) => g.length) : groups);

/** The finished part: strokes above the water, empty rungs kept as []. */
function part(name, rungs, solids, front, anchors = {}) {
  return {
    name,
    rungs: rungs.map((r) => aboveWater(r)),
    solids: solids.map((s) => (s ? waterSolid(s) : null)).filter(Boolean),
    front,
    anchors,
  };
}

/**
 * A tube on a spine: its outline, or its centre line when the pen is too thick
 * for two edges at `fitAt` (a fraction along it).
 */
function tube(centre, width, pen, { caps = ['flat', 'round'], fitAt = 0.5 } = {}) {
  const sp = spine(centre, width, { caps });
  const lineOnly = !fits(width(fitAt), pen);
  return { sp, lineOnly, outline: lineOnly ? [[sp.center]] : [[sp.outline]], ring: lineOnly ? null : sp.outline };
}

/** A polyline in a spine's frame: [t, u] pairs. */
const inFrame = (sp, tu) => tu.flatMap(([t, u]) => sp.at(t, u));

/** A line along a spine at u, from t0 to t1. */
function alongLine(sp, u, t0, t1, n = 24) {
  const pts = [];
  for (let i = 0; i <= n; ++i) pts.push([t0 + ((t1 - t0) * i) / n, u]);
  return inFrame(sp, pts);
}

/**
 * A line along a spine at u, kept to where it stays two pens from the edge
 * it runs beside and from the centre side: on a taper it stops where the body
 * grows too thin for it. None if no stretch from t0 is wide enough.
 */
function beltLine(sp, u, t0, t1, pen) {
  const side = u > 0 ? 0 : 1;
  const ok = (t) => (1 - Math.abs(u)) * sp.half(t)[side] >= 2 * pen && Math.abs(u) * sp.half(t)[side] >= 2 * pen;
  let a = t0;
  while (a < t1 && !ok(a)) a += 0.01;
  let b = a;
  while (b + 0.01 <= t1 && ok(b + 0.01)) b += 0.01;
  return b - a >= 0.1 ? [[alongLine(sp, u, a, b)]] : [];
}

/** Plates across one edge: lines from the edge in to `u`, touching both. */
function plates(sp, side, u, t0, t1, pen) {
  const out = [];
  const dt = (2.2 * pen) / Math.max(1e-6, sp.length);
  for (let t = t0; t <= t1; t += dt) out.push([inFrame(sp, [[t, side], [t, side * u]])]);
  return out;
}

/** An edge-following part's edge, side and height, or a gentle default arc. */
function edgeOf(place) {
  if (place.edge && place.edge.length >= 4) {
    return { edge: place.edge, side: place.side || 1, height: place.height ?? 0.25 * place.scale };
  }
  const { P } = frameOf(place);
  const pts = [];
  for (let i = 0; i <= 16; ++i) pts.push([-i / 16, 0.08 * Math.sin((Math.PI * i) / 16)]);
  // Walking backwards along the default edge, its outside (up) is the right.
  return { edge: mapped(P, pts), side: -1, height: 0.25 * place.scale };
}

/** Point and outward normal at fraction f along a flat polyline. */
function onEdge(edge, f, side) {
  const n = edge.length / 2;
  const cum = [0];
  for (let i = 1; i < n; ++i) cum.push(cum[i - 1] + Math.hypot(edge[2 * i] - edge[2 * i - 2], edge[2 * i + 1] - edge[2 * i - 1]));
  const L = cum[n - 1] || 1, d = Math.max(0, Math.min(1, f)) * L;
  let i = 0;
  while (i < n - 2 && cum[i + 1] < d) ++i;
  const g = (d - cum[i]) / (cum[i + 1] - cum[i] || 1);
  const ax = edge[2 * i], ay = edge[2 * i + 1], bx = edge[2 * i + 2], by = edge[2 * i + 3];
  const tx = bx - ax, ty = by - ay, tl = Math.hypot(tx, ty) || 1;
  // The left of travel on a y-down sheet is (ty, -tx); `side` picks it or its opposite.
  return { p: [ax + g * tx, ay + g * ty], n: [(side * ty) / tl, (-side * tx) / tl], t: [tx / tl, ty / tl], length: L };
}

// ---------------------------------------------------------------- bodies

/** A neck rising from the water in a swan's S, the head's place at its top. */
function neck(random, place, pen) {
  const back = between(random, 0.08, 0.3), lean = between(random, 0.05, 0.25), sway = between(random, 0.1, 0.3);
  const bw = between(random, 0.3, 0.4), tw = between(random, 0.16, 0.22), rows = random() < 0.5 ? 2 : 3;
  const { P, F, s } = frameOf(place);
  const local = [];
  for (let i = 0; i <= 28; ++i) {
    const t = i / 28, u = 1 - t;
    const c = [[0, -0.08], [-back, 0.35], [lean + sway, 0.7], [lean, 1]];
    local.push([0, 1].map((j) => u * u * u * c[0][j] + 3 * u * u * t * c[1][j] + 3 * u * t * t * c[2][j] + t * t * t * c[3][j]));
  }
  const width = (t) => s * (bw + (tw - bw) * t);
  const tb = tube(mapped(P, local), width, pen);
  const { sp } = tb;
  const top = sp.frame(1);
  // The throat is the forward side.
  const front = sp.frame(0.5).normal[0] * F[0] + sp.frame(0.5).normal[1] * F[1] > 0 ? 1 : -1;
  const light = place.light || [-1, -1];
  const r1 = tb.lineOnly ? [] : beltLine(sp, front * 0.55, 0.08, 0.9, pen);
  // Belly plates only where they are long enough to be lines, not dots.
  const r2 = tb.lineOnly ? [] : [
    ...(fits(0.45 * Math.min(...sp.half(0.5)), pen) ? plates(sp, front, 0.55, 0.1, 0.88, pen) : []),
    ...scaleRows(sp, { from: 0.1, to: 0.85, rows, pen }),
    ...shade(sp, light, 0.05, 0.7, pen),
  ];
  return part('neck', [tb.outline, r1, r2], [tb.ring], false, {
    head: { at: top.p, dir: place.dir || 0, width: width(1) },
    crest: alongLine(sp, -front, 0.45, 1),
    crestSide: -front,
  });
}

/** A hump of a body breaking the water. */
function hump(random, place, pen) {
  const h = between(random, 0.35, 0.6), th = between(random, 0.3, 0.42), lean = between(random, -0.08, 0.08);
  const rows = random() < 0.5 ? 2 : 3;
  const { P, s } = frameOf(place);
  const local = [];
  for (let i = 0; i <= 32; ++i) {
    const q = (Math.PI * i) / 32;
    local.push([0.5 * Math.cos(q) + lean * Math.sin(q), (h + 0.14) * Math.sin(q) - 0.14]);
  }
  const tb = tube(mapped(P, local), () => th * s, pen, { caps: ['flat', 'flat'] });
  const { sp } = tb;
  const base = P(0, -0.14);
  const mean = (e) => {
    let d = 0;
    for (let i = 0; i < e.length; i += 2) d += Math.hypot(e[i] - base[0], e[i + 1] - base[1]);
    return d / (e.length / 2);
  };
  const outer = mean(sp.left) > mean(sp.right) ? 1 : -1;
  const light = place.light || [-1, -1];
  const r2 = tb.lineOnly ? [] : [
    ...scaleRows(sp, { from: 0.08, to: 0.92, rows, pen }),
    ...shade(sp, light, 0.1, 0.9, pen),
  ];
  const crest = cutAtWater(outer > 0 ? sp.left : sp.right).sort((a, b) => b.length - a.length)[0] || [];
  return part('hump', [tb.outline, [], r2], [tb.ring], false, { crest, crestSide: outer });
}

/**
 * A tail rising from the water and coiling over, the tip crossing in front of
 * where it rose, with the place for a fin at its tip.
 */
function coil(random, place, pen) {
  const flip = random() < 0.5 ? 1 : -1, k = between(random, 0.85, 1.1);
  const bw = between(random, 0.16, 0.22), rows = random() < 0.5 ? 2 : 3;
  const jitter = Array.from({ length: 14 }, () => [between(random, -0.015, 0.015), between(random, -0.015, 0.015)]);
  const { P, s } = frameOf(place);
  // The stem, then a loop on a circle over the back, coming down across the
  // stem and flicking forward.
  const R0 = 0.19;
  const loop = [-20, 20, 60, 100, 140, 180, 220, 260].map((d) => [-R0 + R0 * Math.cos((d * Math.PI) / 180), 0.3 + R0 + R0 * Math.sin((d * Math.PI) / 180)]);
  const shape = [[0, -0.12], [0, 0.12], [0, 0.3], ...loop, [-0.07, 0.31], [0.12, 0.34], [0.22, 0.45]];
  const local = catmull(shape.map(([a, b], i) => (i < 3 ? [a * flip, b] : [(a + jitter[i - 1][0]) * flip * k, 0.3 + (b - 0.3 + jitter[i - 1][1]) * k])), 6);
  const width = (t) => s * (bw * (1 - 0.75 * t) + 0.01);
  const sp = spine(mapped(P, local), width, { caps: ['flat', 'point'] });
  const C = sp.center, n = C.length / 2;
  const tipFrame = sp.frame(1);
  const anchors = { tip: { at: tipFrame.p, dir: dirOf(tipFrame.tangent[0], tipFrame.tangent[1]), width: width(1) } };
  // Two edges only if the loop's hole stays open between them.
  if (!fits(width(0.5), pen) || !fits(2 * R0 * s * k - width(0.45), pen)) return part('coil', [[[C]], [], []], [], false, anchors);

  // Where the tail comes back across the stem: from there on it is in front.
  const stemEnd = Math.floor(0.35 * n);
  let kf = -1;
  for (let i = Math.floor(0.55 * n); i < n && kf < 0; ++i) {
    for (let j = 0; j < stemEnd; ++j) {
      const d = Math.hypot(C[2 * i] - C[2 * j], C[2 * i + 1] - C[2 * j + 1]);
      if (d < (width(i / (n - 1)) + width(j / (n - 1))) / 2 + 2 * pen) { kf = i; break; }
    }
  }
  const L = sp.left, R = sp.right;
  const slice = (e, a, b) => e.slice(2 * a, 2 * b + 2);
  let r0, frontRing = null, backRing = null, tf = 1;
  if (kf < 0) {
    r0 = [[sp.outline]];
    backRing = sp.outline;
  } else {
    tf = kf / (n - 1);
    const rev = (e) => {
      const out = [];
      for (let i = e.length - 2; i >= 0; i -= 2) out.push(e[i], e[i + 1]);
      return out;
    };
    const frontStroke = [...slice(L, kf, n - 1), ...C.slice(2 * (n - 1)), ...rev(slice(R, kf, n - 1))];
    frontRing = [...frontStroke, frontStroke[0], frontStroke[1]];
    backRing = [...slice(L, 0, kf), ...rev(slice(R, 0, kf)), L[0], L[1]];
    const back = subtractPolygon([slice(L, 0, kf), slice(R, 0, kf)], frontRing).filter((x) => x.length >= 4);
    r0 = [[frontStroke], ...back.map((x) => [x])];
  }
  const light = place.light || [-1, -1];
  const behind = (groups, t1) => (t1 <= tf ? hiddenBy(groups, frontRing) : groups);
  const r1 = [
    ...behind(beltLine(sp, 0.5, 0.05, Math.min(0.95, tf - 0.02), pen), 0),
    ...(tf < 1 ? beltLine(sp, 0.5, tf + 0.03, 0.95, pen) : []),
  ];
  const r2 = [
    ...hiddenBy([...scaleRows(sp, { from: 0.06, to: Math.min(0.9, tf), rows, pen }), ...shade(sp, light, 0.05, Math.min(0.9, tf), pen)], frontRing),
    ...(tf < 0.9 ? scaleRows(sp, { from: tf + 0.02, to: 0.9, rows, pen }) : []),
  ];
  return part('coil', [r0, r1, r2], [backRing, frontRing], false, anchors);
}

// ---------------------------------------------------------------- tentacle

/** A tapering tentacle rising from the water, curling at its tip, with suckers inside the curl. */
function tentacle(random, place, pen) {
  const lean = between(random, -0.25, 0.25), sway = between(random, 0.1, 0.3), curl = random() < 0.5 ? 1 : -1;
  const wantTurns = between(random, 0.9, 1.4), bw = between(random, 0.12, 0.18), height = between(random, 0.75, 1);
  const { P, s } = frameOf(place);
  const local = [];
  const c = [[0, -0.1], [-sway * curl, 0.35], [lean + sway * curl, 0.65 * height], [lean, 0.8 * height]];
  for (let i = 0; i <= 20; ++i) {
    const t = i / 20, u = 1 - t;
    local.push([0, 1].map((j) => u * u * u * c[0][j] + 3 * u * u * t * c[1][j] + 3 * u * t * t * c[2][j] + t * t * t * c[3][j]));
  }
  // The curl: a spiral whose radius shrinks as it winds. Its turns must keep
  // a pen of paper between them, or the tip plots as a knot: the most turns
  // (down to a hook) at which the tube, two pens wider, does not cross itself.
  const r0 = 0.13, width = (t) => s * (bw * Math.pow(1 - t, 0.9) + 0.012);
  const stem = local.slice();
  const curled = (turns) => {
    const out = stem.slice();
    const [a1, b1] = stem[stem.length - 1], [a0, b0] = stem[stem.length - 2];
    let h = Math.atan2(b1 - b0, a1 - a0), x = a1, y = b1;
    const steps = 40, phiMax = turns * 2 * Math.PI;
    for (let i = 1; i <= steps; ++i) {
      const phi = (phiMax * i) / steps, rho = r0 * (1 - 0.75 * (phi / phiMax));
      h += curl * (phiMax / steps);
      x += rho * (phiMax / steps) * Math.cos(h);
      y += rho * (phiMax / steps) * Math.sin(h);
      out.push([x, y]);
    }
    return out;
  };
  let turns = wantTurns;
  while (turns > 0.3 && selfCrossings(spine(mapped(P, curled(turns)), (t) => width(t) + 2 * pen, { caps: ['flat', 'point'] }).outline) > 0) turns -= 0.1;
  local.length = 0;
  local.push(...curled(Math.max(0.3, turns)));
  const tb = tube(mapped(P, local), width, pen, { caps: ['flat', 'point'], fitAt: 0.4 });
  const { sp } = tb;
  // Visually a turn to the left winds round the left edge: suckers on the inside.
  const inside = curl > 0 ? 1 : -1;
  const light = place.light || [-1, -1];
  const r1 = tb.lineOnly ? [] : suckers(sp, { side: inside, from: 0.25, to: 0.85, pen });
  const r2 = tb.lineOnly ? [] : shade(sp, light, 0.05, 0.6, pen);
  return part('tentacle', [tb.outline, r1, r2], [tb.ring], false);
}

// ---------------------------------------------------------------- fins

/** A fan fin: ribs from a root, the edge scalloped between their tips. */
function fan(random, place, pen) {
  const count = 5 + Math.floor(random() * 5), spread = between(random, 1.2, 1.9), depth = between(random, 0.08, 0.16), tilt = between(random, -0.2, 0.2);
  const lengths = Array.from({ length: count }, () => between(random, 0.85, 1));
  const { P } = frameOf(place);
  const tips = lengths.map((len, i) => {
    const a = tilt - spread / 2 + (spread * i) / (count - 1);
    const fall = 1 - 0.15 * Math.abs(i / (count - 1) - 0.5) * 2;
    return [Math.cos(a) * len * fall, Math.sin(a) * len * fall];
  });
  const root = P(0, 0), T = tips.map(([a, b]) => P(a, b));
  let anchorsTip = T;
  let r0;
  let ring = null;
  if (!fits(0.35 * place.scale, pen)) {
    r0 = [[[...T[0], ...root, ...T[count - 1]]]];
  } else {
    const edge = [...T[0]];
    for (let i = 0; i + 1 < count; ++i) {
      const [a0, b0] = tips[i], [a1, b1] = tips[i + 1];
      const mid = P((a0 + a1) / 2 * (1 - depth), (b0 + b1) / 2 * (1 - depth));
      edge.push(...quad(T[i], mid, T[i + 1], 8).slice(2));
    }
    ring = [...root, ...edge, ...root];
    r0 = [[ring]];
  }
  const r1 = ring ? ribs(root, anchorsTip.slice(1, -1), pen) : [];
  // The web's growth lines: arcs across the ribs at a share of their length,
  // crossing them (a crossing is a join, not a blot).
  const r2 = [];
  if (ring) {
    for (const k of [0.45, 0.7]) {
      const arc = catmull(tips.map(([a, b]) => [a * k, b * k]), 6).flatMap(([a, b]) => P(a, b));
      r2.push([arc]);
    }
  }
  return part('fan', [r0, r1, r2], [ring], false);
}

/** A whale's two-lobed fluke on a short stalk. */
function fluke(random, place, pen) {
  const spread = between(random, 0.4, 0.55), reach = between(random, 0.8, 0.95), notch = between(random, 0.55, 0.7);
  const { P } = frameOf(place);
  const pts = [[0, 0.05], [0.3, 0.07], [reach * 0.8, spread * 0.8], [reach, spread], [notch + 0.1, spread * 0.3], [notch, 0], [notch + 0.1, -spread * 0.3], [reach, -spread], [reach * 0.8, -spread * 0.8], [0.3, -0.07], [0, -0.05]];
  if (!fits(0.3 * place.scale, pen)) {
    return part('fluke', [[[mapped(P, [[0, 0], [notch, 0], [reach, spread]])], [mapped(P, [[notch, 0], [reach, -spread]])]], [], []], [], false);
  }
  const ring = mapped(P, catmull(pts, 6, true));
  const r1 = [[mapped(P, [[0.3, 0], [notch - 0.06, 0]])]];
  const r2 = [
    [mapped(P, [[0.38, 0.06], [reach * 0.78, spread * 0.62]])],
    [mapped(P, [[0.38, -0.06], [reach * 0.78, -spread * 0.62]])],
  ];
  return part('fluke', [[[ring]], r1, r2], [ring], false);
}

/** A frill of spines along a back, webbed between them. */
function frill(random, place, pen) {
  const { edge, side, height } = edgeOf(place);
  const L = onEdge(edge, 0, side).length;
  const want = Math.max(3, Math.round(L / (height * 0.6)));
  const lean = between(random, 0.1, 0.5), sizes = Array.from({ length: 24 }, () => between(random, 0.8, 1.1));
  const count = Math.min(want, Math.max(1, Math.floor(L / (2 * pen))) - 1);
  if (count < 2) return part('frill', [[], [], []], [], false);
  const feet = [], tips = [];
  for (let i = 0; i < count; ++i) {
    const f = (i + 0.5) / count;
    const { p, n, t } = onEdge(edge, f, side);
    const hh = height * sizes[i % sizes.length] * (0.7 + 0.3 * Math.sin(Math.PI * f));
    feet.push(p);
    tips.push([p[0] + hh * (n[0] - lean * t[0]), p[1] + hh * (n[1] - lean * t[1])]);
  }
  const start = [edge[0], edge[1]], end = [edge[edge.length - 2], edge[edge.length - 1]];
  let web;
  if (fits(0.5 * height, pen)) {
    web = [...start, ...tips[0]];
    for (let i = 0; i + 1 < count; ++i) {
      const { p, n } = onEdge(edge, (i + 1) / count, side);
      web.push(...quad(tips[i], [p[0] + 0.55 * height * n[0], p[1] + 0.55 * height * n[1]], tips[i + 1], 6).slice(2));
    }
    web.push(...end);
  } else {
    web = [...start];
    for (let i = 0; i < count; ++i) {
      web.push(...tips[i]);
      if (i + 1 < count) web.push(...onEdge(edge, (i + 1) / count, side).p);
    }
    web.push(...end);
  }
  const r1 = fits(0.5 * height, pen) ? feet.map((p, i) => [[...p, ...tips[i]]]) : [];
  return part('frill', [[[web]], r1, []], [], false);
}

// ---------------------------------------------------------------- crests

/** Sharp spikes along a back or a skull. */
function spikes(random, place, pen) {
  const { edge, side, height } = edgeOf(place);
  const L = onEdge(edge, 0, side).length;
  const lean = between(random, 0.2, 0.7), sizes = Array.from({ length: 24 }, () => between(random, 0.75, 1.15));
  const count = Math.min(Math.max(2, Math.round(L / (height * 0.7))), Math.floor(L / (2.5 * pen)));
  if (count < 1) return part('spikes', [[], [], []], [], false);
  const zig = [edge[0], edge[1]];
  const ticks = [];
  for (let i = 0; i < count; ++i) {
    const f = (i + 0.5) / count;
    const { p, n, t } = onEdge(edge, f, side);
    const hh = height * sizes[i % sizes.length] * (0.6 + 0.4 * Math.sin(Math.PI * f));
    const tip = [p[0] + hh * (n[0] - lean * t[0]), p[1] + hh * (n[1] - lean * t[1])];
    zig.push(...tip);
    if (i + 1 < count) zig.push(...onEdge(edge, (i + 1) / count, side).p);
    if (fits(0.4 * hh, pen)) ticks.push([[...p, p[0] + 0.55 * (tip[0] - p[0]), p[1] + 0.55 * (tip[1] - p[1])]]);
  }
  zig.push(edge[edge.length - 2], edge[edge.length - 1]);
  return part('spikes', [[[zig]], ticks, []], [], false);
}

/** Flowing strands of hair, swept back. */
function hair(random, place, pen) {
  const { edge, side, height } = edgeOf(place);
  const L = onEdge(edge, 0, side).length;
  const sweep = between(random, 0.6, 1.2), count = 3 + Math.floor(random() * 3);
  const lengths = Array.from({ length: 16 }, () => between(random, 1, 1.7));
  const strand = (f, k) => {
    const { p, n, t } = onEdge(edge, f, side);
    const len = height * lengths[k % lengths.length];
    const mid = [p[0] + 0.7 * len * n[0] - 0.2 * len * sweep * t[0], p[1] + 0.7 * len * n[1] - 0.2 * len * sweep * t[1]];
    const end = [p[0] + 0.6 * len * n[0] - len * sweep * t[0], p[1] + 0.6 * len * n[1] - len * sweep * t[1]];
    return [quad(p, mid, end, 10)];
  };
  if (L < 2 * pen) return part('hair', [[], [], []], [], false);
  const r0 = [], r1 = [];
  for (let i = 0; i < count; ++i) r0.push(strand((i + 0.5) / count, i));
  for (let i = 0; i + 1 < count; ++i) r1.push(strand((i + 1) / count, i + 8));
  return part('hair', [r0, r1, []], [], false);
}

/**
 * A beast's mane: long wavy strands swept back from the neck, in layers. The
 * longest first, then shorter ones between them as the size allows.
 */
function mane(random, place, pen) {
  const { edge, side } = edgeOf(place);
  const height = place.height ?? 0.45 * place.scale;
  const L = onEdge(edge, 0, side).length;
  const sweep = between(random, 0.8, 1.3), wave = between(random, 0.15, 0.3), count = 5 + Math.floor(random() * 3);
  const lengths = Array.from({ length: 32 }, () => between(random, 0.8, 1.25));
  if (L < 3 * pen) return part('mane', [[], [], []], [], false);
  const strand = (f, k, reach) => {
    const { p, n, t } = onEdge(edge, f, side);
    const len = height * reach * lengths[k % lengths.length] * (0.6 + 0.4 * Math.sin(Math.PI * Math.min(1, f)));
    const at = (out, back) => [p[0] + out * len * n[0] - back * len * sweep * t[0], p[1] + out * len * n[1] - back * len * sweep * t[1]];
    // Out from the neck, a wave, and away behind it.
    const c1 = at(0.6, 0.05), c2 = at(0.7 - wave, 0.6), end = at(0.9, 1.1);
    const pts = [];
    for (let i = 0; i <= 14; ++i) {
      const u = i / 14, v = 1 - u;
      pts.push([0, 1].map((j) => v * v * v * p[j] + 3 * v * v * u * c1[j] + 3 * v * u * u * c2[j] + u * u * u * end[j]));
    }
    return [pts.flat()];
  };
  const r0 = [], r1 = [], r2 = [];
  for (let i = 0; i < count; ++i) r0.push(strand((i + 0.5) / count, i, 1));
  for (let i = 0; i + 1 < count; ++i) r1.push(strand((i + 1) / count, i + 10, 0.75));
  // The short strands only where they are long enough to read as strands.
  if (fits(0.3 * height, pen)) for (let i = 0; i < count; ++i) r2.push(strand((i + 0.75) / count, i + 20, 0.5));
  return part('mane', [r0, r1, r2], [], false);
}

// ---------------------------------------------------------------- horns

/** A pair of curved horns sweeping back (the far one behind the near one). */
function curved(random, place, pen) {
  const bend = between(random, 0.3, 0.6), rise = between(random, 0.7, 0.95), pair = random() < 0.7, bw = between(random, 0.14, 0.2);
  const { P, s } = frameOf(place);
  const horn = (dx, k) => {
    const pts = mapped(P, quad([dx, 0], [dx + 0.1, 0.6 * rise * k], [dx - bend * k, rise * k], 16).reduce((acc, v, i, arr) => (i % 2 ? acc : [...acc, [arr[i], arr[i + 1]]]), []));
    return tube(pts, (t) => s * bw * k * (1 - t) + 0.001, pen, { caps: ['flat', 'point'], fitAt: 0.3 });
  };
  // The far horn of a pair stands clear behind the near one, a little smaller.
  const near = horn(0, 1), far = pair ? horn(-0.3, 0.85) : null;
  const ridgesOf = (tb) => {
    if (tb.lineOnly) return [];
    const out = [];
    for (let t = 0.15; t <= 0.7; t += 0.12) out.push([inFrame(tb.sp, [[t, 1], [t, -1]])]);
    return out;
  };
  const r0 = [...near.outline, ...(far ? far.outline : [])];
  // Ridges on the near horn only: the far one's would hang loose if its outline did not fit.
  const r1 = ridgesOf(near);
  return part('horns', [r0, r1, []], [near.ring, far && far.ring], false);
}

/** A narwhal's horn: long, straight, tapering, a spiral groove round it. */
function narwhal(random, place, pen) {
  const wb = between(random, 0.06, 0.09), pitch = between(random, 0.07, 0.1);
  const { P, s } = frameOf(place);
  const tb = tube(mapped(P, [[0, 0], [1, 0]]), (t) => s * wb * (1 - t) + 0.001, pen, { caps: ['flat', 'point'], fitAt: 0.2 });
  const r1 = [];
  if (!tb.lineOnly) {
    for (let t = 0.05; t <= 0.85; t += pitch) {
      if (!fits(s * wb * (1 - t), pen)) break;
      r1.push([inFrame(tb.sp, [[t, 1], [t + pitch * 0.5, -1]])]);
    }
  }
  return part('narwhal', [tb.outline, r1, []], [tb.ring], false);
}

// ---------------------------------------------------------------- limb

/** A clawed flipper resting on the water: an arm, a paw on the water, claws. */
function flipper(random, place, pen) {
  const reach = between(random, 0.6, 0.85), aw = between(random, 0.18, 0.24), clawCount = 3 + Math.floor(random() * 3);
  const pawH = between(random, 0.08, 0.12), pawL = between(random, 0.35, 0.45);
  const clawLen = Array.from({ length: 5 }, () => between(random, 0.08, 0.13));
  const { F, s } = frameOf(place);
  const [sx, sy] = place.at;
  const dirX = F[0] < 0 ? -1 : 1;
  const wristX = sx + dirX * reach * 0.6 * s, wrist = [wristX, -Math.max(0.04 * s, 0)];
  const armPts = quad([sx, sy], [sx + dirX * 0.35 * reach * s, Math.min(sy, wrist[1]) - 0.1 * s], wrist, 16);
  const arm = tube(armPts, (t) => s * aw * (1 - 0.35 * t), pen, { caps: ['round', 'round'] });
  // The paw: a low dome on the water, from behind the wrist forward.
  const x0 = wristX - dirX * 0.08 * s, x1 = wristX + dirX * pawL * s;
  const dome = [];
  for (let i = 0; i <= 20; ++i) {
    const f = i / 20;
    dome.push(x0 + f * (x1 - x0), -pawH * s * Math.sin(Math.PI * Math.pow(f, 0.8)));
  }
  const pawFits = fits(pawH * s, pen);
  const domeShown = arm.ring ? subtractPolygon([dome], arm.ring).filter((x) => x.length >= 4) : [dome];
  const r0 = [...arm.outline, ...(pawFits ? domeShown.map((x) => [x]) : [])];
  const r1 = [];
  for (let i = 0; i < clawCount; ++i) {
    const f = 0.62 + (0.36 * i) / Math.max(1, clawCount - 1);
    const k = Math.min(19, Math.round(f * 20));
    const base = [dome[2 * k], dome[2 * k + 1]];
    const len = clawLen[i] * s;
    const tip = [base[0] + dirX * len, -0.004 * s];
    r1.push([quad(base, [base[0] + dirX * len * 0.8, base[1] - 0.02 * s], tip, 8)]);
  }
  const light = place.light || [-1, -1];
  const r2 = arm.lineOnly ? [] : shade(arm.sp, light, 0.15, 0.85, pen);
  const domeRing = [...dome, dome[0], dome[1]];
  return part('flipper', [r0, pawFits ? r1 : [], r2], [arm.ring, pawFits ? domeRing : null], true);
}

// ---------------------------------------------------------------- heads

/**
 * A head from its profile, a closed ring of points in the head's frame (a
 * forward to the snout, b up, the neck joining near the origin), with its
 * features. `upper` and `lower` name the profile points between which the jaws
 * run (into the mouth), for the teeth.
 */
function headFrom(name, random, place, pen, { profile, simple, upper, lower, eye, nostril, mouthLine, brow, wrinkles = [], gills = [], crestFrom, hornAt }) {
  const { P, s } = frameOf(place);
  const per = 6;
  const ringLocal = catmull(profile, per, true);
  const ring = mapped(P, ringLocal);
  const idx = (i) => i * per;
  const solid = fits(0.22 * s, pen);
  // Too small for its mouth and features, a head is its plain shape with the
  // mouth shut; smaller still, the line of its brow and snout.
  const plain = !solid && fits(0.12 * s, pen) ? mapped(P, catmull(simple || profile, per, true)) : null;
  // The line starts where the neck ends (the origin), so the two touch.
  const r0 = solid ? [[ring]] : plain ? [[plain]] : [[mapped(P, catmull([[0, 0], ...profile.slice(1, upper ? upper[0] + 1 : Math.ceil(profile.length / 2))], per))]];
  const r1 = [];
  const r2 = [];
  if (solid) {
    const [ex, ey] = P(eye[0], eye[1]);
    // The eye as big as it was drawn, or as its room inside the head allows,
    // leaving two pens to the outline; a dot when no ring fits.
    let room = Infinity;
    for (let k = 2; k < ring.length; k += 2) {
      const ax = ring[k - 2], ay = ring[k - 1], vx = ring[k] - ax, vy = ring[k + 1] - ay;
      const t = Math.max(0, Math.min(1, ((ex - ax) * vx + (ey - ay) * vy) / (vx * vx + vy * vy || 1)));
      room = Math.min(room, Math.hypot(ex - ax - t * vx, ey - ay - t * vy));
    }
    const re = Math.min(eye[2] * s, room - 2 * pen);
    const dot = [[ex - 0.01, ey, ex + 0.01, ey]];
    if (fits(2 * re, pen)) {
      const ringEye = [circle(ex, ey, re, 16)];
      ringEye.fallback = dot;
      r1.push(ringEye);
      if (fits(re, pen)) r2.push([[ex - 0.15 * re, ey, ex + 0.15 * re, ey]]);
    } else r1.push(dot);
    if (nostril) r1.push([mapped(P, catmull(nostril, 4))]);
    if (mouthLine) r1.push([mapped(P, catmull(mouthLine, 6))]);
    // Teeth along each jaw, pointing into the mouth, a zigzag on the jaw's edge.
    for (const jaw of [upper, lower].filter(Boolean)) {
      const [i0, i1] = jaw;
      const edge = ringLocal.slice(idx(i0), idx(i1) + 1);
      const tw = Math.max(2.4 * pen / s, 0.07);
      const pts = [];
      let acc = 0;
      pts.push(edge[0]);
      let lastBase = edge[0], up = true;
      for (let k = 1; k < edge.length; ++k) {
        acc += Math.hypot(edge[k][0] - edge[k - 1][0], edge[k][1] - edge[k - 1][1]);
        if (acc >= tw / 2) {
          acc = 0;
          if (up) {
            // A tooth tip, half a tooth into the mouth.
            const dx = edge[k][0] - lastBase[0], dy = edge[k][1] - lastBase[1], L = Math.hypot(dx, dy) || 1;
            const inward = jaw === upper ? -1 : 1;
            pts.push([edge[k][0] - (0.5 * dx) + inward * 0 , edge[k][1] - 0.5 * dy + inward * 0.55 * tw * (Math.abs(dx) / L)]);
          } else {
            pts.push(edge[k]);
            lastBase = edge[k];
          }
          up = !up;
        }
      }
      if (pts.length >= 3 && fits(0.55 * tw * s, pen)) r1.push([mapped(P, pts)]);
    }
    if (brow) r2.push([mapped(P, catmull(brow, 6))]);
    for (const w of [...wrinkles, ...gills]) r2.push([mapped(P, catmull(w, 6))]);
  }
  const crest = crestFrom ? mapped(P, ringLocal.slice(idx(crestFrom[0]), idx(crestFrom[1]) + 1)) : [];
  const head = { at: P(hornAt[0], hornAt[1]), dir: (place.dir || 0) + hornAt[2] };
  // Walking the profile over the top of the head towards the snout, outside is on the right.
  return part(name, [r0, r1, r2], [solid ? ring : plain], true, { crest, crestSide: -1, horn: head, eye: P(eye[0], eye[1]) });
}

/** A serpent's or dragon's head: a long snout, a brow over the eye, jaws shut or gaping with teeth. */
function serpentHead(random, place, pen) {
  const snout = between(random, 0.85, 1.15), brow = between(random, 0.3, 0.38), open = random() < 0.55, gape = between(random, 0.12, 0.2);
  const skull = between(random, 0.22, 0.3), eyeR = between(random, 0.06, 0.08);
  const S = snout;
  const shut = [[-0.15, 0.05], [-0.1, skull], [0.25, brow], [0.55 * S, 0.24], [0.88 * S, 0.17], [1.0 * S, 0.1, true], [0.97 * S, 0.0], [0.6 * S, -0.1], [0.3, -0.15], [0.05, -0.16]];
  const profile = open
    ? [[-0.15, 0.05], [-0.1, skull], [0.25, brow], [0.55 * S, 0.24], [0.88 * S, 0.17], [1.0 * S, 0.1, true], [0.95 * S, 0.05], [0.45, 0.0, true], [0.8 * S, -gape], [0.88 * S, -gape - 0.06, true], [0.5, -gape - 0.12], [0.05, -0.16]]
    : shut;
  return headFrom('head', random, place, pen, {
    profile,
    simple: shut,
    upper: open ? [5, 7] : null,
    lower: open ? [7, 9] : null,
    eye: [0.35, 0.2, eyeR],
    nostril: [[0.9 * S, 0.135], [0.94 * S, 0.12]],
    mouthLine: open ? null : [[0.97 * S, 0.02], [0.6 * S, -0.02], [0.32, -0.02], [0.28, 0.02]],
    brow: [[0.24, 0.29], [0.35, 0.32], [0.46, 0.28]],
    wrinkles: [[[0.1, -0.06], [0.2, -0.1]], [[0.05, 0.0], [0.15, -0.04]]],
    crestFrom: [1, 2],
    hornAt: [0.15, brow * 0.9, 0.9],
  });
}

/** A Renaissance dolphin's head: a bulging brow, a short thick snout, a curled lip, a gaping toothed mouth. */
function dolphinHead(random, place, pen) {
  const bulge = between(random, 0.5, 0.6), snout = between(random, 0.9, 1.05), gape = between(random, 0.18, 0.26), eyeR = between(random, 0.075, 0.095);
  const S = snout;
  const profile = [[-0.15, 0.1], [-0.05, 0.38], [0.3, bulge], [0.6, 0.45], [0.85 * S, 0.27], [1.0 * S, 0.2], [1.03 * S, 0.12, true], [0.95 * S, 0.07], [0.45, 0.02, true], [0.82 * S, -gape], [0.9 * S, -gape - 0.07, true], [0.55, -gape - 0.16], [0.05, -0.25]];
  return headFrom('head', random, place, pen, {
    profile,
    simple: [[-0.15, 0.1], [-0.05, 0.38], [0.3, bulge], [0.6, 0.45], [0.85 * S, 0.27], [1.03 * S, 0.12, true], [0.9 * S, -0.05], [0.55, -0.2], [0.05, -0.25]],
    upper: [7, 8],
    lower: [8, 10],
    eye: [0.42, 0.3, eyeR],
    nostril: [[0.78 * S, 0.34], [0.84 * S, 0.33]],
    brow: [[0.28, 0.4], [0.42, 0.45], [0.56, 0.4]],
    wrinkles: [[[0.62, 0.38], [0.72, 0.33]], [[0.66, 0.42], [0.76, 0.36]]],
    gills: [[[0.02, 0.25], [0.1, 0.1], [0.04, -0.08]], [[-0.06, 0.22], [0.0, 0.08], [-0.05, -0.08]]],
    crestFrom: [1, 3],
    hornAt: [0.2, bulge * 0.92, 0.7],
  });
}

/** A beast's head, leonine: ears, a round brow, a short muzzle, fangs. */
function beastHead(random, place, pen) {
  const ear = between(random, 0.16, 0.24), muzzle = between(random, 0.9, 1.05), brow = between(random, 0.55, 0.62), eyeR = between(random, 0.06, 0.08);
  const M = muzzle;
  const profile = [[-0.15, 0.1], [-0.05, 0.4, true], [0.06, 0.5 + ear, true], [0.22, 0.55, true], [0.5, brow], [0.72, 0.5], [0.88 * M, 0.38], [1.0 * M, 0.3, true], [0.97 * M, 0.15], [0.75 * M, 0.08, true], [0.72 * M, -0.08], [0.4, -0.2], [0.05, -0.2]];
  return headFrom('head', random, place, pen, {
    profile,
    upper: null,
    lower: null,
    eye: [0.52, 0.38, eyeR],
    nostril: [[0.93 * M, 0.27], [0.98 * M, 0.25]],
    mouthLine: [[0.97 * M, 0.15], [0.82 * M, 0.08], [0.65 * M, 0.08], [0.6 * M, 0.13]],
    brow: [[0.42, 0.45], [0.53, 0.49], [0.64, 0.45]],
    wrinkles: [[[0.7, 0.42], [0.8, 0.38]], [[0.75, 0.25], [0.85, 0.22]], [[0.3, 0.0], [0.42, -0.06]]],
    crestFrom: [1, 3],
    hornAt: [0.3, 0.55, 0.8],
  });
}

export const PARTS = {
  'head.serpent': serpentHead,
  'head.dolphin': dolphinHead,
  'head.beast': beastHead,
  'horns.curved': curved,
  'horns.narwhal': narwhal,
  'crest.spikes': spikes,
  'crest.hair': hair,
  'crest.mane': mane,
  'fin.fan': fan,
  'fin.frill': frill,
  'fin.fluke': fluke,
  'limb.flipper': flipper,
  tentacle,
  'body.hump': hump,
  'body.coil': coil,
  'body.neck': neck,
};
