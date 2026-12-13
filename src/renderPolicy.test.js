import { describe, it, expect } from 'vitest';
import { shouldAbandon, draftDetail } from './renderPolicy';

describe('draftDetail', () => {
  it('is a quarter of the detail, never under 150', () => {
    expect(draftDetail(900)).toBe(225);
    expect(draftDetail(400)).toBe(150);
    expect(draftDetail(1600)).toBe(400);
  });
});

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
