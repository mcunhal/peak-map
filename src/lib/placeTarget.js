/** Zoom for a place that has no bounding box. */
export const POINT_ZOOM = 12;

/**
 * Where the map goes for a Nominatim search result: `{bounds: [[west, south],
 * [east, north]]}` from its `boundingbox` ([south, north, west, east], as
 * strings), else `{center: [lng, lat], zoom}` from its lat/lon, else null.
 */
export function placeTarget(place) {
  if (!place) return null;
  const box = Array.isArray(place.boundingbox) ? place.boundingbox.map(Number) : null;
  if (box && box.length === 4 && box.every(Number.isFinite)) {
    const [south, north, west, east] = box;
    return { bounds: [[west, south], [east, north]] };
  }
  const lat = Number(place.lat);
  const lng = Number(place.lon);
  if (place.lat == null || place.lon == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { center: [lng, lat], zoom: POINT_ZOOM };
}
