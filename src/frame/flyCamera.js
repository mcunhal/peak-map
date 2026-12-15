/**
 * The fly camera: a camera placed in the world rather than aimed at the map.
 *
 * With `altitudeReference: 'sea'` the camera's `lng`/`lat` are its foot, its
 * `altitude` is the eye in metres above sea level, and the rest (`heading`,
 * `pitch`, `fov`) are the lens and the way it points. It is never under the
 * ground: the eye is at least `CLEARANCE` above the ground at the foot.
 *
 * `flyGeometry` is pure and is the one place those rules live. The worker and
 * the Frame view both call it, so they agree.
 */
import { MAX_PITCH, MIN_FOV, MAX_FOV, METRES_PER_DEGREE_LAT, METRES_PER_DEGREE_LNG } from '../dem/horizonRegion';

const DEG = Math.PI / 180;

/** The sheet's width as a full-frame camera's: 36 mm across. */
const SENSOR_MM = 36;

/** The field of view, in degrees across the sheet, of a lens of `focalMm`, held to what the camera offers. */
export function focalToFov(focalMm) {
  const fov = (2 * Math.atan(SENSOR_MM / (2 * Number(focalMm)))) / DEG;
  return Math.min(MAX_FOV, Math.max(MIN_FOV, Number.isFinite(fov) ? fov : MAX_FOV));
}

/** The lens, in mm, for a field of view in degrees (clamped to the offered range first). */
export function fovToFocal(fov) {
  const clamped = Math.min(MAX_FOV, Math.max(MIN_FOV, Number(fov)));
  return SENSOR_MM / (2 * Math.tan((clamped * DEG) / 2));
}

/**
 * The fly camera that draws what a map camera drew.
 *
 * Same foot, heading, look-down and field of view; the eye is the one the
 * worker used for the map camera (`result.camera.eye`), now absolute. With the
 * same eye the picture is the same wherever the ground at the foot turns out to be.
 *
 * @param {{camera: {eye: number}}} result - a horizon result
 * @param {object} settings - the map camera's `cameraSettingsFor` output
 */
export function placeFromMap(result, settings) {
  const placed = {
    lng: settings.lng,
    lat: settings.lat,
    altitude: result.camera.eye,
    heading: settings.heading,
    lookDown: settings.pitch,
    focalMm: fovToFocal(settings.fov),
  };
  // The aimed camera aimed at level ground at `result.camera.ground`. Keeping
  // that plane (while the camera stays where it was placed: see `aimPlane`) gives
  // the flying camera the same aim, the same field and the same exaggeration
  // base, so placing it does not move the picture. Aiming at the ground under
  // the camera instead moved it by about 2 px.
  if (result.camera && Number.isFinite(result.camera.ground)) {
    placed.aimGround = result.camera.ground;
    placed.aimFrom = [settings.lng, settings.lat];
  }
  return placed;
}

/**
 * The height of the level ground the camera aims at: the plane it was placed
 * with (`aimGround`), while it is still where it was placed and that plane is
 * below the eye; otherwise the ground under it. Moving the camera by any means
 * changes its position and so drops the placed plane.
 */
function aimPlane(camera, groundFoot, eye) {
  const from = camera.aimFrom;
  const placed = Number.isFinite(camera.aimGround) && Array.isArray(from)
    && Math.abs(from[0] - camera.lng) < 1e-9 && Math.abs(from[1] - camera.lat) < 1e-9
    && camera.aimGround < eye - CLEARANCE;
  return placed ? camera.aimGround : groundFoot;
}

/** The least height of the eye above the ground at the camera's foot, in metres. */
export const CLEARANCE = 10;

/**
 * The highest the camera goes, metres above sea level: geostationary orbit,
 * high enough to frame the whole Earth. Up there the drawing is a flat world
 * map, not a ball: the curvature is the parabola every view uses.
 */
export const MAX_ALTITUDE = 36000000;

