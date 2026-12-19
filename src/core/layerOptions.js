/**
 * Which settings belong to the sheet and which to a layer.
 *
 * A layer is one technique with its own settings. The settings split three ways:
 *
 *   - schema keys (`ALGORITHMS[id].options`): the technique's own settings, such
 *     as a contour interval. A layer carries these in `layer.options`.
 *   - sheet keys (`SHEET_OPTION_KEYS`): one value for the whole sheet. Every
 *     technique reads the same ground, so these cannot differ per layer.
 *   - internal keys (`INTERNAL_OPTION_KEYS`): tunables no user setting feeds.
 *     They come from the technique's registry `defaults`.
 *
 * `PEN_DEFAULT_KEYS` are schema keys that also have a sheet value. They describe
 * what one pen can physically draw, so a pen profile sets them for the sheet and
 * every layer uses them unless it overrides them.
 */
import { ALGORITHMS } from './algorithms';

/**
 * Option keys every technique shares, owned by the sheet.
 *
 * `azimuth` is the one light (lighting.js) and `smoothing` the one blur of the
 * ground, so neither may differ between layers. `oceanLevel` is cut from the
 * field once in `buildTerrainLayers`. `heightScale` and `occlude` are only read by
 * the ridge lines but are properties of how the relief is drawn on the sheet.
 * The other shared request entries are not options: `ridgeSpacing` is the
 * ridge-line schema's, and `groundCellSize` is measured from the field.
 */
export const SHEET_OPTION_KEYS = ['heightScale', 'oceanLevel', 'occlude', 'smoothing', 'azimuth'];

/** Sheet-level defaults a layer may override: what the pen can physically draw. */
export const PEN_DEFAULT_KEYS = ['spacing', 'dotSpacing', 'dotLength'];

/**
 * Keys in `ALGORITHM_OPTION_KEYS` that are neither in a schema nor sheet-level:
 * algorithm-internal tunables with no setting behind them. They come from the
 * technique's registry `defaults` (or from the algorithm's own fallback).
 */
export const INTERNAL_OPTION_KEYS = [
  // ridgeline
  'smoothSteps',
  // contours
  'base', 'levels', 'chainTolerance', 'lineSmoothing', 'indexEvery',
  // streamlines and hachures
  'testFactor', 'stepSize', 'maxSteps', 'mode', 'minLength', 'minMagnitude', 'maxLines',
  'recordSpacing', 'minSlope', 'maxSlope',
  // light
  'altitude', 'zFactor', 'toneGamma', 'useHillshade',
  // tanaka
  'tanakaWindow', 'tanakaMinRun',
  // banded hachures
  'minSlopeDeg', 'minRing', 'maxLength', 'gapFraction', 'shadowAt',
  // drainage
  'majorFactor', 'minLakeShare', 'flatTolerance', 'minRiverLength',
  // hillshade hatching
  'maxSpacing',
  // rock and scree
  'rockSeed',
  // sea: the relief's row count, filled in by composite.js for the join
  'seaRidgeRows',
];

/**
 * One layer's option bag: the sheet's options (pen defaults included) underneath,
 * the layer's own overrides on top.
 *
 * The technique's registry `defaults` are not merged here; composite's
 * `optionsFor` puts them underneath later, so a key neither the sheet nor the
 * layer sets still falls back to them. Pure: neither argument is changed.
 */
export function optionsForLayer(sheetOptions, layer) {
  return { ...sheetOptions, ...(layer && layer.options) };
}

/**
 * The options a new layer of `technique` carries: the schema defaults, in the
 * same form the algorithms read, except the pen defaults (they stay on the sheet
 * until the layer overrides them). Derived keys are included: the layer must
 * still store them (ridge lines' `rowCount`), and the request builder computes
 * the value the algorithm reads from them. A state default of '' on a blankable key is kept
 * as '' here too, the state form; the request builder turns it into null.
 */
export function defaultLayerOptions(technique) {
  const out = {};
  for (const option of ALGORITHMS[technique].options) {
    if (PEN_DEFAULT_KEYS.includes(option.key)) continue;
    out[option.key] = option.default;
  }
  return out;
}
