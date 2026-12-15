/**
 * Symbols at coordinates, with their labels, as plot layers.
 *
 * The pipelines decide where each point lands on the sheet and whether nearer
 * ground hides it; this draws what they report. A symbol stands upright on the
 * paper in every view — it is a sign, not a shape lying on the ground — and the
 * drawing is cleared beneath it, since a plotter cannot paint over.
 */
import { symbolStrokes } from './symbols';
import { layoutText, placeText } from './text';
import { clipToBounds } from './clip';
import { fillVariables } from './variables';
import { clearAround } from './wrap';

/** Between a symbol and its label, mm. */
const LABEL_GAP = 1.5;
const DEFAULT_SIZE = 4;

function extent(strokes) {
  const out = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (const line of strokes) {
    for (let i = 0; i < line.length; i += 2) {
      out.x0 = Math.min(out.x0, line[i]);
      out.x1 = Math.max(out.x1, line[i]);
      out.y0 = Math.min(out.y0, line[i + 1]);
      out.y1 = Math.max(out.y1, line[i + 1]);
    }
  }
  return out;
}

/** The label beside the symbol: to the right, or to the left where that has no room. */
function labelFor(marker, strokes, place, drawable, values) {
  const text = fillVariables(marker.label, {
    ...values,
    lat: marker.lat,
    lon: marker.lng,
    elevation: place.elevation,
    ele: place.elevation,
  });
  if (!text.trim()) return null;
  const size = Math.max(2, (Number(marker.size) || DEFAULT_SIZE) * 0.6);
  const box = extent(strokes);
  const { width } = layoutText(text, { size });
  const toTheRight = box.x1 + LABEL_GAP;
  const fits = toTheRight + width <= drawable.x + drawable.width;
  // A text block leaves room below its capitals for descenders; drop it by half
  // of that, so the capitals and figures sit level with the symbol.
  const level = (box.y0 + box.y1) / 2 + 0.175 * size;
  const point = { x: fits ? toTheRight : box.x0 - LABEL_GAP, y: level, width: 0, height: 0 };
  return { ...placeText({ text, size, anchor: fits ? 'left' : 'right' }, point, { pad: Math.max(0.8, 0.3 * size) }), size };
}

/**
 * @param {Array} layers - the finished drawing, page millimetres
 * @param {Array} markers - {id, lat, lng, symbol, size, color, width, label, alwaysShow, gap}; `gap`
 *   is the paper left between its ink and the drawing's (`clearAround`), mm
 * @param {Array} places - one per marker: {x, y, visible, elevation} in page
 *   millimetres, or null when it is not on the drawn ground
 * @param {object} drawable
 * @param {object} [values] - the view's variables, for the labels
 * @returns {{layers: Array, report: Array<{id, status, elevation}>}} status is
 *   'drawn', 'hidden' or 'off-sheet'
 */
export function addMarkersToLayers(layers, markers, places, drawable, values = {}) {
  if (!markers || !markers.length) return { layers, report: [] };
  const report = [];
  const clears = [];
  const byPen = new Map();

  markers.forEach((marker, i) => {
    const place = places && places[i];
    const onSheet =
      place &&
      place.x >= drawable.x && place.x <= drawable.x + drawable.width &&
      place.y >= drawable.y && place.y <= drawable.y + drawable.height;
    const status = !onSheet ? 'off-sheet' : !place.visible && !marker.alwaysShow ? 'hidden' : 'drawn';
    report.push({ id: marker.id, status, elevation: place ? place.elevation : null });
    if (status !== 'drawn') return;

    const strokes = symbolStrokes(marker.symbol, Number(marker.size) || DEFAULT_SIZE)
      .map((line) => line.map((v, k) => v + (k % 2 ? place.y : place.x)));
    const label = labelFor(marker, strokes, place, drawable, values);
    const color = marker.color || '#161616';
    const width = Number(marker.width) || 0.3;
    clears.push({ strokes: label ? [...strokes, ...label.polylines] : strokes, width, gap: marker.gap, solid: strokes, size: label ? label.size : 0 });
    const key = `${color}|${width}`;
    if (!byPen.has(key)) {
      byPen.set(key, { id: `symbols-${byPen.size + 1}`, label: 'symbols', penColor: color, penWidth: width, polylines: [] });
    }
    byPen.get(key).polylines.push(...strokes, ...(label ? label.polylines : []));
  });

  if (!byPen.size) return { layers, report };

  const cleared = clearAround(layers, clears);
  const symbols = [...byPen.values()];
  if (symbols.length === 1) symbols[0].id = 'symbols';
  const margins = {
    minX: drawable.x, maxX: drawable.x + drawable.width,
    minY: drawable.y, maxY: drawable.y + drawable.height,
  };
  for (const layer of symbols) layer.polylines = clipToBounds(layer.polylines, margins);

  return { layers: cleared.filter((layer) => layer.polylines.length > 0).concat(symbols), report };
}
