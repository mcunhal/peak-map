/**
 * Settings <-> the compact payload of a share link (`s` in the page address).
 *
 * The payload is JSON of only what differs from the frozen schema's defaults,
 * keyed by base36 position in the schema, then deflated and written as base64url.
 * The schema is append-only (see `schema/v1.json`), so a position keeps its
 * meaning for every link ever made, and a link needs no key names.
 */
import { deflateSync, inflateSync, strToU8, strFromU8 } from 'fflate';

export class LinkError extends Error {
  constructor(message) {
    super(message);
    this.name = 'LinkError';
  }
}

/**
 * A link that names something past this build's tables at a version it knows: a
 * newer build appended it. Not damage, so the person is told to reload, not that
 * the link is broken.
 */
export class NewerLinkError extends LinkError {
  constructor(message) {
    super(message);
    this.name = 'NewerLinkError';
  }
}

/**
 * The most a payload may inflate to. A real one is a few kilobytes of JSON; the
 * cap stops a few hundred characters of deflate from expanding into gigabytes
 * (a decompression bomb) before anything has looked at it.
 */
const MAX_INFLATED_BYTES = 256 * 1024;

/** A real link is a few hundred characters; anything far past that is not one, and inflating it would be a waste. */
const MAX_PAYLOAD_CHARS = 20000;

const OSM_TYPES = { node: 'N', way: 'W', relation: 'R' };
const OSM_REF = /^[NWR]\d+$/;

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  if (isObject(a) && isObject(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => k in b && deepEqual(a[k], b[k]));
  }
  return false;
}

/** `'R60199'` for a Nominatim result (or a bounds already reduced to `{ osm }`); null when it names no OSM object. */
export function boundsRef(bounds) {
  if (!isObject(bounds)) return null;
  if (typeof bounds.osm === 'string' && OSM_REF.test(bounds.osm)) return bounds.osm;
  const letter = OSM_TYPES[bounds.osm_type];
  const id = Number(bounds.osm_id);
  if (!letter || !Number.isInteger(id) || id < 0) return null;
  return `${letter}${id}`;
}

/** What differs in `value` from `fallback`: plain objects per key (so a one-key pen change stays one key), everything else whole. */
function differences(value, fallback) {
  if (isObject(value) && isObject(fallback)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (!(k in fallback) || !deepEqual(v, fallback[k])) out[k] = v;
    }
    return Object.keys(out).length ? out : undefined;
  }
  return deepEqual(value, fallback) ? undefined : value;
}

