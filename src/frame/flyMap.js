/**
 * The map and the fly camera, as pure helpers: what a map move does to the
 * camera, what a camera edit does to the map, and where the camera's marker
 * sits.
 *
 * Panning the map moves the camera by the same ground offset; rotating the map
 * turns it (the map's bearing is its heading); zooming the map is only a zoom.
 */
import { METRES_PER_DEGREE_LAT, METRES_PER_DEGREE_LNG } from '../dem/horizonRegion';
import { CLEARANCE } from './flyCamera';

const DEG = Math.PI / 180;

/** The bearing as a heading in [0, 360). */
export function headingFromBearing(bearing) {
  return ((Number(bearing) % 360) + 360) % 360;
}

/** Ground metres `{east, north}` between two points, taken at their mean latitude. */
export function groundOffset(from, to) {
  const lat = ((from.lat + to.lat) / 2) * DEG;
  return {
    east: (to.lng - from.lng) * METRES_PER_DEGREE_LNG * Math.cos(lat),
    north: (to.lat - from.lat) * METRES_PER_DEGREE_LAT,
  };
}

/** A point moved by `east`/`north` metres. */
export function movePoint(point, { east, north }) {
  return {
    lng: point.lng + east / (METRES_PER_DEGREE_LNG * Math.cos(point.lat * DEG)),
    lat: point.lat + north / METRES_PER_DEGREE_LAT,
  };
}

/** The camera moved by the ground offset the map's centre moved by. Heading and the rest unchanged. */
export function panCamera(camera, before, after) {
  const offset = groundOffset(before, after);
  if (offset.east === 0 && offset.north === 0) return camera;
  return { ...camera, ...movePoint(camera, offset) };
}

/**
 * What a map move does to the camera.
 *
 * `before` and `after` are `{lng, lat, zoom, bearing}`, the map at the last
 * move seen and now. A new bearing is the new heading. The centre moving moves
 * the camera, unless the zoom changed in the same move: zooming about the
 * pointer slides the centre too, and that is the map's zoom, not a pan. The
 * same camera object comes back when nothing applies, so callers can tell.
 */
export function followMapMove(camera, before, after) {
  let next = camera;
  if (after.bearing !== before.bearing) {
    const heading = headingFromBearing(after.bearing);
    if (heading !== camera.heading) next = { ...next, heading };
  }
  if (after.zoom === before.zoom) next = panCamera(next, before, after);
  return next;
}

/** The map's centre after the camera was edited from `from` to `to`: shifted by the camera's own ground offset. */
export function centreAfterEdit(centre, from, to) {
  return movePoint(centre, groundOffset(from, to));
}

/** The camera with the eye raised to clear `ground` (metres) by the least height; the same camera when it already does or the ground is unknown. */
export function clearGround(camera, ground) {
  if (!Number.isFinite(ground)) return camera;
  // Rounded up to a tenth, so what the panel shows is never under the floor.
  const floor = Math.ceil((ground + CLEARANCE) * 10) / 10;
  return Number(camera.altitude) < floor ? { ...camera, altitude: floor } : camera;
}

/**
 * Pixel `length` out from the foot along the heading, as the map shows it
 * (rotated by its bearing; screen y grows downwards).
 */
export function tickEnd(footPx, heading, bearing, length) {
  const a = (heading - bearing) * DEG;
  return { x: footPx.x + Math.sin(a) * length, y: footPx.y - Math.cos(a) * length };
}
