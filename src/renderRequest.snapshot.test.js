import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { goldenCases } from './__fixtures__/goldenRequests';

/**
 * The worker request for the default settings and for each preset, held against
 * a file. The layer-stack work replaces the settings these requests are built
 * from; a setting that stops reaching the worker shows up here as a diff.
 *
 * UPDATE_GOLDENS=1 writes the files. A missing file fails: it is never written
 * silently.
 */
const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '__fixtures__', 'requests');

describe('render request snapshots', () => {
  for (const { name, request } of goldenCases()) {
    it(`${name}`, () => {
      const file = path.join(DIR, `${name}.json`);
      // Through JSON, so what is compared is what would be stored.
      const actual = JSON.parse(JSON.stringify(request));
      if (process.env.UPDATE_GOLDENS === '1') {
        fs.mkdirSync(DIR, { recursive: true });
        fs.writeFileSync(file, JSON.stringify(actual, null, 2) + '\n');
      }
      expect(fs.existsSync(file), `missing golden ${file}; run with UPDATE_GOLDENS=1`).toBe(true);
      expect(actual).toEqual(JSON.parse(fs.readFileSync(file, 'utf8')));
    });
  }
});
