import { describe, it, expect } from 'vitest';
import { layoutText, placeText, textLayers, addTextToLayers, pointOnSheet, FONT_IDS } from './text';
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

describe('perspective', () => {
  const drawable = { x: 10, y: 10, width: 190, height: 277 };
  const mid = { text: 'MIDDLE', size: 6, anchor: 'centre' };
  const size = (b) => ({ w: b.maxX - b.minX, h: b.maxY - b.minY });

  it('squashes the height by the compass squash, keeping the width and the centre', () => {
    const flat = bounds(placeText(mid, drawable, { lookDown: 90 }).polylines);
    const tilted = bounds(placeText(mid, drawable, { lookDown: 30 }).polylines);
    expect(size(tilted).w).toBeCloseTo(size(flat).w, 6);
    expect(size(tilted).h).toBeCloseTo(size(flat).h * 0.5, 6);
    // Squashed about the anchor: the ink's offset from it shrinks by the same half.
    const anchorY = drawable.y + drawable.height / 2;
    const offset = (b) => (b.minY + b.maxY) / 2 - anchorY;
    expect(offset(tilted)).toBeCloseTo(offset(flat) * 0.5, 6);
  });

  it('floors the squash like the compass does', () => {
    const flat = bounds(placeText(mid, drawable, { lookDown: 90 }).polylines);
    const grazing = bounds(placeText(mid, drawable, { lookDown: 5 }).polylines);
    expect(size(grazing).h).toBeCloseTo(size(flat).h * 0.35, 6);
  });

  it('lets an item override the view, and treats an empty one as "follow the view"', () => {
    const flat = bounds(placeText(mid, drawable, { lookDown: 90 }).polylines);
    const own = bounds(placeText({ ...mid, perspective: 90 }, drawable, { lookDown: 30 }).polylines);
    expect(size(own).h).toBeCloseTo(size(flat).h, 6);
    for (const empty of ['', null, undefined]) {
      const followed = bounds(placeText({ ...mid, perspective: empty }, drawable, { lookDown: 30 }).polylines);
      expect(size(followed).h).toBeCloseTo(size(flat).h * 0.5, 6);
    }
    // Zero is an angle, not "unset": it squashes to the floor.
    const zero = bounds(placeText({ ...mid, perspective: 0 }, drawable, { lookDown: 90 }).polylines);
    expect(size(zero).h).toBeCloseTo(size(flat).h * 0.35, 6);
  });

  it('is unchanged without a look-down angle, which is how symbol labels call it', () => {
    expect(placeText(mid, drawable)).toEqual(placeText(mid, drawable, { lookDown: 90 }));
  });

  it('squashes after turning, so a label running down the page gets shorter', () => {
    const item = { text: 'LONG LINE', size: 5, anchor: 'top-left', rotation: 90 };
    const flat = size(bounds(placeText(item, drawable, { lookDown: 90 }).polylines));
    const tilted = size(bounds(placeText(item, drawable, { lookDown: 30 }).polylines));
    expect(tilted.h).toBeCloseTo(flat.h * 0.5, 6);
    expect(tilted.w).toBeCloseTo(flat.w, 6);
  });

  it('keeps the clear paper over the squashed, turned letters', () => {
    const item = { text: 'Clear', size: 5, anchor: 'centre', rotation: 30 };
    const { polylines, cutouts } = placeText(item, drawable, { lookDown: 30 });
    for (const line of polylines) {
      for (let i = 0; i < line.length; i += 2) {
        expect(cutouts.some((ring) => pointInPolygon(ring, line[i], line[i + 1]))).toBe(true);
      }
    }
  });

  it('reaches the layers through textLayers', () => {
    const [flat] = textLayers([mid], drawable, { lookDown: 90 }).layers;
    const [tilted] = textLayers([mid], drawable, { lookDown: 30 }).layers;
    expect(size(bounds(tilted.polylines)).h).toBeCloseTo(size(bounds(flat.polylines)).h * 0.5, 6);
  });
});

describe('placing at a spot', () => {
  const drawable = { x: 10, y: 10, width: 190, height: 277 };

  it('puts the chosen point of the block on the spot, from the drawable top-left', () => {
    const corner = bounds(placeText({ text: 'A', size: 5, anchor: 'top-left', at: { x: 50, y: 40 } }, drawable).polylines);
    expect(corner.minX).toBeCloseTo(60, 0);
    expect(corner.minY).toBeCloseTo(50, 0);
    const centred = bounds(placeText({ text: 'MIDDLE', size: 6, anchor: 'centre', at: { x: 50, y: 40 } }, drawable).polylines);
    expect((centred.minX + centred.maxX) / 2).toBeCloseTo(60, 0);
    // The block's box includes room for descenders, so its ink sits a little high.
    expect(Math.abs((centred.minY + centred.maxY) / 2 - 50)).toBeLessThan(2);
  });

  it('still nudges from the spot', () => {
    const a = bounds(placeText({ text: 'A', size: 5, anchor: 'top-left', at: { x: 50, y: 40 } }, drawable).polylines);
    const b = bounds(placeText({ text: 'A', size: 5, anchor: 'top-left', at: { x: 50, y: 40 }, dx: 5, dy: -2 }, drawable).polylines);
    expect(b.minX - a.minX).toBeCloseTo(5, 6);
    expect(b.minY - a.minY).toBeCloseTo(-2, 6);
  });

  it('falls back to the anchor when the spot is not a pair of numbers', () => {
    const plain = placeText({ text: 'A', size: 5, anchor: 'bottom-right' }, drawable);
    for (const at of [null, { x: NaN, y: 1 }, { x: 1 }, 'x']) {
      expect(placeText({ text: 'A', size: 5, anchor: 'bottom-right', at }, drawable)).toEqual(plain);
    }
  });
});

describe('pointOnSheet', () => {
  const target = { x: 100, y: 200, width: 100, height: 200 };
  const drawable = { width: 190, height: 277 };

  it('turns a pixel on the drawn sheet into millimetres from its top-left', () => {
    expect(pointOnSheet(150, 250, target, drawable)).toEqual({ x: 95, y: 69.3 });
    expect(pointOnSheet(100, 200, target, drawable)).toEqual({ x: 0, y: 0 });
  });

  it('keeps a click in the margin inside the drawable area', () => {
    expect(pointOnSheet(10, 10, target, drawable)).toEqual({ x: 0, y: 0 });
    expect(pointOnSheet(999, 999, target, drawable)).toEqual({ x: 190, y: 277 });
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
