import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { GEOMETRY_INPUTS, MIXED_INPUTS, STYLE_INPUTS, PREVIEW_INPUTS, NOT_INPUTS } from './renderInputs';
import { styleOf, stylePens } from './restyle';

const LISTS = { GEOMETRY_INPUTS, MIXED_INPUTS, STYLE_INPUTS, PREVIEW_INPUTS, NOT_INPUTS };

/** The text of `function name(...) { ... }`, by matching braces. */
function functionBody(source, name) {
  const start = source.search(new RegExp(`function ${name}\\s*\\(`));
  if (start < 0) throw new Error(`no function ${name}`);
  const open = source.indexOf('{', source.indexOf(')', start));
  let depth = 0;
  for (let i = open; i < source.length; ++i) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(open, i + 1);
  }
  throw new Error(`unbalanced braces in ${name}`);
}

describe('render input classification', () => {
  it('every request key is classified', () => {
    const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
    const readers = [
      ['./main.js', ['cameraSettings'], 'appState'],
      ['./frame/frameState.js', ['cameraSettingsFor'], 'state'],
      ['./renderRequest.js', ['buildRenderRequest', 'optimizeRequest', 'pageSettings', 'ridgeRowCount', 'placedMarkers', 'sheetOptionsFor', 'layersFor'], 'state'],
    ];
    const keys = new Set();
    for (const [file, names, variable] of readers) {
      const source = read(file);
      for (const fn of names) {
        for (const m of functionBody(source, fn).matchAll(new RegExp(`\\b${variable}\\.(\\w+)`, 'g'))) keys.add(m[1]);
      }
    }
    expect(keys.size).toBeGreaterThan(40);
    const all = Object.values(LISTS).flat();
    const unclassified = [...keys].filter((k) => !all.includes(k));
    expect(unclassified).toEqual([]);
  });

  it('lists are disjoint', () => {
    const seen = new Map();
    for (const [name, list] of Object.entries(LISTS)) {
      for (const key of list) {
        expect(seen.get(key), `${key} is in both ${seen.get(key)} and ${name}`).toBeUndefined();
        seen.set(key, name);
      }
    }
  });

  it('every style key is read by stylePens or styleOf', () => {
    const read = new Set();
    const spy = new Proxy({}, { get: (_t, key) => { read.add(key); return 1; } });
    stylePens(spy);
    styleOf(spy);
    expect(STYLE_INPUTS.filter((k) => !read.has(k))).toEqual([]);
  });

  it('every mixed key is read by stylePens, so a restyle applies it', () => {
    const read = new Set();
    const spy = new Proxy({}, { get: (_t, key) => { read.add(key); return 1; } });
    stylePens(spy);
    expect(MIXED_INPUTS.filter((k) => !read.has(k))).toEqual([]);
  });
});
