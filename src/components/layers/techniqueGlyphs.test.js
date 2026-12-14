import { describe, it, expect } from 'vitest';
import { TECHNIQUE_GLYPHS } from './techniqueGlyphs';
import { ALGORITHMS } from '../../core/algorithms/index';

describe('technique glyphs', () => {
  it('has a glyph for every technique in the registry, and none for an unknown one', () => {
    expect(Object.keys(TECHNIQUE_GLYPHS).sort()).toEqual(Object.keys(ALGORITHMS).sort());
  });

  it('is plain SVG markup that draws something and stays on the tile', () => {
    for (const [id, markup] of Object.entries(TECHNIQUE_GLYPHS)) {
      expect(markup, id).toMatch(/<(path|ellipse|line)\b/);
      expect(markup, id).not.toMatch(/<script|on\w+=/i);
      // Balanced: every tag closes itself.
      const opens = (markup.match(/<[a-z]/g) || []).length;
      const closes = (markup.match(/\/>/g) || []).length;
      expect(closes, id).toBe(opens);
    }
  });
});
