/**
 * The fixes from the 2026-11 review: smoothing, darkness against level ground,
 * tone hatching and stipple, Tanaka classes by stretch, streamlines that meet
 * their own path, and the short-stroke options.
 */
import { describe, it, expect } from 'vitest';
import { blurField, chaikin, arcLength } from './smooth';
import { createHeightField, NODATA, isNoData } from './heightField';
import { computeGradient, computeDarkness } from './derived';
import { gaussianHill, planeField, coneField } from './testFields';
import { toneHatching, ruledHatching, stipple, dotsAsPolylines } from './algorithms/tone';
import { smoothedShadeClasses } from './algorithms/contours';
import { evenlySpacedStreamlines } from './algorithms/streamlines';
import { handleShortStrokes, optimizeLayers, measurePlot, polylineLength } from './optimize';
import { renderTerrain } from './algorithms/index';

describe('blurField', () => {
  it('keeps a hole a hole, and does not bleed it inwards', () => {
    const width = 20, height = 20;
    const data = new Float32Array(width * height).fill(100);
    for (let y = 0; y < height; ++y) for (let x = 0; x < 5; ++x) data[y * width + x] = NODATA;
    const blurred = blurField(createHeightField({ width, height, data }), 2);
    expect(isNoData(blurred.get(2, 10))).toBe(true);
    // Land beside the hole keeps its value: the weights renormalise over land.
    expect(blurred.get(5, 10)).toBeCloseTo(100, 5);
  });

  it('removes single-sample noise', () => {
    const field = planeField(30, 30, 50);
    field.data[15 * 30 + 15] = 150;
    const blurred = blurField(field, 1.5);
    expect(blurred.get(15, 15)).toBeLessThan(60);
  });

  it('is a no-op at zero', () => {
    const field = gaussianHill(10, 10);
    expect(blurField(field, 0)).toBe(field);
  });
});

describe('chaikin', () => {
  it('keeps the end points of an open line', () => {
    const line = [0, 0, 10, 0, 10, 10, 20, 10];
    const out = chaikin(line, 2);
    expect(out.slice(0, 2)).toEqual([0, 0]);
    expect(out.slice(-2)).toEqual([20, 10]);
    expect(arcLength(out)).toBeLessThan(arcLength(line));
  });

  it('keeps a closed line closed', () => {
    const out = chaikin([0, 0, 10, 0, 10, 10, 0, 10, 0, 0], 2);
    expect(out.slice(0, 2)).toEqual(out.slice(-2));
  });
});

describe('computeDarkness', () => {
  it('is zero on level ground, where 1 - hillshade is not', () => {
    const dark = computeDarkness(computeGradient(planeField(10, 10, 300)));
    // Float32 storage leaves a residue of about 1e-7, not a tone.
    for (const v of dark.data) expect(v).toBeCloseTo(0, 5);
  });

  it('inks the face turned from the sun and not the one turned to it', () => {
    // Sun in the north-west: the north-west flank is lit, the south-east is not.
    const hill = gaussianHill(81, 81, 400);
    const dark = computeDarkness(computeGradient(hill), { azimuth: 315 });
    const at = (x, y) => dark.data[y * 81 + x];
    expect(at(25, 25)).toBe(0);
    expect(at(55, 55)).toBeGreaterThan(0.3);
  });
});

/** A darkness grid with a dark band down the middle, on a ramp to give direction. */
function bandScene(width = 120, height = 80) {
  const data = new Float32Array(width * height);
  const tone = new Float32Array(width * height);
  for (let y = 0; y < height; ++y) {
    for (let x = 0; x < width; ++x) {
      data[y * width + x] = y * 2 + Math.sin(x / 9) * 6;
      tone[y * width + x] = x > 40 && x < 80 ? 0.8 : 0;
    }
  }
  const field = createHeightField({ width, height, data });
  return { gradient: computeGradient(field), tone: { width, height, data: tone } };
}

