import { describe, it, expect } from 'vitest';
import { createHeightField, NODATA } from '../heightField';
import { planeField, rampField } from '../testFields';
import { curvatureStreamlines } from './curvature';
import { hessianField, eigenInto } from './hessian';
import { renderTerrain } from './index';

/**
 * A ridge running along x, with an uneven cross-section (steeper to the north
 * than the south), so nothing below holds only because the terrain is symmetric.
 */
function ridgeAlongX(w = 120, h = 90) {
  const data = new Float32Array(w * h);
  const cy = h * 0.45;
  for (let y = 0; y < h; ++y) {
    for (let x = 0; x < w; ++x) {
      const d = y - cy;
      const s = d < 0 ? 9 : 15;
      data[y * w + x] = 400 * Math.exp(-(d * d) / (2 * s * s)) + 0.02 * x;
    }
  }
  return createHeightField({ width: w, height: h, data });
}

/** How much of the ink runs along x rather than along y, 0..1. */
function shareAlongX(lines) {
  let along = 0;
  let total = 0;
  for (const line of lines) {
    for (let i = 2; i < line.length; i += 2) {
      const dx = Math.abs(line[i] - line[i - 2]);
      const dy = Math.abs(line[i + 1] - line[i - 1]);
      along += dx;
      total += dx + dy;
    }
  }
  return total ? along / total : 0;
}

const OPTIONS = { separation: 4, stepSize: 0.5, minLength: 4, curvatureScale: 1.5, curvatureThreshold: 0.15 };

describe('eigenInto', () => {
  it('finds the axes of a diagonal matrix and orders the values', () => {
    const out = {};
    eigenInto(-3, 0, 1, 'strong', out);
    expect(out.lo).toBeCloseTo(-3);
    expect(out.hi).toBeCloseTo(1);
    expect(Math.abs(out.x)).toBeCloseTo(1);
    expect(out.y).toBeCloseTo(0);
    eigenInto(-3, 0, 1, 'weak', out);
    expect(Math.abs(out.y)).toBeCloseTo(1);
  });

  it('gives a unit eigenvector of a full matrix', () => {
    const out = {};
    const [a, b, c] = [2, 1.5, -1];
    eigenInto(a, b, c, 'hi', out);
    expect(Math.hypot(out.x, out.y)).toBeCloseTo(1);
    // A v = λ v
    expect(a * out.x + b * out.y).toBeCloseTo(out.hi * out.x);
    expect(b * out.x + c * out.y).toBeCloseTo(out.hi * out.y);
  });
});

describe('hessianField', () => {
  it('has no value next to a hole', () => {
    const field = planeField(10, 10, 5);
    field.data[5 * 10 + 5] = NODATA;
    const h = hessianField(field, 0);
    expect(h.valid[5 * 10 + 4]).toBe(0);
    expect(h.valid[4 * 10 + 4]).toBe(0);
    expect(h.valid[2 * 10 + 2]).toBe(1);
  });
});

describe('curvatureStreamlines', () => {
  it('runs across a ridge in "across" and along it in "along"', () => {
    const field = ridgeAlongX();
    const across = curvatureStreamlines(field, { ...OPTIONS, curvatureDirection: 'across' });
    const along = curvatureStreamlines(field, { ...OPTIONS, curvatureDirection: 'along' });
    expect(across.length).toBeGreaterThan(5);
    expect(along.length).toBeGreaterThan(5);
    expect(shareAlongX(across)).toBeLessThan(0.15);
    expect(shareAlongX(along)).toBeGreaterThan(0.85);
  });

  it('draws nothing on ground that does not bend', () => {
    expect(curvatureStreamlines(rampField(60, 40, 0, 300), OPTIONS)).toEqual([]);
    expect(curvatureStreamlines(planeField(60, 40, 10), OPTIONS)).toEqual([]);
  });

  it('leaves weakly bent ground white as the threshold rises', () => {
    const field = ridgeAlongX();
    const ink = (t) => curvatureStreamlines(field, { ...OPTIONS, curvatureThreshold: t })
      .reduce((sum, line) => sum + line.length, 0);
    expect(ink(0.6)).toBeLessThan(ink(0.05));
  });

  it('keeps its strokes apart', () => {
    const lines = curvatureStreamlines(ridgeAlongX(), { ...OPTIONS, curvatureDirection: 'along' });
    // Sample each line's vertices and check that no vertex of another line comes
    // within the stop distance (half the separation), less a little slack for
    // where integration stops.
    const points = lines.flatMap((line, id) => {
      const out = [];
      for (let i = 0; i < line.length; i += 2) out.push([line[i], line[i + 1], id]);
      return out;
    });
    let closest = Infinity;
    for (let a = 0; a < points.length; a += 3) {
      for (let b = 0; b < points.length; b += 3) {
        if (points[a][2] === points[b][2]) continue;
        closest = Math.min(closest, Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1]));
      }
    }
    expect(closest).toBeGreaterThan(OPTIONS.separation * 0.5 - 0.6);
  });

  it('stays off nodata', () => {
    const field = ridgeAlongX();
    const w = field.width;
    for (let y = 0; y < field.height; ++y) for (let x = 0; x < 40; ++x) field.data[y * w + x] = NODATA;
    const lines = curvatureStreamlines(field, OPTIONS);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      for (let i = 0; i < line.length; i += 2) expect(line[i]).toBeGreaterThanOrEqual(39);
    }
  });

  it('draws the same lines twice', () => {
    const field = ridgeAlongX();
    expect(curvatureStreamlines(field, OPTIONS)).toEqual(curvatureStreamlines(field, OPTIONS));
  });

  it('is in the registry as one group', () => {
    const groups = renderTerrain(ridgeAlongX(), 'curvature', {});
    expect(groups.map((g) => g.name)).toEqual(['curvature']);
    expect(groups[0].polylines.length).toBeGreaterThan(0);
  });
});
