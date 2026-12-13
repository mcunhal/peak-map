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
 */
export function cacheKey(value) {
  const seen = new Set();
  let plain = true;

  const write = (v) => {
    if (!plain) return '';
    if (v === null) return 'null';
    switch (typeof v) {
      case 'number':
        return Number.isFinite(v) ? JSON.stringify(v) : `"#${String(v)}"`;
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
 * @param {object} [options]
 * @param {number} [options.perField] - results kept per owner, least recently used out first
 * @param {number} [options.perBulky] - the same, for entries marked `bulky`: whole
 *   fields and raster buffers, megabytes each, which a slider sweep would
 *   otherwise pile up by the dozen. Counted apart from the others.
 */
export function createRenderCache({ perField = 24, perBulky = 2 } = {}) {
  const owners = new WeakMap();
  let hits = 0;
  let misses = 0;

  return {
    /**
     * The result of `compute` for this owner and key, computed once.
     *
     * A null key, or an owner that is not an object, always computes and stores
     * nothing: see `cacheKey`.
     */
    memo(owner, key, compute, { bulky = false } = {}) {
      if (key === null || key === undefined || owner === null || typeof owner !== 'object') {
        misses += 1;
        return compute();
      }
      let held = owners.get(owner);
      if (!held) {
        held = { lines: new Map(), bulky: new Map() };
        owners.set(owner, held);
      }
      const entries = bulky ? held.bulky : held.lines;
      const cap = bulky ? perBulky : perField;
      if (entries.has(key)) {
        hits += 1;
        const value = entries.get(key);
        // Re-insert: a Map iterates oldest first, so this is the recency order.
        entries.delete(key);
        entries.set(key, value);
        return value;
      }
      misses += 1;
      const value = compute();
      entries.set(key, value);
      while (entries.size > cap) entries.delete(entries.keys().next().value);
      return value;
    },

    stats() {
      return { hits, misses };
    },
  };
}

/**
 * The last `size` things built, by key. The worker keeps its elevation fields in
 * one so that a full render after a draft (a different `detail`, so a different
 * key) finds its field still there.
 */
export function createRecentMemo(size = 2) {
  const entries = new Map();
  return {
    has: (key) => entries.has(key),
    get(key) {
      if (!entries.has(key)) return undefined;
      const value = entries.get(key);
      entries.delete(key);
      entries.set(key, value);
      return value;
    },
    set(key, value) {
      entries.delete(key);
      entries.set(key, value);
      while (entries.size > size) entries.delete(entries.keys().next().value);
    },
    keys: () => [...entries.keys()],
  };
}

/** `cache.memo` when there is a cache, a plain call when there is not. */
export function memoOrCompute(cache, owner, key, compute, options) {
  return cache ? cache.memo(owner, key, compute, options) : compute();
}
