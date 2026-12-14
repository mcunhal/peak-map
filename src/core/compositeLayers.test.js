import { describe, it, expect } from 'vitest';
import { buildTerrainLayers } from './composite';
import { createPage, createPageMapper } from './page';
import { createHeightField } from './heightField';
import { fieldToLngLat } from '../dem/tileMath';

const BBOX = { west: -10, south: 40, east: -8, north: 42 };

/** Two hills under a low swell, with a bounding box so a track can be placed. */
function terrain(w = 90, h = 70) {
  const data = new Float32Array(w * h);
  const bump = (x, y, cx, cy, s, p) =>
    p * Math.exp(-(((x - cx) ** 2 + (y - cy) ** 2) / (2 * s * s)));
  for (let y = 0; y < h; ++y) {
    for (let x = 0; x < w; ++x) {
      data[y * w + x] =
        bump(x, y, w * 0.6, h * 0.35, w * 0.14, 1300) +
        bump(x, y, w * 0.3, h * 0.62, w * 0.11, 900) +
        60 * Math.sin(x / 9) * Math.cos(y / 11);
    }
  }
  return createHeightField({ width: w, height: h, data, bbox: BBOX });
}

const field = terrain();
const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });
const mapper = createPageMapper(page, field);

const SHEET = { heightScale: 25, smoothSteps: 1, occlude: true };
const PEN_A = { color: '#aa0000', width: 0.3 };
const PEN_B = { color: '#0000aa', width: 0.6 };

/** A request-form layer: the sheet's options under its own, one pen in its slot. */
const layer = (id, technique, options = {}, pen = null) => ({
  id,
  technique,
  options: { ...SHEET, ...options },
  pens: pen ? { [technique]: pen } : {},
});

const draw = (layers, extra = {}) =>
  buildTerrainLayers({ field, mapper, layers, sheetOptions: SHEET, ...extra });

const byId = (layers, id) => layers.find((l) => l.id === id);

