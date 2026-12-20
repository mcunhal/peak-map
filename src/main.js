/**
 * Application startup, and the bridge between the map and the rendering core.
 *
 * The map's only job now is choosing a region. Everything from there — elevation,
 * line generation, page layout, optimization and SVG — happens in the worker,
 * against a bounding box rather than against the browser window.
 */
import { buildRenderRequest, pageSettings, optimizeRequest, placedMarkers } from './renderRequest';
import appState from './appState';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { buildRasterStyle } from './config';
import { requestRender, requestExport, requestGround, isCancellation, cancelPending } from './renderService';
import { drawPreview, formatMetrics } from './preview';
import { parseGpx } from './gpx/parse';
import { makeTrackFile } from './gpx/trackFiles';
import { createPage, pointOnSheet } from './core/page';
import { getAlgorithm } from './core/algorithms/index';
import { sheetFootprint, liftWeight, MAX_PITCH } from './dem/horizonRegion';
import { writeSvg } from './core/svgWriter';
import { normalizeLegacyHash, readHash, pitchFromHash, withoutLinkParams, mapParamOf } from './shareLink/hash';
import { QR_TARGET_VERSION, linkRoom } from './shareLink/qrCode';
import { BUILD_ID } from './buildId';
import { openLink, NOTICES, lookupStillCurrent, outlineFrom, linkFor } from './shareLink/index';
import { applyLinkSettings } from './shareLink/apply';
import request from './lib/request';
import { styleOf, presentResult } from './restyle';
import * as polygon from './mapPolygon';
import { cameraSettingsFor, fitSheetRect } from './frame/frameState';
import { completeFlyCamera, placeFromMap } from './frame/flyCamera';
import { followMapMove, centreAfterEdit, clearGround, tickEnd, groundOffset, movePoint } from './frame/flyMap';
import { applyFlyGesture } from './frame/flyGestures';
import { placeTarget } from './lib/placeTarget';
import { shouldTrueRender, needsFullRenderBeforeExport } from './renderPolicy';
import { mapFromFrame, frameFromMap, fitZoom, trueRenderKey, exportReady, exportAction } from './frame/frameSync';
import { restoreSettings, loadSaved, loadView, storeView, snapshotSettings } from './persist';

window.addEventListener('error', logError);

// Links from before the hash was named are bare MapLibre ones; name them so the
// map and the share parameters can live in one fragment.
{
  const fixed = normalizeLegacyHash(location.hash);
  if (fixed !== location.hash) history.replaceState(null, '', fixed);
}

// The last session's settings go in before the first render, and a share link's
// go over them, so what a link does not carry (calibration, pen profile, speeds)
// stays the opener's. Only here, in the browser: tests import appState alone and
// keep their defaults. A link that cannot be read leaves the saved map in place.
restoreSettings(appState, loadSaved());
const openedLink = openLink(location.hash);
if (openedLink && openedLink.settings) applyLinkSettings(appState, openedLink.settings);

// A link pasted into a tab that is already open changes only the hash, which the
// page does not re-read, so it would just move the map. Reload to open it. The
// map's own updates use replaceState, which does not fire this.
window.addEventListener('hashchange', () => {
  if (readHash(location.hash).s) location.reload();
});
appState.linkNotices = openedLink ? openedLink.notices : [];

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
appState.goToPlace = goToPlace;
appState.mapCentre = () => (map ? map.getCenter() : null);
appState.pickPoint = pickPoint;
appState.pickSheetPoint = pickSheetPoint;
appState.cancelPick = cancelPick;
appState.drawPolygon = drawPolygon;
appState.finishPolygon = finishPolygon;
appState.cancelPolygon = cancelPolygon;
appState.showMaskAreas = showMaskAreas;
appState.hideMaskAreas = hideMaskAreas;
appState.syncPitchToLookDown = syncPitchToLookDown;
appState.cameraPreview = cameraPreview;
appState.testSheetSvg = testSheetSvg;
appState.frameWidthMetres = () => (map ? frameWidthMetres() : null);
/** The map's framing as Frame mode's starting state, or null before the map exists. */
appState.frameFromMap = () => {
  if (!map) return null;
  return frameFromMap({
    center: map.getCenter(),
    bearing: map.getBearing(),
    lookDown: appState.lookDown,
    frameWidth: frameWidthMetres(),
  });
};
/** Calls `fn` whenever the map stops moving; returns the function that stops it. */
appState.onMapMoveEnd = (fn) => {
  if (!map) return () => {};
  map.on('moveend', fn);
  return () => map.off('moveend', fn);
};
appState.openFrame = openFrame;
appState.leaveFrame = leaveFrame;
appState.showTruePreview = showTruePreview;
appState.prepareExport = prepareExport;
appState.placeCameraFromMap = placeCameraFromMap;
appState.setFlyCamera = setFlyCamera;
appState.followFlyCamera = followFlyCamera;
appState.flyGround = () => (flyGround ? flyGround.value : null);

