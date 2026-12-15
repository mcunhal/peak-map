/**
 * The rendering worker.
 *
 * The whole pipeline runs here: tiles in, plot-ready layers and SVG out. It has to
 * be off the main thread because the dense algorithms are not close to
 * interactive. Streamlines and hachures over a full sheet take seconds, and
 * upstream's approach of slicing the work across animation frames cannot help when
 * a single pass is that long.
 *
 * Nothing in src/core touches the DOM, which is what makes this possible at all.
 */
import { buildHeightField, loadTilePixels } from '../dem/buildHeightField';
import { getDemSource, unavailableReason } from '../dem/sources';
import { computeRange } from '../core/heightField';
import { describePlot } from '../core/penPlan';
import { exportSvg } from '../core/exportSvg';
import {
  planMapView, composeMapView, planCameraView, composeCameraView, finishLayers, requestAttribution,
} from '../core/sheet';
import { composeFrame } from '../core/frameCompose';
import { sampleDims, farDims, frameFieldKeys, buildFrameResponse } from '../frame/frameJob';
import { groundAtPoints, GROUND_ZOOM } from '../dem/groundAtPoints';
import { completeFlyCamera } from '../frame/flyCamera';
import { assertExportable } from '../renderPolicy';
import { createRenderCache, createRecentMemo, cacheKey, GEOMETRY_PRECISION } from '../core/renderCache';

let currentJob = 0;
/**
 * The frame job the worker is on. Separate from `currentJob` so a frame job and a
 * true render never reset each other's `stillCurrent()`; 'abandon' names the kind.
 */
let currentFrameJob = 0;
/** The ground job the worker is on; its own slot, like the frame job's. */
let currentGroundJob = 0;

/**
 * The last four elevation fields built, and what each was built from.
 *
 * Every render used to start by downloading and sampling the elevation again,
 * so changing a pen colour or a spacing re-ran "Downloading tiles" for ground
 * that had not moved. The field depends only on where the sheet is, how finely
 * it is sampled and which source it came from; anything else reuses it. Fields
 * are never modified in place (the ocean cut and the smoothing both copy), which
 * is what makes sharing one across renders safe.
 *
 * Two, not one: a draft render samples at a lower `detail`, so a different key,
 * and with one entry the full render that follows it had to build its field again.
 * Bounded by bytes (600 MB), not by a small count: the map view and the camera
 * view sample different fields, and a camera that pans or a frame that moves
 * wants many recent fields alive, whose size varies from a few MB to far more.
 * With a count of four, switching views or panning back dropped fields and every
 * line cached under them, and building them all again. This is a one-person tool
 * on a machine with memory to spare, so memory is not the limit; the count (16)
 * is only a backstop for fields too small for the byte budget to matter. A single
 * field over budget is still kept, alone.
 */
const fieldMemo = createRecentMemo({ maxBytes: 600 * 1024 * 1024, maxCount: 16 });

/**
 * What each algorithm drew, and the camera view's buffers, kept per field (see
 * `core/renderCache.js`). Cached before pens are applied, so a result is restyled
 * rather than stored coloured, and never modified once stored. It holds its
 * results by field in a WeakMap, so a field that falls out of `fieldMemo` takes
 * its lines with it. At most 600 MB per field across its buckets, oldest first.
 */
const renderCache = createRenderCache({ maxBytes: 600 * 1024 * 1024 });

/** Where a field was sampled, as `fieldMemo`'s key: rounded, see `GEOMETRY_PRECISION`. */
function fieldKey(parts) {
  return cacheKey(parts, { precision: GEOMETRY_PRECISION }) ?? JSON.stringify(parts);
}

async function memoField(key, progress, build) {
  if (fieldMemo.has(key)) {
    progress('Using the elevation already loaded', 0.5);
    return fieldMemo.get(key);
  }
  const value = await build();
  fieldMemo.set(key, value);
  return value;
}

/**
 * What the last render produced, kept so the export can optimise and write it
 * without the page sending it back: the polylines are the bulk of a result.
 */
let lastExport = null;

function keepForExport(parts) {
  lastExport = parts;
}

