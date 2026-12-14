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
  'minLoopDiameter',
  'weightPasses',
  'passOffset',
  'drawSpeed',
  'travelSpeed',
  'penLiftTime',
];

/**
 * Profiles that ship with the app, read off plotted test sheets. They are the
 * app's starting settings (see appState) and can be applied again at any time;
 * they are not stored and cannot be deleted. The pen width and the machine
 * timings are left out: they belong to the pen and the plotter, not the paper.
 *
 * A3 HP paper, from the A4 test sheet: lines hold at 0.6 mm apart, dots at
 * 0.6 mm with a 0.05 mm stroke, the smallest loop that plots clean is 1 mm
 * across and the shortest clean line 0.4 mm. Retracing a line does not make it
 * read heavier on this paper, so extra passes are drawn 0.1 mm apart, side by
 * side: lines that close run together, so each pass adds about that much width.
 */
export const BUILTIN_PROFILES = [
  {
    name: 'A3 HP paper',
    builtin: true,
    values: {
      hatchSpacing: 0.6,
      dotSpacing: 0.6,
      dotLength: 0.05,
      minStrokeLength: 0.4,
      minLoopDiameter: 1,
      weightPasses: 3,
      passOffset: 0.1,
    },
  },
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

/** The line pen in use: the first enabled layer's first pen. */
export function currentPenWidth(state) {
  const layer = (state.layers || []).find((l) => l.enabled);
  const pen = layer ? Object.values(layer.pens || {})[0] : null;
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
 * Apply a profile to the settings. The pen width goes to every pen of every layer
 * and the default for new text; the skyline and compass keep their weight
 * relative to it, heavier by design.
 */
export function applyProfile(state, values) {
  for (const key of PROFILE_FIELDS) {
    const v = Number(values[key]);
    if (!Number.isFinite(v)) continue;
    if (key === 'penWidth') {
      for (const layer of state.layers) {
        for (const pen of Object.values(layer.pens)) pen.width = v;
      }
      state.skylinePen.width = round2(v * 2);
      state.compassPenWidth = round2(v * 1.4);
    } else {
      state[key] = v;
    }
  }
  // The strokes shorter than the minimum are joined up or dropped, not left to
  // blot: a profile's shortest clean line is a limit, not a hint.
  if (Number.isFinite(Number(values.minStrokeLength)) && Number(values.minStrokeLength) > 0 && state.shortStrokeAction === 'keep') {
    state.shortStrokeAction = 'join-or-drop';
  }
}

function round2(v) {
  return Math.round(v * 100) / 100;
}
