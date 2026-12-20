import { describe, it, expect } from 'vitest';
import { layerGeometryKey } from './layerKey';

const base = () => [
  { id: 'L1', name: 'Contours', technique: 'contours', enabled: true, options: { interval: 10, a: 1 }, mask: null, pens: { contours: { color: '#111', width: 0.3 } } },
  { id: 'L2', name: 'Hatch', technique: 'hatch', enabled: true, options: {}, mask: { kind: 'polygon', points: [[0, 0], [1, 1]] }, pens: { hatch: { color: '#222', width: 0.2 } } },
];

describe('layerGeometryKey', () => {
  const key = layerGeometryKey(base());
  it('ignores pens and names', () => {
    const l = base();
    l[0].pens.contours.color = '#fff';
    l[1].pens = {};
    l[0].name = 'Other';
    delete l[1].name;
    expect(layerGeometryKey(l)).toBe(key);
  });
  it('with penWidths, a width is geometry but a colour still is not', () => {
    const withWidths = layerGeometryKey(base(), { penWidths: true });
    const recoloured = base();
    recoloured[0].pens.contours.color = '#fff';
    recoloured[0].name = 'Other';
    expect(layerGeometryKey(recoloured, { penWidths: true })).toBe(withWidths);
    const wider = base();
    wider[0].pens.contours.width = 0.8;
    expect(layerGeometryKey(wider, { penWidths: true })).not.toBe(withWidths);
    expect(layerGeometryKey(wider)).toBe(key);
  });
  it('keeps a sea layer\'s pen widths in the key: its motifs are drawn for them', () => {
    const sea = (width) => [{ id: 'L3', technique: 'sea', enabled: true, options: {}, mask: null, pens: { sea: { color: '#111', width: 0.3 }, 'sea-motifs': { color: '#111', width } } }];
    expect(layerGeometryKey(sea(1))).not.toBe(layerGeometryKey(sea(0.3)));
    const recoloured = sea(0.3);
    recoloured[0].pens['sea-motifs'].color = '#f00';
    expect(layerGeometryKey(recoloured)).toBe(layerGeometryKey(sea(0.3)));
    // Other layers still ignore their pens without lettering.
    const wider = base();
    wider[0].pens.contours.width = 0.8;
    expect(layerGeometryKey(wider)).toBe(key);
  });
  it('is stable under key order, nested too', () => {
    const l = base().map((x) => Object.fromEntries(Object.entries(x).reverse()));
    l[0].options = { a: 1, interval: 10 };
    expect(layerGeometryKey(l)).toBe(key);
  });
  const changes = {
    id: (l) => { l[0].id = 'L9'; },
    technique: (l) => { l[0].technique = 'hatch'; },
    enabled: (l) => { l[1].enabled = false; },
    options: (l) => { l[0].options.interval = 50; },
    mask: (l) => { l[1].mask.points[1] = [2, 2]; },
    order: (l) => { l.reverse(); },
    'added layer': (l) => { l.push({ id: 'L3', technique: 'contours' }); },
  };
  for (const [what, change] of Object.entries(changes)) {
    it(`changes with ${what}`, () => {
      const l = base();
      change(l);
      expect(layerGeometryKey(l)).not.toBe(key);
    });
  }
  describe('with the mask shape the editor writes', () => {
    const masked = () => {
      const l = base();
      l[0].mask = { mode: 'include', elevation: [500, null], slope: null, polygons: [] };
      return l;
    };
    const maskKey = layerGeometryKey(masked());
    it('differs from no mask', () => {
      expect(maskKey).not.toBe(key);
    });
    for (const [what, change] of Object.entries({
      mode: (m) => { m.mode = 'exclude'; },
      elevation: (m) => { m.elevation = [500, 900]; },
      slope: (m) => { m.slope = [10, 30]; },
      polygons: (m) => { m.polygons = [[[0, 0], [1, 0], [1, 1]]]; },
    })) {
      it(`changes with the mask's ${what}`, () => {
        const l = masked();
        change(l[0].mask);
        expect(layerGeometryKey(l)).not.toBe(maskKey);
      });
    }
  });
  it('handles no layers', () => {
    expect(layerGeometryKey(undefined)).toBe('[]');
  });
});
