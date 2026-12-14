import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { goldenCases } from './__fixtures__/goldenRequests';
import { renderRequestToSvg, normaliseSvg } from './presetSvg.harness';

/**
 * The SVG for the default settings and each preset, per pen, held against a
 * file: what a setting that silently stops applying would change. The elevation
 * is synthetic (see presetSvg.harness.js); everything after it is the worker's.
 *
 * UPDATE_GOLDENS=1 writes the files. A missing file fails.
 */
const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '__fixtures__', 'preset-svg');

describe('preset SVG goldens', () => {
  for (const { name, request } of goldenCases()) {
    it(`${name}`, () => {
      const file = path.join(DIR, `${name}.json`);
      const t0 = Date.now();
      const actual = normaliseSvg(renderRequestToSvg(request));
      console.log(`preset-svg ${name}: ${Date.now() - t0} ms, ${Object.keys(actual).length} pens, ${Object.values(actual).reduce((n, a) => n + a.length, 0)} paths`);
      expect(Object.keys(actual).length, 'an empty drawing proves nothing').toBeGreaterThan(0);
      if (process.env.UPDATE_GOLDENS === '1') {
        fs.mkdirSync(DIR, { recursive: true });
        fs.writeFileSync(file, JSON.stringify(actual, null, 1) + '\n');
      }
      expect(fs.existsSync(file), `missing golden ${file}; run with UPDATE_GOLDENS=1`).toBe(true);
      expect(actual).toEqual(JSON.parse(fs.readFileSync(file, 'utf8')));
    }, 30000);
  }
});
