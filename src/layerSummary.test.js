import { describe, it, expect } from 'vitest';
import { layerSummary, colorName } from './layerSummary';
import { newLayer } from './layers';

const sheet = () => ({ nextLayerId: 1, hatchSpacing: 0.6, dotSpacing: 0.5, dotLength: 0.05 });
const make = (technique, overrides) => newLayer(sheet(), technique, overrides);
const pen = (color, width, slot) => ({ pens: { [slot]: { color, width } } });

describe('colorName', () => {
  it('names the nearest palette colour', () => {
    expect(colorName('#161616')).toBe('black');
    expect(colorName('#000')).toBe('black');
    expect(colorName('#8b5a2b')).toBe('brown');
    expect(colorName('#996633')).toBe('brown');
    expect(colorName('#0000ff')).toBe('blue');
    expect(colorName('#ff0000')).toBe('red');
    expect(colorName('#00aa00')).toBe('green');
    expect(colorName('#ffa500')).toBe('orange');
    expect(colorName('#800080')).toBe('purple');
    expect(colorName('#999999')).toBe('grey');
  });
  it('gives back what it cannot read', () => {
    expect(colorName('nonsense')).toBe('nonsense');
  });
});

describe('layerSummary', () => {
  it('contours with an interval: interval in the schema units, then the pen', () => {
    const layer = make('contours', { options: { interval: 10 }, ...pen('#8b5a2b', 0.3, 'contours') });
    expect(layerSummary(layer, sheet())).toBe('10 m · 0.3 brown');
  });

  it('contours with a blank interval: the line count', () => {
    const layer = make('contours', { ...pen('#8b5a2b', 0.3, 'contours') });
    expect(layerSummary(layer, sheet())).toBe('25 lines · 0.3 brown');
  });

  it('ridge lines: count, or the distance when one is set', () => {
    expect(layerSummary(make('ridgeline'), sheet())).toBe('120 lines · 0.25 black');
    expect(layerSummary(make('ridgeline', { options: { ridgeSpacing: 1.5 } }), sheet())).toBe('1.5 mm · 0.25 black');
  });

  it('flow and hachure techniques: separation / spacing in mm', () => {
    expect(layerSummary(make('streamlines'), sheet())).toBe('4 mm · 0.25 black');
    expect(layerSummary(make('hachures-lehmann'), sheet())).toBe('1.1 mm · 0.25 black');
  });

  it('drainage: catchment share', () => {
    expect(layerSummary(make('drainage', pen('#0000ff', 0.4, 'drainage')), sheet())).toBe('0.1% rivers · 0.4 blue');
  });

  it('hatching uses the sheet value until the layer overrides it', () => {
    const state = sheet();
    const layer = newLayer(state, 'hillshade-hatching');
    expect(layerSummary(layer, state)).toBe('hatch 0.6 mm · 0.25 black');
    layer.options.spacing = 0.8;
    expect(layerSummary(layer, state)).toBe('hatch 0.8 mm · 0.25 black');
    layer.options.toneStyle = 'dots';
    expect(layerSummary(layer, state)).toBe('dots 0.5 mm · 0.25 black');
    layer.options.dotSpacing = 0.7;
    expect(layerSummary(layer, state)).toBe('dots 0.7 mm · 0.25 black');
  });

  it('summarises every technique without throwing', () => {
    for (const id of ['ridgeline', 'contours', 'contours-by-level', 'tanaka', 'streamlines', 'streamlines-contour',
      'hachures', 'hachures-lehmann', 'drainage', 'hillshade-hatching']) {
      expect(layerSummary(make(id), sheet()), id).toMatch(/ · \d/);
    }
  });

  it('says so when a layer is masked', () => {
    const layer = make('contours', { options: { interval: 10 }, ...pen('#8b5a2b', 0.3, 'contours') });
    layer.mask = { mode: 'include', elevation: [500, null], slope: null, polygons: [] };
    expect(layerSummary(layer, sheet())).toBe('10 m · 0.3 brown · masked');
  });

  it('does not, for a mask that limits nothing', () => {
    const layer = make('contours', { options: { interval: 10 }, ...pen('#8b5a2b', 0.3, 'contours') });
    layer.mask = { mode: 'include', elevation: null, slope: [null, ''], polygons: [] };
    expect(layerSummary(layer, sheet())).toBe('10 m · 0.3 brown');
  });
});
