/**
 * Settings that persist in this browser: which of `appState` is saved, and how a
 * saved copy goes back in.
 *
 * Only what a person edits is saved. Derived and runtime state (the render log,
 * the camera readout, the lists the panel offers, drag state) is rebuilt, so it
 * is never written: `SAVED_KEYS` is a whitelist, built from the lists in
 * `renderInputs.js` so a new render input is saved without anyone remembering to,
 * and `persist.test.js` fails if a new one is in neither list here.
 *
 * Restoring is forgiving: a key that is missing keeps its default, an unknown key
 * is ignored, and a value of the wrong type (an old or hand-edited blob) is
 * ignored, never put into the state. Storage can be missing or full (a private
 * window), so every access is guarded and the app works the same without it.
 */
import { GEOMETRY_INPUTS, MIXED_INPUTS, STYLE_INPUTS, PREVIEW_INPUTS, NOT_INPUTS } from './renderInputs';
import { ALGORITHMS } from './core/algorithms/index';
import { defaultLayerOptions } from './core/layerOptions';
import { migrateSeaOptions } from './core/algorithms/sea';
import { reserveTrackIds } from './gpx/trackFiles';
import { CURRENT_SCHEMA, migrate } from './shareLink/migrations';

const STORAGE_KEY = 'peak-map.settings.v1';
const VIEW_KEY = 'peak-map.view.v1';
/** The saved settings as they were just before a share link replaced the picture; see `backupSavedBeforeLink`. */
export const BACKUP_KEY = 'peak-map.settings.beforeLink.v1';
/** Set by `clearSaved`: nothing is written again until the page reloads. */
let cleared = false;
/** Bump when a saved shape changes in a way restoring cannot read; older blobs are then ignored. */
export const VERSION = CURRENT_SCHEMA;
/** GPX tracks can be big; over this the blob is saved without them (characters, about bytes). */
export const MAX_BLOB_BYTES = 2 * 1024 * 1024;

/** Render inputs that are not settings: derived from the map, or drag state. */
export const NOT_SAVED_INPUTS = ['angle', 'dragging', 'previewDraft'];

/** The user's choices that are not render inputs. */
export const EXTRA_SAVED = [
  'shouldDraw', 'settingsOpen', 'panelStage', 'showLess', 'showThemeDetails', 'selectedTheme',
  'presetId', 'penProfileName', 'timingT1', 'timingT2', 'timingT3', 'timingFit',
  'nextLayerId', 'bounds', 'selectedBoundShortName',
];

/** The render inputs less what is derived, plus the extra choices. `layers` is in MIXED_INPUTS. */
export const SAVED_KEYS = [
  ...[...GEOMETRY_INPUTS, ...MIXED_INPUTS, ...STYLE_INPUTS, ...PREVIEW_INPUTS, ...NOT_INPUTS]
    .filter((key) => !NOT_SAVED_INPUTS.includes(key)),
  ...EXTRA_SAVED,
];

/** Choices that must still be on offer, by key: the valid values, read from the state. */
const CHOICES = {
  demSource: (state) => state.demSources.filter((s) => s.available).map((s) => s.id),
  paper: (state) => state.papers,
  selectedTheme: (state) => state.themes.map((t) => t.value),
  compassCorner: (state) => state.compassCorners,
  trackMode: (state) => state.trackModes,
};

/** The state's saved settings, by reference; serialising them makes the copy. */
export function snapshotSettings(state) {
  const settings = {};
  for (const key of SAVED_KEYS) settings[key] = state[key];
  return { version: VERSION, settings };
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Keys whose default is null but whose value is a string once set. `mapName` is
 * null until a place is picked, then the place's name, and `selectedBoundShortName`
 * is the same; judged by their default alone they would be taken for object slots
 * and a saved name would never come back.
 */
const NULL_OR_STRING = ['mapName', 'selectedBoundShortName'];

/** Whether `value` is the kind of thing `fallback` (the default) is. */
function fits(value, fallback, key) {
  if (NULL_OR_STRING.includes(key)) return value === null || typeof value === 'string';
  if (Array.isArray(fallback)) return Array.isArray(value);
  // A null default (bounds, flyCamera, timingFit) holds an object once set.
  if (fallback === null) return value === null || isObject(value);
  if (isObject(fallback)) return isObject(value);
  if (typeof fallback === 'number') return typeof value === 'number' && Number.isFinite(value);
  // A blank field ('') is a number once typed into.
  if (fallback === '') return typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));
  return typeof value === typeof fallback;
}

