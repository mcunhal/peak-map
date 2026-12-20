/**
 * What a decoded link may put into the app.
 *
 * A link is typed by anyone, so its values are untrusted: `restoreSettings` only
 * checks that a value is the right kind of thing, and a right-kinded value can
 * still be Infinity, a CSS `url(...)` where a pen colour goes, or a `detail` of
 * a million that locks up the render worker. This runs on the decoded settings,
 * before they are restored, and replaces every value it refuses with the
 * schema's default for it (a bad list element is dropped instead), so one bad
 * field never costs the rest of the link.
 *
 * It deliberately does not clamp to `OPTION_RANGES`: those are slider ranges,
 * "sensible, not possible", and a link may hold a value the slider cannot reach.
 * The only bounds are the ones the render cost needs, and they are the largest
 * value the settings panel's own input accepts, so a link never asks for more
 * than a person could type.
 */

/** Largest value the panel's own number input takes, for the settings that scale render cost. */
const MAX = {
  detail: 1600, // AreaStage.vue
  weightPasses: 6, // LayersStage.vue
  depthBands: 3, // TerrainStage.vue, the select's last option
  cameraMaxDistanceKm: 3000, // TerrainStage.vue
  cameraAltitude: 200000, // TerrainStage.vue
  heightScale: 120, // TerrainStage.vue
  terrainSmoothing: 3, // TerrainStage.vue
  margin: 60, // SheetStage.vue
  compassRadius: 40, // OverlaysStage.vue
  letteringGap: 10, // OverlaysStage.vue
};

/**
 * The smallest the panel's input takes, for the pen-default spacings: a tiny
 * spacing is as expensive as a huge `detail`, because it multiplies the number
 * of lines.
 */
const MIN = {
  hatchSpacing: 0.2, // LayersStage.vue
  dotSpacing: 0.3, // LayersStage.vue
  dotLength: 0.05, // LayersStage.vue
};

/** Settings holding one colour. */
const COLOR_KEYS = ['terrainPenColor', 'compassColor', 'paperColor'];

/** More text items, symbols or mask areas than anyone draws; each costs a render pass. */
const MAX_ITEMS = 200;
const MAX_RING_POINTS = 5000;
const MAX_TEXT_CHARS = 5000;
const MAX_LAYERS = 64;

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
    && typeof t.text === 'string' && t.text.length <= MAX_TEXT_CHARS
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
    && typeof m.coords === 'string' && m.coords.length <= 200
    && typeof m.symbol === 'string'
    && finite(m.size) && finite(m.width)
    && isColor(m.color)
    && typeof m.label === 'string' && m.label.length <= MAX_TEXT_CHARS
    && typeof m.alwaysShow === 'boolean';
}

function listOf(value, ok) {
  return Array.isArray(value) ? value.filter(ok).slice(0, MAX_ITEMS) : [];
}

/** A `[min, max]` bound pair: numbers, blanks as null. */
function boundPair(pair) {
  if (pair === null || pair === undefined) return null;
  if (!Array.isArray(pair) || pair.length !== 2) return undefined;
  const bounds = pair.map((b) => (b === null || b === '' ? null : b));
  return bounds.every((b) => b === null || finite(b)) ? bounds : undefined;
}

const ringOk = (ring) => Array.isArray(ring) && ring.length <= MAX_RING_POINTS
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
    polygons: Array.isArray(mask.polygons) ? mask.polygons.filter(ringOk).slice(0, MAX_ITEMS) : [],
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
    name: typeof layer.name === 'string' ? layer.name.slice(0, 200) : table.layerName,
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
    else if (key in MAX && typeof value === 'number' && value > MAX[key]) reject(key);
    else if (key in MIN && typeof value === 'number' && value < MIN[key]) reject(key);
  }
  out.layers = (Array.isArray(settings.layers) ? settings.layers : []).slice(0, MAX_LAYERS)
    .map((layer) => validLayer(layer, schema));
  out.nextLayerId = out.layers.length + 1;
  return out;
}
