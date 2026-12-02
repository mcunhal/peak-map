/**
 * Plot-path optimization.
 *
 * Everything here works on polylines already in millimetres, so every tolerance is
 * a physical distance rather than a pixel count.
 *
 * The pipeline follows the order vpype documents, with deduplication inserted
 * first, since coincident geometry is cheapest to remove before anything tries to
 * chain or reorder it:
 *
 *     deduplicate -> merge -> sort -> reloop -> simplify
 *
 * What each pass is for:
 *   deduplicate  drops segments drawn twice. The big win for contours and
 *                hatching, where coincident geometry is everywhere.
 *   merge        joins polylines whose ends meet, removing a pen lift.
 *   sort         reorders the draw so the pen travels less between strokes.
 *   reloop       moves the seam of a closed loop so seams do not line up.
 *   simplify     drops points that say nothing, below plotter resolution.
 */

const DEFAULTS = {
  dedupTolerance: 0.05,
  mergeTolerance: 0.1,
  simplifyTolerance: 0.05,
  reloop: true,
  sort: true,
  passes: 1,
  allowReverse: true,
  origin: [0, 0],
  // Short strokes: off unless asked for. See `handleShortStrokes`.
  minStrokeLength: 0,
  shortStrokeAction: 'join',
  shortJoinDistance: null,
  // Closed loops smaller than this are dropped; 0 = off. See `dropSmallLoops`.
  minLoopDiameter: 0,
  // Extra passes are drawn this far apart, side by side; 0 retraces the same path.
  passOffset: 0,
};

/** What can be done with a stroke shorter than the minimum. */
export const SHORT_STROKE_ACTIONS = ['keep', 'join', 'join-or-drop', 'drop', 'extend'];

/* ------------------------------------------------------------------ helpers */

function pointCount(line) {
  return line.length / 2;
}

export function polylineLength(line) {
  let total = 0;
  for (let i = 2; i < line.length; i += 2) {
    total += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
  }
  return total;
}

function startOf(line) {
  return [line[0], line[1]];
}

function endOf(line) {
  return [line[line.length - 2], line[line.length - 1]];
}

function reversed(line) {
  const out = new Array(line.length);
  const n = pointCount(line);
  for (let i = 0; i < n; ++i) {
    out[2 * i] = line[2 * (n - 1 - i)];
    out[2 * i + 1] = line[2 * (n - 1 - i) + 1];
  }
  return out;
}

export function isClosed(line, tolerance) {
  if (pointCount(line) < 3) return false;
  const [sx, sy] = startOf(line);
  const [ex, ey] = endOf(line);
  return Math.hypot(ex - sx, ey - sy) <= tolerance;
}

/**
 * A uniform spatial hash over points. Nearest-neighbour sorting is otherwise
 * quadratic, which matters as soon as an algorithm emits thousands of strokes.
 *
 * Entries are owned by the polyline they came from and are retired together once
 * that polyline is consumed, so the search never walks over geometry that has
 * already been used. The ring search is bounded by the extent of the grid, and
 * stops immediately once nothing live is left: without both of those a fully
 * consumed index sends the search off across millions of empty cells.
 */
