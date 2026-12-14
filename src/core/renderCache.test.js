import { describe, it, expect } from 'vitest';
import { createRenderCache, createRecentMemo, cacheKey, sizeOf, GEOMETRY_PRECISION } from './renderCache';

describe('createRenderCache', () => {
  it('memo computes once per key', () => {
    const cache = createRenderCache();
    const owner = {};
    let runs = 0;
    const compute = () => { runs += 1; return { n: runs }; };
    const a = cache.memo(owner, 'k', compute);
    const b = cache.memo(owner, 'k', compute);
    expect(runs).toBe(1);
    expect(b).toBe(a);
    cache.memo(owner, 'other', compute);
    expect(runs).toBe(2);
    expect(cache.stats()).toEqual({ hits: 1, misses: 2 });
  });

  it('keeps few field-sized entries per owner, and leaves line entries alone', () => {
    const cache = createRenderCache({ perField: 24, perBulky: 2 });
    const owner = {};
    let runs = 0;
    const lines = (key) => cache.memo(owner, key, () => `${key}${++runs}`);
    const field = (key) => cache.memo(owner, key, () => `${key}${++runs}`, { bulky: true });
    for (let i = 0; i < 5; ++i) lines(`line${i}`);
    field('f1');
    field('f2');
    field('f3'); // evicts f1, the oldest
    const before = runs;
    for (let i = 0; i < 5; ++i) lines(`line${i}`);
    field('f2');
    field('f3');
    expect(runs).toBe(before); // lines and the two newest fields are held
    field('f1');
    expect(runs).toBe(before + 1); // f1 was evicted
  });

  it('a sweep of field-sized values keeps two alive', () => {
    const cache = createRenderCache();
    const owner = {};
    let runs = 0;
    for (let v = 0; v < 20; ++v) cache.memo(owner, `raster${v}`, () => ++runs, { bulky: true });
    const before = runs;
    cache.memo(owner, 'raster0', () => ++runs, { bulky: true });
    expect(runs).toBe(before + 1);
    cache.memo(owner, 'raster19', () => ++runs, { bulky: true });
    expect(runs).toBe(before + 1);
  });

  it('separate owners do not share', () => {
    const cache = createRenderCache();
    let runs = 0;
    const a = cache.memo({}, 'k', () => ++runs);
    const b = cache.memo({}, 'k', () => ++runs);
    expect(runs).toBe(2);
    expect(a).not.toBe(b);
  });

  it('evicts least recently used past perField', () => {
    const cache = createRenderCache({ perField: 2 });
    const owner = {};
    let runs = 0;
    const make = (key) => cache.memo(owner, key, () => `${key}${++runs}`);
    make('a');
    make('b');
    make('a'); // a is now the most recent; b is the oldest
    make('c'); // evicts b
    const before = runs;
    make('a');
    make('c');
    expect(runs).toBe(before); // both still held
    make('b');
    expect(runs).toBe(before + 1); // b was evicted
  });

  it('null key always computes', () => {
    const cache = createRenderCache();
    const owner = {};
    let runs = 0;
    cache.memo(owner, null, () => ++runs);
    cache.memo(owner, null, () => ++runs);
    expect(runs).toBe(2);
    expect(cache.stats().hits).toBe(0);
  });

  it('does not keep a result whose computation threw', () => {
    const cache = createRenderCache();
    const owner = {};
    expect(() => cache.memo(owner, 'k', () => { throw new Error('no'); })).toThrow('no');
    expect(cache.memo(owner, 'k', () => 'fine')).toBe('fine');
  });
});

