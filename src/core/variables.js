/**
 * The variables a piece of lettering may use, such as `{lat}` and `{altitude}`,
 * filled from the view that was actually drawn. Pure.
 */
import { formatCoordinate } from './coordinates';
import { isNoData, sheetRows } from './heightField';
import { sampleGrid } from './derived';

/** For the panel: what can be inserted, and what it gives. */
export const VARIABLES = [
  { name: 'lat', hint: 'latitude of the centre ({lat:dms} for degrees, minutes, seconds)' },
  { name: 'lon', hint: 'longitude of the centre ({lon:dms})' },
  { name: 'elevation', hint: 'ground height at the centre, m' },
  { name: 'min', hint: 'lowest ground drawn, m' },
  { name: 'max', hint: 'highest ground drawn, m' },
  { name: 'altitude', hint: 'camera height above the centre, m (tilted views)' },
  { name: 'lookdown', hint: 'camera angle below level, degrees' },
  { name: 'heading', hint: 'direction at the top of the sheet, degrees from north' },
  { name: 'lens', hint: 'camera field of view, degrees (tilted views)' },
  { name: 'distance', hint: 'camera to centre, km (tilted views)' },
  { name: 'width', hint: 'ground across the sheet at the centre, km' },
  { name: 'scale', hint: 'scale at the centre, as 1:50 000' },
  { name: 'title', hint: 'the map name' },
  { name: 'date', hint: "today's date" },
];

const whole = (v) => String(Math.round(v));
const km = (v) => (v / 1000).toFixed(1);
const grouped = (v) => String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

const FORMATS = {
  lat: (v, format) => formatCoordinate(v, 'lat', format),
  lon: (v, format) => formatCoordinate(v, 'lon', format),
  elevation: whole,
  // Shorter, for a label beside a symbol.
  ele: whole,
  min: whole,
  max: whole,
  altitude: whole,
  lookdown: (v) => String(Math.round(v * 2) / 2),
  heading: (v) => String(((Math.round(v) % 360) + 360) % 360),
  lens: whole,
  distance: km,
  width: km,
  scale: (v) => `1:${grouped(v)}`,
  title: String,
  date: String,
};

/**
 * Replace every `{name}` or `{name:format}`. A name this does not know is left
 * exactly as typed, so braces in ordinary lettering survive; a known one this
 * view has no value for becomes a dash.
 */
export function fillVariables(text, values = {}) {
  return String(text ?? '').replace(/\{([a-z]+)(?::([a-z]+))?\}/gi, (match, rawName, format) => {
    const name = rawName.toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(FORMATS, name)) return match;
    const value = name === 'ele' ? (values.ele ?? values.elevation) : values[name];
    if (value === null || value === undefined || (typeof value === 'number' && !Number.isFinite(value))) {
      return '-';
    }
    return FORMATS[name](value, format && format.toLowerCase());
  });
}

const rangeValues = (range) =>
  range && !range.isEmpty ? { min: range.minHeight, max: range.maxHeight } : { min: null, max: null };

/** Ground height at a (continuous) sample position, or null where there is none. */
export function heightAt(field, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const cx = Math.min(field.width - 1, Math.max(0, x));
  const cy = Math.min(field.height - 1, Math.max(0, y));
  let z = sampleGrid(field, cx, cy);
  if (isNoData(z)) z = field.get(Math.round(cx), Math.round(cy));
  return isNoData(z) ? null : z;
}

/** The values of a sheet seen from straight above. */
export function mapViewValues({ region, field, page, mapper, heading = 0, range }) {
  const { width: W, height: H } = field;
  const middle = sheetRows(field) / 2;
  const centre = region.toLngLat(W, H, W / 2, middle);
  const left = region.toLngLat(W, H, 0, middle);
  const right = region.toLngLat(W, H, W, middle);
  const across = Math.hypot(
    (right.lng - left.lng) * 111320 * Math.cos((centre.lat * Math.PI) / 180),
    (right.lat - left.lat) * 110574
  );
  const drawnMm = mapper ? mapper.scale * W : page.drawable.width;
  return {
    lat: centre.lat,
    lon: centre.lng,
    elevation: heightAt(field, W / 2 - 0.5, middle - 0.5),
    ...rangeValues(range),
    altitude: null,
    lens: null,
    distance: null,
    lookdown: 90,
    heading,
    width: across,
    scale: (across * 1000) / drawnMm,
  };
}

/** The values of a sheet drawn by the camera; `camera` is as the app sends it. */
export function cameraViewValues({ camera, region, field, page, range }) {
  const { targetLng: lon, targetLat: lat, frameWidth } = camera;
  const at = region.sampleFromLngLat(field.width, field.height, lon, lat);
  const known = Number.isFinite(frameWidth) && frameWidth > 0;
  return {
    lat,
    lon,
    elevation: heightAt(field, at.x, at.y),
    ...rangeValues(range),
    // A camera set above sea level reports its eye; otherwise metres above the target.
    altitude: Number.isFinite(camera.eye) ? camera.eye : camera.altitude,
    lens: camera.fov,
    distance: camera.distance,
    lookdown: camera.pitch,
    heading: camera.heading || 0,
    width: known ? frameWidth : null,
    scale: known ? (frameWidth * 1000) / page.drawable.width : null,
  };
}
