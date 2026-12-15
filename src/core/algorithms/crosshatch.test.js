import { describe, it, expect } from 'vitest';
import { createHeightField, NODATA } from '../heightField';
import { planeField } from '../testFields';
import { crossHatching, crossThresholds } from './crosshatch';
import { renderTerrain } from './index';
import { sampleGrid } from '../derived';

/** A grid of darkness rising left to right, 0 at the left edge, 1 at the right. */
const toneRamp = (w, h) => {
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) data[y * w + x] = x / (w - 1);
  return { width: w, height: h, data };
};

/** A slope falling to the south with a bend in it, so directions are defined. */
const hillside = (w = 100, h = 80) => {
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) data[y * w + x] = 500 - 4 * y + 20 * Math.sin(x / 12);
  return createHeightField({ width: w, height: h, data });
};

/** The share of the ink lying where the tone is at least `t`. */
const shareAbove = (lines, tone, t) => {
  let inside = 0;
  let total = 0;
  for (const l of lines) for (let i = 0; i < l.length; i += 2) {
    total += 1;
    if (sampleGrid(tone, l[i], l[i + 1]) >= t - 0.02) inside += 1;
  }
  return total ? inside / total : 1;
};

const meanAngle = (lines) => {
  // Mean undirected angle, degrees in [0, 180), by doubled-angle averaging.
  let c = 0;
  let s = 0;
  for (const l of lines) for (let i = 2; i < l.length; i += 2) {
    const a = Math.atan2(l[i + 1] - l[i - 1], l[i] - l[i - 2]);
    const len = Math.hypot(l[i + 1] - l[i - 1], l[i] - l[i - 2]);
    c += Math.cos(2 * a) * len;
    s += Math.sin(2 * a) * len;
  }
  const deg = (Math.atan2(s, c) / 2) * (180 / Math.PI);
  return (deg + 180) % 180;
};

describe('crossThresholds', () => {
  it('starts direction k of L at (k + 1) / (L + 1), clamped to 1..4', () => {
    expect(crossThresholds(3)).toEqual([0.25, 0.5, 0.75]);
    expect(crossThresholds(1)).toEqual([0.5]);
    expect(crossThresholds(9)).toHaveLength(4);
    expect(crossThresholds(0)).toHaveLength(1);
  });
});

describe('crossHatching', () => {
  const OPTIONS = { crossSpacing: 3, crossDirections: 3 };

  it('draws each direction only where the shadow is deep enough for it', () => {
    const field = hillside();
    const tone = toneRamp(field.width, field.height);
    const dirs = crossHatching(field, tone, OPTIONS);
    expect(dirs).toHaveLength(3);
    const thresholds = crossThresholds(3);
    dirs.forEach((lines, k) => {
      expect(lines.length, `direction ${k}`).toBeGreaterThan(0);
      expect(shareAbove(lines, tone, thresholds[k]), `direction ${k}`).toBeGreaterThan(0.98);
    });
    // Deeper directions cover less ground.
    const ink = dirs.map((lines) => lines.reduce((n, l) => n + l.length, 0));
    expect(ink[0]).toBeGreaterThan(ink[2]);
  });

  it('runs the first direction along the contours and the second down the slope', () => {
    // The slope falls along +y, so contours run along x (0°) and the fall line along y (90°).
    const field = hillside();
    const tone = { width: field.width, height: field.height, data: new Float32Array(field.width * field.height).fill(1) };
    const [along, down] = crossHatching(field, tone, { crossSpacing: 3, crossDirections: 2 });
    const a = meanAngle(along);
    expect(Math.min(a, 180 - a)).toBeLessThan(15);
    expect(Math.abs(meanAngle(down) - 90)).toBeLessThan(15);
  });

  it('rules straight lines at the angle and its offsets in the map view', () => {
    const field = planeField(60, 40, 0);
    const tone = { width: 60, height: 40, data: new Float32Array(60 * 40).fill(1) };
    const dirs = crossHatching(field, tone, { crossSpacing: 3, crossDirections: 4, crossStrokes: 'ruled', crossAngle: 0 });
    const angles = dirs.map(meanAngle);
    expect(angles[0] < 1 || angles[0] > 179).toBe(true);
    expect(angles[1]).toBeCloseTo(90, 0);
    expect(angles[2]).toBeCloseTo(45, 0);
    expect(angles[3]).toBeCloseTo(135, 0);
  });

  it('follows the ground instead of ruling in the camera view', () => {
    const field = hillside();
    const tone = toneRamp(field.width, field.height);
    const camera = crossHatching(field, tone, { ...OPTIONS, crossStrokes: 'ruled', cameraView: true });
    expect(camera).toEqual(crossHatching(field, tone, OPTIONS));
  });

  it('leaves light ground and holes white', () => {
    const field = hillside();
    const tone = toneRamp(field.width, field.height);
    for (let y = 0; y < field.height; ++y) for (let x = 60; x < 80; ++x) tone.data[y * field.width + x] = NODATA;
    const dirs = crossHatching(field, tone, OPTIONS);
    for (const lines of dirs) for (const l of lines) for (let i = 0; i < l.length; i += 2) {
      // A stroke ends on its last step, which may reach a fraction of a sample
      // past the last ground it could read.
      expect(l[i] < 60 || l[i] > 79.5, `x=${l[i]}`).toBe(true);
    }
    const blank = { width: field.width, height: field.height, data: new Float32Array(field.width * field.height) };
    expect(crossHatching(field, blank, OPTIONS).every((lines) => lines.length === 0)).toBe(true);
  });
});

describe('cross-hatch in the registry', () => {
  it('gives each direction its own pen, unweighted, lightest first', () => {
    // An uneven hill lit from the north-west, so there is shadow to hatch.
    const w = 120;
    const h = 90;
    const data = new Float32Array(w * h);
    for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) {
      const dx = (x - 60) / 18;
      const dy = (y - 40) / 25;
      data[y * w + x] = 900 * Math.exp(-(dx * dx + dy * dy) / 2);
    }
    const groups = renderTerrain(createHeightField({ width: w, height: h, data }), 'cross-hatch', { crossDirections: 4, groundCellSize: 30 });
    expect(groups.map((g) => g.slot)).toEqual(['cross-hatch', 'cross-hatch-2', 'cross-hatch-3', 'cross-hatch-4']);
    expect(groups.every((g) => g.weight === undefined)).toBe(true);
    expect(groups[0].polylines.length).toBeGreaterThan(0);
  });
});