describe('cacheKey', () => {
  it('rounds to a precision, so geometry that only differs by float noise keys the same', () => {
    // Two corners of one unmoved sheet, as MapLibre gave them back.
    const a = { lng: -7.80880531070801, lat: 40.423513771307796 };
    const b = { lng: -7.8088053107105395, lat: 40.423513771307114 };
    expect(cacheKey(a)).not.toBe(cacheKey(b));
    expect(cacheKey(a, { precision: GEOMETRY_PRECISION })).toBe(cacheKey(b, { precision: GEOMETRY_PRECISION }));
    // A real move, a metre or so, is still a different key.
    const moved = { lng: -7.80881531070801, lat: 40.423513771307796 };
    expect(cacheKey(moved, { precision: GEOMETRY_PRECISION })).not.toBe(cacheKey(a, { precision: GEOMETRY_PRECISION }));
    expect(cacheKey([NaN, Infinity], { precision: 3 })).toBe(cacheKey([NaN, Infinity]));
  });

  it('is null for a function or Float32Array anywhere in the value', () => {
    expect(cacheKey(() => 1)).toBeNull();
    expect(cacheKey({ a: 1, b: () => 1 })).toBeNull();
    expect(cacheKey({ a: { deep: [1, 2, { f() {} }] } })).toBeNull();
    expect(cacheKey({ cells: new Float32Array(3) })).toBeNull();
    expect(cacheKey([new Float64Array(1)])).toBeNull();
    expect(cacheKey({ when: new Date(0) })).toBeNull();
    expect(cacheKey({ m: new Map() })).toBeNull();
    const cyclic = {};
    cyclic.self = cyclic;
    expect(cacheKey(cyclic)).toBeNull();
  });

  it('is stable JSON for plain data', () => {
    expect(cacheKey({ a: 1, b: [true, null, 'x'] })).toBe('{"a":1,"b":[true,null,"x"]}');
    expect(cacheKey({ b: 2, a: 1 })).toBe(cacheKey({ a: 1, b: 2 }));
    expect(cacheKey({ a: 1, b: undefined })).toBe(cacheKey({ a: 1 }));
  });

  it('tells apart values JSON would write the same', () => {
    const keys = [null, NaN, Infinity, -Infinity, 'NaN'].map((v) => cacheKey({ v }));
    expect(new Set(keys).size).toBe(keys.length);
    expect(cacheKey({ v: 1 })).not.toBe(cacheKey({ v: '1' }));
  });

  it('shared, non-cyclic references are fine', () => {
    const shared = { x: 1 };
    expect(cacheKey([shared, shared])).toBe('[{"x":1},{"x":1}]');
  });
});

describe('createRecentMemo', () => {
  it('holds two and evicts the oldest on the third distinct key', () => {
    const memo = createRecentMemo(2);
    memo.set('a', 1);
    memo.set('b', 2);
    memo.set('c', 3);
    expect(memo.has('a')).toBe(false);
    expect(memo.get('b')).toBe(2);
    expect(memo.get('c')).toBe(3);
  });

  it('a read counts as use, so a full render after a draft finds its field', () => {
    const memo = createRecentMemo(2);
    memo.set('full', 1);
    memo.set('draft', 2);
    expect(memo.get('full')).toBe(1); // full again; draft is now the oldest
    memo.set('another', 3);
    expect(memo.has('full')).toBe(true);
    expect(memo.has('draft')).toBe(false);
  });

  it('returns undefined for a key it does not hold', () => {
    expect(createRecentMemo(2).get('x')).toBeUndefined();
  });
});

describe('sizeOf', () => {
  it('counts a field-like value by its typed array', () => {
    expect(sizeOf({ width: 10, data: new Float32Array(100) })).toBe(400);
  });

  it('sums buffers-like values and counts a shared buffer once', () => {
    const shared = new Float32Array(50);
    const view = new Float32Array(shared.buffer, 0, 10);
    expect(sizeOf({ a: new Float32Array(10), b: { c: new Float32Array(20) }, d: shared, e: view })).toBe(40 + 80 + 200);
  });

  it('estimates polylines at 16 bytes a point without walking the points', () => {
    const line = (n) => Array.from({ length: n }, (_, i) => [i, i]);
    expect(sizeOf([line(10), line(5)])).toBe(15 * 16);
    expect(sizeOf(line(7))).toBe(7 * 16);
    expect(sizeOf([])).toBe(0);
    expect(sizeOf('text')).toBe(0);
    expect(sizeOf(null)).toBe(0);
  });

  it('survives cycles', () => {
    const a = { data: new Float32Array(2) };
    a.self = a;
    expect(sizeOf(a)).toBe(8);
  });
});

