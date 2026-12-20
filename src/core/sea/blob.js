/**
 * The blot check for a motif: where two of its strokes run nearer each other
 * than the pen allows. Closer than the pen's width, centre line to centre line,
 * two inks overlap on paper and plot as one smudge.
 *
 * Two kinds of nearness are not blots. Strokes that touch or cross are joined
 * on purpose (a mast stepped on a deck). And two strokes that both meet a third
 * are near each other at that joint and only there: a topsail's corner on the
 * yard beside where the next mast's yard begins, a seam above a yard beside one
 * below it. That is a joint on the yard. Two seams rising side by side from the
 * same yard are still a blot, because they stay near each other away from it.
 */

const TOUCH = 1e-6;

function pointSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const len = vx * vx + vy * vy;
  const t = len > 0 ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / len)) : 0;
  return Math.hypot(px - ax - t * vx, py - ay - t * vy);
}

function segmentDistance(ax, ay, bx, by, cx, cy, dx, dy) {
  // Crossing segments are at distance 0.
  const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(
    pointSegment(ax, ay, cx, cy, dx, dy),
    pointSegment(bx, by, cx, cy, dx, dy),
    pointSegment(cx, cy, ax, ay, bx, by),
    pointSegment(dx, dy, ax, ay, bx, by),
  );
}

function boxOf(s) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < s.length; i += 2) {
    x0 = Math.min(x0, s[i]); x1 = Math.max(x1, s[i]); y0 = Math.min(y0, s[i + 1]); y1 = Math.max(y1, s[i + 1]);
  }
  return { x0, x1, y0, y1 };
}

/** The least centre-line distance between two strokes; Infinity once their boxes are `limit` or more apart. */
export function strokeGap(a, b, limit = Infinity) {
  const p = boxOf(a), q = boxOf(b);
  const dx = Math.max(0, p.x0 - q.x1, q.x0 - p.x1), dy = Math.max(0, p.y0 - q.y1, q.y0 - p.y1);
  if (Math.hypot(dx, dy) >= limit) return Infinity;
  let best = Infinity;
  for (let i = 2; i < a.length; i += 2) for (let j = 2; j < b.length; j += 2) {
    const d = segmentDistance(a[i - 2], a[i - 1], a[i], a[i + 1], b[j - 2], b[j - 1], b[j], b[j + 1]);
    if (d < best) best = d;
  }
  return best;
}

function pointToStroke(px, py, s) {
  let best = Infinity;
  for (let i = 2; i < s.length; i += 2) best = Math.min(best, pointSegment(px, py, s[i - 2], s[i - 1], s[i], s[i + 1]));
  return best;
}

/** Points along a stroke no more than `step` apart. */
function along(s, step) {
  const out = [[s[0], s[1]]];
  for (let i = 2; i < s.length; i += 2) {
    const n = Math.max(1, Math.ceil(Math.hypot(s[i] - s[i - 2], s[i + 1] - s[i - 1]) / step));
    for (let k = 1; k <= n; ++k) out.push([s[i - 2] + (s[i] - s[i - 2]) * k / n, s[i - 1] + (s[i + 1] - s[i - 1]) * k / n]);
  }
  return out;
}

/** Whether `a`, further than `zone` from the joint stroke `b`, keeps `need` from `c`. */
function apartAwayFrom(a, c, b, need, zone) {
  // Sampled by the zone, not the need, so the check and the drawing look at the same points.
  for (const [x, y] of along(a, zone / 8)) {
    if (pointToStroke(x, y, b) <= zone) continue;
    if (pointToStroke(x, y, c) < need) return false;
  }
  return true;
}

/**
 * Whether near strokes `a` and `c` are near only at a joint on some third
 * stroke that both meet: within `zone` of it. The zone is two pen widths for the
 * check and for the drawing alike, so the two agree.
 */
function jointOnly(a, c, others, need, zone) {
  for (const b of others) {
    if (b === a || b === c) continue;
    if (strokeGap(a, b, 2 * TOUCH) > TOUCH || strokeGap(c, b, 2 * TOUCH) > TOUCH) continue;
    if (apartAwayFrom(a, c, b, need, zone) && apartAwayFrom(c, a, b, need, zone)) return true;
  }
  return false;
}

/** Whether `a` and `c`, two strokes of `all`, blot at a pen that needs `need` between centre lines. */
function blotting(a, c, all, need) {
  const d = strokeGap(a, c, need);
  return d > TOUCH && d < need && !jointOnly(a, c, all, need, need);
}

