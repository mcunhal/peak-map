import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PARAM_INFO, PARAM_KEYS } from './paramInfo';

/** Every .vue file under src/, wherever the panel is split to. */
function vueFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return vueFiles(path);
    return entry.name.endsWith('.vue') ? [path] : [];
  });
}

const panel = vueFiles(__dirname).map((file) => readFileSync(file, 'utf-8')).join('\n');
const used = [...panel.matchAll(/<param-info k='([^']+)'/g)].map((m) => m[1]);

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
