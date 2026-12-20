import { describe, it, expect } from 'vitest';
import schema from './schema/v1.json';
import { validateSettings } from './validate';

const base = () => {
  const settings = structuredClone(schema.defaults);
  settings.layers = [{
    id: 'L1', technique: 'contours', name: 'Contours', enabled: true, options: { interval: 50 },
    pens: { contours: { color: '#112233', width: 0.3 } }, mask: null,
  }];
  settings.nextLayerId = 2;
  return settings;
};
const check = (patch) => validateSettings({ ...base(), ...patch }, schema);
const textItem = (over = {}) => ({
  id: 1, text: 'Hi', font: 'sans', size: 4, anchor: 'top-left', at: null, dx: 0, dy: 0,
  rotation: 0, perspective: '', color: '#161616', width: 0.25, clear: true, ...over,
});
const marker = (over = {}) => ({
  id: 1, coords: '40.3, -7.6', symbol: 'triangle', size: 4, color: '#161616', width: 0.25,
  label: '', alwaysShow: false, ...over,
});

describe('validateSettings', () => {
  it('leaves a well formed link as it was', () => {
    const settings = { ...base(), textItems: [textItem()], markers: [marker()], heightScale: 31 };
    expect(validateSettings(settings, schema)).toEqual(settings);
  });

  it('does not change its input', () => {
    const settings = base();
    settings.paperColor = 'red';
    validateSettings(settings, schema);
    expect(settings.paperColor).toBe('red');
  });

  describe('numbers must be finite', () => {
    it('a non-finite setting keeps its default', () => {
      expect(check({ heightScale: Infinity }).heightScale).toBe(schema.defaults.heightScale);
      expect(check({ margin: NaN }).margin).toBe(schema.defaults.margin);
    });
    it('also inside an object', () => {
      const flyCamera = { x: 1, y: Infinity };
      expect(check({ flyCamera }).flyCamera).toBeNull();
    });
    it('a layer option that is not finite falls back, a pen width too', () => {
      const settings = base();
      settings.layers[0].options.interval = Infinity;
      settings.layers[0].pens.contours.width = Infinity;
      const [layer] = validateSettings(settings, schema).layers;
      expect(layer.options.interval).toBe(schema.techniques.find((t) => t.name === 'contours').optionDefaults.interval);
      expect(layer.pens.contours.width).toBe(schema.pen.width);
    });
  });

  describe('colours must be #rgb or #rrggbb', () => {
    for (const bad of ['url(https://x)', 'red', '#12', '#1234567', '#rrggbb', '', 5, null, '#12345678']) {
      it(`refuses ${JSON.stringify(bad)} as a setting's colour`, () => {
        for (const key of ['terrainPenColor', 'compassColor', 'paperColor']) {
          expect(check({ [key]: bad })[key], key).toBe(schema.defaults[key]);
        }
        expect(check({ skylinePen: { color: bad, width: 0.9 } }).skylinePen).toEqual({ color: schema.defaults.skylinePen.color, width: 0.9 });
      });
    }
    it('accepts short and long hex in either case', () => {
      expect(check({ paperColor: '#FfF' }).paperColor).toBe('#FfF');
      expect(check({ paperColor: '#a1B2c3' }).paperColor).toBe('#a1B2c3');
    });
    it('refuses url(https://x) as a layer pen colour', () => {
      const settings = base();
      settings.layers[0].pens.contours.color = 'url(https://x)';
      expect(validateSettings(settings, schema).layers[0].pens.contours.color).toBe(schema.pen.color);
    });
    it('refuses it on text and symbols by dropping them', () => {
      const out = check({ textItems: [textItem({ color: 'url(https://x)' }), textItem({ id: 2 })], markers: [marker({ color: 'blue' })] });
      expect(out.textItems.map((t) => t.id)).toEqual([2]);
      expect(out.markers).toEqual([]);
    });
  });

  describe('list elements are shape-checked', () => {
    it('drops text items with a missing or mistyped field', () => {
      const out = check({
        textItems: [textItem(), textItem({ id: 2, size: '4' }), textItem({ id: 3, text: 5 }), 'x', null,
          textItem({ id: 4, at: { x: 1 } }), textItem({ id: 5, clear: 'yes' }), textItem({ id: 6, at: { x: 1, y: 2 } })],
      });
      expect(out.textItems.map((t) => t.id)).toEqual([1, 6]);
    });
    it('drops symbols with a missing or mistyped field', () => {
      const out = check({ markers: [marker(), marker({ id: 2, size: Infinity }), marker({ id: 3, coords: 7 }), marker({ id: 4, alwaysShow: 1 })] });
      expect(out.markers.map((m) => m.id)).toEqual([1]);
    });
    it('a list that is not a list becomes empty', () => {
      expect(check({ textItems: 'x' }).textItems).toEqual([]);
    });
    it('caps how many there are', () => {
      const many = Array.from({ length: 500 }, (_, i) => textItem({ id: i }));
      expect(check({ textItems: many }).textItems).toHaveLength(200);
    });
    it('layer masks are rebuilt from their well formed parts', () => {
      const settings = base();
      settings.layers[0].mask = {
        mode: 'bogus', elevation: [null, 600], slope: ['x', 3],
        polygons: [[[0, 0], [1, 0], [1, 1]], [[0, 0], [1, 'a']], 'ring', [[0, Infinity]]],
      };
      expect(validateSettings(settings, schema).layers[0].mask).toEqual({
        mode: 'include', elevation: [null, 600], slope: null, polygons: [[[0, 0], [1, 0], [1, 1]]],
      });
    });
    it('a mask that is not an object is no mask', () => {
      const settings = base();
      settings.layers[0].mask = 'everything';
      expect(validateSettings(settings, schema).layers[0].mask).toBeNull();
    });
  });

  describe('settings that scale render cost stop at the panel\'s own maximum', () => {
    const cases = {
      detail: [1600, 1601], weightPasses: [6, 7], cameraMaxDistanceKm: [3000, 3001], depthBands: [3, 4],
      cameraAltitude: [200000, 200001], heightScale: [120, 121], compassRadius: [40, 41], margin: [60, 61], letteringGap: [10, 11],
    };
    for (const [key, [ok, over]] of Object.entries(cases)) {
      it(key, () => {
        expect(check({ [key]: ok })[key]).toBe(ok);
        expect(check({ [key]: over })[key]).toBe(schema.defaults[key]);
      });
    }
    it('and the spacings do not go below the panel\'s minimum', () => {
      expect(check({ hatchSpacing: 0.2 }).hatchSpacing).toBe(0.2);
      expect(check({ hatchSpacing: 0.0001 }).hatchSpacing).toBe(schema.defaults.hatchSpacing);
      expect(check({ dotSpacing: 0.01 }).dotSpacing).toBe(schema.defaults.dotSpacing);
    });
  });

  it('keeps the layers numbered and counts them', () => {
    const out = check({});
    expect(out.layers.map((l) => l.id)).toEqual(['L1']);
    expect(out.nextLayerId).toBe(2);
  });
});
