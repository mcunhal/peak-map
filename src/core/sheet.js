/**
 * Everything between "the field is built" and "the layers are ready to plot",
 * for both views, and the step after.
 *
 * It lives here, not in the worker, because the worker cannot be imported by a
 * test (it sets `self.onmessage`) and the preset SVG goldens must run the real
 * path. The worker owns what cannot be pure: tiles, the memo, job bookkeeping.
 *
 * Pure: no DOM, no network.
 */
import { createRegion, regionFromBbox, lngToTileX, latToTileY, tileXToLng, tileYToLat } from '../dem/tileMath';
import { createHorizonRegion, liftWeight } from '../dem/horizonRegion';
import { buildTerrainLayers } from './composite';
import { createPage, createPageMapper } from './page';
import { settleShortStrokes } from './optimize';
import { addCompassToLayers, viewProjection } from './compass';
import { addQrToLayers } from './qr';
import { clipToBounds } from './clip';
import { addMarkersToLayers } from './markers';
import { fillVariables, mapViewValues, cameraViewValues } from './variables';
import { getAlgorithm } from './algorithms/index';
import { buildHorizonLayers, horizonReach, HORIZON_DEFAULTS } from './horizon';
import { addTextToLayers, FONT_ACKNOWLEDGEMENT } from './text';
import { orderForPlotting } from './penPlan';

/**
 * The map view's sheet and sample grid, from the request: what the worker must
 * know to build the field.
 */
export function planMapView(request) {
  const {
    bbox = null,
    regionCorners = null,
    detail = 900,
    page: pageSettings = {},
    // How far past the bottom edge of the sheet to sample and draw, as a
    // fraction of the drawable height. The caller extended `regionCorners` by
    // the same fraction; see the note above `fieldHeight` below.
    overplot = 0,
  } = request;

  // The sheet is a rotated rectangle in general; a bounding box is the north-up
  // special case, kept so the worker can still be driven with one.
  const region = regionCorners ? createRegion(regionCorners) : regionFromBbox(bbox);

  const page = createPage(pageSettings);

  // Match the sample grid to the sheet, so a landscape page is not sampled as a
  // square and then squashed.
  const aspect = page.drawable.width / page.drawable.height;
  const fieldWidth = Math.round(aspect >= 1 ? detail : detail * aspect);
  const sheetRowCount = Math.round(aspect >= 1 ? detail / aspect : detail);

  /**
   * Over-plot below the near edge.
   *
   * A peak sitting on the bottom row is lifted up the page by the relief, and
   * the paper beneath it comes out blank, because there is no nearer ground to
   * draw there. So the caller unprojects a screen rectangle that reaches past
   * the sheet, and the extra rows are drawn and then cut off at the page edge.
   *
   * Screen-to-ground is a homography and `createRegion` fits one through four
   * corners, so lengthening the rectangle re-parametrises the same map: row
   * `sheetHeight` lands exactly where the old bottom row did, and nothing above
   * it moves. That is what makes this safe to do to a finished sheet.
   *
   * `sheetHeight` is deliberately fractional. Rounding it to a whole row would
   * put the sheet's edge a sample away from where the caller extended it.
   */
  const overplotFraction = Number.isFinite(overplot) ? Math.max(0, overplot) : 0;
  const fieldHeight = Math.round(sheetRowCount * (1 + overplotFraction));
  const sheetHeight = overplotFraction > 0 ? fieldHeight / (1 + overplotFraction) : null;

  return { region, page, fieldWidth, fieldHeight, sheetHeight };
}

/**
 * The map view from a built field to finished layers (no short-stroke settling
 * or ordering yet: see `finishLayers`).
 *
 * @param {object} request
 * @param {object} plan   - from `planMapView`
 * @param {object} field
 * @param {object} range  - `computeRange` of the field
 * @param {object} [options] - `cache`: the render cache, if results are kept
 * @returns {{layers: Array, report: Array, camera: {eye: number, ground: number}}}
 *   `camera` is the eye height used and the exaggeration base (`groundUnderCamera`)
 */