function init() {
  updateSizes();

  // A link's hash says where; without one, the place the map was left at.
  const saved = readHash(location.hash).map ? null : loadView();
  window.map = map = new maplibregl.Map({
    trackResize: false,
    container: 'map',
    minZoom: 0,
    style: buildRasterStyle(),
    center: saved ? saved.center : [-7.6, 40.33], // Serra da Estrela
    zoom: saved ? saved.zoom : 10.2,
    bearing: saved ? saved.bearing : 0,
    pitch: saved ? saved.pitch : 0,
    hash: 'map',
    // The map's tilt previews the camera's look-down angle, 90 - pitch, and a
    // steep look down is a shallow pitch; 85 is as far as the map will lean.
    maxPitch: 85,
  });

  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
  // Captured on the map's own element, before MapLibre's zoom sees the wheel.
  map.getContainer().addEventListener('wheel', climbFlyCameraOnWheel, { capture: true, passive: false });
  listenToEvents(true);

  map.on('moveend', saveView);
  map.on('load', () => {
    // The link has done its work; leave the address as a plain map position so
    // it is not mistaken for the current state once the settings are edited.
    // Only once its settings were applied: a link this build refused (a newer
    // one, an unreadable one) keeps its address so that reloading the page into
    // a newer build still opens it, as the notice says.
    if (openedLink && openedLink.settings) history.replaceState(null, '', withoutLinkParams(location.hash));
    if (openedLink && openedLink.boundsRef) loadLinkedBounds(openedLink.boundsRef);
    appState.angle = map.getBearing();
    ensureFootprintLayers();
    flyMapSeen = mapNow();
    updateFootprint();
    updateMarkerDots();
    ensureMaskAreaLayers();
    updateMaskAreas();
  });
  // Follows the map live, so the view can be aimed before drawing it.
  map.on('move', updateFootprint);
  // A fly camera follows the map: panned with it, turned with it.
  map.on('move', followMapToFlyCamera);
  // Tilting the map is tilting the camera: one view, one angle.
  map.on('pitchend', syncLookDownToPitch);
  // A link carries the tilt in its hash. Adopt it as the camera's angle rather
  // than levelling the map to the default one, or a shared tilted view opens flat.
  //
  // Read from the link itself, not from the map: whether the map has applied the
  // hash's pitch by the time it fires 'load' is a race, and losing it put the
  // look-down back to 90 with the map tilted to 76. The pitch is the fifth field of
  // the named `map=` parameter, which the legacy rewrite above has already put there.
  const linkPitch = pitchFromHash(location.hash);
  map.once('load', () => {
    if (linkPitch > 0.05) {
      const lookDown = Math.round((90 - Math.min(85, linkPitch)) * 2) / 2;
      appState.lookDown = lookDown;
      // The map may not have the tilt yet; put it there.
      syncPitchToLookDown();
    } else {
      syncPitchToLookDown();
    }
    // Restored with the sheet drawn: draw it again, once the map has settled.
    if (appState.shouldDraw) map.once('idle', updateMap);
  });

  // Upstream disabled this. Rotation now changes what is drawn, so a phone needs
  // a way to reach it: two fingers to turn, two fingers dragged up or down to
  // tilt.
  map.touchZoomRotate.enableRotation();
  if (map.touchPitch && map.touchPitch.enable) map.touchPitch.enable();
}

