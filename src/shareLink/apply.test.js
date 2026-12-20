import { describe, it, expect, afterEach } from 'vitest';
import appState from '../appState';
import { snapshotSettings, restoreSettings, BACKUP_KEY, storeSettings, loadSaved, SAVED_KEYS } from '../persist';
import { applyLinkSettings } from './apply';
import { openLink, linkFor } from './index';
import { linkKeysOf, LINK_EXCLUDED } from './linkKeys';
import { makeTrackFile } from '../gpx/trackFiles';

const fresh = () => structuredClone(appState);

function storage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
  };
}
afterEach(() => { delete globalThis.window; });

/** The settings a link made from `sender` opens to. */
function opened(sender) {
  const url = linkFor({ origin: 'https://x.test', mapParam: '10/40/-7/0/0', settings: snapshotSettings(sender).settings, buildId: 'x' });
  return openLink(url.slice(url.indexOf('#'))).settings;
}

describe('machine settings are not in links', () => {
  it('are excluded from the link keys', () => {
    for (const key of ['timingT1', 'timingT2', 'timingT3', 'timingFit', 'penProfileName', 'drawSpeed', 'travelSpeed', 'penLiftTime']) {
      expect(SAVED_KEYS, key).toContain(key);
      expect(LINK_EXCLUDED, key).toContain(key);
      expect(linkKeysOf(SAVED_KEYS), key).not.toContain(key);
    }
  });
});

describe('applyLinkSettings', () => {
  function opener() {
    const state = fresh();
    state.timingT1 = '12.5';
    state.timingFit = { a: 1 };
    state.penProfileName = 'My pen';
    state.drawSpeed = 33;
    state.mapName = 'Mine';
    state.trackFiles = [makeTrackFile('mine.gpx', [])];
    return state;
  }

  it('the opener\'s calibration, pen profile and speeds survive, tracks go, the picture applies', () => {
    const mine = opener();
    const store = storage();
    globalThis.window = { localStorage: store };
    storeSettings(mine);

    const sender = fresh();
    sender.heightScale = 31;
    sender.drawSpeed = 99;
    sender.penProfileName = 'Theirs';

    const state = fresh();
    // What main.js does first: the saved settings; the link goes over them.
    restoreSettings(state, loadSaved());
    expect(state.trackFiles).toHaveLength(1);
    applyLinkSettings(state, opened(sender));

    expect(state.timingT1).toBe('12.5');
    expect(state.timingFit).toEqual({ a: 1 });
    expect(state.penProfileName).toBe('My pen');
    expect(state.drawSpeed).toBe(33);
    expect(state.heightScale).toBe(31);
    expect(state.trackFiles).toEqual([]);
    // And the first autosave after it still holds the opener's machine.
    storeSettings(state);
    const saved = JSON.parse(store.data['peak-map.settings.v1']).settings;
    expect(saved.timingT1).toBe('12.5');
    expect(saved.penProfileName).toBe('My pen');
    expect(saved.trackFiles).toEqual([]);
  });

  it('writes the previous saved blob, raw, to the backup key', () => {
    const store = storage();
    globalThis.window = { localStorage: store };
    storeSettings(opener());
    const raw = store.data['peak-map.settings.v1'];
    applyLinkSettings(fresh(), opened(fresh()));
    expect(store.data[BACKUP_KEY]).toBe(raw);
    expect(JSON.parse(store.data[BACKUP_KEY]).settings.trackFiles).toHaveLength(1);
  });

  it('a second link does not replace a backup that holds tracks with a trackless one', () => {
    const store = storage();
    globalThis.window = { localStorage: store };
    storeSettings(opener());
    const first = store.data['peak-map.settings.v1'];
    applyLinkSettings(fresh(), opened(fresh()));
    storeSettings(fresh());
    applyLinkSettings(fresh(), opened(fresh()));
    expect(store.data[BACKUP_KEY]).toBe(first);
  });

  it('works without storage, and without anything saved', () => {
    expect(() => applyLinkSettings(fresh(), opened(fresh()))).not.toThrow();
    globalThis.window = { localStorage: { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } } };
    expect(() => applyLinkSettings(fresh(), opened(fresh()))).not.toThrow();
    globalThis.window = { localStorage: storage() };
    applyLinkSettings(fresh(), opened(fresh()));
    expect(window.localStorage.getItem(BACKUP_KEY)).toBeNull();
  });

  it('forgets the opener\'s boundary pick and preset, which do not describe the opened map', () => {
    const state = fresh();
    state.selectedBoundShortName = 'Elsewhere';
    state.presetId = 'swiss';
    applyLinkSettings(state, opened(fresh()));
    expect(state.selectedBoundShortName).toBeNull();
    expect(state.presetId).toBe('');
  });
});
