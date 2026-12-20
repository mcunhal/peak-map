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

/**
 * @param {Array} layers
 * @param {object} [options]
 * @param {boolean} [options.penWidths] - keep each pen's width in the key: on a
 *   sheet with lettering, the paper cleared round it allows for the pens'
 *   widths, so a new width needs a render. A sea layer always keeps them: its
 *   boats and monsters are drawn for the Motifs pen, and cleared for its waves'
 * @returns {string} stable under key order; leaves out `name`, and `pens` (or all of them but their widths)
 */
export function layerGeometryKey(layers, { penWidths = false } = {}) {
  const list = (layers || []).map(({ pens, name: _name, ...rest }) => {
    if (!penWidths && rest.technique !== 'sea') return canonical(rest);
    const widths = Object.fromEntries(Object.entries(pens || {}).map(([slot, pen]) => [slot, Number(pen && pen.width)]));
    return canonical({ ...rest, penWidths: widths });
  });
  return JSON.stringify(list);
}
