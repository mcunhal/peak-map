/**
 * The camera set-up shared by the map view, the worker and Frame mode, as pure
 * functions, so they cannot disagree about where the camera is.
 *
 * Lives in `src/frame/` (not `renderRequest.js`) because `renderRequest.js` is
 * the request's builder and takes a finished camera in; this is what makes the
 * camera. `main.js`'s `cameraSettings()` is a thin call to `cameraSettingsFor`
 * with the map's centre, bearing and frame width; `frameSetup` is the same call
 * with Frame mode's own.
 */
import { cameraForTarget, autoAltitude, MAX_PITCH } from '../dem/horizonRegion';
import { focalToFov, completeFlyCamera } from './flyCamera';
import { regionFromBbox } from '../dem/tileMath';
import { createPage } from '../core/page';
import { isNoData } from '../core/heightField';
import { HORIZON_DEFAULTS } from '../core/horizon';
import { cameraLiftMm, liftFromRange, planCameraView } from '../core/sheet';
import { pageSettings, buildRenderRequest } from '../renderRequest';
import { sheetAzimuth } from '../lighting';
import { sampleDims } from './frameJob';
import { frameGeometryKey } from './frameKey';

/**
 * Camera settings as sent to the worker.
 *
 * The camera is aimed at `center`, frames `frameWidth` metres across the sheet,
 * and stands `cameraAltitude` above it at the look-down angle; see
 * `cameraForTarget`. The worker gets it in its own terms, the point under the
 * camera and a lens.
 *
 * @param {{center: {lng, lat}, bearing: number, frameWidth: number}} view
 * @param {object} state - appState (or a copy of it with Frame's `lookDown`)
 */