function saveView() {
  const c = map.getCenter();
  storeView({ center: [c.lng, c.lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() });
}

function listenToEvents(newIsListening) {
  if (newIsListening) {
    if (!isListening) {
      map.on('moveend', updateMapWhenIdle);
      map.on('movestart', markStaleUnlessFlying);
    }
    isListening = true;
  } else {
    map.off('moveend', updateMapWhenIdle);
    map.off('movestart', markStaleUnlessFlying);
    isListening = false;
  }
}

function updateMapWhenIdle() {
  // A fly camera does not read the map's zoom, so a map move only matters when
  // it moved the camera (`followMapToFlyCamera`), and that is the camera's
  // watcher's render, not this one.
  if (flying()) return;
  map.once('idle', updateMap);
}

/** Moving the map dims the preview, unless the camera is flying: then only a move that moves the camera does. */
function markStaleUnlessFlying() {
  if (!flying()) markStale();
}

function markStale() {
  appState.exportStale = true;
  const canvas = getPreviewCanvas();
  if (canvas) canvas.style.opacity = 0.25;
}

function redraw() {
  updateMap();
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
  // A fly camera is always the camera's: it has no map view to be the plan of.
  if (flying()) return true;
  return Number(appState.lookDown) < MAX_PITCH + 0.25;
}

/** Whether the camera is the fly camera: placed in the world, not aimed at the map centre. */
function flying() {
  return appState.cameraMode === 'fly' && !!appState.flyCamera;
}

/** The look-down the sheet is drawn at: the fly camera's, or the map's. */
function currentLookDown() {
  return flying() ? Number(appState.flyCamera.lookDown) : Number(appState.lookDown);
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
  // A fly camera does not read the map: no centre, no zoom.
  if (flying()) return cameraSettingsFor({}, appState);
  return cameraSettingsFor(
    { center: map.getCenter(), bearing: map.getBearing(), frameWidth: frameWidthMetres() },
    appState
  );
}

// The ground under the fly camera's foot, as the worker will read it, for what
// the main thread draws before a render lands (the footprint, the panel's
// readout). `{lng, lat, value}`; null until the first answer.
let flyGround = null;
let flyGroundAsked = null;

/** The ground at a fly camera's foot if it is known, else null, and asks for it. */
function flyGroundAt(cam) {
  if (flyGround && flyGround.lng === cam.lng && flyGround.lat === cam.lat) return flyGround.value;
  const key = `${cam.lng},${cam.lat}`;
  if (flyGroundAsked !== key) {
    flyGroundAsked = key;
    requestGround([{ lng: cam.lng, lat: cam.lat }], appState.demSource)
      .then(([value]) => {
        flyGround = { lng: cam.lng, lat: cam.lat, value: Number.isFinite(value) ? value : null };
        updateFootprint();
        // Keep the lifted altitude, so going back does not drop the eye again.
        const now = appState.flyCamera;
        if (flyGround.value !== null && now && now.lng === cam.lng && now.lat === cam.lat) {
          liftFlyCamera(flyGround.value, true);
        }
      })
      .catch((error) => {
        // Asked again by the next `updateFootprint`, whatever the reason it did not land.
        flyGroundAsked = null;
      });
  }
  return null;
}

/**
 * `cameraSettings()` as the main thread draws it: a fly camera completed the
 * way the worker completes it (`completeFlyCamera`), from the ground at its
 * foot once that is known. Until then the ground is taken as sea level, and
 * there is no aim point. The request itself never carries these.
 */
function displayCamera() {
  const cam = cameraSettings();
  if (cam.altitudeReference !== 'sea') return cam;
  return completeFlyCamera(cam, flyGroundAt(cam)).camera;
}

/** What the panel says about the camera it would draw with, live. */
function cameraPreview() {
  if (!map || !isHorizon()) return null;
  try {
    // In Frame mode the Frame's own state is the camera, live.
    const f = appState.viewMode === 'frame' ? appState.frame : null;
    const cam = f
      ? cameraSettingsFor({ center: f.target, bearing: f.heading, frameWidth: f.frameWidth }, appState)
      : displayCamera();
    const fly = cam.altitudeReference === 'sea';
    return {
      fly,
      fov: cam.fov,
      fovClamped: !!cam.fovClamped,
      altitude: cam.altitude,
      // A fly camera aims at no point, and has no frame width, until the
      // worker has the ground (or ever, looking level).
      distanceKm: Number.isFinite(cam.distance) ? cam.distance / 1000
        : Number.isFinite(cam.targetAhead) ? Math.hypot(cam.targetAhead, cam.altitude) / 1000 : 0,
      frameKm: Number.isFinite(cam.frameWidth) ? cam.frameWidth / 1000 : 0,
      // The ground under a fly camera's foot, when it is known.
      ground: fly ? flyGroundAt(appState.flyCamera) : null,
      lift: liftWeight(fly ? Number(appState.flyCamera.lookDown) : Number(appState.lookDown)),
    };
  } catch {
    return null;
  }
}

let syncingPitch = false;

/** Lean the map to preview the look-down angle. */
function syncPitchToLookDown() {
  // The hidden map is not eased on every gesture step; leaving Frame mode puts it right.
  if (!map || appState.viewMode === 'frame') return;
  // A fly camera has its own look-down; the map stays plan view, and cannot be tilted.
  if (flying()) {
    map.setMaxPitch(0);
    return;
  }
  if (map.getMaxPitch() < 85) map.setMaxPitch(85);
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
  // The fly camera's look-down is its own: the map's tilt is not it.
  if (!map || syncingPitch || flying()) return;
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
    const cam = displayCamera();
    const { drawable } = createPage(pageSettings(appState));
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
  // The fly camera: a dot at its foot and a short tick the way it faces.
  map.addSource('fly-camera', { type: 'geojson', data: EMPTY_COLLECTION });
  map.addLayer({
    id: 'fly-camera-heading',
    type: 'line',
    source: 'fly-camera',
    filter: ['==', ['get', 'kind'], 'heading'],
    layout: { 'line-cap': 'round' },
    paint: { 'line-color': FOOTPRINT_COLOR, 'line-width': 4 },
  });
  map.addLayer({
    id: 'fly-camera-foot',
    type: 'circle',
    source: 'fly-camera',
    filter: ['==', ['get', 'kind'], 'foot'],
    paint: {
      'circle-radius': 7, 'circle-color': FOOTPRINT_COLOR,
      'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2,
    },
  });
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

const TICK_PIXELS = 26;

/** The fly camera's marker: a point at its foot and a tick along its heading. Empty when not flying. */
function flyMarkerGeometry() {
  if (!map || !flying()) return EMPTY_COLLECTION;
  const cam = appState.flyCamera;
  const lng = Number(cam.lng);
  const lat = Number(cam.lat);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return EMPTY_COLLECTION;
  const foot = map.project([lng, lat]);
  const end = map.unproject(tickEnd(foot, Number(cam.heading) || 0, map.getBearing(), TICK_PIXELS));
  return {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { kind: 'foot' }, geometry: { type: 'Point', coordinates: [lng, lat] } },
      { type: 'Feature', properties: { kind: 'heading' }, geometry: { type: 'LineString', coordinates: [[lng, lat], [end.lng, end.lat]] } },
    ],
  };
}

