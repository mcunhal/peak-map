/**
 * Caches for the pure pipeline: what each algorithm drew, kept per field.
 *
 * An algorithm's lines are a function of the field it read and the options it
 * reads, nothing else, so a slider that moves one algorithm's setting has no
 * business re-running the other four. The cache is keyed by the *object* the
 * result was computed from (a field or a smoothed surface), in a WeakMap, so a
 * field that is let go takes its results with it, and then by a string made of
 * the options that result depends on.
 *
 * Whatever goes in here is shared by every later render and must never be
 * modified: callers copy (`polylineToMm`, `Float32Array.from`) or only read.
 * Pens are applied after the cache for the same reason; a cached result is
 * restyled, never stored already coloured.
 */

const isTyped = (value) => ArrayBuffer.isView(value) || value instanceof ArrayBuffer;

/**
 * A string identifying plain data, or null when the value holds anything that
 * cannot be compared by value: a function, a typed array, a Map, a class
 * instance, a cycle.
 *
 * Null means "do not cache", never "no key": two different functions would
 * otherwise both serialise to nothing and collide, and a typed array is far too
 * large to hash on every render. Object keys are sorted, so the order options
 * were assembled in does not matter; non-finite numbers are spelled out, since
 * JSON would turn NaN, Infinity and null into the same text.
 *
 * `precision` rounds every number to that many significant digits, for keys made
 * of where the sheet is. MapLibre does not give back the same camera twice: the
 * corners and the camera of one unmoved sheet come back differing in the 12th
 * digit after a round trip through another view, or between a draft and the full
 * render, and an exact key then never matched. See `GEOMETRY_PRECISION`.
 */
export function cacheKey(value, { precision = null } = {}) {
  const seen = new Set();
  let plain = true;

  const write = (v) => {
    if (!plain) return '';
    if (v === null) return 'null';
    switch (typeof v) {
      case 'number':
        if (!Number.isFinite(v)) return `"#${String(v)}"`;
        return JSON.stringify(precision ? Number(v.toPrecision(precision)) : v);
      case 'string':
        return JSON.stringify(v);
      case 'boolean':
        return v ? 'true' : 'false';
      case 'undefined':
        return 'undefined';
      case 'object':
        break;
      default:
        // function, symbol, bigint
        plain = false;
        return '';
    }
    if (isTyped(v) || seen.has(v)) {
      plain = false;
      return '';
    }
    if (Array.isArray(v)) {
      seen.add(v);
      const parts = [];
      for (let i = 0; i < v.length; ++i) parts.push(write(v[i]));
      seen.delete(v);
      return `[${parts.join(',')}]`;
    }
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) {
      plain = false;
      return '';
    }
    seen.add(v);
    const parts = [];
    for (const key of Object.keys(v).sort()) {
      // A missing option and one set to undefined are the same option.
      if (v[key] === undefined) continue;
      parts.push(`${JSON.stringify(key)}:${write(v[key])}`);
    }
    seen.delete(v);
    return `{${parts.join(',')}}`;
  };

  const text = write(value);
  return plain ? text : null;
}

/**
 * Significant digits kept of the sheet's geometry in a cache key: a ten-millionth
 * of a degree is about a centimetre on the ground, and an altitude of 20 km to a
 * tenth of a millimetre; a sample is metres across. Far coarser than the noise,
 * far finer than anything that changes the drawing.
 */
export const GEOMETRY_PRECISION = 10;

/** Bytes charged per [x, y] point of a polyline: a floor, see `sizeOf`. */
const BYTES_PER_POINT = 16;
const SIZE_MAX_DEPTH = 3;
const SIZE_MAX_KEYS = 64;

/**
 * A cheap estimate of the memory a cached value holds, in bytes.
 *
 * Sums `byteLength` of the typed arrays and ArrayBuffers found up to three
 * levels deep through plain objects and arrays (a field is `{ data: Float32Array }`,
 * a camera buffers object holds several), counting a buffer once however many
 * views or references reach it. It never walks a big array element by element:
 *  - an array of numbers costs 8 bytes a number;
 *  - a polyline (an array whose first element is an array or typed array, i.e.
 *    the points) costs `length` x 16 bytes, a floor for a boxed [x, y] pair;
 *  - an array of polylines is the sum of its polylines, one length read each.
 * Anything else (strings, numbers, functions) is counted as zero: it is noise
 * beside the buffers and lines, and this only has to rank entries by weight.
 */
export function sizeOf(value) {
  const seenBuffers = new Set();
  const seenObjects = new Set();

  const walk = (v, depth) => {
    if (v === null || typeof v !== 'object') return 0;
    if (ArrayBuffer.isView(v)) {
      if (seenBuffers.has(v.buffer)) return 0;
      seenBuffers.add(v.buffer);
      return v.buffer.byteLength;
    }
    if (v instanceof ArrayBuffer) {
      if (seenBuffers.has(v)) return 0;
      seenBuffers.add(v);
      return v.byteLength;
    }
    if (depth >= SIZE_MAX_DEPTH || seenObjects.has(v)) return 0;
    seenObjects.add(v);
    if (Array.isArray(v)) {
      if (v.length === 0) return 0;
      const first = v[0];
      if (typeof first === 'number') return v.length * 8;
      // A polyline: its first element is a point, an array of numbers.
      if (Array.isArray(first) && (first.length === 0 || typeof first[0] === 'number')) {
        return v.length * BYTES_PER_POINT;
      }
      let total = 0;
      for (let i = 0; i < v.length; ++i) total += walk(v[i], depth + 1);
      return total;
    }
    let total = 0;
    let n = 0;
    for (const key of Object.keys(v)) {
      if (++n > SIZE_MAX_KEYS) break;
      total += walk(v[key], depth + 1);
    }
    return total;
  };

  return walk(value, 0);
}

