import { describe, it, expect } from 'vitest';
import { coastline } from './coastline';
import { createHeightField, NODATA, isNoData } from '../heightField';
import { buildTerrainLayers } from '../composite';
import { createPage, createPageMapper } from '../page';

/** Land (at 100 m) where the predicate holds, sea (nodata) elsewhere. */
function maskField(width, height, isLand) {
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; ++y) {
    for (let x = 0; x < width; ++x) data[y * width + x] = isLand(x, y) ? 100 : NODATA;
  }
  return createHeightField({ width, height, data });
}

const points = (line) => {
  const out = [];
  for (let i = 0; i < line.length; i += 2) out.push([line[i], line[i + 1]]);
  return out;
};
const all = (lines) => lines.flatMap(points);
const disc = (cx, cy, r) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;

describe('coastline', () => {
  it('rings an island once, on its shore', () => {
    const lines = coastline(maskField(80, 80, disc(40, 40, 20)), { coastSmoothing: 1, coastMinSize: 5 });
    expect(lines.length).toBe(1);
    const ring = lines[0];
    expect(ring[0]).toBeCloseTo(ring[ring.length - 2]);
    expect(ring[1]).toBeCloseTo(ring[ring.length - 1]);
    for (const [x, y] of points(ring)) {
      expect(Math.abs(Math.hypot(x - 40, y - 40) - 20)).toBeLessThan(1.5);
    }
  });

  it('leaves islands smaller than the smallest size out', () => {
    const field = maskField(120, 80, (x, y) => disc(30, 40, 20)(x, y) || disc(95, 40, 4)(x, y));
    const big = coastline(field, { coastSmoothing: 1, coastMinSize: 20 });
    expect(big.length).toBe(1);
    expect(Math.max(...all(big).map((p) => p[0]))).toBeLessThan(60);
    expect(coastline(field, { coastSmoothing: 1, coastMinSize: 5 }).length).toBe(2);
  });

  it('puts every point where rounding finds land, so a drape can lift it', () => {
    const field = maskField(80, 80, (x, y) => disc(40, 40, 20)(x, y) || (x > 55 && y > 30 && y < 34));
    const lines = coastline(field, { coastSmoothing: 1.5, coastMinSize: 5 });
    for (const [x, y] of all(lines)) {
      expect(isNoData(field.get(Math.round(x), Math.round(y)))).toBe(false);
    }
  });

  it('softening closes a narrow inlet', () => {
    // Land on the left with a 2-sample creek cut into it.
    const field = maskField(80, 60, (x, y) => x < 50 && !(y >= 29 && y <= 30 && x > 20));
    const reach = (sigma) => Math.min(...all(coastline(field, { coastSmoothing: sigma, coastEdges: 'coast' }))
      .filter((p) => p[1] > 27 && p[1] < 32).map((p) => p[0]));
    expect(reach(0.5)).toBeLessThan(25);
    expect(reach(4)).toBeGreaterThan(40);
  });

  it('frames every sheet edge by default, the sides or only the coast when asked', () => {
    // Land across the bottom half; the shore runs across the middle.
    const field = maskField(60, 60, (x, y) => y >= 30);
    const onSide = (lines) => all(lines).filter((p) => p[0] === 0 && p[1] > 35).length;
    const onBottom = (lines) => all(lines).filter((p) => p[1] === 59 && p[0] > 5 && p[0] < 55).length;

    // The default frames the land all round, so a bay running off an edge joins
    // the frame rather than floating.
    const framed = coastline(field);
    expect(onSide(framed)).toBeGreaterThan(0);
    expect(onBottom(framed)).toBeGreaterThan(0);

    const sides = coastline(field, { coastEdges: 'sides' });
    expect(onSide(sides)).toBeGreaterThan(0);
    expect(onBottom(sides)).toBe(0);

    const coast = coastline(field, { coastEdges: 'coast' });
    expect(onSide(coast)).toBe(0);
    expect(all(coast).every((p) => p[1] > 25 && p[1] < 35)).toBe(true);
  });

  it('draws nothing on a sheet with no land', () => {
    expect(coastline(maskField(20, 20, () => false))).toEqual([]);
  });

  it('is a layer of its own, with its own pen, sized in millimetres', () => {
    const data = new Float32Array(90 * 60);
    for (let y = 0; y < 60; ++y) {
      for (let x = 0; x < 90; ++x) data[y * 90 + x] = x < 45 ? 50 + x : -20;
    }
    const field = createHeightField({ width: 90, height: 60, data });
    const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });
    const mapper = createPageMapper(page, field);
    const layers = buildTerrainLayers({
      field, mapper, algorithmIds: ['ridgeline', 'coastline'],
      algorithmOptions: { oceanLevel: 0, rowCount: 20 },
      pens: { algorithmPens: { coastline: { color: '#0000aa', width: 0.6 } } },
    });
    const coast = layers.find((l) => l.id === 'coastline');
    expect(coast).toBeDefined();
    expect(coast.penColor).toBe('#0000aa');
    expect(coast.polylines.length).toBeGreaterThan(0);
  });
});
