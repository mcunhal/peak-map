import { describe, it, expect } from 'vitest';
import { resolvePen, applyPens } from './pens';
import { addCompassToLayers } from './compass';
import { createPage } from './page';

describe('resolvePen', () => {
  const terrain = { color: '#111111', width: 0.4 };
  const ridge = { color: '#222222', width: 0.5 };
  const sky = { color: '#333333', width: 0.6 };

  it('uses the algorithm pen first', () => {
    expect(resolvePen('algorithm:x', { terrain, algorithmPens: { x: ridge } })).toEqual(ridge);
  });
  it('falls back to the terrain pen', () => {
    expect(resolvePen('algorithm:x', { terrain, algorithmPens: {} })).toEqual(terrain);
    expect(resolvePen('algorithm:x', { terrain })).toEqual(terrain);
  });
  it('falls back to the default pen', () => {
    expect(resolvePen('algorithm:x', {})).toEqual({ color: '#161616', width: 0.3 });
  });
  it('skyline prefers its own pen', () => {
    expect(resolvePen('skyline', { algorithmPens: { skyline: sky, ridgeline: ridge } })).toEqual(sky);
  });
  it('skyline falls back to the ridgeline pen, then as ridgeline does', () => {
    expect(resolvePen('skyline', { algorithmPens: { ridgeline: ridge } })).toEqual(ridge);
    expect(resolvePen('skyline', { terrain })).toEqual(terrain);
    expect(resolvePen('skyline', {})).toEqual({ color: '#161616', width: 0.3 });
  });
  it('compass takes the compass pen, with its own defaults', () => {
    expect(resolvePen('compass', { compass: sky })).toEqual(sky);
    expect(resolvePen('compass', {})).toEqual({ color: '#161616', width: 0.35 });
    expect(resolvePen('compass', { compass: { color: '#abcdef' } })).toEqual({ color: '#abcdef', width: 0.35 });
  });
  it('returns null for an unknown ref', () => {
    expect(resolvePen('nope', {})).toBeNull();
  });
});

describe('applyPens', () => {
  const pens = { algorithmPens: { a: { color: '#aa0000', width: 0.8 } } };

  it('returns a layer without penRef as the same object', () => {
    const track = { id: 't', penColor: '#000', penWidth: 0.5, polylines: [] };
    expect(applyPens([track], pens)[0]).toBe(track);
  });
  it('recolours and re-widths a tagged layer, sharing polylines', () => {
    const layer = { id: 'a', penRef: 'algorithm:a', penColor: '#000', penWidth: 0.3, passes: 2, polylines: [[0, 0, 1, 1]] };
    const [out] = applyPens([layer], pens);
    expect(out).not.toBe(layer);
    expect(out).toMatchObject({ penColor: '#aa0000', penWidth: 0.8, passes: 2 });
    expect(out.polylines).toBe(layer.polylines);
    expect(layer.penColor).toBe('#000');
  });
  it('keeps the width of a widthFromWeight layer', () => {
    const layer = { id: 'a', penRef: 'algorithm:a', widthFromWeight: true, penColor: '#000', penWidth: 0.43, polylines: [] };
    const [out] = applyPens([layer], pens);
    expect(out.penColor).toBe('#aa0000');
    expect(out.penWidth).toBe(0.43);
  });
});

describe('the compass layer', () => {
  it('carries penRef compass and restyles to the compass pen', () => {
    const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });
    const make = (pen) => addCompassToLayers([], page, { show: true, radius: 12, corner: 'bottom-right', ...pen });
    const a = make({ color: '#111111', width: 0.2 });
    const b = make({ color: '#222222', width: 0.7 });
    const layer = a.find((l) => l.id === 'compass');
    expect(layer.penRef).toBe('compass');
    expect(applyPens(a, { compass: { color: '#222222', width: 0.7 } })).toEqual(b);
  });
});

describe('resolvePen for layers', () => {
  const terrain = { color: '#111111', width: 0.4 };
  const p1 = { color: '#aa0000', width: 0.3 };
  const p2 = { color: '#0000aa', width: 0.6 };
  const sky = { color: '#00aa00', width: 0.9 };
  const layers = [
    { id: 'L1', technique: 'contours', name: 'x', pens: { contours: p1 } },
    { id: 'L2', technique: 'ridgeline', pens: { ridgeline: p2 } },
    { id: 'L3', technique: 'contours', pens: {} },
  ];

  it('gives each layer of one technique its own pen', () => {
    expect(resolvePen('layer:L1/contours', { terrain, layers })).toEqual(p1);
    expect(resolvePen('layer:L2/ridgeline', { terrain, layers })).toEqual(p2);
  });
  it('falls back to terrain, then the default, as layerRecord does', () => {
    expect(resolvePen('layer:L3/contours', { terrain, layers })).toEqual(terrain);
    expect(resolvePen('layer:L1/other', { terrain, layers })).toEqual(terrain);
    expect(resolvePen('layer:L3/contours', { layers })).toEqual({ color: '#161616', width: 0.3 });
  });
  it('treats an unknown layer, or no layers, as terrain', () => {
    expect(resolvePen('layer:L9/contours', { terrain, layers })).toEqual(terrain);
    expect(resolvePen('layer:L1/contours', { terrain })).toEqual(terrain);
    expect(resolvePen('layer:L1/contours', {})).toEqual({ color: '#161616', width: 0.3 });
  });
  it('resolves the skyline: own pen, old pen, first ridge-line layer, terrain', () => {
    expect(resolvePen('skyline', { skyline: sky, terrain, layers })).toEqual(sky);
    expect(resolvePen('skyline', { algorithmPens: { skyline: p1 }, terrain, layers })).toEqual(p1);
    expect(resolvePen('skyline', { terrain, layers })).toEqual(p2);
    expect(resolvePen('skyline', { terrain, layers: [layers[0]] })).toEqual(terrain);
    expect(resolvePen('skyline', { algorithmPens: { ridgeline: p1 }, terrain })).toEqual(p1);
  });
});