/**
 * @param {object} [options]
 * @param {number} [options.perField] - results kept per owner, least recently used out first
 * @param {number} [options.perBulky] - the same, for entries marked `bulky`: whole
 *   fields and raster buffers, megabytes each, which a slider sweep would
 *   otherwise pile up by the dozen. Counted apart from the others.
 * @param {number} [options.perMask] - the same, for entries marked `mask`: a masked
 *   layer's copy of the surface, which owns that layer's lines. One is in use per
 *   masked layer on every render, so they get room for a whole sheet of them; in
 *   the bulky allowance a third masked layer evicted the first on every render,
 *   and with it the lines, so every masked layer was drawn again each time.
 * @param {number} [options.maxBytes] - a budget per owner across all three
 *   buckets, by `sizeOf`: past it the owner's oldest entry (any bucket) goes
 *   first. The newest entry is always kept, even alone over budget. The per-bucket
 *   counts stay as a backstop for what `sizeOf` under-counts.
 * @param {(value: any) => number} [options.sizeOf]
 */
export function createRenderCache({
  perField = 24,
  perBulky = 4,
  perMask = 16,
  maxBytes = Infinity,
  sizeOf: size = sizeOf,
} = {}) {
  const owners = new WeakMap();
  let hits = 0;
  let misses = 0;

  // Each entry is { value, bytes, seq }; a Map iterates oldest first, and seq
  // (stamped on every insert and touch) orders entries across the buckets.
  let clock = 0;

  const evictOldest = (held, keep) => {
    let oldest = null;
    for (const entries of [held.lines, held.bulky, held.mask]) {
      const first = entries.entries().next().value;
      if (first && first[1] !== keep && (!oldest || first[1].seq < oldest.entry.seq)) {
        oldest = { entries, key: first[0], entry: first[1] };
      }
    }
    if (!oldest) return false;
    oldest.entries.delete(oldest.key);
    held.bytes -= oldest.entry.bytes;
    return true;
  };

  return {
    /**
     * The result of `compute` for this owner and key, computed once.
     *
     * A null key, or an owner that is not an object, always computes and stores
     * nothing: see `cacheKey`.
     */
    memo(owner, key, compute, { bulky = false, mask = false } = {}) {
      if (key === null || key === undefined || owner === null || typeof owner !== 'object') {
        misses += 1;
        return compute();
      }
      let held = owners.get(owner);
      if (!held) {
        held = { lines: new Map(), bulky: new Map(), mask: new Map(), bytes: 0 };
        owners.set(owner, held);
      }
      const entries = mask ? held.mask : bulky ? held.bulky : held.lines;
      const cap = mask ? perMask : bulky ? perBulky : perField;
      if (entries.has(key)) {
        hits += 1;
        const entry = entries.get(key);
        // Re-insert: a Map iterates oldest first, so this is the recency order.
        entries.delete(key);
        entry.seq = ++clock;
        entries.set(key, entry);
        return entry.value;
      }
      misses += 1;
      const value = compute();
      const entry = { value, bytes: maxBytes === Infinity ? 0 : size(value), seq: ++clock };
      entries.set(key, entry);
      held.bytes += entry.bytes;
      while (entries.size > cap) {
        const oldest = entries.entries().next().value;
        entries.delete(oldest[0]);
        held.bytes -= oldest[1].bytes;
      }
      while (held.bytes > maxBytes && evictOldest(held, entry)) { /* evicting */ }
      return value;
    },

    stats() {
      return { hits, misses };
    },
  };
}

/**
 * The most recently used things built, by key. The worker keeps its elevation
 * fields in one so that a full render after a draft (a different `detail`, so a
 * different key) finds its field still there.
 *
 * `createRecentMemo(n)` keeps the last `n`. `createRecentMemo({ maxCount, maxBytes,
 * sizeOf })` also bounds the total by bytes (`sizeOf` defaults to the estimate
 * above): least recently used entries go until both limits hold. A single value
 * over the byte budget is still kept, alone. A read counts as use.
 */
export function createRecentMemo(options = 2) {
  const opts = typeof options === 'number' ? { maxCount: options } : options;
  const { maxCount = Infinity, maxBytes = Infinity, sizeOf: size = sizeOf } = opts;
  const entries = new Map(); // key -> { value, bytes }
  let total = 0;
  const drop = (key) => {
    total -= entries.get(key).bytes;
    entries.delete(key);
  };
  return {
    has: (key) => entries.has(key),
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      entries.delete(key);
      entries.set(key, entry);
      return entry.value;
    },
    set(key, value) {
      if (entries.has(key)) drop(key);
      const bytes = maxBytes === Infinity ? 0 : size(value);
      entries.set(key, { value, bytes });
      total += bytes;
      while (entries.size > 1 && (entries.size > maxCount || total > maxBytes)) {
        drop(entries.keys().next().value);
      }
      while (entries.size > maxCount) drop(entries.keys().next().value);
    },
    keys: () => [...entries.keys()],
    bytes: () => total,
  };
}

/** `cache.memo` when there is a cache, a plain call when there is not. */
export function memoOrCompute(cache, owner, key, compute, options) {
  return cache ? cache.memo(owner, key, compute, options) : compute();
}
