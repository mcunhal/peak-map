import { describe, it, expect } from 'vitest';
import appState from './appState';
import { GEOMETRY_INPUTS, MIXED_INPUTS, STYLE_INPUTS, PREVIEW_INPUTS, NOT_INPUTS } from './renderInputs';
import { SAVED_KEYS, NOT_SAVED_INPUTS, VERSION, MAX_BLOB_BYTES, snapshotSettings, restoreSettings, nextIdAfter, storeSettings, loadSaved } from './persist';
import { reserveTrackIds, makeTrackFile } from './gpx/trackFiles';

/** A copy of the defaults, so one test's restore does not leak into the next. */
const fresh = () => structuredClone(appState);
const roundTrip = (state) => JSON.parse(JSON.stringify(snapshotSettings(state)));

/** A stand-in for `window.localStorage` for the duration of `fn`. */
function withStorage(storage, fn) {
  globalThis.window = { localStorage: storage };
  try {
    fn();
  } finally {
    delete globalThis.window;
  }
}

describe('persisted settings', () => {
  it('every render input is saved or listed as not saved', () => {
    const inputs = [...GEOMETRY_INPUTS, ...MIXED_INPUTS, ...STYLE_INPUTS, ...PREVIEW_INPUTS, ...NOT_INPUTS];
    const forgotten = inputs.filter((k) => !SAVED_KEYS.includes(k) && !NOT_SAVED_INPUTS.includes(k));
    expect(forgotten).toEqual([]);
  });

  it('never saves runtime or derived state', () => {
    const never = ['renderLog', 'cameraInfo', 'algorithms', 'demSources', 'papers', 'themes', 'error', 'exporting', 'frame',
      'viewMode', 'dragging', 'previewDraft', 'picking', 'drawingMaskFor', 'windowWidth', 'settingsDocked', 'sizeDirty',
      'renderProgress', 'flyRaised', 'exportStale', 'angle', 'penProfiles', 'metrics', 'penPlan', 'linkNotices', 'linkCopied'];
    expect(SAVED_KEYS.filter((k) => never.includes(k))).toEqual([]);
  });

  it('every saved key is a real setting', () => {
    expect(SAVED_KEYS.filter((k) => !(k in appState))).toEqual([]);
  });

  it('round trips settings, layers, text and markers', () => {
    const a = fresh();
    a.paper = 'A4';
    a.lookDown = 35;
    a.shouldDraw = true;
    a.layers[0].options.lineCount = 77;
    a.layers[0].pens.ridgeline.color = '#ff0000';
    a.markers = [{ id: 4, coords: '1, 2', symbol: 'triangle', size: 4, color: '#000', width: 0.3, label: 'Top', alwaysShow: true }];
    a.textItems = [{ id: 2, text: 'Hi' }];
    const b = fresh();
    expect(restoreSettings(b, roundTrip(a))).toBe(true);
    for (const key of SAVED_KEYS) {
      if (key !== 'nextLayerId') expect(b[key], key).toEqual(a[key]);
    }
  });

  it('ignores unknown keys', () => {
    const b = fresh();
    const blob = roundTrip(b);
    blob.settings.nonsense = 5;
    blob.settings.renderLog = ['x'];
    restoreSettings(b, blob);
    expect(b.nonsense).toBeUndefined();
    expect(b.renderLog).toEqual([]);
  });

  it('keeps defaults for keys missing from the blob', () => {
    const b = fresh();
    restoreSettings(b, { version: VERSION, settings: { paper: 'A5' } });
    expect(b.paper).toBe('A5');
    expect(b.margin).toBe(appState.margin);
    expect(b.layers).toEqual(appState.layers);
  });

  it('ignores a value of the wrong type', () => {
    const b = fresh();
    restoreSettings(b, { version: VERSION, settings: {
      markers: 'oops', textItems: { a: 1 }, margin: 'wide', layers: 'x', skylinePen: [], showCompass: 1, paper: 'A99',
    } });
    expect(b.markers).toEqual([]);
    expect(b.textItems).toEqual([]);
    expect(b.margin).toBe(appState.margin);
    expect(b.layers).toEqual(appState.layers);
    expect(b.skylinePen).toEqual(appState.skylinePen);
    expect(b.showCompass).toBe(appState.showCompass);
    expect(b.paper).toBe(appState.paper);
  });

  it('ignores a blob of another version', () => {
    const b = fresh();
    expect(restoreSettings(b, { version: VERSION + 1, settings: { paper: 'A5' } })).toBe(false);
    expect(restoreSettings(b, { settings: { paper: 'A5' } })).toBe(false);
    expect(restoreSettings(b, null)).toBe(false);
    expect(b.paper).toBe(appState.paper);
  });

  it('drops a layer of a technique that no longer exists', () => {
    const b = fresh();
    const gone = { ...b.layers[0], id: 'L9', technique: 'lidar' };
    restoreSettings(b, { version: VERSION, settings: { layers: [gone] } });
    expect(b.layers).toEqual(appState.layers);
  });

  it('turns an old sea layer\'s sailboats, rowing boats and steamships into boats', () => {
    const b = fresh();
    const sea = {
      id: 'L4', technique: 'sea', name: 'Sea', pens: {},
      options: { seaSailboats: 2, seaRowboats: 0, seaSteamships: 1, seaSailboatSize: 8, seaSteamshipSize: 12 },
    };
    restoreSettings(b, { version: VERSION, settings: { layers: [sea] } });
    const options = b.layers[0].options;
    expect(options.seaBoats).toBe(3);
    expect(options.seaBoatSize).toBe(12);
    expect('seaSailboats' in options).toBe(false);
    expect('seaSteamshipSize' in options).toBe(false);
  });

  it('an old sea layer reads its surround as random', () => {
    const b = fresh();
    const sea = { id: 'L4', technique: 'sea', name: 'Sea', pens: {}, options: { seaMonsters: 2 } };
    restoreSettings(b, { version: VERSION, settings: { layers: [sea] } });
    expect(b.layers[0].options.seaMonsterSurround).toBe('random');
  });

  it('carries the id counters on above the restored ids', () => {
    const b = fresh();
    const layers = [{ ...b.layers[0], id: 'L5' }, { ...b.layers[0], id: 'L8' }];
    restoreSettings(b, { version: VERSION, settings: { layers, nextLayerId: 3 } });
    expect(b.layers.map((l) => l.id)).toEqual(['L5', 'L8']);
    expect(b.nextLayerId).toBe(9);
    expect(nextIdAfter([{ id: 3 }, { id: 11 }])).toBe(12);
    expect(nextIdAfter([])).toBe(1);
    reserveTrackIds([{ id: 'f3', sections: [{ id: 'f3s7' }] }]);
    expect(makeTrackFile('a.gpx', [{ name: 's', points: [] }], 0).id).toBe('f8');
  });

  it('saves without the tracks when they are too big, and with them otherwise', () => {
    const store = {};
    withStorage({ getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } }, () => {
      const a = fresh();
      a.trackFiles = [{ id: 'f1', name: 'a', sections: [{ id: 'f1s2', points: [[1, 2]] }] }];
      expect(storeSettings(a)).toBe(true);
      expect(loadSaved().settings.trackFiles).toHaveLength(1);
      a.trackFiles[0].sections[0].points = 'x'.repeat(MAX_BLOB_BYTES);
      expect(storeSettings(a)).toBe(true);
      const saved = loadSaved();
      expect(saved.settings.trackFiles).toEqual([]);
      expect(saved.settings.paper).toBe(a.paper);
    });
  });

  it('does not throw when storage is blocked or full', () => {
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } };
    withStorage(blocked, () => {
      expect(loadSaved()).toBeNull();
      expect(storeSettings(fresh())).toBe(false);
    });
  });
});

describe('null-default string settings', () => {
  const restoreOne = (key, value) => {
    const state = fresh();
    restoreSettings(state, { version: VERSION, settings: { [key]: value } });
    return state[key];
  };

  it.each(['mapName', 'selectedBoundShortName'])('restores a saved string %s', (key) => {
    expect(restoreOne(key, 'Zermatt')).toBe('Zermatt');
  });

  it.each(['mapName', 'selectedBoundShortName'])('ignores a number for %s', (key) => {
    expect(restoreOne(key, 7)).toBeNull();
  });
});
