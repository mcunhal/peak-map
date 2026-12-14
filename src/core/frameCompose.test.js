import { describe, it, expect } from 'vitest';
import { composeFrame, stripeSpacingMm } from './frameCompose';
import { createRenderCache } from './renderCache';
import { coneField } from './testFields';
import { computeRange } from './heightField';

const SIZE = 41;
const field = coneField(SIZE, SIZE);
const range = computeRange(field);
const SHEET = { smoothing: 0 };

const contours = (id, interval, extra = {}) => ({ id, technique: 'contours', options: { interval }, pens: {}, ...extra });
const ridges = (id, options = {}) => ({ id, technique: 'ridgeline', options: { rowCount: 20, ...options }, pens: {} });
const compose = (layers, opts = {}) => composeFrame({ layers, sheetOptions: SHEET }, field, range, opts);
const lineCount = (item) => item.polylines.length;
const pointCount = (item) => item.polylines.reduce((n, line) => n + line.length / 2, 0);

describe('composeFrame', () => {
  it('returns field coordinates, inside the field', () => {
    const [item] = compose([contours('L1', 10)]);
    expect(item).toMatchObject({ layerId: 'L1', penRef: 'layer:L1/contours' });
    expect(item.id).toBe('contours@L1');
    expect(item.polylines.length).toBeGreaterThan(0);
    for (const line of item.polylines) {
      for (let i = 0; i < line.length; i += 2) {
        expect(line[i]).toBeGreaterThanOrEqual(0);
        expect(line[i]).toBeLessThanOrEqual(SIZE - 1);
        expect(line[i + 1]).toBeGreaterThanOrEqual(0);
        expect(line[i + 1]).toBeLessThanOrEqual(SIZE - 1);
      }
    }
  });

  it('leaves out a disabled layer', () => {
    const out = compose([contours('L1', 10), contours('L2', 20, { enabled: false })]);
    expect(out.map((o) => o.layerId)).toEqual(['L1']);
  });

  it('gives a ridge-line layer stripes and no lines, keeping the order', () => {
    const out = compose([contours('L1', 10), ridges('L2', { ridgeSpacing: 2.5 }), contours('L3', 25)]);
    expect(out.map((o) => o.layerId)).toEqual(['L1', 'L2', 'L3']);
    expect(out[1]).toEqual({ id: 'ridgeline@L2', layerId: 'L2', penRef: 'layer:L2/ridgeline', stripes: { spacingMm: 2.5 } });
    expect(out[1].polylines).toBeUndefined();
  });

  it('derives the stripe spacing from the row count when there is no spacing', () => {
    expect(stripeSpacingMm(ridges('R', { rowCount: 20 }), {}, 190)).toBeCloseTo(10);
    expect(stripeSpacingMm(ridges('R', { rowCount: 20, ridgeSpacing: null }), {}, 190)).toBeCloseTo(10);
    expect(stripeSpacingMm(ridges('R', { rowCount: 11, ridgeSpacing: 1.5 }), {}, 190)).toBe(1.5);
    const [stripe] = compose([ridges('R', { rowCount: 11 })], { drawableHeightMm: 100 });
    expect(stripe.stripes.spacingMm).toBeCloseTo(10);
  });

  it('applies a layer mask as the map view does', () => {
    const mask = { mode: 'include', elevation: [25, 65], slope: null, polygons: [] };
    const [free] = compose([contours('L1', 10)]);
    const [masked] = compose([contours('L1', 10, { mask })]);
    // Cutting rings into arcs can raise the line count, so compare the ink.
    expect(pointCount(masked)).toBeGreaterThan(0);
    expect(pointCount(masked)).toBeLessThan(pointCount(free));
  });

  it('gives two contour layers with different intervals their own lines', () => {
    const [fine, coarse] = compose([contours('L1', 10), contours('L2', 50)]);
    expect(fine.id).not.toBe(coarse.id);
    expect(lineCount(fine)).toBeGreaterThan(lineCount(coarse));
    expect(fine.polylines).not.toEqual(coarse.polylines);
  });

  it('computes nothing on a second identical call', () => {
    const cache = createRenderCache();
    const layers = [contours('L1', 10), contours('L2', 50), ridges('L3')];
    const first = compose(layers, { cache });
    const warm = cache.stats();
    expect(warm.misses).toBeGreaterThan(0);
    const second = compose(layers, { cache });
    expect(cache.stats().misses).toBe(warm.misses);
    expect(second).toEqual(first);
  });

  it('returns the same field coordinates at any paper scale', () => {
    const [a] = compose([contours('L1', 10)]);
    const [b] = compose([contours('L1', 10)], { mmPerSample: 0.25 });
    expect(b.polylines).toEqual(a.polylines);
  });

  it('returns nothing for no layers', () => {
    expect(compose([])).toEqual([]);
  });
});
