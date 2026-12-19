import { describe, it, expect } from 'vitest';
import { ALGORITHMS } from './algorithms/index';
import { OPTION_RANGES, RANGE_EXCEPTIONS, rangeFor } from './optionRanges';

describe('slider ranges', () => {
  for (const algorithm of Object.values(ALGORITHMS)) {
    for (const option of algorithm.options.filter((o) => o.kind === 'number')) {
      it(`${algorithm.id}.${option.key} has a range holding its default, or is an exception`, () => {
        if (RANGE_EXCEPTIONS[option.key]) return;
        const range = rangeFor(option);
        expect(range, option.key).not.toBeNull();
        const [min, max, step] = range;
        expect(min).toBeLessThan(max);
        expect(step).toBeGreaterThan(0);
        expect(option.default).toBeGreaterThanOrEqual(min);
        expect(option.default).toBeLessThanOrEqual(max);
      });
    }
  }

  it('gives no slider to a blankable setting, which can be left on auto', () => {
    expect(rangeFor({ key: 'count', kind: 'blankable' })).toBeNull();
  });

  it('names only keys some technique has', () => {
    const keys = new Set(Object.values(ALGORITHMS).flatMap((a) => a.options.map((o) => o.key)));
    for (const key of [...Object.keys(OPTION_RANGES), ...Object.keys(RANGE_EXCEPTIONS)]) expect(keys.has(key), key).toBe(true);
  });
});