/**
 * Optimise the last render and write its SVG. This is the step that used to run
 * on every render: merging, sorting and simplifying every polyline is seconds of
 * work on a dense sheet, repeated for every slider nudge, to produce a result
 * that only the export needs.
 */
function runExport(optimizeSettings = {}, style = null) {
  if (!lastExport) throw new Error('Nothing has been rendered yet.');
  assertExportable(lastExport);
  return exportSvg(lastExport, optimizeSettings, style);
}

self.onmessage = async (event) => {
  const { id, request, type, optimize, style, kind } = event.data;

  if (type === 'abandon' && kind === 'frame') {
    if (currentFrameJob === id) {
      currentFrameJob = 0;
      self.postMessage({ id, type: 'abandoned' });
    }
    return;
  }

  if (type === 'abandon' && kind === 'ground') {
    if (currentGroundJob === id) {
      currentGroundJob = 0;
      self.postMessage({ id, type: 'abandoned' });
    }
    return;
  }

  if (type === 'abandon') {
    // Handled only when the running job yields at an await, so one stuck in a long
    // synchronous algorithm loop finishes that loop first. Clearing currentJob
    // makes its stillCurrent() checks end it from there.
    if (currentJob === id) {
      currentJob = 0;
      self.postMessage({ id, type: 'abandoned' });
    }
    return;
  }

  if (type === 'export') {
    try {
      self.postMessage({ id, type: 'done', result: runExport(optimize, style) });
    } catch (error) {
      self.postMessage({ id, type: 'error', message: error.message || String(error) });
    }
    return;
  }

  if (type === 'ground') {
    // Heights at a few places, in metres, null where there is no data. Not a
    // render and not a frame: it touches neither's slot.
    currentGroundJob = id;
    try {
      const heights = await ground(request);
      if (currentGroundJob === id) self.postMessage({ id, type: 'done', result: heights });
    } catch (error) {
      if (currentGroundJob === id) self.postMessage({ id, type: 'error', message: error.message || String(error) });
    }
    return;
  }

  if (type === 'frame') {
    currentFrameJob = id;
    const current = () => currentFrameJob === id;
    const framing = (message, fraction) => {
      if (current()) self.postMessage({ id, type: 'progress', message, fraction });
    };
    try {
      const out = await frame(request, framing, current);
      if (out && current()) self.postMessage({ id, type: 'done', result: out.result }, out.transfer);
    } catch (error) {
      if (current()) self.postMessage({ id, type: 'error', message: error.message || String(error) });
    }
    return;
  }

  currentJob = id;

  const progress = (message, fraction) => {
    // A superseded job must go quiet rather than fight the newer one for the UI.
    if (currentJob === id) self.postMessage({ id, type: 'progress', message, fraction });
  };

  try {
    const result = await render(request, progress, () => currentJob === id);
    if (currentJob === id) self.postMessage({ id, type: 'done', result });
  } catch (error) {
    if (currentJob === id) {
      self.postMessage({ id, type: 'error', message: error.message || String(error) });
    }
  }
};

/**
 * The ground job: the DEM's elevation at `points` ({lng, lat}), metres or null.
 * See `dem/groundAtPoints.js`.
 */
async function ground({ sourceId = 'terrarium', points = [] }) {
  const source = getDemSource(sourceId);
  if (!source) throw new Error(unavailableReason(sourceId));
  return groundAtPoints({ source, points, zoom: GROUND_ZOOM, loadTile: loadTilePixels });
}

/**
 * The Frame view's job: the near and far plan fields on whole DEM tiles, and the
 * planar layers drawn on the near one. See `frame/frameJob.js` for the shapes.
 */
