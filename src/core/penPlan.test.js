import { describe, it, expect } from 'vitest';
import { orderForPlotting, penPlan, shortStrokeShare, planText, lightness, colourName } from './penPlan';

const layer = (id, penColor, penWidth, polylines = [[0, 0, 10, 0]], extra = {}) => ({ id, label: id, penColor, penWidth, polylines, ...extra });

describe('plotting order', () => {
  it('goes light to dark, then fine to broad', () => {
    const order = orderForPlotting([
      layer('ridges', '#161616', 0.4),
      layer('shade', '#8c8c8c', 0.3),
      layer('fine-black', '#161616', 0.3),
    ]).map((l) => l.id);
    expect(order).toEqual(['shade', 'fine-black', 'ridges']);
  });

  it('puts broad pens last whatever their colour', () => {
    const order = orderForPlotting([
      layer('marker', '#bbbbbb', 1.0),
      layer('ink', '#000000', 0.3),
    ]).map((l) => l.id);
    expect(order).toEqual(['ink', 'marker']);
  });

  it('keeps layers sharing a pen together, in their original order', () => {
    const order = orderForPlotting([
      layer('contours', '#8a5a2b', 0.4),
      layer('rivers', '#1f5fa8', 0.4),
      layer('index', '#8a5a2b', 0.4, undefined, { passes: 2 }),
    ]).map((l) => l.id);
    expect(order.indexOf('index') - order.indexOf('contours')).toBe(1);
  });

  it('ranks colours by how light they are', () => {
    expect(lightness('#ffffff')).toBeCloseTo(1, 5);
    expect(lightness('#000')).toBeCloseTo(0, 5);
    expect(lightness('#8c8c8c')).toBeGreaterThan(lightness('#1f5fa8'));
  });
});

describe('pen plan', () => {
  it('has one step per pen, with a time for each and the changes between', () => {
    const layers = orderForPlotting([
      layer('ridges', '#161616', 0.4, [[0, 0, 100, 0], [0, 5, 100, 5]]),
      layer('shade', '#8c8c8c', 0.3, [[0, 0, 50, 0]]),
      layer('skyline', '#161616', 0.4, [[0, 10, 100, 10]]),
    ]);
    const plan = penPlan(layers, { drawSpeed: 50, travelSpeed: 100, penLiftTime: 0.5 });
    expect(plan.steps).toHaveLength(2);
    expect(plan.penChanges).toBe(1);
    expect(plan.steps[0].color).toBe('#8c8c8c');
    expect(plan.steps[1].layers.map((l) => l.id)).toEqual(['ridges', 'skyline']);
    expect(plan.steps[1].penDownMm).toBeCloseTo(300, 5);
    expect(plan.totalSeconds).toBeCloseTo(plan.steps[0].seconds + plan.steps[1].seconds, 6);
  });

  it('writes a plan a person can follow, with the passes', () => {
    const plan = penPlan([layer('index', '#8a5a2b', 0.4, [[0, 0, 10, 0]], { passes: 2 })]);
    const text = planText(plan, { title: 'Test' });
    expect(text).toMatch(/1\. brown 0\.4 mm/);
    expect(text).toMatch(/drawn 2 times/);
    expect(text).toMatch(/1 pen, 0 changes/);
  });
});

describe('short strokes', () => {
  it('warns past five percent, not counting dots', () => {
    expect(shortStrokeShare({ paths: 100, dots: 0, shortStrokes: 6 }).warn).toBe(true);
    expect(shortStrokeShare({ paths: 100, dots: 0, shortStrokes: 4 }).warn).toBe(false);
    expect(shortStrokeShare({ paths: 1000, dots: 900, shortStrokes: 4 }).share).toBeCloseTo(0.04, 6);
  });

  it('puts the warning in the plan', () => {
    const plan = penPlan([layer('a', '#000', 0.3)]);
    const text = planText(plan, { shortStrokes: { share: 0.12, warn: true, minStrokeLength: 1 } });
    expect(text).toMatch(/12% of strokes are shorter than 1 mm/);
  });
});

describe('colour names', () => {
  it('names the pens the presets use', () => {
    expect(colourName('#161616')).toBe('black');
    expect(colourName('#8c8c8c')).toBe('grey');
    expect(colourName('#1f5fa8')).toBe('blue');
    expect(colourName('#8a5a2b')).toBe('brown');
    expect(colourName('#c0392b')).toBe('red');
  });
});
