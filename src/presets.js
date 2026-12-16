/**
 * Pen presets: whole looks, set up in one step.
 *
 * Each is a list of layers (a technique, the options that differ from its
 * defaults, a pen per slot), chosen for a one-pen plotter with manual swaps (see
 * docs/review/algorithm-review.html, "Pen order and presets"). Applying a preset
 * replaces the sheet's layers wholesale, with fresh ids. The plot order is not
 * part of a preset: the export always goes light to dark and fine to broad, so a
 * preset only has to name the pens. `settings` holds sheet settings only; the
 * technique settings live in the layers' options. Everything not listed is left
 * as it is — the region, the paper, the text, the detail.
 *
 * Camera presets name a look-down angle and a lens rather than an altitude: the
 * altitude that gives that lens depends on how much ground the map frames, so
 * it is worked out when the preset is applied.
 */

import { AUTO_LENS } from './dem/horizonRegion';
import { newLayer } from './layers';

const GREY = '#8c8c8c';
const BLACK = '#161616';
const BROWN = '#8a5a2b';
const BLUE = '#1f5fa8';

// Every preset is for a pen plotter, so none leaves strokes too short to draw:
// the camera view's occlusion alone breaks a third of its lines into sub-
// millimetre runs. Dots are exempt; they are short on purpose.
const PLOTTABLE = { minStrokeLength: 1, shortStrokeAction: 'join-or-drop' };

export const PRESETS = [
  {
    id: 'engraving-3d',
    name: 'Engraving 3D',
    description:
      'Ridge lines seen from low over the hills, shaded with extra lines where the slopes face away from the light, and a heavy skyline. Three pens: 0.3 grey, 0.4 black, 1.0 black.',
    estimate: '~30 min on A3',
    layers: [
      { technique: 'hillshade-hatching', pens: { 'hillshade-hatching': { color: GREY, width: 0.3 } } },
      { technique: 'ridgeline', options: { rowCount: 80 }, pens: { ridgeline: { color: BLACK, width: 0.4 } } },
    ],
    skylinePen: { color: BLACK, width: 1.0 },
    settings: {
      showSkyline: true,
      depthBands: 1,
      // The compass on a pen already in use, rather than a fourth.
      compassColor: BLACK,
      compassPenWidth: 0.4,
      ...PLOTTABLE,
    },
    // Shallow enough that the sky shows above the far hills; much steeper and
    // the ground fills the sheet and there is no skyline to draw.
    camera: { lookDown: 20, lens: 45 },
  },
  {
    id: 'topographic-3d',
    name: 'Topographic 3D',
    description:
      'Contours seen from an aircraft: 100 m contours in brown with every fifth drawn twice as an index, over grey shading. Two pens: 0.3 grey, 0.4 brown.',
    estimate: '~30 min on A3',
    layers: [
      { technique: 'hillshade-hatching', pens: { 'hillshade-hatching': { color: GREY, width: 0.3 } } },
      {
        technique: 'contours-by-level',
        options: { interval: 100 },
        pens: { 'contours-by-level': { color: BROWN, width: 0.4 } },
      },
    ],
    settings: {
      weightMode: 'passes',
      weightPasses: 2,
      showSkyline: false,
      depthBands: 1,
      compassColor: BROWN,
      compassPenWidth: 0.4,
      ...PLOTTABLE,
    },
    camera: { lookDown: 50, lens: 45 },
  },
  {
    id: 'swiss',
    name: 'Swiss (flat)',
    description:
      'A map from straight above, in the manner of the Swiss survey: grey tone hatching for the relief, rock strokes on the cliffs and scree below them, blue rivers and lakes, brown contours. Three pens: 0.3 grey, 0.4 blue, 0.4 brown.',
    estimate: '~35 min on A3; several times that over high mountains, where the rock and the shading both grow',
    layers: [
      { technique: 'hillshade-hatching', pens: { 'hillshade-hatching': { color: GREY, width: 0.3 } } },
      // The survey's rock, in the shading's pen: no fourth pen for it. Sparser
      // than the technique's defaults, which on an A3 of Zermatt plot 19,500
      // strokes and 12,000 dots (159 min); these give 5,500 and 2,000 (49 min).
      {
        technique: 'rock-scree',
        options: { rockSpacing: 1.5, screeDensity: 0.3 },
        pens: { 'rock-scree': { color: GREY, width: 0.3 }, 'rock-scree-dots': { color: GREY, width: 0.3 } },
      },
      { technique: 'drainage', pens: { drainage: { color: BLUE, width: 0.4 } } },
      { technique: 'contours', pens: { contours: { color: BROWN, width: 0.4 } } },
    ],
    settings: {
      drape: false,
      lookDown: 90,
      // The compass on a pen already in use, rather than a fourth.
      compassColor: BROWN,
      compassPenWidth: 0.4,
      ...PLOTTABLE,
    },
  },
  {
    id: 'stipple-accent',
    name: 'Stipple accent',
    description:
      'A map from straight above: grey dots only where the slopes are in shadow, blue rivers, black contours. Three pens, all 0.4. Every dot is a pen lift, so it is slow; keep it to A4 or widen the dot spacing.',
    estimate: '1–2 h on A3',
    layers: [
      {
        technique: 'hillshade-hatching',
        options: { toneStyle: 'dots' },
        pens: { 'hillshade-hatching': { color: GREY, width: 0.4 } },
      },
      { technique: 'drainage', pens: { drainage: { color: BLUE, width: 0.4 } } },
      { technique: 'contours', pens: { contours: { color: BLACK, width: 0.4 } } },
    ],
    settings: {
      drape: false,
      lookDown: 90,
      compassColor: BLACK,
      compassPenWidth: 0.4,
      ...PLOTTABLE,
    },
  },
];

