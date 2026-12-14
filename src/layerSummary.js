/**
 * The one line a collapsed layer row shows: its main setting, then its pens,
 * for example `10 m · 0.3 brown`. Pure, so it is tested without a browser.
 */
import { getAlgorithm } from './core/algorithms/index';
import { PEN_DEFAULT_KEYS } from './core/layerOptions';
import { maskCriteria } from './core/mask';

/** The names a pen colour is described by, with a representative colour each. */
export const COLOR_NAMES = [
  { name: 'black', rgb: [0, 0, 0] },
  { name: 'grey', rgb: [128, 128, 128] },
  { name: 'brown', rgb: [139, 90, 43] },
  { name: 'blue', rgb: [30, 80, 200] },
  { name: 'red', rgb: [210, 30, 30] },
  { name: 'green', rgb: [30, 140, 60] },
  { name: 'orange', rgb: [240, 140, 20] },
  { name: 'purple', rgb: [120, 45, 160] },
];

function parseHex(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

/** The palette name nearest to `hex` (by distance in RGB), or the hex itself if it cannot be read. */
export function colorName(hex) {
  const rgb = parseHex(hex);
  if (!rgb) return String(hex || '');
  let best = COLOR_NAMES[0];
  let bestD = Infinity;
  for (const entry of COLOR_NAMES) {
    const d = entry.rgb.reduce((sum, v, i) => sum + (v - rgb[i]) ** 2, 0);
    if (d < bestD) { best = entry; bestD = d; }
  }
  return best.name;
}

const num = (v) => String(Number(Number(v).toFixed(2)));
const blank = (v) => v === '' || v === null || v === undefined;

/**
 * A layer's value for schema key `key`: its own option, else (for the pen
 * defaults) the sheet's value, else the schema default.
 */
export function layerValue(layer, state, key) {
  const option = getAlgorithm(layer.technique).options.find((o) => o.key === key);
  if (!option) return undefined;
  const own = layer.options && layer.options[key];
  if (!blank(own)) return own;
  if (PEN_DEFAULT_KEYS.includes(key) && state && !blank(state[option.stateKey])) return state[option.stateKey];
  return option.default;
}

/** `value` with the schema's units: `10 m`, `0.6 mm`, `0.1%`. */
function withUnits(layer, state, key) {
  const option = getAlgorithm(layer.technique).options.find((o) => o.key === key);
  const value = layerValue(layer, state, key);
  const units = option && option.units;
  if (!units) return num(value);
  return units === '%' ? `${num(value)}%` : `${num(value)} ${units}`;
}

/** The main setting of each technique, as a phrase; null when there is nothing to say. */
function mainSetting(layer, state) {
  const own = (key) => layer.options && layer.options[key];
  switch (layer.technique) {
    case 'ridgeline':
      return blank(own('ridgeSpacing'))
        ? `${num(layerValue(layer, state, 'rowCount'))} lines`
        : withUnits(layer, state, 'ridgeSpacing');
    case 'contours':
    case 'contours-by-level':
    case 'tanaka':
      return blank(own('interval'))
        ? `${num(layerValue(layer, state, 'count'))} lines`
        : withUnits(layer, state, 'interval');
    case 'streamlines':
    case 'streamlines-contour':
    case 'hachures':
      return withUnits(layer, state, 'separation');
    case 'hachures-lehmann':
      return withUnits(layer, state, 'hachureSpacing');
    case 'drainage':
      return `${withUnits(layer, state, 'riverCatchment')} rivers`;
    case 'hillshade-hatching':
      return layerValue(layer, state, 'toneStyle') === 'dots'
        ? `dots ${withUnits(layer, state, 'dotSpacing')}`
        : `hatch ${withUnits(layer, state, 'spacing')}`;
    default: {
      const first = getAlgorithm(layer.technique).options.find((o) => !o.derived);
      return first ? withUnits(layer, state, first.key) : null;
    }
  }
}

/**
 * `10 m · 0.3 brown`: the layer's main setting, then each pen as width and the
 * nearest colour name (pens joined with ` + `). `state` supplies the sheet
 * values a layer falls back to (hatch spacing, dot spacing).
 */
export function layerSummary(layer, state) {
  const parts = [];
  const main = mainSetting(layer, state);
  if (main) parts.push(main);
  const pens = getAlgorithm(layer.technique).pens
    .map(({ slot }) => layer.pens && layer.pens[slot])
    .filter(Boolean)
    .map((pen) => `${num(pen.width)} ${colorName(pen.color)}`);
  if (pens.length) parts.push(pens.join(' + '));
  if (maskCriteria(layer.mask)) parts.push('masked');
  return parts.join(' · ');
}