// The map as the last handled move left it, and the camera objects the map
// itself wrote (so its watcher is not mistaken for a panel edit).
let flyMapSeen = null;
let flyOwnCamera = null;
let flyPrevCamera = null;
let syncingFly = false;

function mapNow() {
  const c = map.getCenter();
  return { lng: c.lng, lat: c.lat, zoom: map.getZoom(), bearing: map.getBearing() };
}

/**
 * The map moved: a fly camera follows (`followMapMove`): panned by the same
 * ground offset, turned to the map's bearing; a zoom changes only the map.
 * The camera's watcher renders; nothing here does.
 */
function followMapToFlyCamera() {
  const now = mapNow();
  const before = flyMapSeen || now;
  flyMapSeen = now;
  if (syncingFly || !flying() || appState.viewMode === 'frame') return;
  const next = followMapMove(appState.flyCamera, before, now);
  if (next === appState.flyCamera) return;
  flyOwnCamera = next;
  appState.flyRaised = false;
  appState.flyCamera = next;
  markStale();
  // New ground under the foot: the worker lifts the eye over it, and so does the camera we keep.
  flyGroundAt(next);
}

/**
 * A search result was picked: the map goes there (`placeTarget`), and a fly
 * camera comes along, standing where it stood from the map's centre, in metres
 * east and north. Not `panCamera`: over a jump of a continent, one latitude's
 * metres per degree puts the camera tens of km off. The camera's watcher renders.
 */
function goToPlace(place) {
  const target = placeTarget(place);
  if (!map || !target) return;
  const before = mapNow();
  withSyncingFly(() => {
    if (target.bounds) map.fitBounds(target.bounds, { padding: 40, maxZoom: 14, bearing: map.getBearing(), animate: false });
    else map.jumpTo({ center: target.center, zoom: target.zoom });
  });
  if (!flying() || appState.viewMode === 'frame') return;
  const cam = appState.flyCamera;
  const next = { ...cam, ...movePoint(mapNow(), groundOffset(before, cam)) };
  flyOwnCamera = next;
  appState.flyRaised = false;
  appState.flyCamera = next;
  markStale();
  flyGroundAt(next);
}

/** Runs `fn` with the map's move handlers told these moves are ours. */
function withSyncingFly(fn) {
  const was = syncingFly;
  syncingFly = true;
  try {
    return fn();
  } finally {
    syncingFly = was;
    if (map) flyMapSeen = mapNow();
  }
}

/**
 * The fly camera changed from outside the map (the panel): the map follows, by
 * the camera's own ground offset, and turns to its heading. Called from the
 * `flyCamera` watcher. The map's own writes, and Frame's, are left alone.
 */
function followFlyCamera() {
  const cam = appState.flyCamera;
  const prev = flyPrevCamera;
  flyPrevCamera = cam;
  if (!map || !flying() || appState.viewMode === 'frame' || cam === flyOwnCamera || !prev) return;
  const options = {};
  const centre = centreAfterEdit(map.getCenter(), prev, cam);
  const c = map.getCenter();
  if (centre.lng !== c.lng || centre.lat !== c.lat) options.center = [centre.lng, centre.lat];
  if (Number.isFinite(Number(cam.heading)) && Number(cam.heading) !== map.getBearing()) options.bearing = Number(cam.heading);
  if (Object.keys(options).length) withSyncingFly(() => map.jumpTo(options));
}

/**
 * Edit the fly camera from the panel: `patch` is merged into a NEW camera. The
 * eye is held at least 10 m above the ground under the foot: at once when that
 * ground is known, else as soon as it arrives. `flyRaised` says it was raised.
 */
function setFlyCamera(patch) {
  if (!appState.flyCamera) return;
  appState.flyRaised = false;
  const cam = { ...appState.flyCamera, ...patch };
  appState.flyCamera = cam;
  liftFlyCamera(flyGroundAt(cam), true);
}

/**
 * Shift-scroll over the map climbs or lowers a fly camera, as it does in Frame
 * (`climb` in flyGestures.js): wheel up climbs. Without shift, or with no fly
 * camera, the wheel is the map's zoom.
 */
