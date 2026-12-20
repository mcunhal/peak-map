import { describe, it, expect } from 'vitest';
import { ALGORITHMS } from './algorithms';
import { ALGORITHM_OPTION_KEYS } from './composite';
import { PARAM_INFO } from '../paramInfo';
import {
  SHEET_OPTION_KEYS, PEN_DEFAULT_KEYS, INTERNAL_OPTION_KEYS, optionsForLayer, defaultLayerOptions,
} from './layerOptions';

// Schema stateKeys with no PARAM_INFO entry, and why. 
const PARAM_INFO_EXCEPTIONS = [
  // One (i) explains both ends of the stroke length; its entry is hachureMinStroke.
  { stateKey: 'hachureMaxStroke', reason: 'shares the hachureMinStroke entry' },
];

const FAMILIES = ['lines', 'shading', 'water', 'rock', 'accents'];
const KINDS = ['number', 'choice', 'bool', 'blankable', 'text'];

describe('technique metadata', () => {
  for (const [id, algorithm] of Object.entries(ALGORITHMS)) {
    it(`${id} has a family, a pen slot and a well-formed schema`, () => {
      expect(FAMILIES).toContain(algorithm.family);
      // The first slot is the technique's id; further slots are `<id>-<name>`.
      expect(algorithm.pens[0]).toEqual({ slot: id, label: expect.any(String) });
      for (const pen of algorithm.pens.slice(1)) {
        expect(pen).toEqual({ slot: expect.stringMatching(new RegExp(`^${id}-[a-z0-9]+$`)), label: expect.any(String) });
      }
      expect(new Set(algorithm.pens.map((p) => p.slot)).size).toBe(algorithm.pens.length);
      for (const option of algorithm.options) {
        expect(KINDS).toContain(option.kind);
        expect(option.stateKey).toBeTruthy();
        expect('default' in option).toBe(true);
        if (option.kind === 'choice') expect(option.choices).toContain(option.default);
        if (option.kind === 'blankable') expect(option.default).toBe('');
      }
    });

    it(`${id}: every cache key is a schema, sheet or internal option, and no two overlap`, () => {
      const schema = algorithm.options.map((o) => o.key);
      const keys = ALGORITHM_OPTION_KEYS[id];
      expect(keys).toBeDefined();
      const unclassified = keys.filter(
        (k) => !schema.includes(k) && !SHEET_OPTION_KEYS.includes(k) && !INTERNAL_OPTION_KEYS.includes(k)
      );
      expect(unclassified).toEqual([]);
      const overlaps = [
        ...schema.filter((k) => SHEET_OPTION_KEYS.includes(k)),
        ...schema.filter((k) => INTERNAL_OPTION_KEYS.includes(k)),
        ...SHEET_OPTION_KEYS.filter((k) => INTERNAL_OPTION_KEYS.includes(k)),
      ];
      expect(overlaps).toEqual([]);
    });

    it(`${id}: every schema stateKey is explained in PARAM_INFO`, () => {
      for (const { stateKey } of algorithm.options) {
        if (PARAM_INFO_EXCEPTIONS.some((e) => e.stateKey === stateKey)) continue;
        expect(PARAM_INFO[stateKey], stateKey).toBeDefined();
      }
    });
  }

  it('pen defaults are real schema keys of some technique', () => {
    const all = Object.values(ALGORITHMS).flatMap((a) => a.options.map((o) => o.key));
    for (const key of PEN_DEFAULT_KEYS) expect(all).toContain(key);
  });
});

describe('optionsForLayer', () => {
  const sheet = { heightScale: 26, spacing: 0.6, dotSpacing: 0.6, dotLength: 0.05 };

  it('gives a layer with no overrides the sheet pen defaults', () => {
    const options = optionsForLayer(sheet, { technique: 'hillshade-hatching', options: {} });
    expect(options).toMatchObject({ spacing: 0.6, dotSpacing: 0.6, dotLength: 0.05, heightScale: 26 });
  });

  it('keeps a layer override when the sheet value changes', () => {
    const layer = { options: { spacing: 1.2 } };
    expect(optionsForLayer(sheet, layer).spacing).toBe(1.2);
    expect(optionsForLayer({ ...sheet, spacing: 0.3 }, layer).spacing).toBe(1.2);
    expect(optionsForLayer({ ...sheet, spacing: 0.3 }, { options: {} }).spacing).toBe(0.3);
  });

  it('does not mutate its inputs', () => {
    const layer = { options: { spacing: 1.2, count: 10 } };
    const sheetCopy = JSON.stringify(sheet);
    const layerCopy = JSON.stringify(layer);
    const out = optionsForLayer(sheet, layer);
    out.count = 99;
    expect(JSON.stringify(sheet)).toBe(sheetCopy);
    expect(JSON.stringify(layer)).toBe(layerCopy);
  });

  it('tolerates a layer with no options', () => {
    expect(optionsForLayer(sheet, {})).toEqual(sheet);
  });
});

describe('defaultLayerOptions', () => {
  it('excludes pen defaults and keeps derived keys', () => {
    const shading = defaultLayerOptions('hillshade-hatching');
    for (const key of PEN_DEFAULT_KEYS) expect(shading).not.toHaveProperty(key);
    expect(shading).toEqual({
      angle: 45, toneLevels: 4, toneStyle: 'hatch', hatchDirection: 'contour', toneThreshold: 0.06,
    });
    expect(defaultLayerOptions('ridgeline')).toEqual({ rowCount: 120, ridgeSpacing: '', bridgeGap: 1 });
  });

  it('carries the technique settings that leave the sheet', () => {
    expect(defaultLayerOptions('contours')).toEqual({ interval: '', count: 25 });
    expect(defaultLayerOptions('drainage')).toEqual({ riverCatchment: 0.1, lakes: true });
  });
});