function createPointIndex(cellSize) {
  const cells = new Map();
  const byOwner = new Map();
  let live = 0;
  let minCx = Infinity, maxCx = -Infinity, minCy = Infinity, maxCy = -Infinity;

  const key = (cx, cy) => cx + ',' + cy;

  return {
    get live() {
      return live;
    },

    add(x, y, owner, payload) {
      const cx = Math.floor(x / cellSize);
      const cy = Math.floor(y / cellSize);
      if (cx < minCx) minCx = cx;
      if (cx > maxCx) maxCx = cx;
      if (cy < minCy) minCy = cy;
      if (cy > maxCy) maxCy = cy;

      const entry = { x, y, owner, payload, dead: false };
      let bucket = cells.get(key(cx, cy));
      if (!bucket) cells.set(key(cx, cy), (bucket = []));
      bucket.push(entry);

      let owned = byOwner.get(owner);
      if (!owned) byOwner.set(owner, (owned = []));
      owned.push(entry);
      live += 1;
    },

    /** Retire every entry belonging to a polyline once it has been consumed. */
    retire(owner) {
      const owned = byOwner.get(owner);
      if (!owned) return;
      for (const entry of owned) {
        if (!entry.dead) {
          entry.dead = true;
          live -= 1;
        }
      }
    },

    /**
     * Nearest live entry, or null when the index is exhausted.
     *
     * `maxDistance` bounds the search. Without it, a lookup that has nothing
     * nearby keeps widening until it finds the nearest live entry anywhere on
     * the grid, however far away, only for the caller to reject it for being out
     * of tolerance. That is quadratic in the grid, and it is worst exactly when
     * the geometry is sparse: chaining a contour of 493 segments took five
     * seconds while one of 11920 segments took under one.
     */
    nearest(x, y, maxDistance = Infinity) {
      if (live === 0) return null;

      const cx = Math.floor(x / cellSize);
      const cy = Math.floor(y / cellSize);
      // Far enough to reach every occupied cell from here; beyond it there is
      // nothing left to find.
      let maxRing =
        Math.max(Math.abs(cx - minCx), Math.abs(cx - maxCx)) +
        Math.max(Math.abs(cy - minCy), Math.abs(cy - maxCy)) +
        1;
      if (Number.isFinite(maxDistance)) {
        maxRing = Math.min(maxRing, Math.ceil(maxDistance / cellSize) + 1);
      }

      let best = null;
      let bestDistance = Infinity;

      for (let ring = 0; ring <= maxRing; ++ring) {
        // Once a hit is nearer than the ring's guaranteed minimum distance,
        // nothing further out can beat it.
        if (best && (ring - 1) * cellSize > bestDistance) break;

        for (let dx = -ring; dx <= ring; ++dx) {
          for (let dy = -ring; dy <= ring; ++dy) {
            // Only the shell of the ring is new.
            if (ring > 0 && Math.abs(dx) !== ring && Math.abs(dy) !== ring) continue;
            const bucket = cells.get(key(cx + dx, cy + dy));
            if (!bucket) continue;
            for (const entry of bucket) {
              if (entry.dead) continue;
              const d = Math.hypot(entry.x - x, entry.y - y);
              if (d < bestDistance) {
                bestDistance = d;
                best = entry;
              }
            }
          }
        }
      }

      return best;
    },
  };
}

/* ------------------------------------------------------------------- passes */

