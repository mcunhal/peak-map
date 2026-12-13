import { describe, it, expect } from 'vitest';
import { shouldAbandon } from './renderPolicy';

describe('shouldAbandon', () => {
  it('never abandons under the two second floor', () => {
    expect(shouldAbandon(1999, [])).toBe(false);
    expect(shouldAbandon(1999, [100, 100, 100])).toBe(false);
  });
  it('abandons an outlier at three times the median', () => {
    expect(shouldAbandon(3100, [900, 1000, 1100])).toBe(true);
    expect(shouldAbandon(2900, [900, 1000, 1100])).toBe(false);
  });
  it('abandons past the floor when there is no history', () => {
    expect(shouldAbandon(2001, [])).toBe(true);
  });
});