describe('createRecentMemo by bytes', () => {
  const blob = (n) => ({ data: new Float32Array(n) }); // 4n bytes

  it('evicts the oldest entries until the total is within budget', () => {
    const memo = createRecentMemo({ maxBytes: 100, maxCount: 99 });
    memo.set('a', blob(10)); // 40
    memo.set('b', blob(10)); // 80
    memo.set('c', blob(10)); // 120 -> a goes
    expect(memo.keys()).toEqual(['b', 'c']);
    expect(memo.bytes()).toBe(80);
  });

  it('keeps one value larger than the budget, alone', () => {
    const memo = createRecentMemo({ maxBytes: 100 });
    memo.set('small', blob(5));
    memo.set('huge', blob(1000));
    expect(memo.keys()).toEqual(['huge']);
    expect(memo.get('huge')).toBeDefined();
  });

  it('a get touches the entry, so the untouched one goes first', () => {
    const memo = createRecentMemo({ maxBytes: 100 });
    memo.set('a', blob(10));
    memo.set('b', blob(10));
    memo.get('a');
    memo.set('c', blob(10));
    expect(memo.keys()).toEqual(['a', 'c']);
  });

  it('keeps the count as a backstop', () => {
    const memo = createRecentMemo({ maxBytes: 1e9, maxCount: 2 });
    memo.set('a', blob(1));
    memo.set('b', blob(1));
    memo.set('c', blob(1));
    expect(memo.keys()).toEqual(['b', 'c']);
  });

  it('replacing a key does not double count, and a custom sizeOf is used', () => {
    const memo = createRecentMemo({ maxBytes: 12, sizeOf: (v) => v });
    memo.set('a', 6);
    memo.set('a', 7);
    expect(memo.bytes()).toBe(7);
    memo.set('b', 4);
    expect(memo.keys()).toEqual(['a', 'b']);
    memo.set('c', 3); // 14 > 12: a goes
    expect(memo.keys()).toEqual(['b', 'c']);
  });

  it('the numeric form still works unbounded by bytes', () => {
    const memo = createRecentMemo(2);
    memo.set('a', blob(1e6));
    memo.set('b', blob(1e6));
    expect(memo.keys()).toEqual(['a', 'b']);
  });
});

describe('createRenderCache by bytes', () => {
  const blob = (n) => ({ data: new Float32Array(n) });

  it('bounds an owner across its buckets, oldest first', () => {
    const cache = createRenderCache({ maxBytes: 100 });
    const owner = {};
    let runs = 0;
    const get = (key, opts) => cache.memo(owner, key, () => (runs += 1, blob(10)), opts); // 40 each
    get('line');
    get('field', { bulky: true });
    get('mask', { mask: true }); // 120 -> 'line' (oldest) goes
    const before = runs;
    get('field', { bulky: true });
    get('mask', { mask: true });
    expect(runs).toBe(before);
    get('line');
    expect(runs).toBe(before + 1);
  });

  it('a hit refreshes recency across buckets', () => {
    const cache = createRenderCache({ maxBytes: 100 });
    const owner = {};
    let runs = 0;
    const get = (key, opts) => cache.memo(owner, key, () => (runs += 1, blob(10)), opts);
    get('a');
    get('b', { bulky: true });
    get('a'); // a is newer than b
    get('c', { mask: true }); // b goes
    const before = runs;
    get('a');
    get('c', { mask: true });
    expect(runs).toBe(before);
    get('b', { bulky: true });
    expect(runs).toBe(before + 1);
  });

  it('keeps a single oversize entry, and owners have separate budgets', () => {
    const cache = createRenderCache({ maxBytes: 100 });
    const a = {};
    const b = {};
    let runs = 0;
    const make = (n) => () => (runs += 1, blob(n));
    cache.memo(a, 'big', make(1000));
    cache.memo(a, 'big', make(1000));
    expect(runs).toBe(1);
    cache.memo(b, 'x', make(20));
    cache.memo(a, 'big', make(1000));
    expect(runs).toBe(2);
  });

  it('the bulky allowance is four by default, and counts still back-stop', () => {
    const cache = createRenderCache({ maxBytes: 1e12 });
    const owner = {};
    let runs = 0;
    for (let i = 0; i < 4; ++i) cache.memo(owner, `r${i}`, () => ++runs, { bulky: true });
    const before = runs;
    cache.memo(owner, 'r0', () => ++runs, { bulky: true });
    expect(runs).toBe(before);
    cache.memo(owner, 'r4', () => ++runs, { bulky: true });
    cache.memo(owner, 'r1', () => ++runs, { bulky: true }); // r0 was touched; r1 went
    expect(runs).toBe(before + 2);
  });
});
