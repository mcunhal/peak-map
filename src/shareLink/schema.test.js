import { describe, it, expect } from 'vitest';
import schema from './schema/v1.json';
import { linkKeysOf } from './linkKeys';
import { SAVED_KEYS } from '../persist';
import { ALGORITHMS } from '../core/algorithms/index';
import { defaultLayerOptions } from '../core/layerOptions';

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
      const missing = Object.keys(defaultLayerOptions(id)).filter((k) => !entry.optionKeys.includes(k));
      expect(missing, `${id}: ${HOW}`).toEqual([]);
      expect(entry.pens).toEqual(ALGORITHMS[id].pens.map((p) => p.slot));
    }
  });

  it('no index is reused', () => {
    expect(new Set(schema.keys).size).toBe(schema.keys.length);
    expect(new Set(schema.techniques.map((t) => t.name)).size).toBe(schema.techniques.length);
    for (const t of schema.techniques) expect(new Set(t.optionKeys).size).toBe(t.optionKeys.length);
  });
});
