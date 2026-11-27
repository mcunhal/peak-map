/**
 * Application startup, and the bridge between the map and the rendering core.
 *
 * The map's only job now is choosing a region. Everything from there — elevation,
 * line generation, page layout, optimization and SVG — happens in the worker,
 * against a bounding box rather than against the browser window.
 */
import { sheetAzimuth } from './lighting';
import appState from './appState';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { buildRasterStyle } from './config';
import { requestRender, isCancellation, cancelPending } from './renderService';
import { drawPreview, formatMetrics } from './preview';
import { parseGpx } from './gpx/parse';
import { makeTrackFile, flattenForRequest } from './gpx/trackFiles';
import { createPage } from './core/page';
import { getAlgorithm } from './core/algorithms/index';
import { sheetFootprint, cameraForTarget, liftWeight, MAX_PITCH } from './dem/horizonRegion';
import { writeSvg } from './core/svgWriter';


window.addEventListener('error', logError);

// Dev-only handle so the app state can be driven from the console (and from
// automated checks, where the tab is hidden and the rAF render loop is throttled).
if (import.meta.env.DEV) window.appState = appState;

// Load vue asyncronously
import('@/vueApp.js');

// Hold a reference to the maplibregl instance.
let map;
let isListening = false;

appState.init = init;
appState.redraw = redraw;
appState.updateMap = updateMap;
appState.exportToSVG = exportToSVG;
appState.setBounds = setBounds;
appState.listenToEvents = listenToEvents;
appState.addGpxFiles = addGpxFiles;
appState.removeTrackFile = removeTrackFile;
appState.redrawPreview = redrawPreview;
appState.updateFootprint = updateFootprint;
appState.syncPitchToLookDown = syncPitchToLookDown;
appState.cameraPreview = cameraPreview;
appState.testSheetSvg = testSheetSvg;
appState.frameWidthMetres = () => (map ? frameWidthMetres() : null);

function init() {
  updateSizes();

  window.map = map = new maplibregl.Map({
    trackResize: false,
    container: 'map',
    minZoom: 0,
    style: buildRasterStyle(),
    center: [-7.6, 40.33], // Serra da Estrela
    zoom: 10.2,
    hash: true,
    // The map's tilt previews the camera's look-down angle, 90 - pitch, and a
    // steep look down is a shallow pitch; 85 is as far as the map will lean.
    maxPitch: 85,
  });

  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
  listenToEvents(true);

  map.on('load', () => {
    appState.angle = map.getBearing();
    ensureFootprintLayers();
    updateFootprint();
  });
  // Follows the map live, so the view can be aimed before drawing it.
  map.on('move', updateFootprint);
  // Tilting the map is tilting the camera: one view, one angle.
  map.on('pitchend', syncLookDownToPitch);
  map.once('load', syncPitchToLookDown);

  // Upstream disabled this. Rotation now changes what is drawn, so a phone needs
  // a way to reach it: two fingers to turn, two fingers dragged up or down to
  // tilt.
  map.touchZoomRotate.enableRotation();
  if (map.touchPitch && map.touchPitch.enable) map.touchPitch.enable();
}

function listenToEvents(newIsListening) {
  if (newIsListening) {
    if (!isListening) {
      map.on('moveend', updateMapWhenIdle);
      map.on('movestart', markStale);
    }
    isListening = true;
  } else {
    map.off('moveend', updateMapWhenIdle);
    map.off('movestart', markStale);
    isListening = false;
  }
}

function updateMapWhenIdle() {
  map.once('idle', updateMap);
}

function markStale() {
  const canvas = getPreviewCanvas();
  if (canvas) canvas.style.opacity = 0.25;
}

function redraw() {
  updateMap();
}

function pageSettings() {
  return {
    paper: appState.paper,
    orientation: appState.orientation,
    margin: Number(appState.margin),
  };
}

/**
 * How far past the near edge of the sheet to draw, as a fraction of the drawable
 * height.
 *
 * The relief lifts a line up the page, so a peak sitting on the bottom row is
 * raised off the edge and leaves blank paper beneath it, with no nearer ground
 * to fill it in. Sampling a strip below the sheet and cutting it off at the edge
 * is what fills it.
 *
 * Relief height is exactly the furthest a line can rise, so over-plotting by
 * that much is enough by construction, and needs no setting of its own. It is
 * capped, because a sheet framed with a huge relief should not quietly download
 * a quarter again as much ground.
 *
 * Zero when nothing lifts anything: a plan-view contour map has no displacement,
 * so the extra ground would be sampled and then thrown away.
 */