export function composeMapView(request, plan, field, range, { cache } = {}) {
  const {
    algorithm = 'ridgeline',
    // The UI sends a list; a single `algorithm` is still accepted so the worker
    // can be driven the old way.
    algorithms = null,
    algorithmOptions = {},
    tracks = [],
    trackMode = 'dotted',
    pens = {},
    compass = null,
    weightMode = 'passes',
    weightPasses = 3,
    // Hang the planar algorithms on the relief instead of drawing them flat.
    drape = false,
    // Symbols at coordinates: {id, lat, lng, symbol, size, color, width, label, alwaysShow}.
    markers = [],
  } = request;
  const { region, page, fieldWidth, fieldHeight, sheetHeight } = plan;

  const mapper = createPageMapper(page, field);

  // Choosing and combining the algorithms is `core/composite.js`: it is pure, so
  // the combination rules can be tested against synthetic terrain rather than
  // only through a worker that needs a tile server to say anything at all.
  let places = [];
  let layers = buildTerrainLayers({
    points: markers.map((m) => ({ lat: m.lat, lon: m.lng })),
    onPoints: (found) => { places = found; },
    field,
    mapper,
    // A request with `layers` draws them; the old fields stay until the app sends
    // layers (layer-stack plan, Task 8).
    ...(request.layers
      ? { layers: request.layers, sheetOptions: request.sheetOptions || {} }
      : {
          algorithmIds: algorithms && algorithms.length > 0 ? algorithms : [algorithm],
          algorithmOptions,
        }),
    pens,
    tracks,
    trackMode,
    drape,
    weightMode,
    weightPasses,
    cache,
  });

  // Its own layer, so it can be plotted in a different pen or left off the
  // sheet entirely without touching the map.
  if (compass && compass.show) {
    // Page millimetres to the projected sphere and back, so the rose can be
    // drawn where it lies on the ground rather than stuck flat to the paper.
    const pageToGround = (xMm, yMm) => {
      const fx = (xMm - mapper.offsetX) / mapper.scale;
      const fy = (yMm - mapper.offsetY) / mapper.scale;
      const p = region.toLngLat(fieldWidth, fieldHeight, fx, fy);
      return [lngToTileX(p.lng, 0), latToTileY(p.lat, 0)];
    };
    const groundToPage = (gx, gy) => {
      const f = region.fromLngLat(fieldWidth, fieldHeight, tileXToLng(gx, 0), tileYToLat(gy, 0));
      return [mapper.offsetX + f.x * mapper.scale, mapper.offsetY + f.y * mapper.scale];
    };

    /**
     * A transform from the rose's own frame onto the page.
     *
     * The ground radius is solved for, rather than assumed, by measuring how far
     * a small step on the ground moves on the page at the rose's position. Under
     * perspective that scale differs across the sheet, so it has to be taken
     * where the rose actually is.
     */
    const project = (cxMm, cyMm, radiusMm) => {
      const [gx, gy] = pageToGround(cxMm, cyMm);
      if (!Number.isFinite(gx) || !Number.isFinite(gy)) return null;

      const probe = 1e-6;
      const [px, py] = groundToPage(gx + probe, gy);
      const mmPerGround = Math.hypot(px - cxMm, py - cyMm) / probe;
      if (!Number.isFinite(mmPerGround) || mmPerGround <= 0) return null;

      let groundRadius = radiusMm / mmPerGround;

      // A rose far up a tilted sheet stretches a long way. Shrink it until it
      // stays inside the margins rather than letting it run off the paper.
      const { drawable } = page;
      const fits = (r) => {
        for (const [lx, ly] of [[-1.05, -1.5], [1.05, -1.5], [-1.05, 1.05], [1.05, 1.05]]) {
          const [x, y] = groundToPage(gx + lx * r, gy + ly * r);
          if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
          if (x < drawable.x || x > drawable.x + drawable.width) return false;
          if (y < drawable.y || y > drawable.y + drawable.height) return false;
        }
        return true;
      };
      for (let i = 0; i < 8 && !fits(groundRadius); ++i) groundRadius *= 0.8;

      return (lx, ly) => groundToPage(gx + lx * groundRadius, gy + ly * groundRadius);
    };

    layers = addCompassToLayers(layers, page, compass, project);
  }
  // Flat on the page whatever the view: a code in perspective does not scan.
  layers = addQrToLayers(layers, page, request.qr);

  // Cut the over-plot off at the near edge of the sheet.
  //
  // Only the bottom: a far ridge lifted above the top edge runs off the paper
  // today, and clipping it here would change every sheet rather than only the
  // ones this feature touches.
  if (sheetHeight) {
    const bottom = page.drawable.y + page.drawable.height;
    layers = layers.map((layer) => ({
      ...layer,
      polylines: clipToBounds(layer.polylines, { maxY: bottom }),
    }));
  }

  // Clipping empties a layer whose every stroke was under the rose, and an empty
  // layer is a pen the plotter would be asked to select for nothing.
  layers = layers.filter((layer) => layer.polylines.length > 0);

  const values = {
    ...mapViewValues({ region, field, page, mapper, heading: compass ? compass.bearing : 0, range }),
    title: request.title,
    date: request.date,
  };
  const marked = addMarkersToLayers(layers, markers, places, page.drawable, values);

  // Lettering last, so the paper it clears is cleared of everything, the
  // compass and symbols included, and before the optimizer sorts the path
  // around it.
  layers = addTextToLayers(marked.layers, filledText(request.text, values), page.drawable, { lookDown: 90 });
  return { layers, report: marked.report };
}

