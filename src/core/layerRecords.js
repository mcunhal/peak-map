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
  return ids.map((id) => {
    const pen = (pens.algorithmPens && pens.algorithmPens[id]) || pens.terrain || DEFAULT_PEN;
    // The old input has one pen per technique, so every slot draws with it.
    return {
      id,
      technique: id,
      options: algorithmOptions,
      outId: (name) => name,
      penRef: `algorithm:${id}`,
      pen,
      penFor: () => pen,
      penRefFor: () => `algorithm:${id}`,
    };
  });
}

/**
 * A request layer as the record `buildTerrainLayers` runs on. Output ids and
 * labels are `<name>@<layer id>`, so two layers of one technique, which make
 * groups with the same names, never collide.
 *
 * `pen` and `penRef` are the first slot's, which is every group's unless the
 * group names another: a technique with several pens (cross-hatch directions,
 * rock and scree) returns groups with a `slot`, drawn by `penFor(slot)` under
 * `penRefFor(slot)`, so a restyle finds each one's own pen.
 */
export function layerRecord(layer, pens) {
  const first = getAlgorithm(layer.technique).pens[0].slot;
  const penFor = (slot = first) => (layer.pens && layer.pens[slot]) || pens.terrain || DEFAULT_PEN;
  const penRefFor = (slot = first) => `layer:${layer.id}/${slot}`;
  return {
    id: layer.id,
    technique: layer.technique,
    options: layer.options || {},
    mask: layer.mask || null,
    outId: (name) => `${name}@${layer.id}`,
    penRef: penRefFor(),
    pen: penFor(),
    penFor,
    penRefFor,
  };
}