/**
 * Whether the sheet is drawn by the camera rather than as a map.
 *
 * Straight down is the map pipeline, which is exact there and carries the
 * compass, drape and over-plot; anything tilted is the camera's. Between 89.5
 * and 90 the camera has no "ahead" to order its rows by, so that half degree
 * is the map's too.
 */
function isHorizon() {
  return Number(appState.lookDown) < MAX_PITCH + 0.25;
}

/** Ground metres across the sheet at the map centre: what the zoom frames. */
function frameWidthMetres() {
  const { screenRect } = horizonSheet();
  const cy = screenRect.y + screenRect.height / 2;
  const a = map.unproject([screenRect.x, cy]);
  const b = map.unproject([screenRect.x + screenRect.width, cy]);
  const lat = ((a.lat + b.lat) / 2) * (Math.PI / 180);
  const dx = (b.lng - a.lng) * 111320 * Math.cos(lat);
  const dy = (b.lat - a.lat) * 110574;
  return Math.hypot(dx, dy);
}

/**
 * Camera settings as sent to the worker.
 *
 * The camera is aimed at the map centre, frames what the map's zoom frames, and
 * stands `cameraAltitude` above it at the look-down angle; see `cameraForTarget`.
 * The worker gets it in its own terms, the point under the camera and a lens.
 */
function cameraSettings() {
  const center = map.getCenter();
  const frameWidth = frameWidthMetres();
  const cam = cameraForTarget({
    lng: center.lng,
    lat: center.lat,
    heading: map.getBearing(),
    lookDown: Number(appState.lookDown),
    altitude: Number(appState.cameraAltitude),
    frameWidth,
  });
  return {
    lng: cam.lng,
    lat: cam.lat,
    heading: cam.heading,
    altitude: cam.altitude,
    fov: cam.fov,
    pitch: cam.pitch,
    targetAhead: cam.targetAhead,
    frameWidth,
    // Never stop short of what the camera is aimed at.
    maxDistance: Math.max(Number(appState.cameraMaxDistanceKm) * 1000, cam.targetAhead * 1.6 + frameWidth),
    exaggeration: Number(appState.cameraExaggeration),
    distantDetail: Number(appState.distantDetail),
    skyline: !!appState.showSkyline,
    depthBands: Number(appState.depthBands),
    fovClamped: cam.fovClamped,
    distance: cam.distance,
  };
}

/** What the panel says about the camera it would draw with, live. */
function cameraPreview() {
  if (!map || !isHorizon()) return null;
  try {
    const cam = cameraSettings();
    return {
      fov: cam.fov,
      fovClamped: cam.fovClamped,
      distanceKm: cam.distance / 1000,
      frameKm: cam.frameWidth / 1000,
      lift: liftWeight(Number(appState.lookDown)),
    };
  } catch {
    return null;
  }
}

let syncingPitch = false;

/** Lean the map to preview the look-down angle. */
function syncPitchToLookDown() {
  if (!map) return;
  const pitch = Math.min(85, Math.max(0, 90 - Number(appState.lookDown)));
  if (Math.abs(map.getPitch() - pitch) < 0.05) return;
  syncingPitch = true;
  map.easeTo({ pitch, duration: 300 });
  map.once('moveend', () => {
    syncingPitch = false;
  });
}

/** The map was tilted by hand: that is the camera's angle now. */
function syncLookDownToPitch() {
  if (!map || syncingPitch) return;
  const pitch = map.getPitch();
  // The map leans no further than 85; a shallower look down stays as it was.
  if (pitch >= 84.9 && Number(appState.lookDown) < 5) return;
  const lookDown = Math.round((90 - pitch) * 2) / 2;
  if (Number(appState.lookDown) !== lookDown) appState.lookDown = lookDown;
}

/**
 * The pen and paper test sheet, as a plot-ready SVG, and the fit for its timing
 * blocks. Loaded on first use: its labels bring the stroke fonts, which the
 * page otherwise leaves to the worker.
 */
