import { describe, it, expect } from 'vitest';
import { SYMBOLS, symbolStrokes } from './symbols';
import { addMarkersToLayers } from './markers';
import { textLayers } from './text';
import { pointInPolygon } from './clip';

function bounds(polylines) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of polylines) {
    for (let i = 0; i < p.length; i += 2) {
      x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]);
      y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]);
    }
  }
  return { x0, y0, x1, y1, width: x1 - x0, height: y1 - y0 };
}

describe('symbolStrokes', () => {
  it('offers the eight symbols', () => {
    expect(SYMBOLS.map((s) => s.id)).toEqual(
      ['cross', 'circle', 'dot', 'triangle', 'square', 'star', 'flag', 'pin']
    );
  });

  for (const { id } of SYMBOLS) {
    it(`${id} is drawn to its size around its point`, () => {
      const b = bounds(symbolStrokes(id, 10));
      expect(Math.max(b.width, b.height)).toBeLessThanOrEqual(10.01);
      expect(Math.max(b.width, b.height)).toBeGreaterThan(5);
      if (id === 'flag' || id === 'pin') {
        // Stands on its point.
        expect(b.y1).toBeCloseTo(0, 6);
        expect(b.height).toBeCloseTo(10, 1);
      } else {
        expect(b.x0 + b.x1).toBeCloseTo(0, 0);
        expect(b.y0).toBeLessThan(0);
        expect(b.y1).toBeGreaterThan(0);
      }
    });
  }

  it('fills the dot closely enough for a 0.3 mm pen', () => {
    const rings = symbolStrokes('dot', 3).map((p) => Math.max(...p.filter((_, i) => i % 2 === 0)));
    rings.sort((a, b) => a - b);
    expect(rings[0]).toBeLessThanOrEqual(0.2);
    for (let i = 1; i < rings.length; ++i) expect(rings[i] - rings[i - 1]).toBeLessThanOrEqual(0.26);
  });

  it('refuses a symbol it does not have', () => {
    expect(() => symbolStrokes('skull', 4)).toThrow(/skull/);
  });
});

const drawable = { x: 10, y: 10, width: 200, height: 150 };
const stripes = Array.from({ length: 150 }, (_, i) => [10, 10.5 + i, 210, 10.5 + i]);
const layers = [{ id: 'ridgeline', penColor: '#000000', penWidth: 0.3, polylines: stripes }];
const marker = (extra) => ({ id: 1, lat: 40.5, lng: -7.5, symbol: 'square', size: 6, color: '#aa0000', width: 0.4, ...extra });
const place = (extra) => ({ x: 100, y: 80, visible: true, elevation: 1234.4, ...extra });

describe('addMarkersToLayers', () => {
  it('draws the symbol at its point, on its own pen, over cleared paper', () => {
    const { layers: out, report } = addMarkersToLayers(layers, [marker()], [place()], drawable);
    expect(report).toEqual([{ id: 1, status: 'drawn', elevation: 1234.4 }]);
    expect(out.map((l) => l.id)).toEqual(['ridgeline', 'symbols']);
    expect(out[1]).toMatchObject({ penColor: '#aa0000', penWidth: 0.4 });
    const b = bounds(out[1].polylines);
    expect([b.x0, b.x1, b.y0, b.y1]).toEqual([97, 103, 77, 83]);
    const inside = [97.1, 77.1, 102.9, 77.1, 102.9, 82.9, 97.1, 82.9];
    for (const line of out[0].polylines) {
      for (let t = 0; t <= 1; t += 0.002) {
        const x = line[0] + (line[2] - line[0]) * t;
        expect(pointInPolygon(inside, x, line[1])).toBe(false);
      }
    }
  });

  it('leaves out a marker that is hidden, unless told to always show it', () => {
    const hidden = addMarkersToLayers(layers, [marker()], [place({ visible: false })], drawable);
    expect(hidden.report[0].status).toBe('hidden');
    expect(hidden.layers).toEqual(layers);
    const shown = addMarkersToLayers(layers, [marker({ alwaysShow: true })], [place({ visible: false })], drawable);
    expect(shown.report[0].status).toBe('drawn');
  });

  it('says when a marker is off the sheet', () => {
    for (const where of [null, place({ x: 5 }), place({ y: 170 })]) {
      const out = addMarkersToLayers(layers, [marker()], [where], drawable);
      expect(out.report[0].status).toBe('off-sheet');
      expect(out.layers).toEqual(layers);
    }
  });

  it('keeps a symbol on the edge inside the margins', () => {
    const out = addMarkersToLayers([], [marker()], [place({ x: 10.5 })], drawable);
    expect(bounds(out.layers[0].polylines).x0).toBeGreaterThanOrEqual(10);
  });

  it('labels it, filling in the marker\'s own place and height', () => {
    const labelled = marker({ label: '{ele} m' });
    const out = addMarkersToLayers([], [labelled], [place()], drawable, { elevation: 9 });
    const symbol = addMarkersToLayers([], [marker()], [place()], drawable);
    const label = out.layers[0].polylines.slice(symbol.layers[0].polylines.length);
    // The same strokes as lettering "1234 m", to the right of the symbol.
    const expected = textLayers([{ text: '1234 m', size: 3.6 }], drawable).layers[0].polylines;
    expect(label.length).toBe(expected.length);
    const b = bounds(label);
    expect(b.x0).toBeGreaterThan(103);
    expect((b.y0 + b.y1) / 2).toBeCloseTo(80, 0);
  });

  it('puts the label on the left when the right has no room', () => {
    const out = addMarkersToLayers([], [marker({ label: 'Torre, the summit' })], [place({ x: 195 })], drawable);
    const b = bounds(out.layers[0].polylines);
    expect(b.x1).toBeCloseTo(198, 6);
    expect(b.x0).toBeLessThan(180);
  });

  it('shares a layer between markers on one pen', () => {
    const two = [marker(), marker({ id: 2 }), marker({ id: 3, color: '#0000aa' })];
    const out = addMarkersToLayers([], two, [place(), place({ x: 50 }), place({ x: 150 })], drawable);
    expect(out.layers.map((l) => l.id)).toEqual(['symbols-1', 'symbols-2']);
  });

  it('changes nothing with no markers', () => {
    expect(addMarkersToLayers(layers, undefined, [], drawable).layers).toBe(layers);
  });
});
