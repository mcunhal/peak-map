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
import { MAX_PITCH, METRES_PER_DEGREE_LAT, METRES_PER_DEGREE_LNG } from '../dem/horizonRegion';

const DEG = Math.PI / 180;

/** The least height of the eye above the ground at the camera's foot, in metres. */
export const CLEARANCE = 10;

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

  let targetAhead = height / Math.tan(pitch * DEG);
  if (Number.isFinite(camera.maxDistance)) targetAhead = Math.min(targetAhead, camera.maxDistance);
  const h = (camera.heading || 0) * DEG;
  const metresPerLng = METRES_PER_DEGREE_LNG * Math.cos(camera.lat * DEG);
  const target = {
    lng: camera.lng + (Math.sin(h) * targetAhead) / metresPerLng,
    lat: camera.lat + (Math.cos(h) * targetAhead) / METRES_PER_DEGREE_LAT,
  };
  const frameWidth = 2 * Math.hypot(targetAhead, height) * Math.tan((camera.fov * DEG) / 2);
  return { eye, lifted, height, targetAhead, target, frameWidth };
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
    altitude: geometry.height,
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
