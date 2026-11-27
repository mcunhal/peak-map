/**
 * Pen and paper profiles: the handful of settings that belong to a pen on a
 * paper rather than to a map, saved under a name in this browser.
 *
 * The finest spacings a pen holds without the lines bleeding together, the
 * shortest stroke it draws cleanly and how fast the machine runs with it are
 * read off the test sheet once, then applied to any map. Storage is per
 * browser and can be missing (a private window, blocked site data), so every
 * access is guarded and the app works the same without it.
 */

const STORAGE_KEY = 'peak-map.penProfiles.v1';

/** The settings a profile carries. Everything else stays with the map. */
export const PROFILE_FIELDS = [
  'penWidth',
  'hatchSpacing',
  'dotSpacing',
  'dotLength',
  'minStrokeLength',
  'weightPasses',
  'drawSpeed',
  'travelSpeed',
  'penLiftTime',
];

export function loadProfiles() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((p) => p && typeof p.name === 'string' && p.values) : [];
  } catch {
    return [];
  }
}

export function storeProfiles(list) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** The line pen in use: the first selected algorithm's. */
export function currentPenWidth(state) {
  const id = state.selectedAlgorithms[0];
  const pen = (id && state.algorithmPens[id]) || null;
  return pen ? Number(pen.width) : 0.25;
}

/** A profile's values, read from the current settings. */
export function captureProfile(state) {
  const values = {};
  for (const key of PROFILE_FIELDS) {
    values[key] = key === 'penWidth' ? currentPenWidth(state) : Number(state[key]);
  }
  return values;
}

/**
 * Apply a profile to the settings. The pen width goes to every algorithm's pen
 * and the default for new text; the skyline and compass keep their weight
 * relative to it, heavier by design.
 */
export function applyProfile(state, values) {
  for (const key of PROFILE_FIELDS) {
    const v = Number(values[key]);
    if (!Number.isFinite(v)) continue;
    if (key === 'penWidth') {
      for (const id of Object.keys(state.algorithmPens)) {
        state.algorithmPens[id].width = id === 'skyline' ? round2(v * 2) : v;
      }
      state.compassPenWidth = round2(v * 1.4);
    } else {
      state[key] = v;
    }
  }
}

function round2(v) {
  return Math.round(v * 100) / 100;
}