/**
 * The technique ids a request draws and the sheet options that belong to the
 * sheet: from `layers` and `sheetOptions` for a request with layers, else the
 * old shared bag.
 */
function requestTechniques(request) {
  const { algorithms = null, algorithm = 'ridgeline', algorithmOptions = {} } = request;
  const ids = request.layers
    ? request.layers.map((layer) => layer.technique)
    : algorithms && algorithms.length ? algorithms : [algorithm];
  const sheetOptions = request.layers ? (request.sheetOptions || {}) : algorithmOptions;
  return { ids, sheetOptions };
}

/**
 * Relief height in millimetres carried into the tilted view and faded with the
 * angle (see `liftWeight`). Only where the map view would lift anything at all:
 * a sheet of flat contours must stay flat as the camera comes off straight down,
 * or the switch between the two pipelines at 90 degrees would show.
 * Shared with Frame mode (`frame/frameState.js`), so both lift identically.
 */
export function cameraLiftMm(request, pitch) {
  const { ids, sheetOptions } = requestTechniques(request);
  const lifts = request.drape || ids.some((id) => {
    try {
      return !getAlgorithm(id).planar;
    } catch {
      return false;
    }
  });
  return lifts && Number.isFinite(sheetOptions.heightScale)
    ? sheetOptions.heightScale * liftWeight(pitch)
    : 0;
}

/** `{ liftMmPerMetre, liftBase }` for a lift in mm over a field's range, or null (no lift). */
export function liftFromRange(liftMm, range) {
  if (liftMm > 0 && !range.isEmpty && range.heightRange > 0) {
    return { liftMmPerMetre: liftMm / range.heightRange, liftBase: range.minHeight };
  }
  return null;
}

/**
 * The camera view's camera, page and region, from the request: what the worker
 * must know to build the field. `camera` is completed by `composeCameraView`.
 */
export function planCameraView(request) {
  const { page: pageSettings = {}, camera: cameraSettings = {} } = request;

  const camera = { ...HORIZON_DEFAULTS, ...cameraSettings };
  // A camera set above sea level must be completed by `completeFlyCamera` first
  // (the ground at its foot is read from tiles, which this pure step cannot do);
  // otherwise its altitude would be read as a height above the ground.
  if (camera.altitudeReference === 'sea' && !Number.isFinite(camera.eye)) {
    throw new Error('A camera set above sea level needs its eye worked out from the ground first');
  }
  if (!Number.isFinite(camera.lng) || !Number.isFinite(camera.lat)) {
    throw new Error('The horizon view needs a camera position');
  }
  const page = createPage(pageSettings);
  const aspect = page.drawable.width / page.drawable.height;

  const { ids } = requestTechniques(request);
  const liftMm = cameraLiftMm(request, camera.pitch);

  // Past the horizon nothing can be seen, so the field stops there: its rows and
  // tiles go to the ground on the sheet.
  const sheetOptions = request.layers ? (request.sheetOptions || {}) : (request.algorithmOptions || {});
  const maxDistance = Math.min(camera.maxDistance, horizonReach(camera, sheetOptions.oceanLevel));

  const regionInputs = {
    lng: camera.lng,
    lat: camera.lat,
    heading: camera.heading || 0,
    fov: camera.fov,
    pitch: camera.pitch,
    altitude: camera.altitude,
    aspect,
    maxDistance,
    exaggeration: camera.exaggeration,
    liftFraction: liftMm / page.drawable.height,
    targetAhead: Number.isFinite(camera.targetAhead) ? camera.targetAhead : null,
  };
  const region = createHorizonRegion(regionInputs);

  // Columns map straight onto the drawing's width. Rows are depth, and the far
  // ranges need about as many as the near ground relative to their size, which
  // log spacing gives; half again as many rows as columns keeps a distant ridge
  // from stepping.
  const { detail = 900 } = request;
  const fieldWidth = Math.round(detail);
  const fieldHeight = Math.round(detail * 1.5);

  return { camera, page, ids, liftMm, regionInputs, region, fieldWidth, fieldHeight };
}

