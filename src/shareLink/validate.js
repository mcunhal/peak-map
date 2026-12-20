/**
 * What a decoded link may put into the app.
 *
 * A link is typed by anyone, so its values are untrusted: `restoreSettings` only
 * checks that a value is the right kind of thing, and a right-kinded value can
 * still be Infinity or a CSS `url(...)` where a pen colour goes. This runs on the
 * decoded settings before they are restored, and replaces every value it
 * refuses with the schema's default for it (a bad list element is dropped instead), so one bad
 * field never costs the rest of the link.
 *
 * It deliberately sets no bounds on any amount: not the slider ranges, not the
 * panel's input limits, not how many layers, symbols or mask points there are.
 * A link carries whatever was printed, and a sheet drawn with a huge line count
 * or a value typed past the slider was meant to be that way (decided
 * 2026-12-20). What is checked is only what could never be part of a drawing:
 * a number that is not finite, a colour that is not a colour, a list element of
 * the wrong shape. The payload's own size caps (codec.js) already bound how big
 * a decoded link can be.
 */

/** Settings holding one colour. */
const COLOR_KEYS = ['terrainPenColor', 'compassColor', 'paperColor', 'qrColor'];

const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const isColor = (v) => typeof v === 'string' && HEX_COLOR.test(v);

/** Whether a number anywhere inside `value` is not finite (JSON reads `1e999` as Infinity). */
function hasNonFinite(value) {
  if (typeof value === 'number') return !Number.isFinite(value);
  if (Array.isArray(value)) return value.some(hasNonFinite);
  if (isObject(value)) return Object.values(value).some(hasNonFinite);
  return false;
}

function textItemOk(t) {
  return isObject(t)
    && (finite(t.id) || typeof t.id === 'string')
    && typeof t.text === 'string'
    && typeof t.font === 'string' && typeof t.anchor === 'string'
    && finite(t.size) && finite(t.dx) && finite(t.dy) && finite(t.rotation) && finite(t.width)
    // Blank follows the view; otherwise the tilt in degrees.
    && (t.perspective === '' || finite(t.perspective))
    && (t.at === null || (isObject(t.at) && finite(t.at.x) && finite(t.at.y)))
    && isColor(t.color)
    && typeof t.clear === 'boolean';
}

function markerOk(m) {
  return isObject(m)
    && (finite(m.id) || typeof m.id === 'string')
    && typeof m.coords === 'string'
    && typeof m.symbol === 'string'
    && finite(m.size) && finite(m.width)
    && isColor(m.color)
    && typeof m.label === 'string'
    && typeof m.alwaysShow === 'boolean';
}

function listOf(value, ok) {
  return Array.isArray(value) ? value.filter(ok) : [];
}

/** A `[min, max]` bound pair: numbers, blanks as null. */
function boundPair(pair) {
  if (pair === null || pair === undefined) return null;
  if (!Array.isArray(pair) || pair.length !== 2) return undefined;
  const bounds = pair.map((b) => (b === null || b === '' ? null : b));
  return bounds.every((b) => b === null || finite(b)) ? bounds : undefined;
}

const ringOk = (ring) => Array.isArray(ring)
  && ring.every((p) => Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1]));

/** A layer's mask rebuilt from the parts that are well formed, or null when it is not a mask at all. */
function validMask(mask) {
  if (!isObject(mask)) return null;
  const elevation = boundPair(mask.elevation);
  const slope = boundPair(mask.slope);
  return {
    mode: mask.mode === 'exclude' ? 'exclude' : 'include',
    elevation: elevation === undefined ? null : elevation,
    slope: slope === undefined ? null : slope,
    polygons: Array.isArray(mask.polygons) ? mask.polygons.filter(ringOk) : [],
  };
}

function validPen(pen, fallback) {
  const given = isObject(pen) ? pen : {};
  return {
    color: isColor(given.color) ? given.color : fallback.color,
    width: finite(given.width) ? given.width : fallback.width,
  };
}

function validLayer(layer, schema) {
  const table = schema.techniques.find((t) => t.name === layer.technique);
  const options = {};
  for (const [key, value] of Object.entries(layer.options || {})) {
    // A non-finite number or a nested one that holds one is the technique's own default.
    if (hasNonFinite(value)) {
      if (key in table.optionDefaults) options[key] = structuredClone(table.optionDefaults[key]);
    } else {
      options[key] = value;
    }
  }
  const pens = {};
  for (const slot of table.pens) pens[slot] = validPen(layer.pens && layer.pens[slot], schema.pen);
  return {
    ...layer,
    name: typeof layer.name === 'string' ? layer.name : table.layerName,
    options,
    pens,
    mask: validMask(layer.mask),
  };
}

/**
 * `settings` (as `decodeSettings` returns them) with every value that fails the
 * rules above replaced by `schema`'s default, and bad list elements dropped.
 * Never throws and never changes its input.
 */
export function validateSettings(settings, schema) {
  const out = { ...settings };
  const reject = (key) => { out[key] = structuredClone(schema.defaults[key]); };

  for (const key of schema.keys) {
    if (!(key in out)) continue;
    const value = out[key];
    if (key === 'textItems') out[key] = listOf(value, textItemOk);
    else if (key === 'markers') out[key] = listOf(value, markerOk);
    else if (key === 'skylinePen') out[key] = validPen(value, schema.defaults.skylinePen);
    else if (COLOR_KEYS.includes(key)) { if (!isColor(value)) reject(key); }
    else if (hasNonFinite(value)) reject(key);
  }
  out.layers = (Array.isArray(settings.layers) ? settings.layers : []).map((layer) => validLayer(layer, schema));
  out.nextLayerId = out.layers.length + 1;
  return out;
}