/** The saved layers whose technique is still in the app, with options and pens filled in from its defaults. */
function readLayers(saved) {
  return saved
    .filter((l) => isObject(l) && typeof l.id === 'string' && ALGORITHMS[l.technique])
    .map((l) => {
      const pens = {};
      for (const { slot } of ALGORITHMS[l.technique].pens) {
        pens[slot] = { color: '#161616', width: 0.25, ...(isObject(l.pens) && isObject(l.pens[slot]) ? l.pens[slot] : {}) };
      }
      return {
        ...l,
        // An old sea layer's boats are brought up to date before the defaults fill in.
        options: { ...defaultLayerOptions(l.technique), ...(isObject(l.options) ? (l.technique === 'sea' ? migrateSeaOptions(l.options) : l.options) : {}) },
        pens,
        mask: isObject(l.mask) ? l.mask : null,
      };
    });
}

/** The number in an id like `L3` or `7`; 0 when there is none. */
function numberOf(id) {
  const n = Number(/\d+/.exec(String(id))?.[0]);
  return Number.isFinite(n) ? n : 0;
}

/** The first id number above every id in `items` (and above `floor`): where a counter must carry on so a new item never repeats an id. */
export function nextIdAfter(items, floor = 0) {
  let top = floor;
  for (const item of items || []) top = Math.max(top, numberOf(item && item.id));
  return top + 1;
}

/**
 * Put saved settings into `state`. Anything unreadable is skipped and leaves the
 * default. Returns whether anything was restored.
 */
export function restoreSettings(state, saved) {
  // A newer version is ignored: this app cannot know what changed.
  if (!isObject(saved) || !Number.isInteger(saved.version) || saved.version < 1 || saved.version > CURRENT_SCHEMA
    || !isObject(saved.settings)) return false;
  // A saved blob is outside input too: a migration that throws on a shape it did
  // not expect must leave the defaults, not stop the app from starting.
  let settings;
  try {
    settings = migrate(saved.settings, saved.version);
  } catch {
    return false;
  }
  let restored = false;
  for (const key of SAVED_KEYS) {
    if (!(key in settings) || !(key in state) || key === 'layers') continue;
    const value = settings[key];
    if (!fits(value, state[key], key)) continue;
    if (CHOICES[key] && !CHOICES[key](state).includes(value)) continue;
    state[key] = value;
    restored = true;
  }
  // A layer of a technique that is gone is dropped; with none left the default layer stays.
  if (Array.isArray(settings.layers)) {
    const layers = readLayers(settings.layers);
    state.layers = layers.length ? layers : state.layers;
  }
  // Ids are never reused: the counters carry on above every restored id.
  state.nextLayerId = nextIdAfter(state.layers, Number(state.nextLayerId) - 1);
  reserveTrackIds(state.trackFiles);
  return restored;
}

function blobOf(state) {
  const blob = snapshotSettings(state);
  const text = JSON.stringify(blob);
  if (text.length <= MAX_BLOB_BYTES) return text;
  return JSON.stringify({ ...blob, settings: { ...blob.settings, trackFiles: [] } });
}

export function loadSaved() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/**
 * Keep a copy of the saved settings before a share link is applied over them.
 * Opening a link clears the person's GPX tracks (the sender's map has none of
 * theirs) and the first autosave then writes that over the saved copy, so this
 * is the one place those tracks survive. The raw text is copied, not re-encoded.
 *
 * A second link opened later must not replace a backup that still holds tracks
 * with the first link's picture, so a blob without tracks only takes the place
 * of nothing. Returns whether a copy was written.
 */
export function backupSavedBeforeLink() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    let hasTracks = false;
    try {
      const saved = JSON.parse(raw);
      hasTracks = Array.isArray(saved?.settings?.trackFiles) && saved.settings.trackFiles.length > 0;
    } catch {
      hasTracks = false;
    }
    if (!hasTracks && window.localStorage.getItem(BACKUP_KEY)) return false;
    window.localStorage.setItem(BACKUP_KEY, raw);
    return true;
  } catch {
    return false;
  }
}

export function storeSettings(state) {
  try {
    window.localStorage.setItem(STORAGE_KEY, blobOf(state));
    return true;
  } catch {
    return false;
  }
}

/** The last map view, `{ center: [lng, lat], zoom, bearing, pitch }`, or null. */
export function loadView() {
  try {
    const v = JSON.parse(window.localStorage.getItem(VIEW_KEY));
    const ok = v && Array.isArray(v.center) && v.center.length === 2
      && [...v.center, v.zoom, v.bearing, v.pitch].every((n) => typeof n === 'number' && Number.isFinite(n));
    return ok ? v : null;
  } catch {
    return null;
  }
}

export function storeView(view) {
  if (cleared) return false;
  try {
    window.localStorage.setItem(VIEW_KEY, JSON.stringify(view));
    return true;
  } catch {
    return false;
  }
}

/** Forget everything saved, and stop saving. */
export function clearSaved() {
  cleared = true;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem(VIEW_KEY);
  } catch {
    // Nothing to clear.
  }
}

/** Saves after `delay` ms of quiet; returns the function to call on every change. */
export function autosave(state, delay = 500) {
  let timer = null;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (!cleared) storeSettings(state); }, delay);
  };
}
