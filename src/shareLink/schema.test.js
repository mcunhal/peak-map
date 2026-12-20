import { describe, it, expect } from 'vitest';
import schema from './schema/v1.json';
import { linkKeysOf } from './linkKeys';
import { SAVED_KEYS } from '../persist';
import { ALGORITHMS } from '../core/algorithms/index';
import { append } from '../../scripts/freezeLinkSchema.mjs';

const HOW = 'Run `vite-node scripts/freezeLinkSchema.mjs --append`';

describe('frozen link schema v1', () => {
  it('every link key is in the current schema', () => {
    const missing = linkKeysOf(SAVED_KEYS).filter((k) => !schema.keys.includes(k));
    expect(missing, HOW).toEqual([]);
  });

  it('every technique and option is in the current schema', () => {
    for (const id of Object.keys(ALGORITHMS)) {
      const entry = schema.techniques.find((t) => t.name === id);
      expect(entry, `${id} has no technique entry. ${HOW}`).toBeTruthy();
      // The full declared set, pen-default keys included: a person can override
      // those per layer even though defaultLayerOptions leaves them out.
      const missing = ALGORITHMS[id].options.map((o) => o.key).filter((k) => !entry.optionKeys.includes(k));
      expect(missing, `${id}: ${HOW}`).toEqual([]);
      expect(entry.pens, `${id}: a pen-slot change needs a new schema version`).toEqual(ALGORITHMS[id].pens.map((p) => p.slot));
    }
  });

  it('defaults has a value for every key', () => {
    for (const key of schema.keys) expect(schema.defaults, key).toHaveProperty(key);
  });

  it('no index is reused', () => {
    expect(new Set(schema.keys).size).toBe(schema.keys.length);
    expect(new Set(schema.techniques.map((t) => t.name)).size).toBe(schema.techniques.length);
    for (const t of schema.techniques) expect(new Set(t.optionKeys).size).toBe(t.optionKeys.length);
  });
});

describe('append', () => {
  const file = {
    version: 1,
    keys: ['a', 'b'],
    defaults: { a: 1, b: 2 },
    techniques: [{ name: 't1', layerName: 'T1', pens: ['t1'], optionKeys: ['x'], optionDefaults: { x: 5 } }],
    pen: { color: '#161616', width: 0.25 },
  };
  const now = {
    version: 1,
    keys: ['b', 'c', 'a'],
    defaults: { a: 9, b: 9, c: 3 },
    techniques: [
      { name: 't2', layerName: 'T2', pens: ['t2'], optionKeys: ['y'], optionDefaults: { y: 7 } },
      { name: 't1', layerName: 'T1', pens: ['t1'], optionKeys: ['z', 'x'], optionDefaults: { x: 9, z: 6 } },
    ],
    pen: { color: '#000000', width: 1 },
  };

  it('adds missing keys, techniques and option keys at the end, leaving the rest alone', () => {
    const out = append(file, now);
    expect(out.keys).toEqual(['a', 'b', 'c']);
    expect(out.defaults).toEqual({ a: 1, b: 2, c: 3 });
    expect(out.techniques.map((t) => t.name)).toEqual(['t1', 't2']);
    expect(out.techniques[0].optionKeys).toEqual(['x', 'z']);
    expect(out.techniques[0].optionDefaults).toEqual({ x: 5, z: 6 });
    expect(out.techniques[1].optionKeys).toEqual(['y']);
    expect(out.pen).toEqual(file.pen);
  });

  it('is a no-op the second time and does not mutate its input', () => {
    const snapshot = JSON.stringify(file);
    const once = append(file, now);
    expect(JSON.stringify(file)).toBe(snapshot);
    expect(append(once, now)).toEqual(once);
  });
});
