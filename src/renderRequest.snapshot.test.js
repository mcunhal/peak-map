import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { goldenCases, legacyView, readKeys } from './__fixtures__/goldenRequests';
import { ALGORITHMS } from './core/algorithms/index';

/**
 * The worker request for the default settings and for each preset, held against
 * the files written BEFORE the layer stack existed (src/__fixtures__/requests).
 * Those files are never regenerated: the request now carries layers, and
 * `legacyView` maps it back to the old shape, so a setting that stops reaching
 * the worker shows up here as a diff.
 *
 * The comparison is not blanket. These are the only differences allowed, and
 * each is applied by name below.
 */
const ALLOWED_DIFFERENCES = [
  {
    name: 'algorithmOptions keys no selected technique or the sheet reads',
    reason: 'the old bag carried every technique\'s keys at all times; a layer carries only its own technique\'s',
  },
  {
    name: 'pens.algorithmPens of techniques that are not selected',
    reason: 'the old request carried a pen for all ten techniques; a layer carries the pen of its own technique',
  },
];

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '__fixtures__', 'requests');

/** `bag` without the keys nothing in `keep` reads. */
const only = (bag, keep) => Object.fromEntries(Object.entries(bag).filter(([key]) => keep.has(key)));

/** The old request and the new one's legacy view, both cut by the allowed differences. */
function reduced(request, techniques) {
  const keep = readKeys(techniques);
  const pens = { ...request.pens };
  pens.algorithmPens = Object.fromEntries(
    Object.entries(pens.algorithmPens).filter(([id]) => id === 'skyline' || techniques.includes(id))
  );
  return { ...request, algorithmOptions: only(request.algorithmOptions, keep), pens };
}

describe('render request snapshots', () => {
  it('names its allowed differences', () => {
    expect(ALLOWED_DIFFERENCES.length).toBe(2);
  });

  for (const { name, request } of goldenCases()) {
    it(`${name}: the layers carry what the old request did`, () => {
      const file = path.join(DIR, `${name}.json`);
      expect(fs.existsSync(file), `missing golden ${file}`).toBe(true);
      const golden = JSON.parse(fs.readFileSync(file, 'utf8'));
      // Through JSON, so what is compared is what would be sent.
      const legacy = legacyView(JSON.parse(JSON.stringify(request)));
      const techniques = legacy.algorithms;
      expect(techniques).toEqual(golden.algorithms);

      // The dropped keys must be real keys of techniques that are not drawn, so
      // this cannot hide a setting that went missing.
      const keep = readKeys(techniques);
      const idle = new Set(Object.keys(ALGORITHMS).filter((id) => !techniques.includes(id)));
      const idleKeys = new Set([...idle].flatMap((id) => [...readKeys([id])]));
      for (const key of Object.keys(golden.algorithmOptions)) {
        if (!keep.has(key)) expect(idleKeys.has(key), `${key} was dropped but no idle technique reads it`).toBe(true);
      }
      for (const id of Object.keys(golden.pens.algorithmPens)) {
        if (id !== 'skyline' && !techniques.includes(id)) expect(idle.has(id), id).toBe(true);
      }

      expect(reduced(legacy, techniques)).toEqual(reduced(golden, techniques));
    });
  }
});
