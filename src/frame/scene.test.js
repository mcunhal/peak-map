import { describe, it, expect } from 'vitest';
import { withoutVersion } from './scene';
import { VERTEX_SHADER, TERRAIN_FRAGMENT_SHADER, LINE_FRAGMENT_SHADER } from './frameShader';

// three writes `#version 300 es` itself (glslVersion: GLSL3) and puts #defines
// before the source, so a source must not carry its own #version line.
describe('scene shader sources', () => {
  it('lose only their first #version line', () => {
    for (const source of [VERTEX_SHADER, TERRAIN_FRAGMENT_SHADER, LINE_FRAGMENT_SHADER]) {
      expect(source.startsWith('#version 300 es\n')).toBe(true);
      const stripped = withoutVersion(source);
      expect(stripped).not.toMatch(/#version/);
      expect(stripped).toBe(source.slice('#version 300 es\n'.length));
    }
  });
});
