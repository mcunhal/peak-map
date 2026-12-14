/**
 * The drawing of a mask area on the map, as plain data. A session is
 * `{ status: 'drawing' | 'done' | 'cancelled', vertices: [[lng, lat], ...] }`
 * and every step returns a new one, so the map handlers in main.js only wire
 * clicks to these and the rules stay testable without a map. `project` maps a
 * `[lng, lat]` to `[x, y]` screen pixels (main.js passes the map's own), which
 * is what "near" means: a click a few pixels from a vertex, however far the
 * map is zoomed.
 */

/** A polygon needs three corners; fewer is a line, which masks nothing. */
export const MIN_VERTICES = 3;

/** How close, in screen pixels, a click counts as on a vertex. */
export const CLOSE_TOLERANCE_PX = 10;

/** A session with no vertices yet. */
export function startPolygon() {
  return { status: 'drawing', vertices: [] };
}

function pixelsBetween(a, b, project) {
  const pa = project(a);
  const pb = project(b);
  return Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
}

/**
 * Add a corner. With `project` and `tolerance`, a click within `tolerance` px
 * of the last corner is dropped: a double-click is two clicks, and the second
 * would otherwise leave a doubled corner behind.
 */
export function addVertex(session, lngLat, project, tolerance = 0) {
  if (session.status !== 'drawing') return session;
  const last = session.vertices[session.vertices.length - 1];
  if (last) {
    if (last[0] === lngLat[0] && last[1] === lngLat[1]) return session;
    if (project && tolerance > 0 && pixelsBetween(last, lngLat, project) <= tolerance) return session;
  }
  return { ...session, vertices: [...session.vertices, [lngLat[0], lngLat[1]]] };
}

/** Whether a click is within `tolerance` px of the first corner of a session that has one. */
export function nearFirst(session, lngLat, project, tolerance = CLOSE_TOLERANCE_PX) {
  if (session.status !== 'drawing' || !session.vertices.length) return false;
  return pixelsBetween(session.vertices[0], lngLat, project) <= tolerance;
}

/**
 * Close the polygon when the click is on its first corner and there are
 * enough corners to close; otherwise the session is returned as it was.
 */
export function closeIfNearFirst(session, lngLat, project, tolerance = CLOSE_TOLERANCE_PX) {
  if (session.vertices.length < MIN_VERTICES) return session;
  return nearFirst(session, lngLat, project, tolerance) ? finish(session) : session;
}

/** End the drawing: done with three or more corners, cancelled with fewer. */
export function finish(session) {
  if (session.status !== 'drawing') return session;
  if (session.vertices.length < MIN_VERTICES) return { ...session, status: 'cancelled' };
  return { ...session, status: 'done' };
}

/** Abandon the drawing (Escape). */
export function cancel(session) {
  return session.status === 'drawing' ? { ...session, status: 'cancelled' } : session;
}

/** The ring of a finished session: open (the first corner is not repeated), as the mask stores it. */
export function ringOf(session) {
  return session.status === 'done' ? session.vertices.map((v) => [v[0], v[1]]) : null;
}

/**
 * What to show on the map: `polygons` (rings of `[lng, lat]`) as filled
 * outlines with `kind: 'area'`, and the `draft` session in progress as a line
 * through its corners with `kind: 'draft'`, plus a `kind: 'vertex'` point per
 * corner (`first: true` on the first, which closes it). Either may be missing.
 */
export function polygonsGeoJSON(polygons, draft) {
  const features = [];
  for (const ring of polygons || []) {
    if (!Array.isArray(ring) || ring.length < MIN_VERTICES) continue;
    features.push({
      type: 'Feature',
      properties: { kind: 'area' },
      geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] },
    });
  }
  const vertices = draft && draft.vertices ? draft.vertices : [];
  if (vertices.length >= 2) {
    features.push({
      type: 'Feature',
      properties: { kind: 'draft' },
      geometry: { type: 'LineString', coordinates: vertices },
    });
  }
  vertices.forEach((v, i) => {
    features.push({
      type: 'Feature',
      properties: { kind: 'vertex', first: i === 0 },
      geometry: { type: 'Point', coordinates: v },
    });
  });
  return { type: 'FeatureCollection', features };
}