describe('toneHatching', () => {
  it('draws only where there is tone', () => {
    const { gradient, tone } = bandScene();
    const lines = toneHatching(gradient, tone, { minSpacing: 2, maxSpacing: 6 });
    expect(lines.length).toBeGreaterThan(3);
    for (const line of lines) {
      for (let i = 0; i < line.length; i += 2) {
        expect(line[i]).toBeGreaterThan(38);
        expect(line[i]).toBeLessThan(82);
      }
    }
  });

  it('leaves no stroke shorter than its minimum length', () => {
    const { gradient, tone } = bandScene();
    const lines = toneHatching(gradient, tone, { minSpacing: 2, minLength: 5 });
    for (const line of lines) expect(arcLength(line)).toBeGreaterThanOrEqual(5);
  });

  it('stops a line that comes round to meet itself', () => {
    // Contour-following round a cone: without self-avoidance one line circles
    // the summit until the step limit.
    const cone = coneField(61, 61, 300);
    const tone = { width: 61, height: 61, data: new Float32Array(61 * 61).fill(0.5) };
    const lines = toneHatching(computeGradient(cone), tone, { minSpacing: 3, maxSpacing: 3 });
    const longest = Math.max(...lines.map(arcLength));
    // The longest ring a 61-sample sheet can hold is its own perimeter.
    expect(longest).toBeLessThan(Math.PI * 61 * 1.05);
  });
});

describe('ruledHatching', () => {
  it('is blank where there is no tone', () => {
    const tone = { width: 40, height: 40, data: new Float32Array(1600) };
    expect(ruledHatching(tone, { spacing: 2 })).toEqual([]);
  });
});

describe('stipple', () => {
  it('puts more dots where it is darker, never closer than the spacing', () => {
    const width = 100, height = 50;
    const data = new Float32Array(width * height);
    for (let y = 0; y < height; ++y) for (let x = 0; x < width; ++x) data[y * width + x] = x < 50 ? 0.2 : 0.9;
    const dots = stipple({ width, height, data }, { spacing: 2 });
    const left = dots.filter(([x]) => x < 50).length;
    const right = dots.length - left;
    expect(right).toBeGreaterThan(left * 2);
    for (let i = 0; i < Math.min(dots.length, 300); ++i) {
      for (let j = i + 1; j < Math.min(dots.length, 300); ++j) {
        expect(Math.hypot(dots[i][0] - dots[j][0], dots[i][1] - dots[j][1])).toBeGreaterThanOrEqual(2 - 1e-9);
      }
    }
  });

  it('gives the same dots for the same seed', () => {
    const tone = { width: 40, height: 40, data: new Float32Array(1600).fill(0.5) };
    expect(stipple(tone, { spacing: 2, seed: 3 })).toEqual(stipple(tone, { spacing: 2, seed: 3 }));
  });

  it('marks every dot with a visible dash', () => {
    const [line] = dotsAsPolylines([[10, 10]], 0.4);
    expect(polylineLength(line)).toBeCloseTo(0.4, 6);
  });
});

describe('the shading algorithm', () => {
  const hill = gaussianHill(80, 80, 1500);

  it('offers dots as a layer the short-stroke filter leaves alone', () => {
    const [group] = renderTerrain(hill, 'hillshade-hatching', { toneStyle: 'dots', dotSpacing: 2 });
    expect(group.dots).toBe(true);
    expect(group.polylines.length).toBeGreaterThan(10);
  });

  it('hatches along the contours, down the fall line, or at an angle', () => {
    for (const hatchDirection of ['contour', 'fall', 'angle']) {
      const [group] = renderTerrain(hill, 'hillshade-hatching', { hatchDirection, spacing: 1.5 });
      expect(group.polylines.length).toBeGreaterThan(0);
    }
  });
});

