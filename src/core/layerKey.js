/**
 * What a layer list means for geometry. A layer's pens and name only change how
 * the last render looks, so two lists with the same key restyle; any other
 * difference (id, technique, enabled, options, mask, order) needs a render.
 */

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) {
      if (value[k] !== undefined) out[k] = canonical(value[k]);
    }
    return out;
  }
  return value;
}

/** @returns {string} stable under key order; leaves out `pens` and `name` of each layer */
export function layerGeometryKey(layers) {
  const list = (layers || []).map(({ pens: _pens, name: _name, ...rest }) => canonical(rest));
  return JSON.stringify(list);
}
