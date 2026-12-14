import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { settingsIndex, searchSettings, controlSelector, SETTING_STAGE, MAX_RESULTS, MASK_KEYS } from './settingsIndex';
import { PANEL_STAGES } from './panelStages';
import { PARAM_INFO } from './paramInfo';
import { ALGORITHMS } from './core/algorithms/index';
import { newLayer } from './layers';

const stateWith = (...techniques) => {
  const state = { nextLayerId: 1, layers: [], lookDown: 90 };
  for (const t of techniques) state.layers.push(newLayer(state, t));
  return state;
};

describe('SETTING_STAGE against the stage files', () => {
  const dir = join(__dirname, 'components/stages');
  const files = readdirSync(dir).filter((f) => f.endsWith('Stage.vue'));

  it('covers one file per stage', () => {
    expect(files.map((f) => f.replace('Stage.vue', '').toLowerCase()).sort())
      .toEqual(PANEL_STAGES.map((s) => s.id).sort());
  });

  for (const file of files) {
    const stage = file.replace('Stage.vue', '').toLowerCase();
    it(`lists every (i) of ${file} under '${stage}'`, () => {
      const keys = [...readFileSync(join(dir, file), 'utf-8').matchAll(/<param-info k='([^']+)'/g)].map((m) => m[1]);
      expect(keys.length).toBeGreaterThan(0);
      for (const key of keys) {
        // A setting shown on two stages is listed under the first in the rail.
        const owners = files.filter((f) => readFileSync(join(dir, f), 'utf-8').includes(`<param-info k='${key}'`))
          .map((f) => f.replace('Stage.vue', '').toLowerCase());
        const first = PANEL_STAGES.map((s) => s.id).find((id) => owners.includes(id));
        expect(SETTING_STAGE[key], key).toBe(first);
      }
    });
  }

  it('names only settings that exist, on real stages', () => {
    for (const [key, stage] of Object.entries(SETTING_STAGE)) {
      expect(PARAM_INFO[key], key).toBeTruthy();
      expect(PANEL_STAGES.map((s) => s.id), key).toContain(stage);
    }
  });
});

describe('settingsIndex', () => {
  it('has entries for every stage, each with a label and text', () => {
    const index = settingsIndex(stateWith());
    expect([...new Set(index.map((e) => e.stage))].sort()).toEqual(PANEL_STAGES.map((s) => s.id).sort());
    for (const e of index) {
      expect(e.label, e.key).toBeTruthy();
      expect(e.text, e.key).toBeTruthy();
      expect(e.layerId).toBeUndefined();
    }
  });

  it('adds every option of every layer, carrying the layer id and name', () => {
    const state = stateWith('contours', 'hachures', 'contours');
    state.layers[2].name = 'Fine contours';
    const own = settingsIndex(state).filter((e) => e.layerId);
    for (const layer of state.layers) {
      const keys = own.filter((e) => e.layerId === layer.id).map((e) => e.key);
      expect(keys).toEqual([...ALGORITHMS[layer.technique].options.map((o) => o.stateKey), ...MASK_KEYS]);
    }
    expect(own.filter((e) => e.layerId === 'L3').every((e) => e.layerName === 'Fine contours' && e.stage === 'layers')).toBe(true);
  });

  it('leaves out layer options the layer hides, and finds them when they apply', () => {
    const state = stateWith('hillshade-hatching');
    const keys = () => settingsIndex(state).filter((e) => e.layerId).map((e) => e.key);
    expect(keys()).not.toContain('dotSpacing');
    expect(keys()).not.toContain('hatchAngle');
    state.layers[0].options.toneStyle = 'dots';
    expect(keys()).toContain('dotSpacing');
    expect(keys()).not.toContain('hatchSpacing');
    state.layers[0].options.toneStyle = 'hatch';
    state.layers[0].options.hatchDirection = 'angle';
    expect(keys()).toContain('hatchAngle');
    state.lookDown = 40;
    expect(keys()).not.toContain('hatchAngle');
  });

  it('indexes every PARAM_INFO setting somewhere, on a sheet or in a schema', () => {
    const schemaKeys = new Set(Object.values(ALGORITHMS).flatMap((a) => a.options.map((o) => o.stateKey)));
    const missing = Object.keys(PARAM_INFO).filter((k) => !SETTING_STAGE[k] && !schemaKeys.has(k) && !MASK_KEYS.includes(k));
    expect(missing).toEqual([]);
  });
});

describe('searchSettings', () => {
  const index = [
    { key: 'a', label: 'Smoothing', text: 'Blurs the ground', stage: 'terrain' },
    { key: 'b', label: 'Light', text: 'Where the sun is. Smoothing does not change it.', stage: 'terrain' },
    { key: 'c', label: 'Terrain smoothing', text: 'Averages heights', stage: 'terrain' },
    { key: 'd', label: 'Line spacing', text: 'Distance between lines', stage: 'layers', layerId: 'L1' },
  ];

  it('returns nothing for an empty or blank query', () => {
    expect(searchSettings(index, '')).toEqual([]);
    expect(searchSettings(index, '   ')).toEqual([]);
    expect(searchSettings(index, undefined)).toEqual([]);
  });

  it('matches case-insensitively, label prefix first, then label, then explanation', () => {
    expect(searchSettings(index, 'SMOOTH').map((e) => e.key)).toEqual(['a', 'c', 'b']);
  });

  it('needs every word, in the label or the explanation', () => {
    expect(searchSettings(index, 'line distance').map((e) => e.key)).toEqual(['d']);
    expect(searchSettings(index, 'smoothing zebra')).toEqual([]);
  });

  it('keeps the layer id on a layer result and caps the list', () => {
    expect(searchSettings(index, 'spacing')[0].layerId).toBe('L1');
    const many = Array.from({ length: 30 }, (_, i) => ({ key: `k${i}`, label: `Thing ${i}`, text: '', stage: 'sheet' }));
    expect(searchSettings(many, 'thing')).toHaveLength(MAX_RESULTS);
    expect(MAX_RESULTS).toBe(12);
  });

  it('finds a real setting by its label and by its explanation', () => {
    const real = settingsIndex(stateWith('contours'));
    expect(searchSettings(real, 'look down')[0].key).toBe('lookDown');
    expect(searchSettings(real, 'interval')[0].layerId).toBe('L1');
    expect(searchSettings(real, 'aircraft').map((e) => e.key)).toContain('lookDown');
  });
});

describe('controlSelector', () => {
  it('points a layer option at its row inside the layer, and a sheet setting at its (i)', () => {
    const index = settingsIndex(stateWith('contours'));
    const option = index.find((e) => e.layerId);
    expect(controlSelector(option)).toBe(`[data-layer="${option.layerId}"] [data-option="${option.optionKey}"]`);
    expect(controlSelector(index.find((e) => e.key === 'lookDown'))).toBe('[data-info="lookDown"]');
  });

  it('names an option key that the layer editor really renders', () => {
    const entry = settingsIndex(stateWith('contours')).find((e) => e.layerId);
    expect(ALGORITHMS.contours.options.map((o) => o.key)).toContain(entry.optionKey);
  });
});

describe('masks in the search', () => {
  it('finds each layer\'s mask at its section heading', () => {
    const state = stateWith('contours', 'hachures');
    const found = searchSettings(settingsIndex(state), 'mask').filter((e) => e.key === 'maskMode');
    expect(found.map((e) => e.layerId)).toEqual(state.layers.map((l) => l.id));
    expect(controlSelector(found[0])).toBe(`[data-layer="${state.layers[0].id}"] [data-option="maskMode"]`);
  });
});