/** Ramer-Douglas-Peucker. */
export function simplifyPolyline(line, tolerance) {
  const n = pointCount(line);
  if (n < 3 || !(tolerance > 0)) return line;

  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;

  const stack = [[0, n - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    if (last <= first + 1) continue;

    const x1 = line[2 * first];
    const y1 = line[2 * first + 1];
    const x2 = line[2 * last];
    const y2 = line[2 * last + 1];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lengthSq = dx * dx + dy * dy;

    let worst = -1;
    let worstDistance = tolerance;

    for (let i = first + 1; i < last; ++i) {
      const px = line[2 * i];
      const py = line[2 * i + 1];

      let distance;
      if (lengthSq === 0) {
        distance = Math.hypot(px - x1, py - y1);
      } else {
        let t = ((px - x1) * dx + (py - y1) * dy) / lengthSq;
        t = Math.max(0, Math.min(1, t));
        distance = Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
      }

      if (distance > worstDistance) {
        worstDistance = distance;
        worst = i;
      }
    }

    if (worst !== -1) {
      keep[worst] = 1;
      stack.push([first, worst], [worst, last]);
    }
  }

  const out = [];
  for (let i = 0; i < n; ++i) {
    if (keep[i]) out.push(line[2 * i], line[2 * i + 1]);
  }
  return out;
}

/**
 * Drop segments that are drawn more than once.
 *
 * Segments are quantised to the tolerance and keyed without regard to direction,
 * so a stroke retraced either way is recognised. Survivors come back as individual
 * segments; `mergePolylines` chains them into strokes again.
 */
export function deduplicateSegments(polylines, tolerance) {
  if (!(tolerance > 0)) return polylines.slice();

  const seen = new Set();
  const out = [];

  for (const line of polylines) {
    // Kept segments are accumulated into runs rather than emitted one by one.
    // Breaking a long stroke into thousands of two-point pieces and asking the
    // merge pass to sew them back together again costs far more than the
    // duplicates it removes: on a dense field that was tens of seconds of work
    // to arrive back where it started.
    let run = [];
    const flush = () => {
      if (run.length >= 4) out.push(run);
      run = [];
    };

    for (let i = 2; i < line.length; i += 2) {
      const ax = line[i - 2];
      const ay = line[i - 1];
      const bx = line[i];
      const by = line[i + 1];

      const qax = Math.round(ax / tolerance);
      const qay = Math.round(ay / tolerance);
      const qbx = Math.round(bx / tolerance);
      const qby = Math.round(by / tolerance);

      // A segment shorter than the tolerance carries no information, but it does
      // not interrupt the stroke either.
      if (qax === qbx && qay === qby) continue;

      const forward = qax + ',' + qay + ',' + qbx + ',' + qby;
      const backward = qbx + ',' + qby + ',' + qax + ',' + qay;
      if (seen.has(forward) || seen.has(backward)) {
        flush();
        continue;
      }

      seen.add(forward);
      if (run.length === 0) run.push(ax, ay);
      run.push(bx, by);
    }

    flush();
  }

  return out;
}

/** Chain polylines whose ends meet within tolerance, reversing where it helps. */
export function mergePolylines(polylines, tolerance, { allowReverse = true } = {}) {
  if (!(tolerance > 0) || polylines.length === 0) return polylines.slice();

  const remaining = polylines.filter((l) => pointCount(l) >= 2);
  const used = new Uint8Array(remaining.length);
  const index = createPointIndex(Math.max(tolerance * 4, 1));

  remaining.forEach((line, i) => {
    const [sx, sy] = startOf(line);
    const [ex, ey] = endOf(line);
    index.add(sx, sy, i, { i, atStart: true });
    if (allowReverse) index.add(ex, ey, i, { i, atStart: false });
  });

  const out = [];

  for (let i = 0; i < remaining.length; ++i) {
    if (used[i]) continue;
    used[i] = 1;
    index.retire(i);
    let current = remaining[i].slice();

    // Extend forward for as long as something meets the end of the chain.
    for (;;) {
      const [ex, ey] = endOf(current);
      const hit = index.nearest(ex, ey, tolerance);
      if (!hit) break;
      if (Math.hypot(hit.x - ex, hit.y - ey) > tolerance) break;

      const next = hit.payload.atStart
        ? remaining[hit.payload.i]
        : reversed(remaining[hit.payload.i]);
      used[hit.payload.i] = 1;
      index.retire(hit.payload.i);
      // Drop the duplicated joint point.
      current = current.concat(next.slice(2));
    }

    // And backwards. Without this a chain seeded from its middle strands
    // everything before that point as separate strokes, which is exactly what
    // contour segments do: they arrive in scan order, not in ring order.
    for (;;) {
      const [sx, sy] = startOf(current);
      const hit = index.nearest(sx, sy, tolerance);
      if (!hit) break;
      if (Math.hypot(hit.x - sx, hit.y - sy) > tolerance) break;

      // The joined stroke must end where the chain starts.
      const previous = hit.payload.atStart
        ? reversed(remaining[hit.payload.i])
        : remaining[hit.payload.i];
      used[hit.payload.i] = 1;
      index.retire(hit.payload.i);
      current = previous.concat(current.slice(2));
    }

    out.push(current);
  }

  return out;
}

/**
 * Greedy nearest-neighbour ordering, reversing strokes when that puts their far
 * end closer. Not optimal, but it removes most of the pen-up travel a naive
 * emission order leaves behind.
 */
export function sortPolylines(polylines, { origin = [0, 0], allowReverse = true } = {}) {
  // Not an early return at length 1: a lone stroke may still start at its far end.
  if (polylines.length === 0) return [];

  const used = new Uint8Array(polylines.length);
  const index = createPointIndex(
    Math.max(1, estimateSpan(polylines) / Math.sqrt(polylines.length + 1))
  );

  polylines.forEach((line, i) => {
    const [sx, sy] = startOf(line);
    index.add(sx, sy, i, { i, atStart: true });
    if (allowReverse) {
      const [ex, ey] = endOf(line);
      index.add(ex, ey, i, { i, atStart: false });
    }
  });

  const out = [];
  let [px, py] = origin;

  for (let n = 0; n < polylines.length; ++n) {
    const hit = index.nearest(px, py);
    if (!hit) {
      // Index exhausted; append whatever is left in original order.
      for (let i = 0; i < polylines.length; ++i) if (!used[i]) { used[i] = 1; out.push(polylines[i]); }
      break;
    }

    used[hit.payload.i] = 1;
    index.retire(hit.payload.i);
    const line = hit.payload.atStart
      ? polylines[hit.payload.i]
      : reversed(polylines[hit.payload.i]);
    out.push(line);
    [px, py] = endOf(line);
  }

  return out;
}

function estimateSpan(polylines) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const line of polylines) {
    for (let i = 0; i < line.length; i += 2) {
      if (line[i] < minX) minX = line[i];
      if (line[i] > maxX) maxX = line[i];
      if (line[i + 1] < minY) minY = line[i + 1];
      if (line[i + 1] > maxY) maxY = line[i + 1];
    }
  }
  return Math.max(maxX - minX, maxY - minY) || 1;
}