async function frame(request, progress, stillCurrent) {
  const { sourceId = 'terrarium', area, layers = [], sheetOptions = {}, mmPerSample, drawableHeightMm } = request;
  const source = getDemSource(sourceId);
  if (!source) throw new Error(unavailableReason(sourceId));

  const keys = frameFieldKeys(sourceId, area);
  const build = (range, dims, share) => () =>
    buildHeightField({
      source,
      bbox: range.bbox,
      fieldWidth: dims.width,
      fieldHeight: dims.height,
      zoom: range.zoom,
      loadTile: loadTilePixels,
      onProgress: ({ loaded, total, message }) =>
        progress(message, total ? share[0] + (loaded / total) * (share[1] - share[0]) : share[0]),
    });

  const nearDims = sampleDims(area.near);
  const far = farDims(area.far);
  const near = await memoField(keys.near, progress, build(area.near, nearDims, [0, 0.4]));
  if (!stillCurrent()) return null;
  const farField = await memoField(keys.far, progress, build(area.far, far, [0.4, 0.6]));
  if (!stillCurrent()) return null;

  const range = computeRange(near.field, {
    floor: Number.isFinite(sheetOptions.oceanLevel) ? sheetOptions.oceanLevel : undefined,
  });
  progress('Generating lines', 0.65);
  const composed = composeFrame({ layers, sheetOptions }, near.field, range, {
    cache: renderCache,
    mmPerSample,
    drawableHeightMm,
  });
  if (!stillCurrent()) return null;

  return buildFrameResponse({
    near: near.field,
    far: farField.field,
    layers: composed,
    range,
    key: area.key,
    factor: nearDims.factor,
  });
}

async function render(request, progress, stillCurrent) {
  if (request.view === 'horizon') return renderHorizon(request, progress, stillCurrent);
  const {
    bbox = null,
    regionCorners = null,
    sourceId = 'terrarium',
    optimize: optimizeSettings = {},
    machine = {},
    background = null,
  } = request;

  const source = getDemSource(sourceId);
  if (!source) throw new Error(unavailableReason(sourceId));

  // Where the sheet is and how finely to sample it: `core/sheet.js`.
  const plan = planMapView(request);
  const { region, page, fieldWidth, fieldHeight, sheetHeight } = plan;

  let field, zoom = null, tileCount = 0, missingTiles = 0;

  ({ field, zoom, tileCount, missingTiles } = await memoField(
    fieldKey(['map', sourceId, regionCorners || bbox, fieldWidth, fieldHeight, sheetHeight]),
    progress,
    () => {
      progress('Downloading elevation tiles', 0);
      return buildHeightField({
        source,
        region,
        fieldWidth,
        fieldHeight,
        sheetHeight,
        loadTile: loadTilePixels,
        onProgress: ({ loaded, total, message }) =>
          progress(message, total ? (loaded / total) * 0.5 : 0),
      });
    }
  ));
  if (!stillCurrent()) return null;

  const algorithmOptions = request.sheetOptions || request.algorithmOptions || {};
  // Reported to the panel, so it describes the drawing rather than the data
  // behind it: a coastal sheet whose lowest sample is 5km of Atlantic seabed
  // would otherwise say it spans ground it never draws.
  const range = computeRange(field, {
    floor: Number.isFinite(algorithmOptions.oceanLevel)
      ? algorithmOptions.oceanLevel
      : undefined,
  });
  progress('Generating lines', 0.55);

  const composed = composeMapView(request, plan, field, range, { cache: renderCache });

  if (!stillCurrent()) return null;

  // Light to dark, fine to broad, each pen's layers together: the order a
  // one-pen plotter should draw them in, swapping pens between.
  //
  // The optimiser (merge, sort, simplify) does not run here. It is the
  // expensive step and nothing on screen needs it, so it waits for the export;
  // see `runExport`. Only the short-stroke setting is applied now, because it
  // changes what is drawn. What is returned is otherwise the drawing as the
  // algorithms made it, measured as it is.
  const layers = finishLayers(composed.layers, optimizeSettings);
  const title = request.title || 'peak map';
  const attribution = requestAttribution(request);
  const raw = describePlot(layers, machine, optimizeSettings, title);
  keepForExport({ layers, page, title, background, attribution, machine, draft: !!request.draft });

  return {
    draft: !!request.draft,
    page,
    layers,
    // Whether each symbol was drawn, hidden by the ground, or off the sheet.
    markers: composed.report,
    zoom,
    tileCount,
    missingTiles,
    fieldSize: [fieldWidth, fieldHeight],
    elevation: { min: range.minHeight, max: range.maxHeight },
    metrics: raw.metrics,
    penPlan: raw.penPlan,
    optimized: false,
  };
}

