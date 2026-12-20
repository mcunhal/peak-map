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
import { getAlgorithm, ALGORITHMS } from './core/algorithms/index';
import { defaultLayerOptions } from './core/layerOptions';
import { PARAM_INFO } from './paramInfo';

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

/** Move the layer at `from` so it sits at index `to` (both clamped to the list); no-op for a bad `from`. */
export function moveLayer(state, from, to) {
  const list = state.layers;
  if (!(from >= 0 && from < list.length)) return;
  const target = Math.max(0, Math.min(list.length - 1, to));
  if (target === from) return;
  const [layer] = list.splice(from, 1);
  list.splice(target, 0, layer);
}

/** Insert a duplicate of the layer at `index` right after it; returns the copy (or null). */
export function duplicateLayerAt(state, index) {
  const layer = state.layers[index];
  if (!layer) return null;
  const copy = duplicateLayer(state, layer);
  state.layers.splice(index + 1, 0, copy);
  return copy;
}

/** Remove the layer at `index`. */
export function deleteLayerAt(state, index) {
  if (index >= 0 && index < state.layers.length) state.layers.splice(index, 1);
}

/**
 * What typing `raw` into an option's input means, in state form: a number for
 * 'number' options, '' or a number for 'blankable' ones, `undefined` (ignore the
 * keystroke) for anything unreadable, such as a number input emptied of a
 * required value.
 */
export function parseOptionInput(option, raw) {
  const text = String(raw === null || raw === undefined ? '' : raw).trim();
  // Text (a list of seeds) is kept as typed, trimmed; empty is a value too.
  if (option.kind === 'text') return text;
  if (text === '') return option.kind === 'blankable' ? '' : undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

/** An option's label with its unit: `Interval (m)`. The label is the setting's PARAM_INFO label, else its key. */
export function optionLabel(option) {
  const entry = PARAM_INFO[option.stateKey];
  const label = entry ? entry.label : option.key;
  return option.units ? `${label} (${option.units})` : label;
}

/** The technique families in the order the Add layer sheet shows them. Rock and Accents have no techniques yet. */
export const TECHNIQUE_FAMILIES = [
  { id: 'lines', label: 'Lines' },
  { id: 'shading', label: 'Shading' },
  { id: 'water', label: 'Water' },
  { id: 'rock', label: 'Rock' },
  { id: 'accents', label: 'Accents' },
];

/**
 * The techniques grouped for the Add layer sheet: `[{ id, label, techniques: [{ id, name, description }] }]`,
 * in registry order within a family. A family with no techniques is left out.
 */
export function techniqueFamilies() {
  return TECHNIQUE_FAMILIES
    .map((family) => ({
      ...family,
      techniques: Object.values(ALGORITHMS)
        .filter((a) => a.family === family.id)
        .map(({ id, name, description }) => ({ id, name, description })),
    }))
    .filter((family) => family.techniques.length > 0);
}

/**
 * Add a layer of `technique` on top of the stack (index 0 plots first), with
 * default options. Its pens start as the current first layer's first pen (the
 * colour and width the sheet is already drawn in), else the default pen.
 * Returns the new layer.
 */
export function addLayerOnTop(state, technique) {
  const first = state.layers[0];
  const firstPen = first ? Object.values(first.pens)[0] : null;
  const algorithm = getAlgorithm(technique);
  const pens = {};
  if (firstPen) for (const { slot } of algorithm.pens) pens[slot] = { color: firstPen.color, width: firstPen.width };
  const layer = newLayer(state, technique, { pens });
  state.layers.unshift(layer);
  return layer;
}