async function testSheetSvg({ color, penWidth } = {}) {
  const [{ buildTestSheet, fitMachine }, { FONT_ACKNOWLEDGEMENT }] = await Promise.all([
    import('./core/calibration'),
    import('./core/text'),
  ]);
  const sheet = buildTestSheet({ color, penWidth });
  return {
    svg: writeSvg({
      page: sheet.page,
      layers: sheet.layers,
      title: 'pen and paper test',
      background: '#ffffff',
      attribution: FONT_ACKNOWLEDGEMENT,
    }),
    blocks: sheet.blocks,
    fit: (seconds) => fitMachine(sheet.blocks, seconds),
  };
}

/**
 * The ground that will land on the sheet, drawn on the map.
 *
 * Straight down it is the sheet's screen rectangle. Tilted, it is the sheet
 * cast onto level ground at the aim point (`sheetFootprint`), which follows
 * the map live. The near edge — the bottom of the paper — is heavier, and a far
 * edge that is only the Max distance, with sky or more ground above it on the
 * sheet, is dashed.
 */
function footprintGeometry() {
  let ring;
  let farClipped = false;
  let aim = map.getCenter();
  if (isHorizon()) {
    const cam = cameraSettings();
    const { drawable } = createPage(pageSettings());
    ({ ring, farClipped, aim } = sheetFootprint({ ...cam, aspect: drawable.width / drawable.height }));
  } else {
    const { x, y, width, height } = horizonSheet().screenRect;
    ring = [[x, y + height], [x + width, y + height], [x + width, y], [x, y]].map((p) => map.unproject(p));
  }
  const [nearLeft, nearRight, farRight, farLeft] = ring.map((p) => [p.lng, p.lat]);
  const line = (kind, coordinates) => ({
    type: 'Feature', properties: { kind }, geometry: { type: 'LineString', coordinates },
  });
  return {
    type: 'FeatureCollection',
    features: [
      line('near', [nearLeft, nearRight]),
      line('side', [nearRight, farRight]),
      line('side', [farLeft, nearLeft]),
      line(farClipped ? 'limit' : 'side', [farRight, farLeft]),
      { type: 'Feature', properties: { kind: 'aim' }, geometry: { type: 'Point', coordinates: [aim.lng, aim.lat] } },
    ],
  };
}

const EMPTY_COLLECTION = { type: 'FeatureCollection', features: [] };
const FOOTPRINT_COLOR = '#e0245e';

function ensureFootprintLayers() {
  if (!map || map.getSource('sheet-footprint')) return;
  map.addSource('sheet-footprint', { type: 'geojson', data: EMPTY_COLLECTION });
  const lineLayer = (id, kind, paint) => map.addLayer({
    id,
    type: 'line',
    source: 'sheet-footprint',
    filter: ['==', ['get', 'kind'], kind],
    layout: { 'line-join': 'round', 'line-cap': 'butt' },
    paint: { 'line-color': FOOTPRINT_COLOR, 'line-opacity': 0.9, ...paint },
  });
  lineLayer('sheet-footprint-sides', 'side', { 'line-width': 2 });
  lineLayer('sheet-footprint-near', 'near', { 'line-width': 5 });
  lineLayer('sheet-footprint-limit', 'limit', { 'line-width': 2, 'line-dasharray': [3, 3] });
  map.addLayer({
    id: 'sheet-footprint-aim',
    type: 'circle',
    source: 'sheet-footprint',
    filter: ['==', ['get', 'kind'], 'aim'],
    paint: {
      'circle-radius': 4, 'circle-color': '#ffffff',
      'circle-stroke-color': FOOTPRINT_COLOR, 'circle-stroke-width': 2,
    },
  });
}

function updateFootprint() {
  appState.cameraInfo = cameraPreview();
  if (!map || !map.getSource('sheet-footprint')) return;
  let data = EMPTY_COLLECTION;
  try {
    data = footprintGeometry();
  } catch {
    // Settings mid-edit (an empty field, say) are not worth an error.
  }
  map.getSource('sheet-footprint').setData(data);
}

/**
 * Tilted, the camera and not a screen rectangle decides the ground. The preview is still placed over the largest
 * rectangle of the paper's shape that fits the window, with no pitch clamping.
 */
function horizonSheet() {
  const { drawable } = createPage(pageSettings());
  const aspect = drawable.width / drawable.height;
  let width = window.innerWidth;
  let height = width / aspect;
  if (height > window.innerHeight) {
    height = window.innerHeight;
    width = height * aspect;
  }
  return {
    screenRect: { x: (window.innerWidth - width) / 2, y: (window.innerHeight - height) / 2, width, height },
    corners: null,
    overplot: 0,
    pitch: 0,
    clamped: false,
  };
}

