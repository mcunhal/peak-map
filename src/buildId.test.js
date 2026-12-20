import { it, expect } from 'vitest';
import { BUILD_ID } from './buildId';
it('is a short commit hash, optionally dirty, or dev', () => {
  expect(BUILD_ID).toMatch(/^([0-9a-f]{7,}(-dirty)?|dev)$/);
});