/**
 * Rotate the start of each closed loop so seams do not all line up.
 *
 * The offset is derived from the loop itself rather than a random number, so the
 * same input always produces the same plot.
 */
export function reloopPolylines(polylines, tolerance) {
  return polylines.map((line) => {
    if (!isClosed(line, tolerance)) return line;

    const n = pointCount(line);
    // Drop the repeated closing point while rotating.
    const cycle = n - 1;
    if (cycle < 3) return line;

    // Hash the whole loop, not just its first point: a square starting at the
    // origin hashes to zero and would never move.
    let hash = cycle * 2654435761;
    for (let i = 0; i < line.length; ++i) {
      hash = (hash ^ Math.round(line[i] * 1000)) * 16777619;
      hash = hash >>> 0;
    }
    // Always move the seam; an offset of zero would leave it where it was.
    const offset = 1 + (hash % (cycle - 1));

    const out = [];
    for (let i = 0; i <= cycle; ++i) {
      const j = (offset + i) % cycle;
      out.push(line[2 * j], line[2 * j + 1]);
    }
    return out;
  });
}

/**
 * Draw each stroke several times, to lay down more ink with one pen.
 *
 * This is how a plotter makes a line darker. A pen has one width, so tone
 * otherwise has to come from density: more strokes, or longer ones with smaller
 * gaps, which is what the hachure and hatching algorithms do. Where the geometry
 * is fixed and only its weight should change, repeating the stroke is the only
 * lever left that does not require swapping pens mid-plot.
 *
 * The stroke is retraced rather than redrawn: out, back, out again, as one path.
 * That lays down the same ink for a single pen lift instead of one per pass.
 *
 * It must run after deduplication, which would otherwise recognise the return
 * journey as the same segment drawn backwards and remove it.
 */
export function multipassPolylines(polylines, passes, { offset = 0 } = {}) {
  const count = Math.round(passes);
  if (!(count > 1)) return polylines;

  // Side by side rather than on top of each other: copies of the stroke shifted
  // across it by `offset`, centred on the line, as one serpentine path. Lines this
  // close run together into one wide line, which is how a single pen makes a
  // heavier line on paper where retracing the same path adds no ink.
  if (offset > 0) {
    return polylines.map((line) => {
      let out = null;
      for (let i = 0; i < count; ++i) {
        let copy = offsetPolyline(line, (i - (count - 1) / 2) * offset);
        if (i % 2 === 1) copy = reversed(copy);
        out = out ? out.concat(copy) : copy;
      }
      return out;
    });
  }

  return polylines.map((line) => {
    const back = reversed(line);
    // Drop the shared joint each time round, so the pen does not pause on it.
    let out = line;
    for (let pass = 1; pass < count; ++pass) {
      out = out.concat((pass % 2 === 1 ? back : line).slice(2));
    }
    return out;
  });
}