function overplotFraction() {
  const lifts =
    appState.drape ||
    appState.selectedAlgorithms.some((id) => {
      try {
        return !getAlgorithm(id).planar;
      } catch {
        return false;
      }
    });
  if (!lifts) return 0;

  const { drawable } = createPage(pageSettings());
  const heightScale = Number(appState.heightScale);
  if (!(heightScale > 0)) return 0;

  return Math.min(0.25, heightScale / drawable.height);
}

/**
 * The sheet, described by where it sits on screen and what that covers.
 *
 * Working from the screen rectangle rather than from map bounds settles two
 * things at once. The sheet is the right shape, because the rectangle is given
 * the paper's proportions. And it is at the right angle, because unprojecting
 * its corners follows whatever bearing the map is at: a bounding box cannot
 * express a rotated view, and asking for one turns a rotated sheet back to
 * north-up while quietly enlarging it.
 */
function currentSheet() {
  const { drawable } = createPage(pageSettings());
  const aspect = drawable.width / drawable.height;

  const viewWidth = window.innerWidth;
  const viewHeight = window.innerHeight;

  // Largest rectangle of the paper's shape that fits the window.
  let width = viewWidth;
  let height = width / aspect;
  if (height > viewHeight) {
    height = viewHeight;
    width = height * aspect;
  }
  const x = (viewWidth - width) / 2;
  const y = (viewHeight - height) / 2;

  const at = (px, py) => {
    const p = map.unproject([px, py]);
    return { lng: p.lng, lat: p.lat };
  };

  // All four corners, because a tilted camera sees a trapezoid: the far edge
  // covers far more ground than the near one, and three corners can only
  // describe a parallelogram.
  const cornersAt = (top, bottom = y + height) => ({
    nw: at(x, top),
    ne: at(x + width, top),
    sw: at(x, bottom),
    se: at(x + width, bottom),
  });

  // Near the horizon the far edge runs away to nothing useful, and past it
  // unprojecting is meaningless. Pull the top of the sheet down until the
  // perspective is severe but still finite, rather than letting it blow up.
  const nearWidth = () => {
    const c = cornersAt(y);
    return Math.abs(c.se.lng - c.sw.lng);
  };
  const spread = (top) => {
    const c = cornersAt(top);
    const far = Math.abs(c.ne.lng - c.nw.lng);
    const near = Math.abs(c.se.lng - c.sw.lng);
    if (!Number.isFinite(far) || !Number.isFinite(near) || near === 0) return Infinity;
    return far / near;
  };

  let top = y;
  if (map.getPitch() > 0) {
    const limit = 6;
    let low = y;
    let high = y + height * 0.9;
    if (spread(low) > limit) {
      // Binary search the highest top edge whose perspective stays inside the
      // limit. Twenty steps is well under a pixel.
      for (let i = 0; i < 20; ++i) {
        const mid = (low + high) / 2;
        if (spread(mid) > limit) low = mid;
        else high = mid;
      }
      top = high;
    }
  }

  const usedHeight = y + height - top;

  // The region reaches past the near edge of the sheet, so the bottom of the
  // page can be drawn rather than left blank under a peak. `screenRect` does
  // not: it is where the finished sheet is painted on screen, and stretching it
  // would move the preview off the paper it represents.
  //
  // Screen-to-ground is a homography, and the region is fitted through four
  // corners, so a longer rectangle describes the same map over more ground. The
  // sheet's own bottom edge lands at exactly the fraction of the field the
  // worker fits to the page, and everything above it is untouched.
  const overplot = overplotFraction();

  return {
    screenRect: { x, y: top, width, height: usedHeight },
    corners: cornersAt(top, y + height + usedHeight * overplot),
    overplot,
    pitch: map.getPitch(),
    clamped: top > y + 0.5,
  };
}

