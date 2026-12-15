/**
 * Hand flying in Frame view, as a pure reducer, the fly camera's `frameGestures.js`.
 *
 * camera: `{ lng, lat, altitude, heading, lookDown, focalMm }` (`appState.flyCamera`);
 * `altitude` is the eye in metres ABOVE SEA LEVEL, `heading` degrees clockwise
 * from north, `lookDown` degrees below level.
 *
 * Gestures (`type`), deltas in CSS pixels, `dx` right and `dy` down:
 * - `look` { dx, dy }: as `applyGesture`'s drag. Dragging right turns the view
 *   so the ground moves right (heading DEcreases 0.3 degrees per px); dragging
 *   down looks further down (lookDown INcreases 0.3 per px), held to [0, MAX_PITCH].
 * - `move` { dx, dy, metresPerPx }: grab the ground. The camera slides over it
 *   (never up or down) so the ground follows the finger: drag right and the camera
 *   goes left, drag down and it goes forward, relative to the heading.
 * - `fly` { deltaY }: forward along the heading, `FLY_PER_NOTCH` (0.25) of the
 *   height above the ground per 100 of deltaY; wheel up (negative) is forward.
 *   Fast high up, slow close to the ground.
 * - `climb` { deltaY }: the height above the ground x 2^(-deltaY / 500), so wheel
 *   up climbs; held to [CLEARANCE, MAX_HEIGHT] above the ground.
 * - `height` { metres } (a slider): the eye `metres` above the ground at the foot
 *   (above sea level where the ground is unknown), held to [CLEARANCE, MAX_HEIGHT].
 * - `lens` { focalMm }: the lens, held to the field of view the camera offers.
 *
 * After EVERY gesture the camera is never under the ground: with the ground at
 * the new foot known, `altitude = max(altitude, ground + CLEARANCE)`. Moving
 * onto a hill lifts the camera; moving back off it keeps the lifted altitude.
 * With the ground unknown (`groundAt` null) the altitude is left alone.
 *
 * Returns `{ camera, lifted }`: a new camera object (the same one when nothing
 * changed), and whether the clamp raised the eye.
 */
import { MAX_PITCH } from '../dem/horizonRegion';
import { CLEARANCE, MAX_ALTITUDE, focalToFov, fovToFocal } from './flyCamera';

export const FLY_LIMITS = {
  headingPerPx: 0.3,
  tiltPerPx: 0.3,
  flyPerNotch: 0.25,
  // Metres a wheel notch flies at least.
  minFlyStep: 50,
  // Up to the whole Earth in view.
  maxHeight: MAX_ALTITUDE,
};

const DEG = Math.PI / 180;
const METRES_PER_DEGREE_LAT = 111320;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const wrap360 = (deg) => ((deg % 360) + 360) % 360;
const num = (v) => (Number.isFinite(v) ? v : 0);

/** The ground metres east and north of a foot, as `lng` and `lat` degrees. */
function offset(camera, east, north) {
  return {
    lng: camera.lng + east / (METRES_PER_DEGREE_LAT * Math.cos(camera.lat * DEG)),
    lat: camera.lat + north / METRES_PER_DEGREE_LAT,
  };
}

/** @param {(lng: number, lat: number) => number|null} [env.groundAt] */
export function applyFlyGesture(camera, gesture, { groundAt = () => null } = {}) {
  const ground = (c) => {
    const g = groundAt(c.lng, c.lat);
    return Number.isFinite(g) ? g : null;
  };
  // The height above the ground at the foot it is now (the eye itself when unknown).
  const height = (c) => {
    const g = ground(c);
    return Math.max(CLEARANCE, g === null ? c.altitude : c.altitude - g);
  };

  let next = camera;
  switch (gesture && gesture.type) {
    case 'look':
      next = {
        ...camera,
        heading: wrap360(camera.heading - num(gesture.dx) * FLY_LIMITS.headingPerPx),
        lookDown: clamp(camera.lookDown + num(gesture.dy) * FLY_LIMITS.tiltPerPx, 0, MAX_PITCH),
      };
      break;
    case 'move': {
      const mpp = num(gesture.metresPerPx);
      const forward = num(gesture.dy) * mpp;
      const right = -num(gesture.dx) * mpp;
      const h = camera.heading * DEG;
      next = {
        ...camera,
        ...offset(
          camera,
          Math.sin(h) * forward + Math.cos(h) * right,
          Math.cos(h) * forward - Math.sin(h) * right
        ),
      };
      break;
    }
    case 'fly': {
      // A share of the height above the ground, so it is quick high up, but never
      // under `minFlyStep` a notch: low down it crawled (12 notches at 10 m: 30 m).
      const step = Math.max(FLY_LIMITS.flyPerNotch * height(camera), FLY_LIMITS.minFlyStep);
      const forward = (-num(gesture.deltaY) / 100) * step;
      const h = camera.heading * DEG;
      next = { ...camera, ...offset(camera, Math.sin(h) * forward, Math.cos(h) * forward) };
      break;
    }
    case 'climb': {
      const g = ground(camera);
      const base = g === null ? 0 : g;
      const climbed = clamp(height(camera) * 2 ** (-num(gesture.deltaY) / 500), CLEARANCE, FLY_LIMITS.maxHeight);
      next = { ...camera, altitude: base + climbed };
      break;
    }
    case 'height': {
      const g = ground(camera);
      next = { ...camera, altitude: (g === null ? 0 : g) + clamp(num(gesture.metres), CLEARANCE, FLY_LIMITS.maxHeight) };
      break;
    }
    case 'lens': {
      if (!(gesture.focalMm > 0)) return { camera, lifted: false };
      next = { ...camera, focalMm: fovToFocal(focalToFov(gesture.focalMm)) };
      break;
    }
    default:
      return { camera, lifted: false };
  }

  const g = ground(next);
  const floor = g === null ? -Infinity : g + CLEARANCE;
  const lifted = next.altitude < floor;
  if (lifted) next = { ...next, altitude: floor };
  return { camera: next, lifted };
}