// Only #rgb and #rrggbb are written without their '#'; anything else is written
// as it is and refused on the way back in, so a link cannot smuggle in a colour
// the app would not have made.
const HEX = /^[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/;
const stripHash = (color) => (typeof color === 'string' && color[0] === '#' && HEX.test(color.slice(1)) ? color.slice(1) : color);
/** `#rrggbb` for a stored bare hex colour, or null for anything else. */
const addHash = (color) => (typeof color === 'string' && HEX.test(color) ? `#${color}` : null);

function encodeLayer(layer, schema) {
  const index = schema.techniques.findIndex((t) => t.name === layer.technique);
  if (index < 0) throw new LinkError(`The technique "${layer.technique}" is not in link schema v${schema.version}.`);
  const table = schema.techniques[index];

  const options = {};
  const given = isObject(layer.options) ? layer.options : {};
  table.optionKeys.forEach((key, i) => {
    if (!(key in given) || given[key] === undefined) return;
    // A key the schema has no default for (the sheet's pen defaults) is an
    // override whenever the layer holds it: absent means "inherit the sheet".
    if (!(key in table.optionDefaults) || !deepEqual(given[key], table.optionDefaults[key])) {
      options[i.toString(36)] = given[key];
    }
  });

  const pens = table.pens.map((slot) => {
    const pen = (layer.pens && layer.pens[slot]) || {};
    const color = pen.color === undefined || pen.color === schema.pen.color ? 0 : stripHash(pen.color);
    const width = pen.width === undefined || pen.width === schema.pen.width ? 0 : pen.width;
    return [color, width];
  });
  while (pens.length && pens[pens.length - 1][0] === 0 && pens[pens.length - 1][1] === 0) pens.pop();

  const entry = [
    index,
    options,
    pens,
    layer.enabled === false ? 1 : 0,
    layer.name !== undefined && layer.name !== table.layerName ? layer.name : 0,
    layer.mask || null,
  ];
  // Trailing entries that say "default" say nothing.
  const isDefault = [
    () => false,
    (v) => Object.keys(v).length === 0,
    (v) => v.length === 0,
    (v) => v === 0,
    (v) => v === 0,
    (v) => v === null,
  ];
  while (entry.length > 1 && isDefault[entry.length - 1](entry[entry.length - 1])) entry.pop();
  return entry;
}

/** The settings (`snapshotSettings(state).settings`) as the payload `s`. */
export function encodeSettings(settings, schema) {
  const out = {};
  schema.keys.forEach((key, i) => {
    let value = settings[key];
    if (value === undefined) return;
    if (key === 'bounds') {
      const ref = boundsRef(value);
      value = ref ? { osm: ref } : null;
    }
    const diff = differences(value, schema.defaults[key]);
    if (diff !== undefined) out[i.toString(36)] = diff;
  });
  if (Array.isArray(settings.layers) && settings.layers.length) {
    out.L = settings.layers.map((layer) => encodeLayer(layer, schema));
  }
  const bytes = deflateSync(strToU8(JSON.stringify(out)), { level: 9 });
  return toBase64Url(bytes);
}

function toBase64Url(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s) {
  if (typeof s !== 'string' || !s || s.length > MAX_PAYLOAD_CHARS || !/^[A-Za-z0-9_-]+$/.test(s)) {
    throw new LinkError('The link payload is not base64url.');
  }
  try {
    const binary = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    throw new LinkError('The link payload is not base64url.');
  }
}

/** A base36 table index that is really in `table`. */
function indexIn(token, table, what) {
  const n = /^[0-9a-z]+$/.test(String(token)) ? parseInt(token, 36) : NaN;
  if (!Number.isInteger(n)) throw new LinkError(`The link names a ${what} this version does not have.`);
  // Past the end of a frozen table is what a newer build writes, since tables only grow.
  if (n >= table.length) throw new NewerLinkError(`The link names a ${what} from a newer build.`);
  return n;
}

function decodeLayer(entry, position, schema) {
  if (!Array.isArray(entry) || !Number.isInteger(entry[0])) throw new LinkError('A layer in the link is malformed.');
  const [index, options = {}, pens = [], flags = 0, name = 0, mask = null] = entry;
  const table = schema.techniques[index];
  if (!table) throw new NewerLinkError('The link names a technique from a newer build.');
  if (!isObject(options) || !Array.isArray(pens) || (mask !== null && !isObject(mask))) {
    throw new LinkError('A layer in the link is malformed.');
  }
  if (name !== 0 && typeof name !== 'string') throw new LinkError('A layer in the link is malformed.');

  const decoded = {};
  for (const [token, value] of Object.entries(options)) {
    decoded[table.optionKeys[indexIn(token, table.optionKeys, 'option')]] = value;
  }
  const penOut = {};
  table.pens.forEach((slot, i) => {
    const [color = 0, width = 0] = Array.isArray(pens[i]) ? pens[i] : [];
    penOut[slot] = {
      color: color === 0 ? schema.pen.color : addHash(color) || schema.pen.color,
      width: width === 0 ? schema.pen.width : width,
    };
  });
  return {
    id: `L${position + 1}`,
    technique: table.name,
    name: name === 0 ? table.layerName : name,
    enabled: flags !== 1,
    // The pen-default keys are not in `optionDefaults`, so a layer that did not
    // override them stays without them and inherits the sheet's, as stored layers do.
    options: { ...structuredClone(table.optionDefaults), ...decoded },
    pens: penOut,
    mask,
  };
}

/** The full settings of `schema`'s version: frozen defaults, then what the payload changes. Throws `LinkError` on anything unreadable. */
export function decodeSettings(s, schema) {
  const bytes = fromBase64Url(s);
  let payload;
  try {
    // With a fixed output buffer fflate stops at its end without an error, so a
    // result that fills it means there was at least that much, and is refused.
    const inflated = inflateSync(bytes, { out: new Uint8Array(MAX_INFLATED_BYTES) });
    if (inflated.length >= MAX_INFLATED_BYTES) throw new LinkError('The link payload is too large.');
    payload = JSON.parse(strFromU8(inflated));
  } catch {
    throw new LinkError('The link payload could not be read.');
  }
  if (!isObject(payload)) throw new LinkError('The link payload is not an object.');

  const settings = structuredClone(schema.defaults);
  for (const [token, value] of Object.entries(payload)) {
    if (token === 'L') continue;
    const key = schema.keys[indexIn(token, schema.keys, 'setting')];
    if (key === 'bounds') {
      settings.bounds = isObject(value) && OSM_REF.test(value.osm) ? { osm: value.osm } : null;
    } else {
      settings[key] = isObject(value) && isObject(settings[key]) ? { ...settings[key], ...value } : value;
    }
  }
  if ('L' in payload && !Array.isArray(payload.L)) throw new LinkError('The link layers are malformed.');
  settings.layers = (payload.L || []).map((entry, i) => decodeLayer(entry, i, schema));
  settings.nextLayerId = settings.layers.length + 1;
  return settings;
}
