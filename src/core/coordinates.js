/**
 * Coordinates as people write them: read from what is pasted into the panel, and
 * written onto the sheet. Pure.
 */

const NUMBER = String.raw`(-?\d+(?:\.\d+)?)`;
const PART = String.raw`(\d+(?:\.\d+)?)`;
// Degrees, then optionally minutes and seconds.
const ANGLE = String.raw`${NUMBER}(?:\s*[°º])?(?:\s*${PART}\s*'(?:\s*${PART}\s*")?)?`;
// Something must part the two, or "403" would read as 40 and 3.
const BETWEEN = String.raw`(?:\s*[,;]\s*|\s+|(?<=[°º'"NSEW]))`;
const LETTER_FIRST = new RegExp(String.raw`^([NSEW])\s*${ANGLE}${BETWEEN}([NSEW])\s*${ANGLE}$`, 'i');
const LETTER_LAST = new RegExp(
  String.raw`^${ANGLE}(?:\s*([NSEW]))?${BETWEEN}${ANGLE}(?:\s*([NSEW]))?$`,
  'i'
);

function angle(degrees, minutes, seconds, letter) {
  const m = Number(minutes || 0);
  const s = Number(seconds || 0);
  if (m >= 60 || s >= 60) return null;
  const size = Math.abs(Number(degrees)) + m / 60 + s / 3600;
  const hemisphere = (letter || '').toUpperCase();
  const negative = hemisphere ? 'SW'.includes(hemisphere) : String(degrees).startsWith('-');
  return {
    value: negative ? -size : size,
    axis: hemisphere ? ('NS'.includes(hemisphere) ? 'lat' : 'lng') : null,
  };
}

/**
 * @param {string} text - "40.3217, -7.6128", "40.32° N 7.61° W" or
 *   40°19'18"N 7°36'46"W. Without letters, latitude comes first.
 * @returns {{lat: number, lng: number}|null} null for anything else
 */
export function parseCoordinates(text) {
  const clean = String(text ?? '')
    .replace(/[′’]/g, "'")
    .replace(/[″”]|''/g, '"')
    .trim();
  let first;
  let second;
  let m = clean.match(LETTER_FIRST);
  if (m) {
    first = angle(m[2], m[3], m[4], m[1]);
    second = angle(m[6], m[7], m[8], m[5]);
  } else {
    m = clean.match(LETTER_LAST);
    if (!m) return null;
    first = angle(m[1], m[2], m[3], m[4]);
    second = angle(m[5], m[6], m[7], m[8]);
  }
  if (!first || !second) return null;
  if (first.axis && first.axis === second.axis) return null;
  const swapped = first.axis === 'lng' || second.axis === 'lat';
  const lat = (swapped ? second : first).value;
  const lng = (swapped ? first : second).value;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

const two = (n) => String(n).padStart(2, '0');

/**
 * @param {number} value - degrees, negative south or west
 * @param {'lat'|'lon'} axis
 * @param {'dms'} [format] - degrees, minutes and seconds instead of decimals
 */
export function formatCoordinate(value, axis, format) {
  const letter = axis === 'lat' ? (value < 0 ? 'S' : 'N') : value < 0 ? 'W' : 'E';
  const size = Math.abs(value);
  if (format === 'dms') {
    // Rounded once, as seconds, so that 59.9999" carries into the minute.
    const total = Math.round(size * 3600);
    return `${Math.floor(total / 3600)}°${two(Math.floor(total / 60) % 60)}'${two(total % 60)}" ${letter}`;
  }
  return `${size.toFixed(4)}° ${letter}`;
}
