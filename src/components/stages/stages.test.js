import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// A stage's own data() would be merged with panelMixin's into a copy of
// appState, so its writes (an expanded layer, a weight mode) would go nowhere.
describe('panel stages', () => {
  for (const file of readdirSync(__dirname).filter((f) => f.endsWith('Stage.vue'))) {
    it(`${file} shares appState rather than declaring data()`, () => {
      const source = readFileSync(join(__dirname, file), 'utf-8');
      expect(source).toContain('mixins: [panelMixin]');
      expect(source).not.toMatch(/\bdata\s*\(\s*\)/);
    });
  }
});