/**
 * @param {object} p
 * @param {object} p.camera     - `altitude` (eye, metres ASL), `lng`, `lat`,
 *   `heading`, `pitch`, `fov`, and `maxDistance` (optional cap on `targetAhead`)
 * @param {number|null} p.groundFoot - ground elevation at the foot, metres, or
 *   null/non-finite when it is unknown (no elevation data there)
 * @returns {{eye, lifted, height, targetAhead, target, frameWidth}}
 *   - `eye`: `max(altitude, groundFoot + CLEARANCE)`; with no known ground, `altitude`
 *   - `lifted`: the eye was raised to clear the ground
 *   - `height`: the eye above the foot's ground. With no known ground the ground
 *     is taken as sea level, so `height = altitude`
 *   - `targetAhead`: where the optical axis meets level ground at the foot's
 *     height, `height / tan(pitch)`, capped at `maxDistance`. Null when level
 *     (pitch 0: it never meets the ground) or when the ground is unknown
 *   - `target`: `{lng, lat}` of that point along the heading from the foot, or
 *     null; longitude is scaled by the cosine of the FOOT's latitude, as
 *     `horizonRegion` and `frameCamera` scale it
 *   - `frameWidth`: ground across the sheet at the target, metres, or null
 */
export function flyGeometry({ camera, groundFoot }) {
  const altitude = Number(camera.altitude);
  const known = Number.isFinite(groundFoot);
  const floor = known ? groundFoot + CLEARANCE : -Infinity;
  const eye = Math.max(altitude, floor);
  const lifted = known && altitude < floor;
  const height = known ? eye - groundFoot : eye;

  const pitch = Math.min(MAX_PITCH, Math.max(0, Number(camera.pitch) || 0));
  if (!known || !(pitch > 0)) {
    return { eye, lifted, height, targetAhead: null, target: null, frameWidth: null };
  }

  // Height over the plane aimed at, which is the ground under the camera unless
  // the camera was placed from the map and has not moved (`aimPlane`).
  const above = eye - aimPlane(camera, groundFoot, eye);
  let targetAhead = above / Math.tan(pitch * DEG);
  if (Number.isFinite(camera.maxDistance)) targetAhead = Math.min(targetAhead, camera.maxDistance);
  const h = (camera.heading || 0) * DEG;
  const metresPerLng = METRES_PER_DEGREE_LNG * Math.cos(camera.lat * DEG);
  const target = {
    lng: camera.lng + (Math.sin(h) * targetAhead) / metresPerLng,
    lat: camera.lat + (Math.cos(h) * targetAhead) / METRES_PER_DEGREE_LAT,
  };
  const frameWidth = 2 * Math.hypot(targetAhead, above) * Math.tan((camera.fov * DEG) / 2);
  return { eye, lifted, height, above, targetAhead, target, frameWidth };
}

/**
 * A 'sea' camera completed for the horizon pipeline: what the worker (and the
 * Frame view) hand to `planCameraView`.
 *
 * `altitude` becomes the eye's height above the foot's ground, which is what
 * the region measures from; `eye` is the absolute eye `rasteriseHorizon` uses.
 * The target and `frameWidth` are filled in (they are not the caller's to set),
 * and `maxDistance` never stops short of the target, as `cameraSettingsFor`
 * has it.
 *
 * @returns {{camera: object, geometry: object}}
 */
export function completeFlyCamera(camera, groundFoot) {
  const geometry = flyGeometry({ camera, groundFoot });
  const aimed = geometry.targetAhead !== null;
  const completed = {
    ...camera,
    // The region measures its pivot from the plane it aims at.
    altitude: geometry.above ?? geometry.height,
    eye: geometry.eye,
    targetAhead: aimed ? geometry.targetAhead : null,
    targetLng: aimed ? geometry.target.lng : undefined,
    targetLat: aimed ? geometry.target.lat : undefined,
    frameWidth: aimed ? geometry.frameWidth : undefined,
  };
  if (aimed && Number.isFinite(camera.maxDistance)) {
    completed.maxDistance = Math.max(camera.maxDistance, geometry.targetAhead * 1.6 + geometry.frameWidth);
  }
  return { camera: completed, geometry };
}
