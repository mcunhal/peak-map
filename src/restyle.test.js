import { describe, it, expect } from 'vitest';
import { presentResult } from './restyle';
import { orderForPlotting } from './core/penPlan';

const line = [[[0, 0], [10, 0]]];
const machine = { drawSpeed: 50, travelSpeed: 100, penLiftTime: 0.2, minStrokeLength: 1 };
const plan = { machine, optimize: {}, title: 't' };

function made() {
  return {
    page: {},
    markers: [],
    layers: [
      { id: 'a', label: 'a', polylines: line, penColor: '#111111', penWidth: 0.3, penRef: 'algorithm:ridgeline' },
      { id: 'b', label: 'b', polylines: line, penColor: '#222222', penWidth: 0.3, penRef: 'algorithm:contours' },
      { id: 'tr', label: 'tr', polylines: line, penColor: '#00ff00', penWidth: 0.5 },
    ],
  };
}
const pens = (contours, ridge = { color: '#111111', width: 0.3 }) => ({
  terrain: { color: '#161616', width: 0.3 },
  algorithmPens: { contours, ridgeline: ridge },
  compass: { color: '#161616', width: 0.35 },
});

describe('presentResult', () => {
  it('applies the pens current at arrival', () => {
    const out = presentResult(made(), { pens: pens({ color: '#ff0000', width: 0.3 }), background: null }, plan);
    expect(out.layers.find((l) => l.id === 'b').penColor).toBe('#ff0000');
    expect(out.layers.find((l) => l.id === 'tr').penColor).toBe('#00ff00');
  });

  it('reorders when a pen becomes broad', () => {
    const style = { pens: pens({ color: '#222222', width: 1.0 }), background: null };
    const out = presentResult(made(), style, plan);
    expect(out.layers[out.layers.length - 1].id).toBe('b');
    expect(out.layers.map((l) => l.id)).toEqual(orderForPlotting(out.layers).map((l) => l.id));
  });

  it('pen plan follows the new pens', () => {
    const out = presentResult(made(), { pens: pens({ color: '#ff0000', width: 0.3 }), background: null }, plan);
    const colours = out.penPlan.plan.steps.map((s) => s.color);
    expect(colours).toContain('#ff0000');
    expect(colours).not.toContain('#222222');
    expect(out.metrics).toBeTruthy();
  });
});