export function cameraSettingsFor({ center, bearing, frameWidth }, state) {
  if (state.cameraMode === 'fly' && state.flyCamera) return flyCameraSettings(state.flyCamera, state);
  const lookDown = Number(state.lookDown);
  const cam = cameraForTarget({
    lng: center.lng,
    lat: center.lat,
    heading: bearing,
    lookDown,
    altitude: state.cameraAuto
      ? autoAltitude(frameWidth, lookDown)
      : Number(state.cameraAltitude),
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
    maxDistance: Math.max(Number(state.cameraMaxDistanceKm) * 1000, cam.targetAhead * 1.6 + frameWidth),
    exaggeration: Number(state.cameraExaggeration),
    distantDetail: Number(state.distantDetail),
    curvature: Math.min(1, Math.max(0, Number(state.cameraCurvature) / 100)),
    skyline: !!state.showSkyline,
    depthBands: Number(state.depthBands),
    fovClamped: cam.fovClamped,
    distance: cam.distance,
  };
}

/**
 * A fly camera as the worker takes it: placed in the world, above sea level.
 * The target, the aim and `frameWidth` are not set here; the worker reads the
 * ground at the foot and completes them (`completeFlyCamera`). The look-down
 * is held to `[0, MAX_PITCH]`.
 */
function flyCameraSettings(fly, state) {
  return {
    altitudeReference: 'sea',
    lng: Number(fly.lng),
    lat: Number(fly.lat),
    altitude: Number(fly.altitude),
    heading: Number(fly.heading),
    pitch: Math.min(MAX_PITCH, Math.max(0, Number(fly.lookDown))),
    fov: focalToFov(fly.focalMm),
    maxDistance: Number(state.cameraMaxDistanceKm) * 1000,
    exaggeration: Number(state.cameraExaggeration),
    distantDetail: Number(state.distantDetail),
    curvature: Math.min(1, Math.max(0, Number(state.cameraCurvature) / 100)),
    skyline: !!state.showSkyline,
    depthBands: Number(state.depthBands),
    // The aim plane a camera placed from the map keeps while it stays there.
    ...(Number.isFinite(fly.aimGround) && Array.isArray(fly.aimFrom)
      ? { aimGround: fly.aimGround, aimFrom: [fly.aimFrom[0], fly.aimFrom[1]] }
      : {}),
  };
}

/** Bilinear height of a near grid at a place, or null where it is off the grid or nodata. */
export function groundAt(near, lng, lat) {
  const { width, height, heights } = near;
  const p = regionFromBbox(near.bbox).sampleFromLngLat(width, height, lng, lat);
  if (!(p.x >= 0 && p.y >= 0 && p.x <= width - 1 && p.y <= height - 1)) return null;
  const x0 = Math.min(Math.floor(p.x), Math.max(0, width - 2));
  const y0 = Math.min(Math.floor(p.y), Math.max(0, height - 2));
  const x1 = Math.min(x0 + 1, width - 1);
  const y1 = Math.min(y0 + 1, height - 1);
  const fx = p.x - x0;
  const fy = p.y - y0;
  const corners = [
    [heights[y0 * width + x0], (1 - fx) * (1 - fy)],
    [heights[y0 * width + x1], fx * (1 - fy)],
    [heights[y1 * width + x0], (1 - fx) * fy],
    [heights[y1 * width + x1], fx * fy],
  ];
  let sum = 0;
  let weight = 0;
  for (const [h, w] of corners) {
    if (w <= 0) continue;
    if (isNoData(h)) return null;
    sum += h * w;
    weight += w;
  }
  return weight > 0 ? sum / weight : null;
}

/**
 * The ground at a place from a frame job's result: the near field where it has
 * the place, else the far ring (coarser, but it spans the camera's whole reach).
 * Null where neither does, or where the ground is nodata.
 */
export function groundAtFrame(result, lng, lat) {
  if (!result) return null;
  const near = result.near ? groundAt(result.near, lng, lat) : null;
  if (near !== null) return near;
  return result.far ? groundAt(result.far, lng, lat) : null;
}

/** Whether the state asks for the fly camera. */
export const isFlying = (state) => state.cameraMode === 'fly' && !!state.flyCamera;

/**
 * The ground the worker stands the camera on, worked out the worker's way, from
 * the near field: `groundUnderCamera` in `core/horizon.js` takes the median of
 * the middle tenth of the horizon field's row at the target. Taking the height at
 * the target alone put the eye a few metres off, and the whole Frame view sat
 * 6 to 8 px lower than the true render on a 1400 px screen. Null when the near
 * field has nothing there; the caller falls back.
 */
export function groundLikeWorker(state, camera, near, layers) {
  const { region, fieldWidth: W, fieldHeight: H } = planCameraView({
    page: pageSettings(state),
    camera,
    detail: Number(state.detail) || undefined,
    layers,
    sheetOptions: { heightScale: Number(state.heightScale) },
    drape: state.drape,
  });
  const ahead = Number.isFinite(camera.targetAhead) ? camera.targetAhead : 0;
  const footRow = region.rowOfDepth(H, ahead);
  const row = Number.isFinite(footRow) && footRow >= 0 && footRow <= H - 1 ? Math.round(footRow) : H - 1;
  const values = [];
  for (let x = Math.floor(W * 0.45); x <= Math.ceil(W * 0.55); ++x) {
    const { lng, lat } = region.sampleToLngLat(W, H, x, row);
    const v = groundAt(near, lng, lat);
    if (v !== null) values.push(v);
  }
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  return values[values.length >> 1];
}

/**
 * Everything the Frame view needs to draw one sheet, from the settings, the
 * frame state and the frame job's result.
 *
 * @param {object} state - appState
 * @param {{target: {lng, lat}, heading: number, lookDown: number, frameWidth: number}} frame
 * @param {{near: object, range: {min: number, max: number}}} nearField - a frame job result
 *
 * `ground` is `groundLikeWorker`'s: the worker's rule, read from the near field
 * rather than the worker's own (smoothed, sea-cut) horizon field, so it can still
 * differ by a little. Lift is `cameraLiftMm` and `liftFromRange`, the functions
 * `planCameraView` and `composeCameraView` call, over the near field's range.
 * That range comes from the frame field, not the worker's horizon field, so
 * `liftBase` and the lift per metre can differ slightly too.
 */
export function frameSetup(state, frame, nearField, { groundFoot: knownFoot } = {}) {
  const flying = isFlying(state);
  const view = { ...state, lookDown: flying ? state.flyCamera.lookDown : frame.lookDown };
  let camera = cameraSettingsFor({ center: frame.target, bearing: frame.heading, frameWidth: frame.frameWidth }, view);
  // A fly camera is placed above sea level: complete it with the ground at its
  // foot (the caller's, else the frame result's, near field then far ring), as
  // the worker does with its own, so the eye is `max(altitude, ground + 10)`.
  let fly = null;
  if (flying) {
    const groundFoot = Number.isFinite(knownFoot) ? knownFoot : groundAtFrame(nearField, camera.lng, camera.lat);
    fly = { ...completeFlyCamera(camera, groundFoot), groundFoot };
    camera = fly.camera;
  }
  const { drawable } = createPage(pageSettings(state));
  const { near, range } = nearField;

  const enabled = (state.layers || []).filter((layer) => layer.enabled !== false);
  const liftMm = cameraLiftMm(
    {
      layers: enabled,
      sheetOptions: { heightScale: Number(state.heightScale) },
      drape: state.drape,
    },
    camera.pitch,
  );
  const min = range ? range.min : 0;
  const max = range ? range.max : 0;
  const lift = liftFromRange(liftMm, {
    isEmpty: !(Number.isFinite(min) && Number.isFinite(max)),
    heightRange: max - min,
    minHeight: min,
  });

  const aim = flying ? { lng: camera.targetLng ?? camera.lng, lat: camera.targetLat ?? camera.lat } : frame.target;
  const ground = groundLikeWorker(state, camera, near, enabled)
    ?? groundAt(near, aim.lng, aim.lat)
    ?? (fly && Number.isFinite(fly.groundFoot) ? fly.groundFoot : null)
    ?? (Number.isFinite(min) ? min : 0);
  // Ground across the sheet at the target. A level fly camera has no target: take
  // the width at the far reach instead of dividing by nothing.
  const frameWidth = flying
    ? camera.frameWidth ?? 2 * Math.tan((camera.fov * Math.PI) / 360) * Math.max(camera.maxDistance || 1000, 1)
    : frame.frameWidth;
  return {
    eye: fly ? fly.geometry.eye : undefined,
    lifted: fly ? fly.geometry.lifted : false,
    height: fly ? fly.geometry.height : undefined,
    groundFoot: fly ? fly.groundFoot : undefined,
    camera,
    drawable,
    pxPerMm: HORIZON_DEFAULTS.pxPerMm,
    exaggeration: camera.exaggeration,
    curvature: camera.curvature,
    lift: lift ? lift.liftMmPerMetre : 0,
    liftBase: lift ? lift.liftBase : 0,
    ground,
    mmPerMetreAtTarget: drawable.width / frameWidth,
  };
}

/**
 * The largest rectangle of `aspect` (width over height) that fits a `width` by
 * `height` box, centred in it. The map view's sheet preview (`horizonSheet` in
 * `main.js`) and the Frame view's sheet are both placed with it.
 */
export function fitSheetRect(aspect, width, height) {
  let w = width;
  let h = w / aspect;
  if (h > height) {
    h = height;
    w = h * aspect;
  }
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
}

const EARTH_CIRCUMFERENCE = 40075016.686;

/** Ground metres per near-field sample (the tile pixel times the downsample factor) at a latitude. */
export function nearMetresPerSample(area, lat) {
  const pixel = (EARTH_CIRCUMFERENCE * Math.cos((lat * Math.PI) / 180)) / (256 * 2 ** area.near.zoom);
  return pixel * sampleDims(area.near).factor;
}

/**
 * What the `frame` job is asked, apart from the area, and the key that says
 * whether an answer already held is still right.
 *
 * The frame field is north-up, so the light must be a WORLD azimuth: the
 * sheet's azimuth plus the heading. The request is built with a fixed sun at
 * that bearing and map bearing 0, so `layersFor`/`sheetOptionsFor` put it in
 * every layer's options as they would on a north-up map.
 *
 * `geometryKey` is `frameGeometryKey`'s: layers, mask, technique and sheet
 * options, not pens, names, or the light for layers that do not read it.
 *
 * @returns {{camera, layers, sheetOptions, sourceId, lightAzimuth, geometryKey}}
 */
export function frameRequestParts(state, frame, { groundFoot } = {}) {
  const flying = isFlying(state);
  const lookDown = flying ? Number(state.flyCamera.lookDown) : frame.lookDown;
  const heading = flying ? Number(state.flyCamera.heading) : frame.heading;
  let camera = cameraSettingsFor({ center: frame.target, bearing: frame.heading, frameWidth: frame.frameWidth }, { ...state, lookDown });
  // With a fly camera the footprint (and so the area) needs the ground at the foot.
  if (flying) camera = completeFlyCamera(camera, groundFoot).camera;
  const lightAzimuth =
    (sheetAzimuth({
      followsView: state.sunFollowsView,
      bearing: Number(state.sunAzimuth),
      lookDown,
      mapBearing: heading,
    }) + heading + 360) % 360;
  const worldState = { ...state, lookDown, sunFollowsView: false, sunAzimuth: lightAzimuth };
  const request = buildRenderRequest(worldState, { camera, bearing: 0, horizon: true, corners: null, overplot: 0 });
  const geometryKey = frameGeometryKey(request);
  return {
    camera,
    layers: request.layers,
    sheetOptions: request.sheetOptions,
    sourceId: request.sourceId,
    lightAzimuth,
    geometryKey,
  };
}
