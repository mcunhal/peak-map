/**
 * A spine: a centre curve with a width along it, the one shape every part of a
 * sea monster is built on. Pure, in mm, y down.
 *
 * The outline comes from the width, so tapers and coils come free, and
 * `at(t, u)` gives the point at fraction t along the curve and u across it
 * (u = 1 the left edge, the left of the direction of travel, -1 the right), so
 * scales, suckers and hatching are laid out in the body's own frame and bend
 * with it. On the inside of a bend tighter than the half-width the offset is
 * clamped to 0.9 of the radius, so the inner edge never folds back on itself.
 */

/** Evenly resample a flat polyline to about `step` mm. */
function resample(points, step) {
  const pts = [];
  for (let i = 0; i < points.length; i += 2) pts.push([points[i], points[i + 1]]);
  if (pts.length < 2) return pts.length ? [pts[0], pts[0]] : [[0, 0], [0, 0]];
  const cum = [0];
  for (let i = 1; i < pts.length; ++i) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const length = cum[cum.length - 1];
  if (!(length > 0)) return [pts[0], pts[0]];
  const n = Math.max(2, Math.ceil(length / step) + 1);
  const out = [];
  let j = 0;
  for (let k = 0; k < n; ++k) {
    const d = (k / (n - 1)) * length;
    while (j < cum.length - 2 && cum[j + 1] < d) ++j;
    const span = cum[j + 1] - cum[j] || 1;
    const f = Math.min(1, Math.max(0, (d - cum[j]) / span));
    out.push([pts[j][0] + f * (pts[j + 1][0] - pts[j][0]), pts[j][1] + f * (pts[j + 1][1] - pts[j][1])]);
  }
  return out;
}

function lengthOf(points) {
  let L = 0;
  for (let i = 2; i < points.length; i += 2) L += Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1]);
  return L;
}

/** A half circle from `from` round `centre` to `to`, on the side away from `inward`. */
function roundCap(centre, from, to, outward, n = 10) {
  const out = [];
  const a0 = Math.atan2(from[1] - centre[1], from[0] - centre[0]);
  let a1 = Math.atan2(to[1] - centre[1], to[0] - centre[0]);
  // Go round the side the outward direction points to.
  const mid = (a, b) => (a + b) / 2;
  let sweep = a1 - a0;
  while (sweep <= -Math.PI) sweep += 2 * Math.PI;
  while (sweep > Math.PI) sweep -= 2 * Math.PI;
  const probe = mid(a0, a0 + sweep);
  if (Math.cos(probe) * outward[0] + Math.sin(probe) * outward[1] < 0) sweep = sweep > 0 ? sweep - 2 * Math.PI : sweep + 2 * Math.PI;
  a1 = a0 + sweep;
  const r0 = Math.hypot(from[0] - centre[0], from[1] - centre[1]);
  const r1 = Math.hypot(to[0] - centre[0], to[1] - centre[1]);
  for (let i = 1; i < n; ++i) {
    const f = i / n;
    const a = a0 + f * (a1 - a0), r = r0 + f * (r1 - r0);
    out.push([centre[0] + r * Math.cos(a), centre[1] + r * Math.sin(a)]);
  }
  return out;
}

/**
 * @param {number[]} points - the centre curve, flat x,y
 * @param {(t: number) => number} width - the full width at t in [0, 1]
 * @param {{caps?: [string, string]}} [options] - 'round', 'point' or 'flat', at the start and the end
 */
