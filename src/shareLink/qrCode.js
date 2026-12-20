/**
 * The share link as a QR module matrix, made in the main thread before a render
 * (the worker gets the matrix, never the URL).
 *
 * Error correction M, the version as small as the link allows. Above
 * `QR_MAX_VERSION` no code is made at all: its modules get too small to plot and
 * scan reliably, and a code that will not scan is worse than none. Settings are
 * never dropped to make a link fit, because a code that opens a different map
 * is wrong; the panel says what is using the room instead (`linkRoom`).
 */
import QRCode from 'qrcode';
import { encodeSettings } from './codec';
import { schemaFor } from './index';
import { CURRENT_SCHEMA } from './migrations';

/** The version every preset fits (61×61 modules); above it the panel warns. */
export const QR_TARGET_VERSION = 11;
/** The largest version drawn (77×77 modules). */
export const QR_MAX_VERSION = 15;

/**
 * @param {string} url
 * @returns {{version: number, size: number, bits: string|null, tooBig: boolean}}
 *   `bits` is the matrix row by row, '1' for a dark module; null when too big
 */
export function qrFor(url) {
  let symbol;
  try {
    symbol = QRCode.create(url, { errorCorrectionLevel: 'M' });
  } catch {
    // Longer than any version holds.
    return { version: 41, size: 0, bits: null, tooBig: true };
  }
  const { size, data } = symbol.modules;
  if (symbol.version > QR_MAX_VERSION) return { version: symbol.version, size, bits: null, tooBig: true };
  let bits = '';
  for (let i = 0; i < data.length; ++i) bits += data[i] ? '1' : '0';
  return { version: symbol.version, size, bits, tooBig: false };
}

/** What each part of the settings adds to the link, in characters, largest first. */
const ROOM_GROUPS = [
  { name: 'lettering', keys: ['textItems', 'mapName'] },
  { name: 'symbols', keys: ['markers'] },
  { name: 'layers', keys: ['layers'] },
];

export function linkRoom(settings) {
  const schema = schemaFor(CURRENT_SCHEMA);
  const full = encodeSettings(settings, schema).length;
  return ROOM_GROUPS.map(({ name, keys }) => {
    const without = { ...settings };
    for (const key of keys) without[key] = structuredClone(schema.defaults[key] ?? null);
    if (keys.includes('layers')) without.layers = [];
    return { name, chars: full - encodeSettings(without, schema).length };
  })
    .filter((part) => part.chars > 0)
    .sort((a, b) => b.chars - a.chars);
}