/**
 * A polyline moved sideways by `distance` millimetres, to its left going forward
 * (negative: right). Each point moves along the mitre of its two segments, so the
 * line keeps its width round a bend; the mitre is clamped at twice the distance
 * so a hairpin does not throw a spike.
 */
export function offsetPolyline(line, distance) {
  const n = line.length / 2;
  if (n < 2 || !distance) return line.slice();

  const nx = new Array(n - 1);
  const ny = new Array(n - 1);
  for (let i = 0; i < n - 1; ++i) {
    const dx = line[i * 2 + 2] - line[i * 2];
    const dy = line[i * 2 + 3] - line[i * 2 + 1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) {
      // A zero-length segment has no direction: take the neighbour's.
      nx[i] = i > 0 ? nx[i - 1] : 0;
      ny[i] = i > 0 ? ny[i - 1] : 0;
    } else {
      nx[i] = -dy / len;
      ny[i] = dx / len;
    }
  }

  const out = new Array(line.length);
  for (let i = 0; i < n; ++i) {
    let ux, uy, scale = 1;
    if (i === 0) {
      ux = nx[0]; uy = ny[0];
    } else if (i === n - 1) {
      ux = nx[n - 2]; uy = ny[n - 2];
    } else {
      const sx = nx[i - 1] + nx[i];
      const sy = ny[i - 1] + ny[i];
      const m = Math.hypot(sx, sy);
      if (m < 1e-6) {
        ux = nx[i - 1]; uy = ny[i - 1];
      } else {
        ux = sx / m; uy = sy / m;
        scale = Math.min(2, 1 / Math.max(0.5, ux * nx[i - 1] + uy * ny[i - 1]));
      }
    }
    out[i * 2] = line[i * 2] + ux * scale * distance;
    out[i * 2 + 1] = line[i * 2 + 1] + uy * scale * distance;
  }
  return out;
}

/**
 * What to do with strokes too short to plot cleanly.
 *
 * A pen pools a little ink every time it lowers and lifts, so on a Cricut a
 * stroke under about a millimetre prints as a blot rather than a line, and
 * costs a full pen cycle for almost no ink. Whether that matters is a choice:
 * a stipple wants exactly that, a contour does not. So it is an option, with
 * the length and the remedy both the user's.
 *
 *   keep          leave them
 *   join          bridge each to the nearest stroke end within `joinDistance`,
 *                 so a run broken into dashes becomes one stroke again; a
 *                 stroke with nothing near enough is left as it is
 *   join-or-drop  join, then drop whatever is still short
 *   drop          remove them
 *   extend        lengthen each along its own direction to the minimum, so it
 *                 prints as a mark rather than a blot
 *
 * Joining draws a bridge where there was a gap, at most `joinDistance` long.
 * Across the sub-millimetre gaps that thresholds and occlusion leave, that is
 * invisible; it is why the distance defaults to the minimum length itself.
 *
 * @param {Array} polylines - in millimetres
 * @param {object} options
 * @param {number} options.minLength
 * @param {string} [options.action]
 * @param {number} [options.joinDistance]
 */
export function handleShortStrokes(polylines, { minLength, action = 'join', joinDistance = null } = {}) {
  if (!(minLength > 0) || action === 'keep' || polylines.length === 0) return polylines;

  const isShort = (line) => polylineLength(line) < minLength;

  if (action === 'drop') return polylines.filter((line) => !isShort(line));
  if (action === 'extend') {
    return polylines.map((line) => (isShort(line) ? extendTo(line, minLength) : line));
  }

  const reach = joinDistance > 0 ? joinDistance : minLength;
  const joined = joinShort(polylines, minLength, reach);
  return action === 'join-or-drop' ? joined.filter((line) => !isShort(line)) : joined;
}