function buildRequest(corners, overplot) {
  // Files carry the styling; the worker takes a flat list and a pen per entry.
  const { tracks: trackList, pens: trackPens } = flattenForRequest(appState.trackFiles);

  const minStroke = Number(appState.minStrokeLength) || 0;

  return {
    view: isHorizon() ? 'horizon' : 'map',
    camera: cameraSettings(),
    regionCorners: corners,
    // How much of that region is below the sheet, and gets cut off at the edge.
    overplot,
    sourceId: appState.demSource,
    // Only the tiles whose bytes are actually in hand; the worker treats an
    // empty list as "use the ordinary tiled source".
    lidarTiles: appState.lidarEnabled
      ? appState.lidarLoaded.filter((t) => t.bytes).map((t) => ({ cacheKey: t.cacheKey, bytes: t.bytes }))
      : [],
    detail: Number(appState.detail),
    algorithms: appState.selectedAlgorithms,
    drape: appState.drape,
    algorithmOptions: {
      rowCount: Number(appState.lineDensity),
      heightScale: Number(appState.heightScale),
      oceanLevel: Number(appState.oceanLevel),
      occlude: appState.occlude,
      separation: Number(appState.separation),
      minStroke: Number(appState.hachureMinStroke),
      maxStroke: Number(appState.hachureMaxStroke),
      gap: Number(appState.hachureGap),
      interval: appState.contourInterval ? Number(appState.contourInterval) : null,
      count: Number(appState.contourCount),
      // Every pipeline wants it from the top of the sheet; see lighting.js.
      azimuth: sheetAzimuth({
        followsView: appState.sunFollowsView,
        bearing: Number(appState.sunAzimuth),
        lookDown: Number(appState.lookDown),
        mapBearing: map.getBearing(),
      }),
      classes: Number(appState.tanakaClasses),
      angle: Number(appState.hatchAngle),
      spacing: Number(appState.hatchSpacing),
      toneLevels: Number(appState.hatchLevels),
      toneStyle: appState.toneStyle,
      hatchDirection: appState.hatchDirection,
      dotSpacing: Number(appState.dotSpacing),
      dotLength: Number(appState.dotLength),
      toneThreshold: Number(appState.toneThreshold),
      smoothing: Number(appState.terrainSmoothing),
      riverCatchment: Number(appState.riverCatchment),
      lakes: !!appState.showLakes,
      hachureSpacing: Number(appState.hachureSpacing),
      bandInterval: appState.bandInterval ? Number(appState.bandInterval) : null,
    },
    tracks: trackList,
    trackMode: appState.trackMode,
    page: pageSettings(),
    pens: {
      terrain: { color: appState.terrainPenColor, width: Number(appState.terrainPenWidth) },
      tracks: trackPens,
      algorithmPens: appState.algorithmPens,
    },
    optimize: {
      dedupTolerance: appState.optimizeDedup ? Number(appState.dedupTolerance) : 0,
      mergeTolerance: appState.optimizeMerge ? Number(appState.mergeTolerance) : 0,
      simplifyTolerance: appState.optimizeSimplify ? Number(appState.simplifyTolerance) : 0,
      sort: appState.optimizeSort,
      reloop: appState.optimizeReloop,
      allowReverse: true,
      minStrokeLength: minStroke,
      shortStrokeAction: appState.shortStrokeAction,
      shortJoinDistance:
        appState.shortJoinDistance === '' || appState.shortJoinDistance === null
          ? null
          : Number(appState.shortJoinDistance),
    },
    machine: {
      drawSpeed: Number(appState.drawSpeed),
      travelSpeed: Number(appState.travelSpeed),
      penLiftTime: Number(appState.penLiftTime),
      minStrokeLength: minStroke > 0 ? minStroke : 1,
    },
    background: appState.includeBackground ? appState.paperColor : null,
    weightMode: appState.weightMode,
    weightPasses: Number(appState.weightPasses),
    compass: {
      show: appState.showCompass,
      radius: Number(appState.compassRadius),
      corner: appState.compassCorner,
      color: appState.compassColor,
      width: Number(appState.compassPenWidth),
      // Read from the map rather than from state, so it is whatever the sheet
      // was actually framed at.
      bearing: map.getBearing(),
    },
    title: appState.mapName || 'peak map',
    text: appState.textItems.map((t) => ({ ...t })),
  };
}

let lastResult = null;
let lastTarget = null;