function climbFlyCameraOnWheel(event) {
  if (!event.shiftKey || !flying() || appState.viewMode === 'frame') return;
  event.preventDefault();
  event.stopPropagation();
  const unit = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 400 : 1;
  // Shift often turns the wheel sideways (deltaX); either is the amount.
  const deltaY = (event.deltaY || event.deltaX) * unit;
  if (!deltaY) return;
  const groundAt = (lng, lat) => flyGroundAt({ lng, lat });
  const { camera } = applyFlyGesture(appState.flyCamera, { type: 'climb', deltaY }, { groundAt });
  if (camera.altitude !== appState.flyCamera.altitude) setFlyCamera({ altitude: camera.altitude });
}

/** Raises the camera over `ground` (metres) if it is below it; marks it raised. */
function liftFlyCamera(ground, note) {
  if (!flying() || appState.viewMode === 'frame') return;
  const cam = appState.flyCamera;
  const lifted = clearGround(cam, ground);
  if (lifted === cam) return;
  if (cam === flyOwnCamera) flyOwnCamera = lifted;
  appState.flyCamera = lifted;
  if (note) appState.flyRaised = true;
}

function updateFootprint() {
  appState.cameraInfo = cameraPreview();
  if (!map || !map.getSource('sheet-footprint')) return;
  if (map.getSource('fly-camera')) map.getSource('fly-camera').setData(flyMarkerGeometry());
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
  const { drawable } = createPage(pageSettings(appState));
  const view = getCanvasDimensions();
  return {
    screenRect: fitSheetRect(drawable.width / drawable.height, view.width, view.height),
    corners: null,
    overplot: 0,
    pitch: 0,
    clamped: false,
  };
}