/** Lengthen a short stroke at both ends, along the direction it already runs. */
function extendTo(line, minLength) {
  const n = line.length;
  if (n < 4) return line;
  const extra = (minLength - polylineLength(line)) / 2;
  let sx = line[0] - line[2];
  let sy = line[1] - line[3];
  let ex = line[n - 2] - line[n - 4];
  let ey = line[n - 1] - line[n - 3];
  let s = Math.hypot(sx, sy);
  let e = Math.hypot(ex, ey);
  // A stroke with no length has no direction; give it a level one.
  if (!(s > 1e-9) || !(e > 1e-9)) {
    sx = -1; sy = 0; ex = 1; ey = 0; s = 1; e = 1;
  }
  const out = line.slice();
  out[0] += (sx / s) * extra;
  out[1] += (sy / s) * extra;
  out[n - 2] += (ex / e) * extra;
  out[n - 1] += (ey / e) * extra;
  return out;
}

/**
 * Join short strokes onto their nearest neighbour, shortest first, until
 * nothing short has a neighbour in reach. A joined stroke that is still short
 * goes back in the queue, so a run of dashes chains up into one line.
 */
function joinShort(polylines, minLength, reach) {
  const lines = polylines.slice();
  const alive = [];
  const cell = Math.max(reach, 0.25);
  const cells = new Map();
  const key = (cx, cy) => cy * 1048576 + cx;

  const addEnds = (id) => {
    const line = lines[id];
    const n = line.length;
    const ends = [
      [line[0], line[1], true],
      [line[n - 2], line[n - 1], false],
    ];
    for (const [x, y, atStart] of ends) {
      const k = key(Math.floor(x / cell), Math.floor(y / cell));
      let bucket = cells.get(k);
      if (!bucket) cells.set(k, (bucket = []));
      bucket.push({ id, x, y, atStart });
    }
  };

  /** Nearest live end of another stroke within reach of (x, y). */
  const nearestEnd = (x, y, exclude) => {
    const cx = Math.floor(x / cell);
    const cy = Math.floor(y / cell);
    let best = null;
    let bestDistance = reach;
    for (let gy = cy - 1; gy <= cy + 1; ++gy) {
      for (let gx = cx - 1; gx <= cx + 1; ++gx) {
        const bucket = cells.get(key(gx, gy));
        if (!bucket) continue;
        for (const end of bucket) {
          if (end.id === exclude || !alive[end.id]) continue;
          const d = Math.hypot(end.x - x, end.y - y);
          if (d <= bestDistance) {
            bestDistance = d;
            best = end;
          }
        }
      }
    }
    return best ? { end: best, distance: bestDistance } : null;
  };

  lines.forEach((_, id) => {
    alive[id] = true;
    addEnds(id);
  });

  const lengths = lines.map(polylineLength);
  const queue = [];
  lines.forEach((_, id) => {
    if (lengths[id] < minLength) queue.push(id);
  });
  queue.sort((a, b) => lengths[a] - lengths[b]);

  while (queue.length) {
    const id = queue.shift();
    if (!alive[id]) continue;
    const line = lines[id];
    const n = line.length;
    const fromStart = nearestEnd(line[0], line[1], id);
    const fromEnd = nearestEnd(line[n - 2], line[n - 1], id);

    let pick = fromEnd;
    let joinAtStart = false;
    if (fromStart && (!fromEnd || fromStart.distance < fromEnd.distance)) {
      pick = fromStart;
      joinAtStart = true;
    }
    if (!pick) continue;

    // Orient both so the joining ends meet in the middle.
    const head = joinAtStart ? reversed(line) : line;
    const other = lines[pick.end.id];
    const tail = pick.end.atStart ? other : reversed(other);
    const merged = head.concat(tail);

    alive[id] = false;
    alive[pick.end.id] = false;
    const next = lines.length;
    lines.push(merged);
    lengths.push(polylineLength(merged));
    alive[next] = true;
    addEnds(next);
    if (lengths[next] < minLength) {
      // Back in the queue, in order, so the shortest are still tried first.
      let at = queue.findIndex((q) => lengths[q] > lengths[next]);
      if (at < 0) at = queue.length;
      queue.splice(at, 0, next);
    }
  }

  return lines.filter((_, id) => alive[id]);
}

/* ---------------------------------------------------------------- pipeline */

