/**
 * Making layers for the sheet's list (`state.layers`).
 *
 * A layer is `{ id, technique, name, enabled, options, pens, mask }`. Plot
 * order is array order, index 0 first. `options` holds the technique's own
 * settings by schema key, in state form ('' is a blank, as in the schemas'
 * `default`); the request builder turns them into request form. `pens` has one
 * `{ color, width }` per slot of the technique.
 *
 * Ids come from `state.nextLayerId` (`L1`, `L2`, ...) and are never reused, so
 * a layer's id names it for as long as the sheet lives: cache keys, pen refs and
 * output pen layers (`...@L2`) all depend on that.
 *
 * Pure apart from the counter, which these helpers bump on the state they are given.
 */
import { getAlgorithm } from './core/algorithms/index';
import { defaultLayerOptions } from './core/layerOptions';

/** What a new pen starts as: what `algorithmPens` held for every technique. */
export const DEFAULT_LAYER_PEN = { color: '#161616', width: 0.25 };

function takeId(state) {
  const n = Number(state.nextLayerId) > 0 ? Number(state.nextLayerId) : 1;
  state.nextLayerId = n + 1;
  return `L${n}`;
}

/**
 * A new layer of `technique`, with the next id. `overrides` may carry `name`,
 * `enabled`, `options` (laid over the technique's defaults), `pens` (by slot, laid
 * over the default pen) and `mask`.
 */
export function newLayer(state, technique, overrides = {}) {
  const algorithm = getAlgorithm(technique);
  const pens = {};
  for (const { slot } of algorithm.pens) {
    pens[slot] = { ...DEFAULT_LAYER_PEN, ...((overrides.pens && overrides.pens[slot]) || {}) };
  }
  return {
    id: takeId(state),
    technique,
    name: overrides.name || algorithm.name,
    enabled: overrides.enabled !== false,
    options: { ...defaultLayerOptions(technique), ...(overrides.options || {}) },
    pens,
    mask: overrides.mask ? JSON.parse(JSON.stringify(overrides.mask)) : null,
  };
}

/** A copy of `layer` with a new id and ' copy' on its name; nothing is shared with the original. */
export function duplicateLayer(state, layer) {
  const copy = JSON.parse(JSON.stringify(layer));
  copy.id = takeId(state);
  copy.name = `${layer.name} copy`;
  return copy;
}
