/**
 * The page address's fragment, as named parameters: `#map=z/lat/lng/bearing/pitch`
 * plus the share link's own `v`, `b`, `s` and `t`.
 *
 * Parsed by hand rather than with URLSearchParams, which reads `+` as a space and
 * would corrupt a base64 payload; base64url's `-` and `_` are safe either way.
 */

function pairs(hash) {
  const body = String(hash || '').replace(/^#/, '');
  if (!body) return [];
  return body.split('&').filter(Boolean).map((part) => {
    const eq = part.indexOf('=');
    return eq < 0 ? [part, ''] : [part.slice(0, eq), part.slice(eq + 1)];
  });
}

function pick(hash, key) {
  const found = pairs(hash).find(([k]) => k === key);
  return found ? found[1] : null;
}

/**
 * Old links were MapLibre's bare `#zoom/lat/lng/...`. Name them, so the hash can
 * carry other parameters beside the map's. Anything already `key=value`, or empty,
 * is returned unchanged.
 */
export function normalizeLegacyHash(hash) {
  const body = String(hash || '').replace(/^#/, '');
  if (!body || body.includes('=')) return hash;
  return `#map=${body}`;
}

export function readHash(hash) {
  const v = pick(hash, 'v');
  const version = v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null;
  return {
    map: pick(hash, 'map') || null,
    v: version,
    b: pick(hash, 'b') || null,
    s: pick(hash, 's') || null,
    t: pick(hash, 't') === '1',
  };
}

export function writeHash({ map, v, b, s, t }) {
  const out = [];
  if (map) out.push(`map=${map}`);
  if (v !== null && v !== undefined) out.push(`v=${v}`);
  if (b) out.push(`b=${b}`);
  if (s) out.push(`s=${s}`);
  if (t) out.push('t=1');
  return out.length ? `#${out.join('&')}` : '';
}

/** Just the map's own part, for when the share parameters should be dropped. */
export function withoutLinkParams(hash) {
  const map = pick(hash, 'map');
  return map ? `#map=${map}` : '';
}

/** The tilt in the link's `map=` (its fifth field), or 0. */
export function pitchFromHash(hash) {
  const map = pick(hash, 'map');
  if (!map) return 0;
  return Number(map.split('/')[4]) || 0;
}

/**
 * The `map=` value MapLibre would write for this view, worked out from the view
 * itself (MapLibre's `Hash.getHashString`). The address bar only catches up
 * after a throttle, and a QR code must hold the view of the render it is drawn on.
 */
export function mapParamOf({ zoom, lat, lng, bearing = 0, pitch = 0 }) {
  const z = Math.round(100 * zoom) / 100;
  const precision = Math.ceil((z * Math.LN2 + Math.log(512 / 360 / 0.5)) / Math.LN10);
  const m = Math.pow(10, precision);
  let out = `${z}/${Math.round(lat * m) / m}/${Math.round(lng * m) / m}`;
  if (bearing || pitch) out += `/${Math.round(10 * bearing) / 10}`;
  if (pitch) out += `/${Math.round(pitch)}`;
  return out;
}
