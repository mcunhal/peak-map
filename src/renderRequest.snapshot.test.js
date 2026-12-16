import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { goldenCases } from './__fixtures__/goldenRequests';

/**
 * The worker request for the default settings and each preset, held against a
 * file (src/__fixtures__/requests): what a setting that silently stops reaching
 * the worker would change. Compared through JSON, so what is compared is what
 * would be sent: every layer with its options, every pen slot of every layer,
 * the sheet's options and the camera.
 *
 * Until Phase 5 these files held the request as it was before the layer stack
 * existed, and the test mapped today's request back to that shape. That shape
 * had one pen per technique, so it could not see a technique's second pen, and
 * it was retired once the layer stack was the only input.
 *
 * UPDATE_GOLDENS=1 writes the files. A missing file fails. A golden changes only
 * in a commit whose message says why (AGENTS.md, "Goldens").
 */
const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '__fixtures__', 'requests');

describe('render request snapshots', () => {
  for (const { name, request } of goldenCases()) {
    it(`${name}: the request is what it was`, () => {
      const file = path.join(DIR, `${name}.json`);
      const actual = JSON.parse(JSON.stringify(request));
      expect(actual.layers.length, 'a request with no layers proves nothing').toBeGreaterThan(0);
      if (process.env.UPDATE_GOLDENS === '1') {
        fs.mkdirSync(DIR, { recursive: true });
        fs.writeFileSync(file, JSON.stringify(actual, null, 2) + '\n');
      }
      expect(fs.existsSync(file), `missing golden ${file}; run with UPDATE_GOLDENS=1`).toBe(true);
      expect(actual).toEqual(JSON.parse(fs.readFileSync(file, 'utf8')));
    });
  }
});
