/**
 * Which pen a layer draws with, and how to change it after the fact.
 *
 * A layer carries `penRef`, the name of the style setting its pen came from,
 * rather than only the colour and width that setting held when it was rendered.
 * That lets the main thread re-colour the last render when only a pen changed,
 * without running the pipeline again. Track, marker and text layers have no
 * `penRef`: their pens are not in the style settings, so restyling skips them.
 *
 * `widthFromWeight` marks a layer whose width came from its group's weight
 * (`weightMode: 'pen'`), so a restyle recolours it and keeps the width.
 *
 * `resolvePen` copies the fallbacks the pipelines use when they build layers;
 * restyle-equals-rerender in restyle.test.js is what keeps the two in step.
 */

const DEFAULT_PEN = { color: '#161616', width: 0.3 };
const DEFAULT_COMPASS = { color: '#161616', width: 0.35 };

/**
 * @typedef {{color: string, width: number}} Pen
 * @typedef {{terrain?: Pen, algorithmPens?: Object<string, Pen>, compass?: Pen}} StylePens
 */

/** @returns {Pen|null} null for a ref this module does not know */
export function resolvePen(penRef, pens = {}) {
  if (typeof penRef !== 'string') return null;
  if (penRef.startsWith('algorithm:')) {
    const id = penRef.slice('algorithm:'.length);
    return (pens.algorithmPens && pens.algorithmPens[id]) || pens.terrain || DEFAULT_PEN;
  }
  if (penRef === 'skyline') {
    return (pens.algorithmPens && pens.algorithmPens.skyline) || resolvePen('algorithm:ridgeline', pens);
  }
  if (penRef === 'compass') {
    const compass = pens.compass || {};
    return {
      color: compass.color || DEFAULT_COMPASS.color,
      width: compass.width ?? DEFAULT_COMPASS.width,
    };
  }
  return null;
}

/**
 * New layer objects wearing the given pens. `polylines` arrays are shared with
 * the input, not copied, and a layer with no `penRef` is returned as it is.
 */
export function applyPens(layers, pens) {
  return layers.map((layer) => {
    if (!layer.penRef) return layer;
    const pen = resolvePen(layer.penRef, pens);
    if (!pen) return layer;
    const next = { ...layer, penColor: pen.color };
    if (!layer.widthFromWeight) next.penWidth = Number(pen.width);
    return next;
  });
}