describe('buildTerrainLayers with a list of layers', () => {
  it('draws two layers of one technique apart, each in its own pen', () => {
    const layers = draw([
      layer('L1', 'contours', { interval: 10 }, PEN_A),
      layer('L2', 'contours', { interval: 50 }, PEN_B),
    ]);
    expect(layers.map((l) => l.id)).toEqual(['contours@L1', 'contours@L2']);
    expect(layers.map((l) => l.label)).toEqual(['contours@L1', 'contours@L2']);
    const [fine, coarse] = layers;
    expect(fine.polylines.length).toBeGreaterThan(coarse.polylines.length);
    expect([fine.penColor, fine.penWidth]).toEqual([PEN_A.color, PEN_A.width]);
    expect([coarse.penColor, coarse.penWidth]).toEqual([PEN_B.color, PEN_B.width]);
    expect(fine.penRef).toBe('layer:L1/contours');
    expect(coarse.penRef).toBe('layer:L2/contours');
  });

  it('draws a second ridge-line layer when the sheet is draped', () => {
    const layers = draw(
      [
        layer('L1', 'ridgeline', { rowCount: 20 }, PEN_A),
        layer('L2', 'contours', { interval: 50 }, PEN_B),
        layer('L3', 'ridgeline', { rowCount: 50 }, { color: '#00aa00', width: 0.5 }),
      ],
      { drape: true }
    );
    const ids = layers.map((l) => l.id);
    expect(ids).toContain('ridgeline@L1');
    expect(ids).toContain('contours@L2');
    expect(ids).toContain('ridgeline@L3');
    const first = byId(layers, 'ridgeline@L1');
    const second = byId(layers, 'ridgeline@L3');
    expect(second.polylines.length).toBeGreaterThan(first.polylines.length);
    expect(second.penColor).toBe('#00aa00');
    expect(second.penRef).toBe('layer:L3/ridgeline');
  });

  it('keeps the plotting order it is given', () => {
    const layers = draw([
      layer('L2', 'contours', { interval: 50 }, PEN_B),
      layer('L1', 'contours', { interval: 10 }, PEN_A),
    ]);
    expect(layers.map((l) => l.id)).toEqual(['contours@L2', 'contours@L1']);
  });

  it('suffixes every group of a by-level layer, with no id shared between layers', () => {
    const layers = draw([
      layer('L1', 'contours-by-level', { interval: 20 }, PEN_A),
      layer('L2', 'contours-by-level', { interval: 40 }, PEN_B),
    ]);
    const ids = layers.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => id.endsWith('@L1')).length).toBeGreaterThan(0);
    expect(ids.filter((id) => id.endsWith('@L2')).length).toBeGreaterThan(0);
    expect(ids.every((id) => /^contour--?\d+@L[12]$/.test(id))).toBe(true);
    for (const l of layers) {
      expect(l.label).toBe(l.id);
      expect(l.penRef).toBe(`layer:${l.id.split('@')[1]}/contours-by-level`);
    }
  });

  it('falls back to the terrain pen for a layer with none of its own', () => {
    const [only] = draw([layer('L1', 'contours', { interval: 50 })], {
      pens: { terrain: { color: '#00aa00', width: 0.4 } },
    });
    expect([only.penColor, only.penWidth]).toEqual(['#00aa00', 0.4]);
  });

  describe('matches the old input, one layer per technique', () => {
    const legacyOptions = {
      ...SHEET, count: 12, interval: 40, rowCount: 20, spacing: 1.5, angle: 45, maxSpacing: 3,
    };
    const strip = (layers) =>
      layers.map((l) => ({
        id: l.id.replace(/@L\d+$/, ''),
        polylines: l.polylines,
        penWidth: l.penWidth,
        passes: l.passes,
        dots: l.dots,
      }));

    const cases = [
      ['contours', ['contours'], false],
      ['hachures', ['hachures'], false],
      ['hillshade-hatching', ['hillshade-hatching'], false],
      ['ridgeline', ['ridgeline'], false],
      ['drape of contours on ridgeline', ['contours', 'ridgeline'], true],
    ];
    for (const [name, ids, drape] of cases) {
      it(name, () => {
        const legacy = buildTerrainLayers({
          field, mapper, algorithmIds: ids, algorithmOptions: legacyOptions, drape,
        });
        const layers = buildTerrainLayers({
          field,
          mapper,
          layers: ids.map((id, i) => ({ id: `L${i + 1}`, technique: id, options: legacyOptions, pens: {} })),
          sheetOptions: legacyOptions,
          drape,
        });
        expect(legacy.length).toBeGreaterThan(0);
        expect(strip(layers)).toEqual(strip(legacy));
        // Legacy ids and penRefs are untouched: no suffix, `algorithm:<id>`.
        expect(legacy.every((l) => !l.id.includes('@') && l.penRef.startsWith('algorithm:'))).toBe(true);
        expect(layers.every((l) => l.penRef.startsWith('layer:L'))).toBe(true);
      });
    }
  });

  it('keeps the track layers as they are beside a ridge-line layer', () => {
    const points = [];
    for (let x = 2; x < field.width - 2; ++x) {
      const { lng, lat } = fieldToLngLat(BBOX, field.width, field.height, x + 0.5, 30.5);
      points.push({ lat, lon: lng, ele: null });
    }
    const track = { name: 'r', fileName: 'a.gpx', points };
    const args = { tracks: [track], trackMode: 'visible', pens: { tracks: [{ color: '#c1272d', width: 0.5 }] } };
    const layers = draw([layer('L3', 'ridgeline', { rowCount: 20 })], args);
    const legacy = buildTerrainLayers({
      field, mapper, algorithmIds: ['ridgeline'], algorithmOptions: { ...SHEET, rowCount: 20 }, ...args,
    });
    expect(layers.map((l) => l.id)).toEqual(['ridgeline@L3', ...legacy.slice(1).map((l) => l.id)]);
    const route = layers.find((l) => l.id.startsWith('route-'));
    expect(route).toBeTruthy();
    expect(route.id).not.toContain('@');
    expect(route.polylines).toEqual(legacy.find((l) => l.id.startsWith('route-')).polylines);
  });
});