export function getPreset(id) {
  return PRESETS.find((p) => p.id === id) || null;
}

/**
 * The altitude that frames `frameWidth` metres through a lens of `lens`
 * degrees, looking down at `lookDown`. Rounded, and kept to what the altitude
 * control offers.
 */
export function altitudeForLens(frameWidth, lens, lookDown) {
  const distance = frameWidth / 2 / Math.tan(((lens / 2) * Math.PI) / 180);
  const altitude = distance * Math.sin((lookDown * Math.PI) / 180);
  const step = altitude < 1000 ? 10 : altitude < 10000 ? 50 : 500;
  return Math.min(100000, Math.max(100, Math.round(altitude / step) * step));
}

/**
 * Apply a preset to the settings.
 *
 * The sheet's layers are replaced, not merged: new layers with fresh ids (the
 * counter never goes back), so the pens of layers the preset does not name are
 * not carried over.
 *
 * @param {object} state - appState
 * @param {object} preset
 * @param {object} [context]
 * @param {number} [context.frameWidth] - ground metres the map frames, for camera presets
 */
export function applyPreset(state, preset, { frameWidth = null } = {}) {
  state.layers = preset.layers.map((spec) => newLayer(state, spec.technique, spec));
  if (preset.skylinePen) {
    if (state.skylinePen) Object.assign(state.skylinePen, preset.skylinePen);
    else state.skylinePen = { ...preset.skylinePen };
  }
  for (const [key, value] of Object.entries(preset.settings || {})) state[key] = value;
  if (preset.camera) {
    state.lookDown = preset.camera.lookDown;
    // The standard lens is what "match the zoom" holds, so leave it matching.
    state.cameraAuto = preset.camera.lens === AUTO_LENS;
    if (Number.isFinite(frameWidth) && frameWidth > 0) {
      state.cameraAltitude = altitudeForLens(frameWidth, preset.camera.lens, preset.camera.lookDown);
    }
  }
  state.presetId = preset.id;
}
