import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PARAM_INFO, PARAM_KEYS } from './paramInfo';

const app = readFileSync(join(__dirname, 'App.vue'), 'utf-8');
const used = [...app.matchAll(/<param-info k='([^']+)'/g)].map((m) => m[1]);

describe('parameter explanations', () => {
  it('has an entry for every (i) on the panel', () => {
    expect(used.length).toBeGreaterThan(30);
    const missing = used.filter((k) => !PARAM_INFO[k]);
    expect(missing).toEqual([]);
  });

  it('only relates settings it also explains', () => {
    const dangling = [];
    for (const key of PARAM_KEYS) {
      for (const r of PARAM_INFO[key].related || []) {
        if (!PARAM_INFO[r]) dangling.push(`${key} -> ${r}`);
      }
    }
    expect(dangling).toEqual([]);
  });

  it('gives every entry a label and an explanation', () => {
    for (const key of PARAM_KEYS) {
      expect(PARAM_INFO[key].label, key).toBeTruthy();
      expect((PARAM_INFO[key].what || '').length, key).toBeGreaterThan(40);
    }
  });

  it('puts an (i) on every setting it explains', () => {
    const unused = PARAM_KEYS.filter((k) => !used.includes(k));
    expect(unused).toEqual([]);
  });
});
