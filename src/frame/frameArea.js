/**
 * The ground a Frame-mode sheet is drawn from, as whole tiles on a fixed grid.
 *
 * Because the area is whole Web Mercator tiles, the height field is the tiles'
 * own pixel grid: sampling it is a copy, and a small pan lands on the same
 * tiles and so reuses the same field. The `key` is built from the two tile
 * ranges only, so it changes when the tiles do and not otherwise.
 *
 * Pure: no DOM. Not handled: an area straddling the antimeridian (the range is
 * built from min and max longitude and would span the world, then be lowered
 * to fit the budget). Portugal and the Alps are the use.
 */
import { latToTileY, lngToTileX, tileXToLng, tileYToLat } from '../dem/tileMath';

const EARTH_CIRCUMFERENCE = 40075016.686;
const METRES_PER_DEGREE_LAT = 111320;
const MARGIN = 0.25;
const MIN_FAR_ZOOM = 5;
const DEG = Math.PI / 180;

function pixelMetres(zoom, lat) {
  return (EARTH_CIRCUMFERENCE * Math.cos(lat * DEG)) / (256 * 2 ** zoom);
}

/** Inclusive tile range covering a bbox at a zoom, clamped to the world. */
function rangeAt(bbox, zoom) {
  const n = 2 ** zoom;
  const clamp = (v) => Math.min(n - 1, Math.max(0, v));
  const x0 = clamp(Math.floor(lngToTileX(bbox.west, zoom)));
  const x1 = clamp(Math.floor(lngToTileX(bbox.east, zoom)));
  const y0 = clamp(Math.floor(latToTileY(bbox.north, zoom)));
  const y1 = clamp(Math.floor(latToTileY(bbox.south, zoom)));
  return { zoom, x0, y0, x1, y1 };
}

const countOf = (r) => (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);

function fit(bbox, zoom, budget) {
  let z = zoom;
  let range = rangeAt(bbox, z);
  while (countOf(range) > budget && z > 0) {
    z -= 1;
    range = rangeAt(bbox, z);
  }
  return withBbox(range);
}

function withBbox(r) {
  return {
    ...r,
    bbox: {
      west: tileXToLng(r.x0, r.zoom),
      east: tileXToLng(r.x1 + 1, r.zoom),
      north: tileYToLat(r.y0, r.zoom),
      south: tileYToLat(r.y1 + 1, r.zoom),
    },
  };
}

/**
 * The ground across the sheet, in metres: the camera's `frameWidth`, or, for a
 * fly camera (which has none until the worker has read the ground), the mean of
 * the footprint's near and far edges.
 */
export function frameWidthOf(camera, footprint) {
  if (Number.isFinite(camera.frameWidth) && camera.frameWidth > 0) return camera.frameWidth;
  const [nl, nr, fr, fl] = footprint.ring;
  const edge = (a, b) => Math.hypot(
    (b.lng - a.lng) * METRES_PER_DEGREE_LAT * Math.cos(camera.lat * DEG),
    (b.lat - a.lat) * METRES_PER_DEGREE_LAT
  );
  return (edge(nl, nr) + edge(fl, fr)) / 2;
}

/**
 * @param {object} p
 * @param {object} p.camera     - cameraSettings() shape (lng/lat foot, targetLat, frameWidth)
 * @param {{ring: {lng, lat}[]}} p.footprint - a sheetFootprint() result
 * @param {number} p.maxDistance - metres; the far square is 2 x this around the foot
 * @param {number} p.sourceMaxZoom - the DEM source's highest zoom
 * @param {number} [p.budget=64] - most tiles per range
 * @param {number} [p.detail=600] - field samples across the sheet
 * @returns {{near, far, key}} ranges are `{zoom, x0, y0, x1, y1, bbox}`, inclusive, north-up
 */
export function frameArea({ camera, footprint, maxDistance, sourceMaxZoom, budget = 64, detail = 600 }) {
  const targetLat = camera.targetLat ?? camera.lat;
  const wanted = frameWidthOf(camera, footprint) / detail;
  let zNear = 0;
  while (zNear < sourceMaxZoom && pixelMetres(zNear, targetLat) > wanted) zNear += 1;

  const lngs = footprint.ring.map((p) => p.lng);
  const lats = footprint.ring.map((p) => p.lat);
  const west = Math.min(...lngs);
  const east = Math.max(...lngs);
  const south = Math.min(...lats);
  const north = Math.max(...lats);
  const dLng = (east - west) * MARGIN;
  const dLat = (north - south) * MARGIN;
  const nearBbox = { west: west - dLng, east: east + dLng, south: south - dLat, north: north + dLat };
  // A fly camera is held above the ground at its foot, which the near field must
  // therefore have (the far ring is too coarse to stand a camera 10 m above).
  if (camera.altitudeReference === 'sea') {
    nearBbox.west = Math.min(nearBbox.west, camera.lng);
    nearBbox.east = Math.max(nearBbox.east, camera.lng);
    nearBbox.south = Math.min(nearBbox.south, camera.lat);
    nearBbox.north = Math.max(nearBbox.north, camera.lat);
  }
  const near = fit(nearBbox, zNear, budget);

  const halfLat = maxDistance / METRES_PER_DEGREE_LAT;
  const halfLng = maxDistance / (METRES_PER_DEGREE_LAT * Math.cos(camera.lat * DEG));
  const farBbox = {
    west: camera.lng - halfLng,
    east: camera.lng + halfLng,
    south: camera.lat - halfLat,
    north: camera.lat + halfLat,
  };
  const far = fit(farBbox, Math.min(near.zoom, Math.max(MIN_FAR_ZOOM, zNear - 3)), budget);

  const part = (r) => `${r.zoom}:${r.x0}-${r.x1}:${r.y0}-${r.y1}`;
  return { near, far, key: `${part(near)}|${part(far)}` };
}

/** True when every corner of the footprint lies inside the near area. */
export function contains(area, footprint) {
  const b = area.near.bbox;
  return footprint.ring.every(
    (p) => p.lng >= b.west && p.lng <= b.east && p.lat >= b.south && p.lat <= b.north,
  );
}