/** Nearest approach of each pair of different strokes, as [i, j, distance], found with a grid of `within`. */
function nearPairs(strokes, within) {
  const segs = [];
  strokes.forEach((s, k) => {
    for (let i = 2; i < s.length; i += 2) segs.push([k, s[i - 2], s[i - 1], s[i], s[i + 1]]);
  });
  const pairs = new Map();
  const note = (p, q) => {
    if (p[0] === q[0]) return;
    const d = segmentDistance(p[1], p[2], p[3], p[4], q[1], q[2], q[3], q[4]);
    const key = p[0] < q[0] ? p[0] * strokes.length + q[0] : q[0] * strokes.length + p[0];
    const was = pairs.get(key);
    if (was === undefined || d < was) pairs.set(key, d);
  };
  if (!Number.isFinite(within)) {
    for (let i = 0; i < segs.length; ++i) for (let j = i + 1; j < segs.length; ++j) note(segs[i], segs[j]);
  } else {
    // Cells `within` wide: segments further apart than that are never compared.
    const cell = Math.max(within, 1e-3);
    const grid = new Map();
    segs.forEach((s, i) => {
      const x0 = Math.floor(Math.min(s[1], s[3]) / cell), x1 = Math.floor(Math.max(s[1], s[3]) / cell);
      const y0 = Math.floor(Math.min(s[2], s[4]) / cell), y1 = Math.floor(Math.max(s[2], s[4]) / cell);
      for (let x = x0; x <= x1; ++x) for (let y = y0; y <= y1; ++y) {
        const key = `${x},${y}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(i);
      }
    });
    const done = new Set();
    for (const [key, list] of grid) {
      const [cx, cy] = key.split(',').map(Number);
      for (let dx = -1; dx <= 1; ++dx) for (let dy = -1; dy <= 1; ++dy) {
        const other = grid.get(`${cx + dx},${cy + dy}`);
        if (!other) continue;
        for (const i of list) for (const j of other) {
          if (i >= j) continue;
          const id = i * segs.length + j;
          if (done.has(id)) continue;
          done.add(id);
          note(segs[i], segs[j]);
        }
      }
    }
  }
  return [...pairs].map(([key, d]) => [Math.floor(key / strokes.length), key % strokes.length, d]);
}

/**
 * The least centre-line distance between two strokes that neither touch nor
 * cross; Infinity if there is no such pair. With `within`, distances of
 * `within` or more may be reported as Infinity: the answer is exact only below
 * it, which is all a blot check needs, and it is much faster. This is the raw
 * measure: it does not excuse joints (see blots).
 *
 * @param {number[][]} strokes - flat [x, y, ...] polylines
 * @param {number} [within]
 */
export function closestApart(strokes, within = Infinity) {
  let best = Infinity;
  for (const [, , d] of nearPairs(strokes, within)) if (d > TOUCH && d < best) best = d;
  return best;
}

/**
 * The pairs of strokes that blot with a pen `pen` wide: nearer than `pen`,
 * centre line to centre line, and not merely meeting at a joint.
 *
 * @returns {Array<[number, number, number]>} [i, j, distance]
 */
export function blots(strokes, pen) {
  return nearPairs(strokes, pen).filter(([i, j, d]) => d > TOUCH && d < pen && !jointOnly(strokes[i], strokes[j], strokes, pen, 2 * pen));
}

/**
 * Whether `group` can be added to `existing` without a blot: every stroke of it
 * touches each other stroke (a sail on its mast), meets it only at a joint on
 * a third, or stays two pen widths from it, centre to centre, which leaves a
 * pen width of paper between the inks.
 */
export function clearOf(group, existing, pen) {
  const need = 2 * pen;
  const all = existing.concat(group);
  const placed = existing.slice();
  for (const s of group) {
    for (const o of placed) if (blotting(s, o, all, need)) return false;
    placed.push(s);
  }
  return true;
}

/**
 * A drawing that only takes strokes which leave the pen room (clearOf): its
 * `add` puts a group of strokes in together, or none of them, and says which.
 */
export function drawer(pen) {
  const strokes = [];
  return {
    strokes,
    add(...group) {
      const parts = group.filter((s) => s && s.length >= 4 && s.every(Number.isFinite));
      if (!parts.length || !clearOf(parts, strokes, pen)) return false;
      strokes.push(...parts);
      return true;
    },
  };
}