function updateMap() {
  if (!map) return;

  const canvas = getPreviewCanvas();
  if (!canvas) return;

  if (!appState.shouldDraw) {
    cancelPending();
    canvas.style.display = 'none';
    appState.renderProgress = null;
    return;
  }

  canvas.style.display = '';
  ensureSizeIsUpdated();

  appState.error = null;
  appState.renderProgress = { message: 'Starting', fraction: 0 };

  // Captured now, so the preview lands where the sheet was when it was framed
  // even if the map has moved on by the time the render finishes.
  const sheet = isHorizon() ? horizonSheet() : currentSheet();
  const target = sheet.screenRect;
  appState.sheetPitch = Math.round(sheet.pitch);
  appState.sheetClamped = sheet.clamped;

  requestRender(buildRequest(sheet.corners, sheet.overplot), (progress) => {
    appState.renderProgress = progress;
  })
    .then((result) => {
      if (!result) return;
      lastResult = result;
      appState.renderProgress = null;
      appState.metrics = formatMetrics(result.metrics);
      appState.penPlan = result.penPlan || null;
      appState.vpypeRecipe = result.vpype;
      appState.renderInfo = {
        zoom: result.zoom,
        tiles: result.tileCount,
        missing: result.missingTiles,
        field: result.fieldSize.join(' x '),
        minElevation: Math.round(result.elevation.min),
        maxElevation: Math.round(result.elevation.max),
        lidarCoverage: result.lidarCoverage,
      };
      canvas.style.opacity = 1;
      lastTarget = target;
      redrawPreview();
    })
    .catch((error) => {
      if (isCancellation(error)) return;
      appState.renderProgress = null;
      appState.error = error.message;
    });
}

function exportToSVG() {
  return lastResult ? lastResult.svg : null;
}

/**
 * Repaint the preview from the last render.
 *
 * Paper opacity only changes how the sheet is displayed, so it must not cost a
 * new render: the terrain has not changed, only whether you can see through the
 * paper to the map beneath it.
 */
function redrawPreview() {
  const canvas = getPreviewCanvas();
  if (!canvas || !lastResult) return;
  drawPreview(canvas, lastResult.page, lastResult.layers, {
    background: appState.paperColor,
    backgroundAlpha: Number(appState.paperOpacity) / 100,
    target: lastTarget,
  });
}

/** Parse dropped or chosen GPX files and add them, one entry per file. */
async function addGpxFiles(files) {
  const errors = [];

  for (const file of files) {
    try {
      const parsed = parseGpx(await file.text(), file.name.replace(/\.gpx$/i, ''));
      if (parsed.length === 0) {
        errors.push(`${file.name}: no track points`);
        continue;
      }
      appState.trackFiles.push(
        makeTrackFile(file.name, parsed, appState.trackFiles.length)
      );
    } catch (error) {
      // One bad file must not lose the others.
      errors.push(`${file.name}: ${error.message}`);
    }
  }

  appState.error = errors.length ? errors.join('; ') : null;
  if (appState.shouldDraw) updateMap();
}

function removeTrackFile(fileId) {
  const at = appState.trackFiles.findIndex((f) => f.id === fileId);
  if (at >= 0) appState.trackFiles.splice(at, 1);
  if (appState.shouldDraw) updateMap();
}

function setBounds(bounds) {
  appState.bounds = bounds;
  if (bounds) {
    appState.selectedBoundShortName = bounds.display_name;
    appState.mapName = (bounds.display_name || '').split(',')[0];
    const bbox = bounds.boundingbox;
    map.fitBounds([[bbox[2], bbox[1]], [bbox[3], bbox[0]]], {
      animate: false,
      padding: { top: 42, bottom: 0, left: 0, right: 0 },
    });
  } else {
    appState.selectedBoundShortName = null;
    appState.mapName = '';
  }
  updateMap();
}

function ensureSizeIsUpdated() {
  if (!appState.sizeDirty) return;
  appState.sizeDirty = false;
  updateSizes();
}

function updateSizes() {
  const dimensions = getCanvasDimensions();
  const mapContainer = document.querySelector('#map');
  if (mapContainer) {
    mapContainer.style.left = px(dimensions.left);
    mapContainer.style.top = px(dimensions.top);
    mapContainer.style.width = px(dimensions.width);
    mapContainer.style.height = px(dimensions.height);
  }
  if (map) map.resize();

  const canvas = getPreviewCanvas();
  if (canvas) {
    canvas.style.left = px(dimensions.left);
    canvas.style.top = px(dimensions.top);
    canvas.style.width = px(dimensions.width);
    canvas.style.height = px(dimensions.height);
  }

  appState.sizeDirty = false;
}

function getPreviewCanvas() {
  return document.querySelector('.height-map');
}

function getCanvasDimensions() {
  return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
}

function logError(e) {
  const description = e ? `${e.message} in ${e.filename}:${e.lineno}` : 'Unknown exception';
  console.error('[peak-map]', description);
}

function px(x) {
  return x + 'px';
}
