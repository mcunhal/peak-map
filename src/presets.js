/**
 * Pen presets: whole looks, set up in one step.
 *
 * Each is a combination of algorithms with a pen for each, chosen for a
 * one-pen plotter with manual swaps (see docs/review/algorithm-review.html,
 * "Pen order and presets"). The plot order is not part of a preset: the export
 * always goes light to dark and fine to broad, so a preset only has to name the
 * pens. Everything not listed is left as it is — the region, the paper, the
 * text, the detail.
 *
 * Camera presets name a look-down angle and a lens rather than an altitude: the
 * altitude that gives that lens depends on how much ground the map frames, so
 * it is worked out when the preset is applied.
 */

import { AUTO_LENS } from './dem/horizonRegion';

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
    algorithms: ['hillshade-hatching', 'ridgeline'],
    pens: {
      'hillshade-hatching': { color: GREY, width: 0.3 },
      ridgeline: { color: BLACK, width: 0.4 },
      skyline: { color: BLACK, width: 1.0 },
    },
    settings: {
      toneStyle: 'hatch',
      hatchDirection: 'contour',
      showSkyline: true,
      depthBands: 1,
      lineDensity: 80,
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
    algorithms: ['hillshade-hatching', 'contours-by-level'],
    pens: {
      'hillshade-hatching': { color: GREY, width: 0.3 },
      'contours-by-level': { color: BROWN, width: 0.4 },
    },
    settings: {
      toneStyle: 'hatch',
      hatchDirection: 'contour',
      contourInterval: 100,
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
      'A map from straight above, in the manner of the Swiss survey: grey tone hatching for the relief, blue rivers and lakes, brown contours. Three pens: 0.3 grey, 0.4 blue, 0.4 brown.',
    estimate: '~35 min on A3',
    algorithms: ['hillshade-hatching', 'drainage', 'contours'],
    pens: {
      'hillshade-hatching': { color: GREY, width: 0.3 },
      drainage: { color: BLUE, width: 0.4 },
      contours: { color: BROWN, width: 0.4 },
    },
    settings: {
      toneStyle: 'hatch',
      hatchDirection: 'contour',
      contourInterval: '',
      contourCount: 25,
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
    algorithms: ['hillshade-hatching', 'drainage', 'contours'],
    pens: {
      'hillshade-hatching': { color: GREY, width: 0.4 },
      drainage: { color: BLUE, width: 0.4 },
      contours: { color: BLACK, width: 0.4 },
    },
    settings: {
      toneStyle: 'dots',
      contourInterval: '',
      contourCount: 25,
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
 * @param {object} state - appState
 * @param {object} preset
 * @param {object} [context]
 * @param {number} [context.frameWidth] - ground metres the map frames, for camera presets
 */
export function applyPreset(state, preset, { frameWidth = null } = {}) {
  state.selectedAlgorithms = [...preset.algorithms];
  for (const [id, pen] of Object.entries(preset.pens)) {
    if (state.algorithmPens[id]) {
      state.algorithmPens[id].color = pen.color;
      state.algorithmPens[id].width = pen.width;
    } else {
      state.algorithmPens[id] = { ...pen };
    }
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
