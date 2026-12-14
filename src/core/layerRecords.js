/**
 * The records both views run layers from: one per layer, with the id and pen
 * rules that keep two layers of one technique apart. Shared by `buildTerrainLayers`
 * (composite.js) and `buildHorizonLayers` (horizon.js) so the two cannot drift.
 */
import { getAlgorithm } from './algorithms/index';

export const DEFAULT_PEN = { color: '#161616', width: 0.3 };

/**
 * The old input (a list of technique ids, one shared option bag, pens by
 * technique) as the layer records `buildTerrainLayers` runs on.
 *
 * Output must stay byte-identical to before layers existed: ids are the
 * technique's own, with no suffix, and `penRef` is `algorithm:<id>`, which is
 * what `resolvePen` and the restyle path still read. Goes when Task 8 moves the
 * app onto layers.
 *
 * @param {string[]} algorithmIds
 * @param {object}   algorithmOptions - the one bag every technique reads
 * @param {object}   pens             - {terrain, algorithmPens{}}: the pen fallback
 *   is the one `penFor` always used, by technique, then terrain, then the default
 */
export function layersFromLegacy(algorithmIds, algorithmOptions = {}, pens = {}) {
  const ids = algorithmIds && algorithmIds.length ? algorithmIds : ['ridgeline'];
  return ids.map((id) => ({
    id,
    technique: id,
    options: algorithmOptions,
    outId: (name) => name,
    penRef: `algorithm:${id}`,
    pen: (pens.algorithmPens && pens.algorithmPens[id]) || pens.terrain || DEFAULT_PEN,
  }));
}

/**
 * A request layer as the record `buildTerrainLayers` runs on. Output ids and
 * labels are `<name>@<layer id>`, so two layers of one technique, which make
 * groups with the same names, never collide. The pen is the layer's own for its
 * slot; every technique has one slot for now, so the slot is the first.
 */
export function layerRecord(layer, pens) {
  const slot = getAlgorithm(layer.technique).pens[0].slot;
  return {
    id: layer.id,
    technique: layer.technique,
    options: layer.options || {},
    mask: layer.mask || null,
    outId: (name) => `${name}@${layer.id}`,
    penRef: `layer:${layer.id}/${slot}`,
    pen: (layer.pens && layer.pens[slot]) || pens.terrain || DEFAULT_PEN,
  };
}