/** Run the full pipeline over one layer's polylines. */
export function optimizePolylines(polylines, options = {}) {
  const o = { ...DEFAULTS, ...options };
  let lines = polylines.filter((l) => pointCount(l) >= 2);

  if (o.dedupTolerance > 0) lines = deduplicateSegments(lines, o.dedupTolerance);
  if (o.mergeTolerance > 0) {
    lines = mergePolylines(lines, o.mergeTolerance, { allowReverse: o.allowReverse });
  }
  if (o.minLoopDiameter > 0 && !o.keepShortStrokes) lines = dropSmallLoops(lines, o.minLoopDiameter);
  // After merging, so a stroke that merely touches another is not counted as
  // short; before sorting, so what it joins is sorted as one stroke.
  if (o.minStrokeLength > 0 && !o.keepShortStrokes) {
    lines = handleShortStrokes(lines, {
      minLength: o.minStrokeLength,
      action: o.shortStrokeAction,
      joinDistance: o.shortJoinDistance,
    });
  }
  if (o.sort) lines = sortPolylines(lines, { origin: o.origin, allowReverse: o.allowReverse });
  if (o.reloop) lines = reloopPolylines(lines, o.mergeTolerance || 0.1);
  if (o.simplifyTolerance > 0) {
    lines = lines.map((l) => simplifyPolyline(l, o.simplifyTolerance));
  }
  // Last, so deduplication does not undo it.
  if (o.passes > 1) lines = multipassPolylines(lines, o.passes, { offset: o.passOffset });

  return lines.filter((l) => pointCount(l) >= 2);
}

/**
 * Apply the short-stroke setting, and nothing else of the optimiser.
 *
 * Joining or dropping short strokes decides what is drawn, so the preview has to
 * show it: a hidden-line view of rugged ground leaves hundreds of dashes under a
 * millimetre, which the setting joins up. Sorting, simplifying and the rest only
 * change the order and the point count, and wait for the export. Merging touching
 * strokes comes first, as in `optimizePolylines`, so a stroke that merely touches
 * another is not counted as short. Does nothing unless a minimum length is set.
 */
export function settleShortStrokes(layers, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const shorts = o.minStrokeLength > 0 && o.shortStrokeAction !== 'keep';
  const loops = o.minLoopDiameter > 0;
  if (!shorts && !loops) return layers;
  return layers.map((layer) => {
    // A layer of dots is short on purpose.
    if (layer.dots) return layer;
    let lines = layer.polylines.filter((l) => pointCount(l) >= 2);
    if (o.mergeTolerance > 0) lines = mergePolylines(lines, o.mergeTolerance, { allowReverse: o.allowReverse });
    // After merging, which is what closes the rings a contour is cut into.
    if (loops) lines = dropSmallLoops(lines, o.minLoopDiameter);
    if (shorts) {
      lines = handleShortStrokes(lines, {
        minLength: o.minStrokeLength,
        action: o.shortStrokeAction,
        joinDistance: o.shortJoinDistance,
      });
    }
    return { ...layer, polylines: lines };
  });
}

/**
 * Drop closed loops smaller than `minDiameter` millimetres across.
 *
 * A pen set down and taken round a loop this small fills it with ink, which is
 * what the test sheet's circles show: below some diameter they plot as a blot.
 * Summit rings of contours and the smallest streamline curls are exactly this.
 * A loop is a line that ends where it began (within a tenth of a millimetre);
 * its size is its bounding box's longer side. Open lines are not touched.
 */
export function dropSmallLoops(polylines, minDiameter, closeTolerance = 0.1) {
  if (!(minDiameter > 0)) return polylines;
  return polylines.filter((line) => {
    if (!isClosed(line, closeTolerance)) return true;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i + 1 < line.length; i += 2) {
      if (line[i] < minX) minX = line[i];
      if (line[i] > maxX) maxX = line[i];
      if (line[i + 1] < minY) minY = line[i + 1];
      if (line[i + 1] > maxY) maxY = line[i + 1];
    }
    return Math.max(maxX - minX, maxY - minY) >= minDiameter;
  });
}

/** Optimize every layer, leaving pen assignments untouched. */
export function optimizeLayers(layers, options = {}) {
  return layers.map((layer) => ({
    ...layer,
    // A layer may ask for extra passes of its own, which is how an algorithm
    // varies weight without varying the pen.
    polylines: optimizePolylines(layer.polylines, {
      ...options,
      passes: layer.passes ?? options.passes ?? 1,
      // A layer of dots is short on purpose.
      keepShortStrokes: Boolean(layer.dots),
    }),
  }));
}

