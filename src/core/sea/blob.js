/**
 * The blot check for a motif: how near two of its strokes come where they do
 * not meet. Two strokes closer than the pen's width, centre line to centre
 * line, overlap on paper and plot as one smudge. Strokes that touch or cross
 * are joined on purpose (a mast on a deck) and are left out.
 */

const TOUCH = 1e-6;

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

function pointSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const len = vx * vx + vy * vy;
  const t = len > 0 ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / len)) : 0;
  return Math.hypot(px - ax - t * vx, py - ay - t * vy);
}

/**
 * The least centre-line distance between two strokes that neither touch nor
 * cross; Infinity if there is no such pair. With `within`, distances of
 * `within` or more may be reported as Infinity: the answer is exact only below
 * it, which is all a blot check needs, and it is much faster.
 *
 * @param {number[][]} strokes - flat [x, y, ...] polylines
 * @param {number} [within]
 */
export function closestApart(strokes, within = Infinity) {
  const segs = [];
  strokes.forEach((s, k) => {
    for (let i = 2; i < s.length; i += 2) segs.push([k, s[i - 2], s[i - 1], s[i], s[i + 1]]);
  });
  // Nearest approach of each pair of strokes, keyed "a,b".
  const pairs = new Map();
  const note = (p, q) => {
    if (p[0] === q[0]) return;
    const d = segmentDistance(p[1], p[2], p[3], p[4], q[1], q[2], q[3], q[4]);
    const key = p[0] < q[0] ? `${p[0]},${q[0]}` : `${q[0]},${p[0]}`;
    const was = pairs.get(key);
    if (was === undefined || d < was) pairs.set(key, d);
  };

  if (!Number.isFinite(within)) {
    for (let i = 0; i < segs.length; ++i) for (let j = i + 1; j < segs.length; ++j) note(segs[i], segs[j]);
  } else {
    // A grid of cells `within` wide: segments further apart than that are never compared.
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

  let best = Infinity;
  for (const d of pairs.values()) if (d > TOUCH && d < best) best = d;
  return best;
}