describe('smoothedShadeClasses', () => {
  it('does not flicker between classes along a line', () => {
    // Darkness that wobbles across the class boundary every sample.
    const width = 200, height = 3;
    const data = new Float32Array(width * height);
    for (let x = 0; x < width; ++x) for (let y = 0; y < height; ++y) data[y * width + x] = x % 2 ? 0.55 : 0.45;
    const line = [];
    for (let x = 0; x < width; ++x) line.push(x, 1);
    const groups = smoothedShadeClasses([line], { width, height, data }, { classes: 2, window: 3, minRun: 8 });
    const strokes = groups.reduce((n, g) => n + g.polylines.length, 0);
    expect(strokes).toBeLessThanOrEqual(2);
  });

  it('still changes class where the shade really changes', () => {
    const width = 200, height = 3;
    const data = new Float32Array(width * height);
    for (let x = 0; x < width; ++x) for (let y = 0; y < height; ++y) data[y * width + x] = x < 100 ? 0 : 0.9;
    const line = [];
    for (let x = 0; x < width; ++x) line.push(x, 1);
    const [light, , dark] = smoothedShadeClasses([line], { width, height, data }, { classes: 3 });
    expect(light.polylines.length).toBe(1);
    expect(dark.polylines.length).toBe(1);
  });
});

describe('contour-mode streamlines', () => {
  it('do not orbit a summit', () => {
    const cone = coneField(81, 81, 400);
    const lines = evenlySpacedStreamlines(computeGradient(cone), { separation: 4, mode: 'contour' });
    const longest = Math.max(...lines.map(arcLength));
    // One lap of the widest ring that fits, with slack; an orbit is many laps.
    expect(longest).toBeLessThan(Math.PI * 81 * 1.2);
  });
});

describe('handleShortStrokes', () => {
  const dashes = [
    [0, 0, 0.4, 0],
    [0.6, 0, 1.0, 0],
    [1.2, 0, 1.6, 0],
    [50, 50, 50.3, 50],
    [10, 10, 30, 10],
  ];

  it('keeps everything when asked to', () => {
    expect(handleShortStrokes(dashes, { minLength: 1, action: 'keep' })).toEqual(dashes);
  });

  it('drops only what is short', () => {
    expect(handleShortStrokes(dashes, { minLength: 1, action: 'drop' })).toEqual([[10, 10, 30, 10]]);
  });

  it('joins a run of dashes into one stroke, and leaves a lone one', () => {
    const out = handleShortStrokes(dashes, { minLength: 1, action: 'join', joinDistance: 0.5 });
    expect(out.length).toBe(3);
    const run = out.find((l) => l.includes(0.6));
    expect(polylineLength(run)).toBeCloseTo(1.6, 6);
  });

  it('drops what joining could not save', () => {
    const out = handleShortStrokes(dashes, { minLength: 1, action: 'join-or-drop', joinDistance: 0.5 });
    expect(out.length).toBe(2);
    for (const line of out) expect(polylineLength(line)).toBeGreaterThanOrEqual(1);
  });

  it('extends a short stroke to the minimum, along its own direction', () => {
    const [line] = handleShortStrokes([[5, 5, 5, 5.4]], { minLength: 1, action: 'extend' });
    expect(polylineLength(line)).toBeCloseTo(1, 6);
    expect(line[0]).toBeCloseTo(5, 9);
    expect(line[2]).toBeCloseTo(5, 9);
  });

  it('leaves a layer of dots alone, and counts it apart from short strokes', () => {
    const layers = [
      { id: 'dots', dots: true, polylines: [[0, 0, 0.2, 0], [5, 5, 5.2, 5]] },
      { id: 'lines', polylines: [[0, 10, 0.3, 10], [0, 20, 30, 20]] },
    ];
    const out = optimizeLayers(layers, { minStrokeLength: 1, shortStrokeAction: 'drop' });
    expect(out[0].polylines.length).toBe(2);
    expect(out[1].polylines.length).toBe(1);
    const metrics = measurePlot(layers, { minStrokeLength: 1 });
    expect(metrics.dots).toBe(2);
    expect(metrics.shortStrokes).toBe(1);
  });
});