/**
 * The camera view from a built field to finished layers (no short-stroke
 * settling or ordering yet: see `finishLayers`). Completes `plan.camera`.
 *
 * @returns {{layers: Array, report: Array, camera: {eye: number, ground: number}}}
 *   `camera` is the eye height used and the exaggeration base (`groundUnderCamera`)
 */
export function composeCameraView(request, plan, field, range, { cache } = {}) {
  const {
    algorithmOptions = {},
    tracks = [],
    trackMode = 'dotted',
    pens = {},
    compass = null,
    markers = [],
  } = request;
  const { camera, page, ids, liftMm, region } = plan;
  const sheetOptions = request.layers ? (request.sheetOptions || {}) : algorithmOptions;

  // Terrain smoothing arrives in millimetres of paper, like the map view's, and
  // is held constant on the ground at the scale of the map centre, where the
  // camera is aimed. That is what makes the same setting mean the same thing as
  // the camera comes off straight down.
  if (Number.isFinite(sheetOptions.smoothing) && Number.isFinite(camera.frameWidth) && camera.frameWidth > 0) {
    camera.smoothing = sheetOptions.smoothing * (camera.frameWidth / page.drawable.width);
  }
  const lift = liftFromRange(liftMm, range);
  if (lift) Object.assign(camera, lift);

  let { layers, points: places, buffers } = buildHorizonLayers({
    points: markers.map((m) => ({ lat: m.lat, lon: m.lng })),
    field,
    region,
    page,
    // A request with `layers` draws them; the old fields stay until the app sends
    // layers (layer-stack plan, Task 8).
    ...(request.layers
      ? { layers: request.layers, sheetOptions }
      : { algorithmIds: ids, algorithmOptions }),
    camera,
    pens,
    tracks,
    trackMode,
    weightMode: request.weightMode,
    weightPasses: request.weightPasses,
    cache,
  });
  layers = addCompassToLayers(layers, page, compass, viewProjection(camera.heading || 0, camera.pitch));
  layers = addQrToLayers(layers, page, request.qr);
  layers = layers.filter((layer) => layer.polylines.length > 0);
  const values = {
    ...cameraViewValues({ camera, region, field, page, range }),
    title: request.title,
    date: request.date,
  };
  const marked = addMarkersToLayers(layers, markers, places, page.drawable, values);
  layers = addTextToLayers(marked.layers, filledText(request.text, values), page.drawable, { lookDown: camera.pitch });
  return { layers, report: marked.report, camera: { eye: buffers.eye, ground: buffers.ground } };
}

/**
 * One-pen plotting order, with only the short-stroke setting applied. The
 * optimiser itself (merge, sort, simplify) waits for the export.
 */
export function finishLayers(layers, optimizeSettings) {
  return settleShortStrokes(orderForPlotting(layers), optimizeSettings);
}

/** Text items with their variables filled in for the view just drawn. */
function filledText(items, values) {
  return (items || []).map((item) => ({ ...item, text: fillVariables(item.text, values) }));
}

/** Symbol labels are lettering too, as far as the font's licence is concerned. */
function labels(markers) {
  return (markers || []).map((m) => ({ text: m.label }));
}

/**
 * The credits a sheet must carry: the Hershey fonts' acknowledgement, which
 * their licence requires to travel with the font data — and a plotted letter is
 * that data. Data sources with an attribution condition add theirs here.
 */
function attributionFor(text) {
  const parts = [];
  if (Array.isArray(text) && text.some((t) => t && String(t.text || '').trim())) parts.push(FONT_ACKNOWLEDGEMENT);
  return parts.length ? parts.join(' | ') : null;
}

/** The credit line for a request's lettering and symbol labels. */
export function requestAttribution(request) {
  return attributionFor([...(request.text || []), ...labels(request.markers)]);
}
