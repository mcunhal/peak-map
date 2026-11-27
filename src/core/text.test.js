import { describe, it, expect } from 'vitest';
import { layoutText, placeText, textLayers, addTextToLayers, FONT_IDS } from './text';
import { pointInPolygon } from './clip';

const bounds = (polylines) => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const line of polylines) {
    for (let i = 0; i < line.length; i += 2) {
      minX = Math.min(minX, line[i]);
      maxX = Math.max(maxX, line[i]);
      minY = Math.min(minY, line[i + 1]);
      maxY = Math.max(maxY, line[i + 1]);
    }
  }
  return { minX, minY, maxX, maxY };
};

describe('layoutText', () => {
  it('makes capitals exactly the size asked, in millimetres', () => {
    for (const font of FONT_IDS) {
      const { polylines } = layoutText('H', { font, size: 5 });
      const b = bounds(polylines);
      expect(b.maxY - b.minY).toBeCloseTo(5, 1);
      expect(b.minY).toBeCloseTo(0, 1);
    }
  });

  it('draws each letter as strokes, never as an outline', () => {
    // An I in a single-stroke sans is one vertical stroke.
    const { polylines } = layoutText('I', { size: 10 });
    expect(polylines.length).toBe(1);
    expect(polylines[0].length).toBe(4);
  });

  it('sets several lines one below the other', () => {
    const { lines, height } = layoutText('Serra\nda Estrela', { size: 4, lineSpacing: 1.5 });
    expect(lines).toHaveLength(2);
    expect(lines[1].y - lines[0].y).toBeCloseTo(6, 6);
    expect(height).toBeGreaterThan(6 + 4);
  });

  it('has the accents Portuguese needs', () => {
    const plain = layoutText('a', { size: 4 }).polylines.length;
    expect(layoutText('ã', { size: 4 }).polylines.length).toBeGreaterThan(plain);
    expect(layoutText('ç', { size: 4 }).polylines.length).toBeGreaterThan(0);
  });

  it('widens with tracking', () => {
    expect(layoutText('MAP', { tracking: 0.3 }).width).toBeGreaterThan(layoutText('MAP').width);
  });
});

describe('placeText', () => {
  const drawable = { x: 10, y: 10, width: 190, height: 277 };

  it('sits a bottom-right block inside the bottom-right corner', () => {
    const { polylines } = placeText({ text: 'Torre 1993 m', size: 4, anchor: 'bottom-right' }, drawable);
    const b = bounds(polylines);
    expect(b.maxX).toBeLessThanOrEqual(drawable.x + drawable.width + 1e-6);
    expect(b.maxX).toBeGreaterThan(drawable.x + drawable.width - 2);
    expect(b.maxY).toBeLessThanOrEqual(drawable.y + drawable.height + 1e-6);
  });

  it('centres a centred block', () => {
    const { polylines } = placeText({ text: 'MIDDLE', size: 6, anchor: 'centre' }, drawable);
    const b = bounds(polylines);
    expect((b.minX + b.maxX) / 2).toBeCloseTo(drawable.x + drawable.width / 2, 0);
  });

  it('nudges by the offset and turns about the anchor', () => {
    const base = bounds(placeText({ text: 'A', size: 5, anchor: 'top-left' }, drawable).polylines);
    const moved = bounds(placeText({ text: 'A', size: 5, anchor: 'top-left', dx: 7, dy: 3 }, drawable).polylines);
    expect(moved.minX - base.minX).toBeCloseTo(7, 6);
    expect(moved.minY - base.minY).toBeCloseTo(3, 6);
    const turned = bounds(placeText({ text: 'LONG LINE', size: 5, anchor: 'top-left', rotation: 90 }, drawable).polylines);
    // Turned a quarter clockwise, the line runs down the page.
    expect(turned.maxY - turned.minY).toBeGreaterThan(turned.maxX - turned.minX);
  });

  it('gives a cut-out that covers its own strokes', () => {
    const { polylines, cutouts } = placeText({ text: 'Clear', size: 5, anchor: 'top' }, drawable);
    for (const line of polylines) {
      for (let i = 0; i < line.length; i += 2) {
        expect(cutouts.some((ring) => pointInPolygon(ring, line[i], line[i + 1]))).toBe(true);
      }
    }
  });
});

describe('text on the sheet', () => {
  const drawable = { x: 0, y: 0, width: 100, height: 100 };

  it('is one layer per pen', () => {
    const { layers } = textLayers(
      [
        { text: 'one', color: '#000000', width: 0.3 },
        { text: 'two', color: '#000000', width: 0.3, anchor: 'bottom' },
        { text: 'three', color: '#aa0000', width: 0.3, anchor: 'centre' },
        { text: '   ' },
      ],
      drawable
    );
    expect(layers).toHaveLength(2);
  });

  it('clears the paper under it, unless told not to', () => {
    // A field of horizontal lines across the whole sheet.
    const field = [];
    for (let y = 0.5; y < 100; y += 1) field.push([0, y, 100, y]);
    const layers = [{ id: 'hatching', penColor: '#000', penWidth: 0.3, polylines: field }];
    const item = { text: 'TITLE', size: 8, anchor: 'centre' };
    const cleared = addTextToLayers(layers, [item], drawable);
    const kept = addTextToLayers(layers, [{ ...item, clear: false }], drawable);
    const count = (ls) => ls.find((l) => l.id === 'hatching').polylines.length;
    expect(count(cleared)).toBeGreaterThan(count(kept));
    expect(cleared.map((l) => l.id)).toContain('text');
  });
});
