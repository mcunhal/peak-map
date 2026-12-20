/**
 * The panel's settings search: what can be found, and how a query ranks it.
 *
 * `settingsIndex(state)` lists every sheet setting that has an (i) and every
 * option of every current layer. A result names the stage that holds the control
 * (and the layer, for a layer option) so the panel can open it and scroll to
 * it. Pure, so it is tested without a browser.
 */
import { PARAM_INFO } from './paramInfo';
import { getAlgorithm, optionVisible } from './core/algorithms/index';
import { MAX_PITCH } from './dem/horizonRegion';

/**
 * Which stage renders the control for each sheet setting's (i): every literal
 * `<param-info k='...'>` in `components/stages/*.vue`. `settingsIndex.test.js`
 * reads the stage files and fails when one is missing or in the wrong stage.
 * `drawSpeed` is on both Sheet and Output; the Sheet one is first in the rail,
 * which is where `stageOfControl` would send it.
 */
export const SETTING_STAGE = {
  demSource: 'area',
  detail: 'area',

  cameraMode: 'terrain',
  flyPosition: 'terrain',
  flyAltitude: 'terrain',
  flyHeading: 'terrain',
  flyLookDown: 'terrain',
  flyLens: 'terrain',
  lookDown: 'terrain',
  cameraAltitude: 'terrain',
  cameraExaggeration: 'terrain',
  cameraMaxDistanceKm: 'terrain',
  cameraCurvature: 'terrain',
  distantDetail: 'terrain',
  depthBands: 'terrain',
  showSkyline: 'terrain',
  drape: 'terrain',
  terrainSmoothing: 'terrain',
  heightScale: 'terrain',
  oceanLevel: 'terrain',
  occlude: 'terrain',
  sunFollowsView: 'terrain',
  sunAzimuth: 'terrain',

  presetId: 'layers',
  layerTechniques: 'layers',
  weightMode: 'layers',

  showCompass: 'overlays',
  showQr: 'overlays',
  trackFiles: 'overlays',
  trackMode: 'overlays',
  textItems: 'overlays',
  markers: 'overlays',
  letteringGap: 'overlays',

  paper: 'sheet',
  margin: 'sheet',
  includeBackground: 'sheet',
  paperOpacity: 'sheet',
  drawSpeed: 'sheet',
  travelSpeed: 'sheet',
  penLiftTime: 'sheet',
  penProfile: 'sheet',

  optimizePasses: 'output',
  tolerances: 'output',
  minStrokeLength: 'output',
  minLoopDiameter: 'output',
  shortJoinDistance: 'output',
  penPlan: 'output',
};

/** Every layer's mask settings; each is found at the mask section's heading. */
export const MASK_KEYS = ['maskMode', 'maskElevation', 'maskSlope', 'maskAreas'];

/** At most this many results. */
export const MAX_RESULTS = 12;

// A fly camera is always the camera's, never the plan.
const isHorizon = (state) => state.cameraMode === 'fly' || Number(state.lookDown) < MAX_PITCH + 0.25;

/**
 * `[{ key, label, text, stage, layerId?, layerName? }]`: the sheet settings
 * with an (i), then each current layer's options. `key` is the `PARAM_INFO` key
 * (a layer option's `stateKey`) and `text` is the explanation. Layer options
 * that the layer's current style or the view hides (`showIf`) are left out,
 * as there is no control to go to. Each layer's mask settings lead to the
 * mask section's heading, which an expanded layer always shows.
 */
export function settingsIndex(state) {
  const entries = [];
  for (const [key, stage] of Object.entries(SETTING_STAGE)) {
    const info = PARAM_INFO[key];
    if (info) entries.push({ key, label: info.label, text: info.what, stage });
  }
  const context = { horizon: isHorizon(state) };
  for (const layer of state.layers || []) {
    for (const option of getAlgorithm(layer.technique).options) {
      const info = PARAM_INFO[option.stateKey];
      if (!info || !optionVisible(option, layer.options, context)) continue;
      entries.push({
        key: option.stateKey,
        label: info.label,
        text: info.what,
        stage: 'layers',
        layerId: layer.id,
        layerName: layer.name,
        optionKey: option.key,
      });
    }
    for (const key of MASK_KEYS) {
      entries.push({
        key,
        label: PARAM_INFO[key].label,
        text: PARAM_INFO[key].what,
        stage: 'layers',
        layerId: layer.id,
        layerName: layer.name,
        optionKey: 'maskMode',
      });
    }
  }
  return entries;
}

/**
 * The entries that match `query`, best first, at most `MAX_RESULTS`. Matching is
 * case-insensitive and every word of the query must appear. Labels that start
 * with the query come first, then labels that contain it, then explanations
 * that do; ties keep index order. An empty query matches nothing.
 */
export function searchSettings(index, query) {
  const text = String(query || '').trim().toLowerCase();
  if (!text) return [];
  const words = text.split(/\s+/);
  const ranked = [];
  index.forEach((entry, position) => {
    const label = entry.label.toLowerCase();
    let rank = -1;
    if (label.startsWith(text)) rank = 0;
    else if (words.every((w) => label.includes(w))) rank = 1;
    else {
      const full = `${label} ${String(entry.text || '').toLowerCase()}`;
      if (words.every((w) => full.includes(w))) rank = 2;
    }
    if (rank >= 0) ranked.push({ entry, rank, position });
  });
  ranked.sort((a, b) => a.rank - b.rank || a.position - b.position);
  return ranked.slice(0, MAX_RESULTS).map((r) => r.entry);
}

/**
 * The CSS selector (within the panel) of the control a result points at: the
 * option row inside the layer's row, or the (i) of a sheet setting.
 */
export function controlSelector(entry) {
  if (entry.layerId) return `[data-layer="${entry.layerId}"] [data-option="${entry.optionKey}"]`;
  return `[data-info="${entry.key}"]`;
}
