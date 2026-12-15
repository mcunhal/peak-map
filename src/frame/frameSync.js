/**
 * Keeping the map and Frame mode on one camera, as pure functions.
 *
 * Frame mode holds `{ target, heading, lookDown, frameWidth }`; the MapLibre map
 * holds `{ center, bearing, pitch, zoom }`. Leaving Frame writes the first into
 * the second (`mapFromFrame`, then a zoom found by `fitZoom`); opening it reads
 * the map (`frameFromMap`). `appState.lookDown` stays the authority on the look
 * down angle: the map leans no further than 85 degrees, so a `lookDown` under 5
 * cannot be expressed by its pitch (`syncLookDownToPitch` in `main.js` already
 * keeps a shallower `lookDown` when the map is at 85), and `frameFromMap` takes
 * `lookDown` from the caller, never from the pitch.
 *
 * Also the export gate: a plot may be exported only from a true render that
 * drew what is on screen now.
 */
import { cacheKey, GEOMETRY_PRECISION } from '../core/renderCache';

/** The furthest MapLibre leans (see `maxPitch` in `main.js`). */
export const MAX_MAP_PITCH = 85;

/** The map zoom that frames `wantedWidth` metres where `currentZoom` frames `currentWidth`. */
export function zoomForFrameWidth(currentZoom, currentWidth, wantedWidth) {
  return currentZoom + Math.log2(currentWidth / wantedWidth);
}

/** A bearing in MapLibre's range, (-180, 180]. */
export function normaliseBearing(degrees) {
  let b = ((degrees % 360) + 360) % 360; // [0, 360)
  if (b > 180) b -= 360;
  return b;
}

/** The map's centre, bearing and pitch for a frame (not the zoom: that needs the map, see `fitZoom`). */
export function mapFromFrame(frame) {
  return {
    center: { lng: frame.target.lng, lat: frame.target.lat },
    bearing: normaliseBearing(frame.heading),
    pitch: Math.min(MAX_MAP_PITCH, Math.max(0, 90 - Number(frame.lookDown))),
  };
}

/** The frame for a map's centre and bearing. `lookDown` is the caller's (appState's), not the pitch's. */
export function frameFromMap({ center, bearing, lookDown, frameWidth }) {
  return {
    target: { lng: center.lng, lat: center.lat },
    heading: bearing,
    lookDown: Number(lookDown),
    frameWidth,
  };
}

/**
 * Find the zoom at which `measure(zoom)` (ground metres across the sheet) is
 * `wantedWidth`, within `tolerance` (a fraction). Each step applies the exact
 * law for a flat map, which is one step on a real map when the width is a pure
 * power of two in zoom, and a couple when the projection bends it (a pitched
 * map's centre-line width is not exactly that).
 *
 * @returns {{zoom: number, width: number, iterations: number}}
 */
export function fitZoom(measure, startZoom, wantedWidth, { tolerance = 0.005, maxIterations = 4 } = {}) {
  let zoom = startZoom;
  let width = measure(zoom);
  let iterations = 0;
  while (iterations < maxIterations && Math.abs(width / wantedWidth - 1) >= tolerance) {
    zoom = zoomForFrameWidth(zoom, width, wantedWidth);
    width = measure(zoom);
    iterations += 1;
  }
  return { zoom, width, iterations };
}

/**
 * The key of a true render request: everything that changes the drawn lines,
 * and nothing that only recolours them. Pens, the paper colour, the compass pen
 * and the date are left out (a restyle covers them), and a draft flag is too
 * (a draft is never a true render; `main.js` does not record one). Geometry is
 * rounded to `GEOMETRY_PRECISION` digits, since MapLibre never gives the same
 * camera back twice (see AGENTS.md).
 */
export function trueRenderKey(request) {
  const { pens: _pens, date: _date, draft: _draft, background: _background, layers, compass, ...rest } = request;
  const { color: _color, width: _width, ...compassGeometry } = compass || {};
  return cacheKey(
    {
      ...rest,
      compass: compassGeometry,
      layers: (layers || []).map(({ pens: _p, name: _n, ...layer }) => layer),
    },
    { precision: GEOMETRY_PRECISION }
  );
}

/** Is the last true render the drawing of the current request? */
export function exportReady(lastTrueKey, currentKey) {
  return !!lastTrueKey && lastTrueKey === currentKey;
}

/**
 * What the export button must do first.
 * - `'export'`: the last true render is what is on screen.
 * - `'render'`: run a true render, then export.
 * - `'leave-frame'`: Frame mode is open; leaving it runs the true render, then export.
 */
export function exportAction({ viewMode, lastTrueKey, currentKey }) {
  if (viewMode === 'frame') return 'leave-frame';
  return exportReady(lastTrueKey, currentKey) ? 'export' : 'render';
}