export function spine(points, width, { caps = ['round', 'point'] } = {}) {
  const length = lengthOf(points);
  const C = resample(points, Math.max(0.02, Math.min(0.25, length / 200)));
  const n = C.length;
  const T = [], N = [], HL = [], HR = [];
  const spacing = Math.max(1e-9, length / Math.max(1, n - 1));
  for (let i = 0; i < n; ++i) {
    const h = Math.max(0, width(n > 1 ? i / (n - 1) : 0)) / 2;
    let hl = h, hr = h;
    // Tangent and radius are read over a window as wide as the half-width.
    // Between neighbouring points, each corner between a polyline's straight
    // runs is a hairpin: the radius reads tiny, and the normals swing there
    // and tie a little knot in the inner edge.
    const k = Math.max(1, Math.round(h / spacing));
    const a = C[Math.max(0, i - k)], b = C[Math.min(n - 1, i + k)];
    let tx = b[0] - a[0], ty = b[1] - a[1];
    const L = Math.hypot(tx, ty) || 1;
    tx /= L; ty /= L;
    T.push([tx, ty]);
    // Left of the direction of travel on a y-down sheet.
    N.push([ty, -tx]);
    // Near an end the window is cut short, not skipped: the bend may start there.
    if (i > 0 && i < n - 1) {
      const p = C[Math.max(0, i - k)], q = C[i], r = C[Math.min(n - 1, i + k)];
      const cross = (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]);
      const ab = Math.hypot(q[0] - p[0], q[1] - p[1]), bc = Math.hypot(r[0] - q[0], r[1] - q[1]), ca = Math.hypot(r[0] - p[0], r[1] - p[1]);
      const area2 = Math.abs(cross);
      if (area2 > 1e-12) {
        const radius = (ab * bc * ca) / (2 * area2);
        // cross < 0 turns towards the left normal on a y-down sheet.
        if (cross < 0) hl = Math.min(hl, 0.9 * radius);
        else hr = Math.min(hr, 0.9 * radius);
      }
    }
    HL.push(hl); HR.push(hr);
  }
  // A clamp at one point with its neighbours wide would still fold, and a
  // steep step in the width shows as a crease: let each side's half-width
  // change by no more than a quarter of the way the curve moves.
  const step = n > 1 ? (0.25 * length) / (n - 1) : 0;
  for (const H of [HL, HR]) {
    for (let i = 1; i < n; ++i) H[i] = Math.min(H[i], H[i - 1] + step);
    for (let i = n - 2; i >= 0; --i) H[i] = Math.min(H[i], H[i + 1] + step);
  }

  const leftPts = C.map((p, i) => [p[0] + HL[i] * N[i][0], p[1] + HL[i] * N[i][1]]);
  const rightPts = C.map((p, i) => [p[0] - HR[i] * N[i][0], p[1] - HR[i] * N[i][1]]);
  const ring = [...leftPts];
  const end = C[n - 1], start = C[0];
  if (caps[1] === 'round') ring.push(...roundCap(end, leftPts[n - 1], rightPts[n - 1], T[n - 1]));
  else if (caps[1] === 'point') ring.push(end);
  ring.push(...rightPts.slice().reverse());
  if (caps[0] === 'round') ring.push(...roundCap(start, rightPts[0], leftPts[0], [-T[0][0], -T[0][1]]));
  else if (caps[0] === 'point') ring.push(start);
  ring.push(leftPts[0]);

  const sample = (arr, t) => {
    const f = Math.min(1, Math.max(0, t)) * (n - 1);
    const i = Math.min(n - 2, Math.floor(f)), g = f - i;
    if (n < 2) return arr[0];
    const a = arr[i], b = arr[i + 1];
    return Array.isArray(a) ? [a[0] + g * (b[0] - a[0]), a[1] + g * (b[1] - a[1])] : a + g * (b - a);
  };

  return {
    center: C.flat(),
    left: leftPts.flat(),
    right: rightPts.flat(),
    outline: ring.flat(),
    length,
    /** The point at fraction t along, u across (1 the left edge, -1 the right). */
    at(t, u) {
      const p = sample(C, t), nn = sample(N, t);
      const h = u >= 0 ? sample(HL, t) * u : sample(HR, t) * u;
      return [p[0] + h * nn[0], p[1] + h * nn[1]];
    },
    /** The half-width on each side at t: [left, right]. */
    half(t) {
      return [sample(HL, t), sample(HR, t)];
    },
    frame(t) {
      return { p: sample(C, t), tangent: sample(T, t), normal: sample(N, t) };
    },
  };
}

