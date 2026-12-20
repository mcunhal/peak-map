import { describe, it, expect } from 'vitest';
import { fits, seedOf, mirror, rng, pick } from './draw';
import { closestApart } from './blob';

describe('sea drawing kit', () => {
  it('fits a detail only with a pen width of paper between its strokes', () => {
    expect(fits(0.6, 0.3)).toBe(true);
    expect(fits(0.59, 0.3)).toBe(false);
    expect(fits(2, 1)).toBe(true);
  });

  it('reads a number seed as given and hashes any other text', () => {
    expect(seedOf('12')).toBe(12);
    expect(seedOf(7)).toBe(7);
    expect(seedOf('Victory')).toBe(seedOf(' Victory '));
    expect(seedOf('Victory')).not.toBe(seedOf('Victori'));
    expect(Number.isFinite(seedOf('Victory'))).toBe(true);
  });

  it('mirrors x only', () => {
    expect(mirror([[1, 2, -3, 4]])).toEqual([[-1, 2, 3, 4]]);
  });

  it('repeats a sequence for a seed and picks by weight', () => {
    const a = rng(5), b = rng(5);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    const r = rng(1);
    const seen = new Set();
    for (let i = 0; i < 200; ++i) seen.add(pick(r, { x: 1, y: 1, z: 0 }));
    expect([...seen].sort()).toEqual(['x', 'y']);
  });
});

describe('closestApart', () => {
  it('measures two parallel strokes', () => {
    expect(closestApart([[0, 0, 10, 0], [0, 0.4, 10, 0.4]])).toBeCloseTo(0.4, 6);
  });
  it('ignores strokes that cross or touch', () => {
    expect(closestApart([[0, 0, 10, 10], [0, 10, 10, 0]])).toBe(Infinity);
    expect(closestApart([[0, 0, 5, 0], [5, 0, 5, 5]])).toBe(Infinity);
  });
  it('gives the same answer below `within` with the grid as without', () => {
    const strokes = [[0, 0, 3, 1, 6, 0], [0, 0.7, 3, 1.5, 6, 0.9], [8, 0, 8, 5]];
    const exact = closestApart(strokes);
    expect(closestApart(strokes, 1)).toBeCloseTo(exact, 9);
    expect(closestApart(strokes, exact / 2)).toBeGreaterThanOrEqual(exact / 2);
  });
  it('is infinite for one stroke', () => {
    expect(closestApart([[0, 0, 1, 1, 2, 0]])).toBe(Infinity);
  });
});
