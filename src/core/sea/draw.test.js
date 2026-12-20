import { describe, it, expect } from 'vitest';
import { fits, seedOf, mirror, rng, pick } from './draw';
import { closestApart, blots, clearOf, trimClear } from './blob';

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

describe('blots', () => {
  const yard = [0, 0, 10, 0];
  it('excuses two strokes that only come near at a joint on a third', () => {
    // A seam above the yard and one below it, offset a little: a jog, not a blot.
    expect(blots([yard, [4, 0, 4, -3], [4.3, 0, 4.3, 3]], 0.5)).toEqual([]);
  });
  it('still finds two strokes rising side by side from the same yard', () => {
    expect(blots([yard, [4, 0, 4, -3], [4.3, 0, 4.3, -3]], 0.5).length).toBe(1);
  });
  it('finds two near strokes with nothing joining them', () => {
    expect(blots([[0, 0, 10, 0], [0, 0.3, 10, 0.3]], 0.5).length).toBe(1);
  });
  it('lets clearOf keep two pen widths, joints aside', () => {
    expect(clearOf([[0, 0.5, 10, 0.5]], [[0, 0, 10, 0]], 0.3)).toBe(false);
    expect(clearOf([[0, 0.7, 10, 0.7]], [[0, 0, 10, 0]], 0.3)).toBe(true);
    expect(clearOf([[4.3, 0, 4.3, 3]], [yard, [4, 0, 4, -3]], 0.3)).toBe(true);
  });
});

describe('trimClear', () => {
  it('breaks a line where it passes too near what is drawn', () => {
    // A line running 0.3 under a short drawn one: broken there, kept either side.
    const drawn = [[4, -0.3, 6, -0.3]];
    const pieces = trimClear([[0, 0, 10, 0]], drawn, 0.66);
    expect(pieces.length).toBe(2);
    for (const p of pieces) expect(closestApart([p, drawn[0]])).toBeGreaterThanOrEqual(0.66 - 1e-9);
    expect(clearOf(pieces, drawn, 0.3)).toBe(true);
  });

  it('leaves a line that keeps clear alone', () => {
    expect(trimClear([[0, 0, 10, 0]], [[0, 5, 10, 5]], 0.66)).toEqual([[0, 0, 10, 0]]);
  });

  it('drops pieces shorter than the gap', () => {
    expect(trimClear([[0, 0, 1, 0]], [[0.5, 0.2, 0.5, 3]], 0.66)).toEqual([]);
  });
});