function overplotFraction() {
  const lifts =
    appState.drape ||
    appState.layers.some((layer) => {
      if (!layer.enabled) return false;
      try {
        return !getAlgorithm(layer.technique).planar;
      } catch {
        return false;
      }
    });
  if (!lifts) return 0;

  const { drawable } = createPage(pageSettings(appState));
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
  const { drawable } = createPage(pageSettings(appState));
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
 * polylines) in favour of counts.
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
  }

  const result = lastResult
    ? {
        zoom: lastResult.zoom,
        tiles: lastResult.tileCount,
        missingTiles: lastResult.missingTiles,
        fieldSize: lastResult.fieldSize,
        elevation: lastResult.elevation,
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
    features: placedMarkers(appState).map((m) => ({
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
  cancelPolygon();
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

// --- mask areas ---------------------------------------------------------------

const AREA_COLOR = '#1f78d1';
// The layer whose areas are on show (its editor is open) and their rings.
let shownAreas = { layerId: null, polygons: [] };
// The polygon being drawn: a `mapPolygon` session, and what to do with its ring.
let drawing = null;
let drawDone = null;
let drawRestore = null;

/** Where the map shows a place, in screen pixels: what "near" is judged in. */
const projectToScreen = (lngLat) => {
  const p = map.project(lngLat);
  return [p.x, p.y];
};

function ensureMaskAreaLayers() {
  if (!map || map.getSource('mask-areas')) return;
  map.addSource('mask-areas', { type: 'geojson', data: EMPTY_COLLECTION });
  const kind = (value) => ['==', ['get', 'kind'], value];
  map.addLayer({
    id: 'mask-areas-fill', type: 'fill', source: 'mask-areas', filter: kind('area'),
    paint: { 'fill-color': AREA_COLOR, 'fill-opacity': 0.18 },
  });
  map.addLayer({
    id: 'mask-areas-outline', type: 'line', source: 'mask-areas', filter: kind('area'),
    paint: { 'line-color': AREA_COLOR, 'line-width': 2 },
  });
  map.addLayer({
    id: 'mask-areas-draft', type: 'line', source: 'mask-areas', filter: kind('draft'),
    layout: { 'line-join': 'round' },
    paint: { 'line-color': AREA_COLOR, 'line-width': 2, 'line-dasharray': [2, 2] },
  });
  map.addLayer({
    id: 'mask-areas-vertices', type: 'circle', source: 'mask-areas', filter: kind('vertex'),
    paint: {
      // The first corner is bigger: clicking it closes the area.
      'circle-radius': ['case', ['get', 'first'], 7, 4],
      'circle-color': '#ffffff', 'circle-stroke-color': AREA_COLOR, 'circle-stroke-width': 2,
    },
  });
}

/** Repaint the areas on show and the one being drawn; empty when there are neither. */
function updateMaskAreas() {
  if (!map || !map.getSource('mask-areas')) return;
  const draft = drawing && drawing.status === 'drawing' ? drawing : null;
  map.getSource('mask-areas').setData(
    shownAreas.polygons.length || draft ? polygon.polygonsGeoJSON(shownAreas.polygons, draft) : EMPTY_COLLECTION
  );
}

/** Show a layer's mask areas on the map while its editor is open. */
function showMaskAreas(layerId, polygons) {
  shownAreas = { layerId, polygons: polygons || [] };
  updateMaskAreas();
}

/** Stop showing `layerId`'s areas; a no-op if another layer's are on show by now. */
function hideMaskAreas(layerId) {
  if (shownAreas.layerId !== layerId) return;
  shownAreas = { layerId: null, polygons: [] };
  updateMaskAreas();
}

/**
 * Draw a polygon on the map, one click per corner. Double-click, or a click on
 * the first corner, closes it; Escape cancels. `done(ring)` gets the ring of
 * `[lng, lat]` once closed. Like `pickPoint` the drawn sheet is lifted out of
 * the way (a click lands on the map beneath it, which a tilted view does not
 * draw at that spot) and the cursor is a crosshair. A double-click would zoom
 * the map between corners, so that is off meanwhile.
 */
function drawPolygon(done) {
  cancelPick();
  cancelPolygon();
  if (!map) return;
  const canvas = getPreviewCanvas();
  if (canvas) canvas.style.visibility = 'hidden';
  map.getCanvas().style.cursor = 'crosshair';
  const zoomsOnDoubleClick = map.doubleClickZoom.isEnabled();
  map.doubleClickZoom.disable();
  drawing = polygon.startPolygon();
  drawDone = done;

  const onClick = (event) => {
    const at = [event.lngLat.lng, event.lngLat.lat];
    if (polygon.nearFirst(drawing, at, projectToScreen)) {
      // On the first corner the click closes the area, once there are enough
      // corners; before that it is ignored rather than stacking a corner on it.
      drawing = polygon.closeIfNearFirst(drawing, at, projectToScreen);
    } else {
      // A double-click's second click lands on the first's corner: dropped.
      drawing = polygon.addVertex(drawing, at, projectToScreen, 3);
    }
    settlePolygon();
  };
  const onDoubleClick = (event) => {
    event.preventDefault();
    settlePolygon(polygon.finish(drawing));
  };
  const onKey = (event) => {
    if (event.key === 'Escape') settlePolygon(polygon.cancel(drawing));
  };
  map.on('click', onClick);
  map.on('dblclick', onDoubleClick);
  window.addEventListener('keydown', onKey);
  drawRestore = () => {
    map.off('click', onClick);
    map.off('dblclick', onDoubleClick);
    window.removeEventListener('keydown', onKey);
    if (zoomsOnDoubleClick) map.doubleClickZoom.enable();
  };
  updateMaskAreas();
}

/** After a step: carry on drawing, or end the session and hand the ring over. */
function settlePolygon(next) {
  if (next) drawing = next;
  if (!drawing) return;
  if (drawing.status === 'drawing') {
    updateMaskAreas();
    return;
  }
  const ring = polygon.ringOf(drawing);
  const done = drawDone;
  cancelPolygon();
  if (ring && done) done(ring);
}

/** Close the polygon as drawn so far (the Done button): cancelled if it has fewer than three corners. */
function finishPolygon() {
  if (drawing) settlePolygon(polygon.finish(drawing));
}

/** Stop drawing and put everything back: the sheet, the cursor, double-click zoom. */
function cancelPolygon() {
  if (drawRestore) drawRestore();
  drawRestore = null;
  drawing = null;
  drawDone = null;
  if (map) map.getCanvas().style.cursor = '';
  const canvas = getPreviewCanvas();
  if (canvas) canvas.style.visibility = '';
  appState.drawingMaskFor = null;
  updateMaskAreas();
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

/** The render request for the map as it is now. `sheet` is `horizonSheet()` or `currentSheet()`. */
function buildCurrentRequest(sheet, { draft = false } = {}) {
  // A fly camera's heading and look-down, not the map's, orient the light and
  // the compass.
  const fly = flying();
  const request = buildRenderRequest(
    fly ? { ...appState, lookDown: currentLookDown() } : appState,
    {
      camera: cameraSettings(),
      bearing: fly ? Number(appState.flyCamera.heading) : map.getBearing(),
      horizon: isHorizon(),
      corners: sheet.corners,
      overplot: sheet.overplot,
      link: appState.showQr ? currentLink() : null,
    },
    { draft }
  );
  noteQr(request.qr);
  return request;
}

/** The share link of the map as it is now, from the map's own view rather than the lagging address bar. */
function currentLink() {
  const center = map.getCenter();
  return linkFor({
    origin: location.origin,
    mapParam: mapParamOf({ zoom: map.getZoom(), lat: center.lat, lng: center.lng, bearing: map.getBearing(), pitch: map.getPitch() }),
    settings: snapshotSettings(appState).settings,
    buildId: BUILD_ID,
  });
}

/** What the panel shows about the code: its version, module size and, when crowded, what fills it. */
function noteQr(qr) {
  if (!qr) {
    if (appState.qrInfo !== null) appState.qrInfo = null;
    return;
  }
  const modules = qr.matrix ? qr.matrix.size : 17 + 4 * qr.version;
  const info = {
    version: qr.version,
    modules,
    module: Number(appState.qrSize) / (modules + 8),
    tooBig: !qr.show,
    room: qr.version > QR_TARGET_VERSION ? linkRoom(snapshotSettings(appState).settings) : [],
  };
  if (JSON.stringify(info) !== JSON.stringify(appState.qrInfo)) appState.qrInfo = info;
}

/** The key of the true render the map would make now (not Frame's framing), or null if there is no map. */
function currentTrueKey() {
  if (!map) return null;
  try {
    return trueRenderKey(buildCurrentRequest(isHorizon() ? horizonSheet() : currentSheet()));
  } catch {
    return null;
  }
}

// The key of the last full-detail render that landed: what an export would write.
let lastTrueKey = null;
appState.lastTrueKey = () => lastTrueKey;
appState.currentTrueKey = currentTrueKey;

/**
 * Turn the map's framing into a fly camera, leaving the picture as it is.
 *
 * The fly camera stands where the map camera stood, at the eye height the
 * worker used for it (`result.camera.eye`), so the first needs a TRUE render of
 * the current framing: the last one if it is that, else one is made first
 * (`prepareExport`'s logic). Straight down the map pipeline draws the sheet and
 * reports no eye, so a horizon render of the framing is asked for outright; it
 * is not kept as the last render, and the fly camera's own render follows.
 *
 * @returns {Promise<object|null>} the fly camera, or null if it could not be placed
 */
async function placeCameraFromMap() {
  if (!map || !appState.shouldDraw || flying()) return null;
  let result = null;
  if (isHorizon()) {
    const action = exportAction({ viewMode: appState.viewMode, lastTrueKey, currentKey: currentTrueKey() });
    if (action === 'leave-frame') {
      await leaveFrame();
    } else if (action === 'render' || appState.previewDraft || (appState.renderPending && appState.renderPending())) {
      if (appState.cancelPendingRender) appState.cancelPendingRender();
      await updateMap();
    }
    if (exportReady(lastTrueKey, currentTrueKey()) && !appState.previewDraft && lastResult && lastResult.camera) {
      result = lastResult;
    }
  } else if (appState.viewMode === 'frame') {
    await leaveFrame();
  }
  if (!result) {
    const sheet = horizonSheet();
    const request = buildRenderRequest(appState, {
      camera: cameraSettings(),
      bearing: map.getBearing(),
      horizon: true,
      corners: sheet.corners,
      overplot: sheet.overplot,
    });
    try {
      result = await requestRender(request, () => {});
    } catch (error) {
      if (isCancellation(error)) return null;
      throw error;
    }
  }
  if (!result || !result.camera) return null;
  // The map camera, now that the render is done: what it drew with.
  const fly = placeFromMap(result, cameraSettings());
  // Placed, not edited: the map stays where it is and the old camera is no reference.
  flyOwnCamera = fly;
  flyPrevCamera = null;
  appState.flyRaised = false;
  appState.flyCamera = fly;
  appState.cameraMode = 'fly';
  flyGroundAt(fly);
  return fly;
}

/** Open Frame mode: it takes its framing from the map and runs the frame job only. */
function openFrame() {
  if (!map || !appState.shouldDraw || appState.viewMode === 'frame') return;
  appState.exportStale = true;
  appState.viewMode = 'frame';
}

/**
 * Leave Frame mode: write what was framed into the map, then make one true
 * render. Resolves when that render has landed.
 *
 * Order matters. `viewMode` goes to 'map' first (so `syncPitchToLookDown` and
 * the render gate work again). The map's own move handlers are off for the
 * jumps: each `moveend` would otherwise queue an `idle` render, and the pitch
 * jump would read the pitch back into `lookDown`, rounded to 0.5 degrees, which
 * is not what was framed. The debounce timer the framing's `lookDown` writes
 * armed is cleared after the watchers have run. Then exactly one `updateMap()`.
 */
async function leaveFrame() {
  if (appState.viewMode !== 'frame') return null;
  if (map && flying()) return leaveFrameFlying();
  const frame = appState.frame ? { ...appState.frame } : null;
  if (!map || !frame) {
    appState.viewMode = 'map';
    return null;
  }
  appState.lookDown = frame.lookDown;
  appState.viewMode = 'map';

  const wasListening = isListening;
  listenToEvents(false);
  syncingPitch = true;
  try {
    map.jumpTo(mapFromFrame(frame));
    const fit = fitZoom(
      (zoom) => {
        map.jumpTo({ zoom });
        return frameWidthMetres();
      },
      map.getZoom(),
      frame.frameWidth
    );
    appState.frameFit = { width: fit.width, wanted: frame.frameWidth, iterations: fit.iterations };
  } finally {
    syncingPitch = false;
    listenToEvents(wasListening);
  }
  // Let the watchers the framing and the switch triggered run, then drop the
  // debounced render they armed: the one below is the render.
  await new Promise((resolve) => setTimeout(resolve, 0));
  if (appState.cancelPendingRender) appState.cancelPendingRender();
  return updateMap();
}

/**
 * Leave Frame with a fly camera: the camera is the framing, so the map is put
 * where it points. Centred on the point its axis meets the ground, or on the
 * camera's foot when the axis meets none (looking level, or no ground there);
 * turned to its heading, plan view, and the zoom is left as it was (a fly
 * camera has no frame width for the zoom to fit). One true render.
 */
async function leaveFrameFlying() {
  const cam = appState.flyCamera;
  // The ground under the foot, so the aim point is the worker's.
  let ground = null;
  try {
    [ground] = await requestGround([{ lng: cam.lng, lat: cam.lat }], appState.demSource);
  } catch (error) {
    if (!isCancellation(error)) throw error;
  }
  const geometry = completeFlyCamera(cameraSettings(), Number.isFinite(ground) ? ground : null).camera;
  const aimed = Number.isFinite(geometry.targetLng) && Number.isFinite(geometry.targetLat);
  const centre = aimed ? [geometry.targetLng, geometry.targetLat] : [Number(cam.lng), Number(cam.lat)];
  appState.viewMode = 'map';

  const wasListening = isListening;
  listenToEvents(false);
  syncingPitch = true;
  try {
    map.setMaxPitch(0);
    withSyncingFly(() => map.jumpTo({ center: centre, bearing: Number(cam.heading) || 0, pitch: 0 }));
  } finally {
    syncingPitch = false;
    listenToEvents(wasListening);
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  if (appState.cancelPendingRender) appState.cancelPendingRender();
  return updateMap();
}

/** "True preview": leave Frame if open, else render only if what is drawn is not what is framed. */
async function showTruePreview() {
  if (appState.viewMode === 'frame') return leaveFrame();
  if (!map || !appState.shouldDraw) return null;
  if (appState.cancelPendingRender) appState.cancelPendingRender();
  if (!exportReady(lastTrueKey, currentTrueKey()) || appState.previewDraft) return updateMap();
  return null;
}

/**
 * Make what an export would write the true render of what is on screen: leave
 * Frame, or render, unless the last full render already is that.
 */
async function prepareExport() {
  const action = exportAction({ viewMode: appState.viewMode, lastTrueKey, currentKey: currentTrueKey() });
  if (action === 'leave-frame') return leaveFrame();
  const pending = needsFullRenderBeforeExport({
    timerPending: appState.renderPending ? appState.renderPending() : false,
    previewDraft: appState.previewDraft,
  });
  if (action === 'render' || pending) {
    if (appState.cancelPendingRender) appState.cancelPendingRender();
    return updateMap();
  }
  return null;
}

function updateMap(options) {
  // Also a map event handler, which passes an event: only an explicit flag counts.
  const draft = !!(options && options.draft === true);
  if (!map) return;
  // Frame mode is framing by hand: no true render until it is left.
  if (!shouldTrueRender(appState)) return;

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

  const request = buildCurrentRequest(sheet, { draft });
  lastRequest = request;
  const drafted = draft && lastRequest.detail !== Number(appState.detail);
  const requestedAt = performance.now();
  return requestRender(request, (progress) => {
    appState.renderProgress = progress;
  })
    .then((landed) => {
      if (!landed) return;
      // Built with the pens the request carried; the user may have changed them
      // since, and expects the current ones.
      const result = presentResult(landed, styleOf(appState), planOf(request));
      lastResult = result;
      if (!drafted) lastTrueKey = trueRenderKey(request);
      appState.exportStale = !exportReady(lastTrueKey, currentTrueKey());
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
  const out = await requestExport(optimizeRequest(appState), styleOf(appState));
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

/**
 * The outline a link names, fetched by its OSM reference. It is put in without
 * `setBounds`, which would fit the map to it and so move the view the link
 * carries; the map's name is the link's own and stays.
 */
function loadLinkedBounds(ref) {
  const started = { bounds: appState.bounds, selectedBoundShortName: appState.selectedBoundShortName };
  const current = () => lookupStillCurrent(started, appState);
  request(`https://nominatim.openstreetmap.org/lookup?osm_ids=${encodeURIComponent(ref)}&format=json&polygon_geojson=1`, {
    cache: true,
    responseType: 'json',
  }).then((data) => {
    // The (onOk, onFail) form: a throw in updateMap must not be reported as a missing outline.
    const found = outlineFrom(data);
    if (!current()) return;
    if (!found) {
      appState.linkNotices = [...appState.linkNotices, NOTICES.boundary];
      return;
    }
    appState.bounds = found;
    appState.selectedBoundShortName = found.display_name;
    updateMap();
  }, () => {
    if (current()) appState.linkNotices = [...appState.linkNotices, NOTICES.boundary];
  });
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