/**
 * The pieces of a stroke above the water (y < 0), cut where it crosses the
 * waterline. Nothing runs along the waterline: the water hides it.
 */
export function cutAtWater(stroke) {
  const pieces = [];
  let cur = [];
  const n = stroke.length / 2;
  const flush = () => {
    if (cur.length >= 4) pieces.push(cur);
    cur = [];
  };
  for (let i = 0; i + 1 < n; ++i) {
    const ax = stroke[2 * i], ay = stroke[2 * i + 1], bx = stroke[2 * i + 2], by = stroke[2 * i + 3];
    const aUp = ay < 0, bUp = by < 0;
    if (!aUp && !bUp) { flush(); continue; }
    const cross = () => {
      const f = ay / (ay - by);
      return [ax + f * (bx - ax), 0];
    };
    if (!cur.length) cur.push(...(aUp ? [ax, ay] : cross()));
    if (bUp) cur.push(bx, by);
    else { cur.push(...cross()); flush(); }
  }
  flush();
  // A closed stroke that starts above water: its last piece runs on into its first.
  const closed = n > 2 && stroke[0] === stroke[stroke.length - 2] && stroke[1] === stroke[stroke.length - 1];
  if (closed && pieces.length > 1 && stroke[1] < 0) {
    const last = pieces.pop();
    pieces[0] = [...last, ...pieces[0].slice(2)];
  }
  return pieces;
}

/** The part of a closed outline above the water, closed along the waterline; null when none is. */
export function waterSolid(outline) {
  const pts = [];
  for (let i = 0; i < outline.length; i += 2) pts.push([outline[i], outline[i + 1]]);
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
  const out = [];
  for (let i = 0; i < pts.length; ++i) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const aIn = a[1] <= 0, bIn = b[1] <= 0;
    if (aIn) out.push(a);
    if (aIn !== bIn) {
      const f = a[1] / (a[1] - b[1]);
      out.push([a[0] + f * (b[0] - a[0]), 0]);
    }
  }
  if (out.length < 3) return null;
  let area = 0;
  for (let i = 0; i < out.length; ++i) {
    const a = out[i], b = out[(i + 1) % out.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  if (Math.abs(area) / 2 < 1e-6) return null;
  out.push(out[0]);
  return out.flat();
}

/**
 * How many times a stroke crosses itself: pairs of its segments, not
 * neighbours, that cross. A closed stroke's last and first segments are
 * neighbours. The blot check (blob.js) never compares a stroke with itself, so
 * a tube that folds over its own curl is found here.
 *
 * @param {number[]} s - flat [x, y, ...] polyline
 * @returns {number}
 */
export function selfCrossings(s) {
  const k = s.length / 2;
  const closed = k > 2 && Math.hypot(s[0] - s[s.length - 2], s[1] - s[s.length - 1]) < 1e-9;
  const side = (ax, ay, bx, by, px, py) => (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  let n = 0;
  for (let i = 1; i < k; ++i) {
    const ax = s[2 * i - 2], ay = s[2 * i - 1], bx = s[2 * i], by = s[2 * i + 1];
    const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), y0 = Math.min(ay, by), y1 = Math.max(ay, by);
    for (let j = i + 2; j < k; ++j) {
      if (closed && i === 1 && j === k - 1) continue;
      const cx = s[2 * j - 2], cy = s[2 * j - 1], dx = s[2 * j], dy = s[2 * j + 1];
      if (Math.max(cx, dx) < x0 || Math.min(cx, dx) > x1 || Math.max(cy, dy) < y0 || Math.min(cy, dy) > y1) continue;
      const d1 = side(cx, cy, dx, dy, ax, ay), d2 = side(cx, cy, dx, dy, bx, by);
      const d3 = side(ax, ay, bx, by, cx, cy), d4 = side(ax, ay, bx, by, dx, dy);
      if (d1 * d2 < 0 && d3 * d4 < 0) ++n;
    }
  }
  return n;
}