/**
 * The horizon view: the land from a low aircraft, looking out to the horizon.
 *
 * The camera is aimed at the centre of the map and looks along its bearing.
 * The field is sampled in the camera's own terms, by direction and depth (see
 * `dem/horizonRegion.js`), and drawn through screen buffers (`core/horizon.js`).
 * The compass is a sign turned to the view's north rather than a rose lying on
 * the ground, which near the horizon would be unreadable. There is no
 * over-plot, because the ground runs off the bottom of the sheet by design.
 */
async function renderHorizon(supplied, progress, stillCurrent) {
  const {
    sourceId = 'terrarium',
    optimize: optimizeSettings = {},
    machine = {},
    background = null,
  } = supplied;
  const algorithmOptions = supplied.sheetOptions || supplied.algorithmOptions || {};
  const source = getDemSource(sourceId);
  if (!source) throw new Error(unavailableReason(sourceId));

  // A camera set above sea level is never under the ground: read the ground at
  // its foot, raise the eye if it must be, and aim it (see `flyCamera.js`).
  let request = supplied;
  let lifted = false;
  if (supplied.camera?.altitudeReference === 'sea') {
    progress('Reading the ground under the camera', 0);
    const { lng, lat } = supplied.camera;
    const [groundFoot] = await groundAtPoints({
      source,
      points: [{ lng, lat }],
      zoom: GROUND_ZOOM,
      loadTile: loadTilePixels,
    });
    if (!stillCurrent()) return null;
    const completed = completeFlyCamera(supplied.camera, groundFoot);
    request = { ...supplied, camera: completed.camera };
    lifted = completed.geometry.lifted;
  }

  const plan = planCameraView(request);
  const { page, regionInputs, region, fieldWidth, fieldHeight } = plan;
  const { nearDistance, farDistance } = region.camera;

  let field, zoom = null, tileCount = 0, missingTiles = 0;
  ({ field, zoom, tileCount, missingTiles } = await memoField(
    fieldKey(['horizon', sourceId, regionInputs, fieldWidth, fieldHeight]),
    progress,
    () => {
      progress('Downloading elevation tiles', 0);
      return buildHeightField({
        source,
        region,
        fieldWidth,
        fieldHeight,
        // A low view's ground is tens of kilometres across; the default budget
        // would give the far ranges pixels a kilometre wide.
        tileBudget: 128,
        interpolation: 'bilinear',
        loadTile: loadTilePixels,
        onProgress: ({ loaded, total, message }) => progress(message, total ? (loaded / total) * 0.5 : 0),
      });
    }
  ));
  if (!stillCurrent()) return null;

  const range = computeRange(field, {
    floor: Number.isFinite(algorithmOptions.oceanLevel) ? algorithmOptions.oceanLevel : undefined,
  });

  progress('Drawing the view', 0.55);
  const composed = composeCameraView(request, plan, field, range, { cache: renderCache });
  if (!stillCurrent()) return null;

  // One-pen plotting order; the optimiser itself waits for the export.
  const layers = finishLayers(composed.layers, optimizeSettings);
  const title = request.title || 'peak map';
  const attribution = requestAttribution(request);
  const raw = describePlot(layers, machine, optimizeSettings, title);
  keepForExport({ layers, page, title, background, attribution, machine, draft: !!request.draft });

  return {
    draft: !!request.draft,
    page,
    layers,
    markers: composed.report,
    zoom,
    tileCount,
    missingTiles,
    fieldSize: [fieldWidth, fieldHeight],
    elevation: { min: range.minHeight, max: range.maxHeight },
    metrics: raw.metrics,
    penPlan: raw.penPlan,
    optimized: false,
    // The eye used (absolute), the ground it is exaggerated about, and whether
    // it was raised off the ground; for 'target' cameras too, never lifted.
    camera: { eye: composed.camera.eye, ground: composed.camera.ground, lifted },
    // For the map: the ground the view covers, to draw as a wedge.
    horizon: { outline: region.outline, nearDistance, farDistance },
  };
}