/* ----------------------------------------------------------------- metrics */

/**
 * What the plot will cost. Distances in millimetres, time in seconds.
 *
 * @param {Array} layers
 * @param {object} [machine]
 * @param {number} [machine.drawSpeed]   - mm/s with the pen down
 * @param {number} [machine.travelSpeed] - mm/s with the pen up
 * @param {number} [machine.penLiftTime] - seconds per lift-and-drop
 * @param {Array}  [machine.origin]
 */
export function measurePlot(layers, machine = {}) {
  const {
    drawSpeed = 60,
    travelSpeed = 150,
    penLiftTime = 0.2,
    origin = [0, 0],
    // Strokes under this are counted, so the panel can say how many there are.
    minStrokeLength = 1,
  } = machine;

  let penDown = 0;
  let penUp = 0;
  let lifts = 0;
  let points = 0;
  let shortStrokes = 0;
  let dots = 0;
  let [px, py] = origin;

  for (const layer of layers) {
    for (const line of layer.polylines) {
      if (pointCount(line) < 2) continue;
      penUp += Math.hypot(line[0] - px, line[1] - py);
      lifts += 1;
      const length = polylineLength(line);
      penDown += length;
      if (layer.dots) dots += 1;
      else if (length < minStrokeLength) shortStrokes += 1;
      points += pointCount(line);
      [px, py] = endOf(line);
    }
  }

  const seconds = penDown / drawSpeed + penUp / travelSpeed + lifts * penLiftTime;

  return {
    penDownMm: penDown,
    penUpMm: penUp,
    penLifts: lifts,
    points,
    paths: layers.reduce((n, l) => n + l.polylines.length, 0),
    // Strokes under the minimum length, not counting deliberate dots.
    shortStrokes,
    minStrokeLength,
    dots,
    seconds,
  };
}

/** Human-readable comparison of two measurements. */
export function compareMetrics(before, after) {
  const change = (a, b) => (a === 0 ? 0 : ((b - a) / a) * 100);
  return {
    before,
    after,
    penDownChangePercent: change(before.penDownMm, after.penDownMm),
    penUpChangePercent: change(before.penUpMm, after.penUpMm),
    penLiftChangePercent: change(before.penLifts, after.penLifts),
    pointChangePercent: change(before.points, after.points),
    secondsSaved: before.seconds - after.seconds,
  };
}

/**
 * The equivalent vpype pipeline, for going further than this app does.
 * Emitted alongside the SVG rather than run by it.
 */
export function vpypeRecipe(options = {}, { input = 'map.svg', output = 'plot.svg' } = {}) {
  const o = { ...DEFAULTS, ...options };
  const mm = (v) => `${Number(v.toFixed(3))}mm`;

  const parts = [`vpype read "${input}"`];
  if (o.dedupTolerance > 0) parts.push(`deduplicate --tolerance ${mm(o.dedupTolerance)}`);
  if (o.mergeTolerance > 0) {
    parts.push(
      `linemerge --tolerance ${mm(o.mergeTolerance)}${o.allowReverse ? '' : ' --no-flip'}`
    );
  }
  // vpype has no join or extend; the nearest it offers is filtering.
  if (
    o.minStrokeLength > 0 &&
    (o.shortStrokeAction === 'drop' || o.shortStrokeAction === 'join-or-drop')
  ) {
    parts.push('filter --min-length ' + mm(o.minStrokeLength));
  }
  if (o.sort) parts.push(`linesort${o.allowReverse ? '' : ' --no-flip'}`);
  if (o.reloop) parts.push('reloop');
  if (o.simplifyTolerance > 0) {
    parts.push(`linesimplify --tolerance ${mm(o.simplifyTolerance)}`);
  }
  // vpype's multipass retraces; offset passes have no equivalent, so none is emitted.
  if (o.passes > 1 && !(o.passOffset > 0)) parts.push(`multipass --count ${Math.round(o.passes)}`);
  parts.push(`write "${output}"`);

  return parts.join(' \\\n  ');
}
