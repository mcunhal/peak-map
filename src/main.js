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
import { requestRender, requestExport, isCancellation, cancelPending } from './renderService';
import { drawPreview, formatMetrics } from './preview';
import { parseGpx } from './gpx/parse';
import { makeTrackFile, flattenForRequest } from './gpx/trackFiles';
import { createPage, pointOnSheet } from './core/page';
import { MAX_RIDGE_LINES } from './core/horizon';
import { getAlgorithm } from './core/algorithms/index';
import { sheetFootprint, cameraForTarget, autoAltitude, liftWeight, MAX_PITCH } from './dem/horizonRegion';
import { parseCoordinates } from './core/coordinates';
import { writeSvg } from './core/svgWriter';
import { styleOf, presentResult } from './restyle';
import { draftDetail } from './renderPolicy';


window.addEventListener('error', logError);

// Dev-only handle so the app state can be driven from the console (and from
// automated checks, where the tab is hidden and the rAF render loop is throttled).
/** Width of the docked settings column; matches app-width in variables.styl. */
const SETTINGS_PANEL_WIDTH = 442;

if (import.meta.env.DEV) window.appState = appState;

// Load vue asyncronously
import('@/vueApp.js');

// Hold a reference to the maplibregl instance.
let map;
let isListening = false;

appState.init = init;
appState.redraw = redraw;
appState.updateMap = updateMap;
appState.updateSizes = updateSizes;
appState.debugInfo = debugInfo;
appState.exportToSVG = exportToSVG;
appState.setBounds = setBounds;
appState.listenToEvents = listenToEvents;
appState.addGpxFiles = addGpxFiles;
appState.removeTrackFile = removeTrackFile;
appState.redrawPreview = redrawPreview;
appState.restyle = restyle;
appState.updateFootprint = updateFootprint;
appState.updateMarkerDots = updateMarkerDots;
appState.mapCentre = () => (map ? map.getCenter() : null);
appState.pickPoint = pickPoint;
appState.pickSheetPoint = pickSheetPoint;
appState.cancelPick = cancelPick;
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
    updateMarkerDots();
  });
  // Follows the map live, so the view can be aimed before drawing it.
  map.on('move', updateFootprint);
  // Tilting the map is tilting the camera: one view, one angle.
  map.on('pitchend', syncLookDownToPitch);
  // A link carries the tilt in its hash. Adopt it as the camera's angle rather
  // than levelling the map to the default one, or a shared tilted view opens flat.
  //
  // Read from the link itself, not from the map: whether the map has applied the
  // hash's pitch by the time it fires 'load' is a race, and losing it put the
  // look-down back to 90 with the map tilted to 76.
  const linkPitch = Number((location.hash.match(/^#[^/]+\/[^/]+\/[^/]+\/[^/]+\/([\d.]+)/) || [])[1]) || 0;
  map.once('load', () => {
    if (linkPitch > 0.05) {
      const lookDown = Math.round((90 - Math.min(85, linkPitch)) * 2) / 2;
      appState.lookDown = lookDown;
      // The map may not have the tilt yet; put it there.
      syncPitchToLookDown();
    } else {
      syncPitchToLookDown();
    }
  });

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
 * drape and over-plot; anything tilted is the camera's. Between 89.5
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
  const lookDown = Number(appState.lookDown);
  const cam = cameraForTarget({
    lng: center.lng,
    lat: center.lat,
    heading: map.getBearing(),
    lookDown,
    altitude: appState.cameraAuto
      ? autoAltitude(frameWidth, lookDown)
      : Number(appState.cameraAltitude),
    frameWidth,
  });
  return {
    targetLng: cam.targetLng,
    targetLat: cam.targetLat,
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
    curvature: Math.min(1, Math.max(0, Number(appState.cameraCurvature) / 100)),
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
      altitude: cam.altitude,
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
  const view = getCanvasDimensions();
  let width = view.width;
  let height = width / aspect;
  if (height > view.height) {
    height = view.height;
    width = height * aspect;
  }
  return {
    screenRect: { x: (view.width - width) / 2, y: (view.height - height) / 2, width, height },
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

  const { width: viewWidth, height: viewHeight } = getCanvasDimensions();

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

/**
 * Everything needed to reproduce a drawing somewhere else: the settings, the
 * exact request the worker was given, the view, and what came back. For pasting
 * into a bug report, so it is plain JSON and leaves out the bulk (track points,
 * LiDAR bytes, polylines) in favour of counts.
 */
function debugInfo() {
  const short = (key, value) => {
    if (typeof value === 'function') return undefined;
    if (typeof value === 'string' && value.length > 400) return value.slice(0, 400) + `... (${value.length} chars)`;
    if (ArrayBuffer.isView(value)) return `[${value.constructor.name} ${value.length}]`;
    if (Array.isArray(value) && value.length > 60 && typeof value[0] === 'number') return `[${value.length} numbers]`;
    return value;
  };

  const settings = {};
  for (const key of Object.keys(appState)) {
    if (typeof appState[key] === 'function') continue;
    if (['trackFiles', 'renderProgress', 'metrics', 'penPlan', 'renderInfo', 'markerReport', 'vpypeRecipe'].includes(key)) continue;
    settings[key] = appState[key];
  }

  const request = lastRequest ? { ...lastRequest } : null;
  if (request) {
    request.tracks = (request.tracks || []).map((t) => ({ name: t.name, points: (t.points || []).length, lineStyle: t.lineStyle }));
    if (Array.isArray(request.lidarTiles)) request.lidarTiles = `${request.lidarTiles.length} tiles`;
  }

  const result = lastResult
    ? {
        zoom: lastResult.zoom,
        tiles: lastResult.tileCount,
        missingTiles: lastResult.missingTiles,
        fieldSize: lastResult.fieldSize,
        elevation: lastResult.elevation,
        lidarCoverage: lastResult.lidarCoverage,
        optimized: lastResult.optimized,
        metrics: appState.metrics,
        layers: (lastResult.layers || []).map((l) => ({
          id: l.id,
          pen: l.penColor,
          width: l.penWidth,
          passes: l.passes || 1,
          polylines: l.polylines.length,
          points: l.polylines.reduce((n, p) => n + p.length / 2, 0),
        })),
        markers: appState.markerReport,
      }
    : null;

  return JSON.parse(
    JSON.stringify(
      {
        app: 'peak-map-plotter',
        when: new Date().toISOString(),
        url: location.href,
        browser: navigator.userAgent,
        viewport: { width: window.innerWidth, height: window.innerHeight, devicePixelRatio: window.devicePixelRatio },
        map: map
          ? { center: map.getCenter().toArray(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() }
          : null,
        sheet: { settingsDocked: appState.settingsDocked, pitch: appState.sheetPitch, clamped: appState.sheetClamped },
        error: appState.error,
        tracks: appState.trackFiles.map((f) => ({ name: f.name, sections: f.sections.length, points: f.sections.reduce((n, s) => n + s.points.length, 0) })),
        settings,
        request,
        result,
      },
      short
    )
  );
}

/** The optimiser's settings. They act at export, not at render; see `exportToSVG`. */
function optimizeRequest() {
  return {
    dedupTolerance: appState.optimizeDedup ? Number(appState.dedupTolerance) : 0,
    mergeTolerance: appState.optimizeMerge ? Number(appState.mergeTolerance) : 0,
    simplifyTolerance: appState.optimizeSimplify ? Number(appState.simplifyTolerance) : 0,
    sort: appState.optimizeSort,
    reloop: appState.optimizeReloop,
    allowReverse: true,
    minStrokeLength: Number(appState.minStrokeLength) || 0,
    minLoopDiameter: Number(appState.minLoopDiameter) || 0,
    passOffset: Number(appState.passOffset) || 0,
    shortStrokeAction: appState.shortStrokeAction,
    shortJoinDistance:
      appState.shortJoinDistance === '' || appState.shortJoinDistance === null
        ? null
        : Number(appState.shortJoinDistance),
  };
}

/**
 * How many ridge lines to ask for: the count, or as many as fit at the distance
 * set. In the map view the rows are evenly spaced down the sheet, so a distance
 * is the drawable height over it.
 */
function ridgeRowCount() {
  const spacing = Number(appState.ridgeSpacing);
  if (!(spacing > 0)) return Number(appState.lineDensity);
  const { drawable } = createPage(pageSettings());
  return Math.max(2, Math.min(MAX_RIDGE_LINES, Math.floor(drawable.height / spacing) + 1));
}

function buildRequest(corners, overplot, draft = false) {
  // Files carry the styling; the worker takes a flat list and a pen per entry.
  const { tracks: trackList, pens: trackPens } = flattenForRequest(appState.trackFiles);

  const minStroke = Number(appState.minStrokeLength) || 0;

  const lidarTiles = appState.lidarEnabled
    ? appState.lidarLoaded.filter((t) => t.bytes).map((t) => ({ cacheKey: t.cacheKey, bytes: t.bytes }))
    : [];
  // LiDAR is frozen: its tiles are the ground at full resolution, so never draft.
  const detail = draft && !lidarTiles.length
    ? draftDetail(Number(appState.detail))
    : Number(appState.detail);

  return {
    // Whether this render is a reduced-detail draft; the worker passes it back.
    draft: detail !== Number(appState.detail),
    view: isHorizon() ? 'horizon' : 'map',
    camera: cameraSettings(),
    regionCorners: corners,
    // How much of that region is below the sheet, and gets cut off at the edge.
    overplot,
    sourceId: appState.demSource,
    // Only the tiles whose bytes are actually in hand; the worker treats an
    // empty list as "use the ordinary tiled source".
    lidarTiles,
    detail,
    algorithms: appState.selectedAlgorithms,
    drape: appState.drape,
    algorithmOptions: {
      rowCount: ridgeRowCount(),
      // In the camera view the distance is measured on the paper down the middle
      // of the sheet; see `depthLinesBySpacing`.
      ridgeSpacing: Number(appState.ridgeSpacing) > 0 ? Number(appState.ridgeSpacing) : null,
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
    optimize: optimizeRequest(),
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
    // Today, where the user is, for the {date} variable.
    date: new Date().toLocaleDateString('en-CA'),
    text: appState.textItems.map((t) => ({ ...t })),
    markers: placedMarkers(),
  };
}

/** The symbols whose coordinates can be read, with them read. */
function placedMarkers() {
  return appState.markers.flatMap((marker) => {
    const at = parseCoordinates(marker.coords);
    return at ? [{ ...marker, ...at }] : [];
  });
}

/** Show where the symbols are on the map, drawn or not. */
function updateMarkerDots() {
  if (!map || !map.getSource('sheet-footprint')) return;
  if (!map.getSource('sheet-markers')) {
    map.addSource('sheet-markers', { type: 'geojson', data: EMPTY_COLLECTION });
    map.addLayer({
      id: 'sheet-markers',
      type: 'circle',
      source: 'sheet-markers',
      paint: {
        'circle-radius': 5, 'circle-color': FOOTPRINT_COLOR,
        'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2,
      },
    });
  }
  map.getSource('sheet-markers').setData({
    type: 'FeatureCollection',
    features: placedMarkers().map((m) => ({
      type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [m.lng, m.lat] },
    })),
  });
}

let pickHandler = null;

/**
 * Take the next click on the map as a place. The drawn sheet is lifted out of
 * the way meanwhile: a click lands on the map beneath it, which in a tilted
 * view is not what the drawing shows at that spot.
 */
function pickPoint(done) {
  cancelPick();
  if (!map) return;
  const canvas = getPreviewCanvas();
  if (canvas) canvas.style.visibility = 'hidden';
  map.getCanvas().style.cursor = 'crosshair';
  pickHandler = (event) => {
    cancelPick();
    done(event.lngLat.wrap());
  };
  map.once('click', pickHandler);
}

/**
 * Take the next click on the drawn sheet as a spot on the paper, in millimetres
 * from the drawable area's top-left. Unlike `pickPoint` the sheet stays put:
 * the click is read against where the sheet is drawn, not against the map under
 * it, so it means the same thing in the map view and the camera view. Escape
 * cancels. Returns false when there is no sheet drawn to click on yet.
 */
function pickSheetPoint(done) {
  cancelPick();
  const canvas = getPreviewCanvas();
  if (!map || !canvas || !lastResult || !lastTarget) return false;
  map.getCanvas().style.cursor = 'crosshair';
  pickHandler = (event) => {
    const box = canvas.getBoundingClientRect();
    const { clientX, clientY } = event.originalEvent;
    cancelPick();
    // Read now, not when the pick began: a render that finishes in between
    // redraws the sheet somewhere else, and the click is against what is drawn.
    if (!lastResult || !lastTarget) return;
    done(pointOnSheet(clientX - box.left, clientY - box.top, lastTarget, lastResult.page.drawable));
  };
  map.once('click', pickHandler);
  pickKeyHandler = (event) => {
    if (event.key === 'Escape') cancelPick();
  };
  window.addEventListener('keydown', pickKeyHandler);
  return true;
}

let pickKeyHandler = null;

function cancelPick() {
  if (map && pickHandler) {
    map.off('click', pickHandler);
    map.getCanvas().style.cursor = '';
  }
  pickHandler = null;
  if (pickKeyHandler) window.removeEventListener('keydown', pickKeyHandler);
  pickKeyHandler = null;
  const canvas = getPreviewCanvas();
  if (canvas) canvas.style.visibility = '';
  appState.picking = null;
}

let lastResult = null;
// The request behind it, kept for the debug report.
let lastRequest = null;
let lastTarget = null;

function updateMap(options) {
  // Also a map event handler, which passes an event: only an explicit flag counts.
  const draft = !!(options && options.draft === true);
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

  lastRequest = buildRequest(sheet.corners, sheet.overplot, draft);
  // A draft has no lidar tiles to freeze only when none are loaded.
  const drafted = draft && lastRequest.detail !== Number(appState.detail);
  const requestedAt = performance.now();
  requestRender(lastRequest, (progress) => {
    appState.renderProgress = progress;
  })
    .then((landed) => {
      if (!landed) return;
      // Built with the pens the request carried; the user may have changed them
      // since, and expects the current ones.
      const result = presentResult(landed, styleOf(appState), planOf(lastRequest));
      lastResult = result;
      appState.renderLog.push({
        requestedAt,
        finishedAt: performance.now(),
        draft: drafted,
        kind: 'render',
      });
      if (appState.renderLog.length > 200) appState.renderLog.splice(0, appState.renderLog.length - 200);
      if (import.meta.env.DEV) window.lastResult = result;
      appState.previewDraft = drafted;
      appState.metricsOptimized = false;
      appState.renderProgress = null;
      appState.metrics = formatMetrics(result.metrics);
      appState.penPlan = result.penPlan || null;
      appState.markerReport = Object.fromEntries((result.markers || []).map((m) => [m.id, m.status]));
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

/**
 * The plot-ready SVG. The optimiser runs here, in the worker that holds the last
 * render, rather than on every render: nothing on screen needs the optimised
 * path, and it was the slow part of every slider nudge. The panel's figures
 * then switch to the optimised plot.
 */
async function exportToSVG() {
  if (!lastResult) return null;
  const out = await requestExport(optimizeRequest(), styleOf(appState));
  appState.metrics = formatMetrics(out.metrics);
  appState.penPlan = out.penPlan || null;
  appState.vpypeRecipe = out.vpype;
  appState.metricsOptimized = true;
  return out.svg;
}

/** What `presentResult` needs besides the style, from the request behind a render. */
function planOf(request) {
  return { machine: request.machine, optimize: request.optimize, title: request.title };
}

/**
 * Pens or paper changed: put them on the last render without making another.
 * The geometry is unchanged, so this is a recolour, a reorder and a recount of
 * the pen plan, on the main thread.
 */
function restyle() {
  if (!lastResult || !lastRequest) return;
  const requestedAt = performance.now();
  lastResult = presentResult(lastResult, styleOf(appState), planOf(lastRequest));
  if (import.meta.env.DEV) window.lastResult = lastResult;
  if (!appState.metricsOptimized) appState.metrics = formatMetrics(lastResult.metrics);
  appState.penPlan = lastResult.penPlan || null;
  redrawPreview();
  appState.renderLog.push({ requestedAt, finishedAt: performance.now(), draft: false, kind: 'restyle' });
  if (appState.renderLog.length > 200) appState.renderLog.splice(0, appState.renderLog.length - 200);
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
    passOffset: Number(appState.passOffset) || 0,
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
  // With the settings docked, the map and the sheet live in what is left of the
  // window. Everything on screen is placed relative to this box.
  const left = appState.settingsDocked ? SETTINGS_PANEL_WIDTH : 0;
  return { left, top: 0, width: window.innerWidth - left, height: window.innerHeight };
}

function logError(e) {
  const description = e ? `${e.message} in ${e.filename}:${e.lineno}` : 'Unknown exception';
  console.error('[peak-map]', description);
}

function px(x) {
  return x + 'px';
}
