/**
 * Hand framing in Frame view, as a pure reducer: what a pointer, wheel or touch
 * gesture does to the frame. No DOM; `FrameView.vue` turns events into gestures.
 *
 * frame: `{ target, heading, lookDown, frameWidth, altitude, cameraAuto }`.
 * `heading` is degrees clockwise from north, `lookDown` degrees below level,
 * `frameWidth` ground metres across the sheet, `altitude` metres above the target.
 *
 * Gestures (`type`), with deltas in CSS pixels, `dx` right and `dy` down:
 * - `drag` { dx, dy }: the world follows the finger. Dragging right turns the
 *   view so the ground moves right (heading DEcreases, 0.3 degrees per px).
 *   Dragging down looks further down (lookDown INcreases, 0.3 degrees per px),
 *   clamped to [MIN_LOOK_DOWN, 90]. One finger on a phone is the same gesture.
 * - `wheel` { deltaY }: frameWidth x 2^(deltaY / 500), so scrolling away
 *   (positive) zooms out; clamped to [200 m, 400 km].
 * - `altitude` { dy } (shift or alt drag): altitude x 2^(-dy / 200), so dragging
 *   up raises the camera; at least 10 m. Does nothing while `cameraAuto` is on,
 *   because the altitude then follows the frame width.
 * - `tilt` { dy } (two fingers dragging): lookDown as a vertical `drag`.
 * - `pinch` { scale }: frameWidth / scale, scale being the change since the
 *   last event (fingers apart, scale above 1, zoom in).
 */
import { MIN_LOOK_DOWN } from '../dem/horizonRegion';

export const DEFAULT_LIMITS = {
  headingPerPx: 0.3,
  tiltPerPx: 0.3,
  minFrameWidth: 200,
  maxFrameWidth: 400000,
  minAltitude: 10,
  maxLookDown: 90,
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const wrap360 = (deg) => ((deg % 360) + 360) % 360;
const num = (v) => (Number.isFinite(v) ? v : 0);

/** @returns {object} a new frame; the same values when the gesture changes nothing */
export function applyGesture(frame, gesture, limits = {}) {
  const lim = { ...DEFAULT_LIMITS, ...limits };
  const tilt = (dy) => clamp(frame.lookDown + num(dy) * lim.tiltPerPx, MIN_LOOK_DOWN, lim.maxLookDown);
  switch (gesture && gesture.type) {
    case 'drag':
      return { ...frame, heading: wrap360(frame.heading - num(gesture.dx) * lim.headingPerPx), lookDown: tilt(gesture.dy) };
    case 'tilt':
      return { ...frame, lookDown: tilt(gesture.dy) };
    case 'wheel':
      return { ...frame, frameWidth: clamp(frame.frameWidth * 2 ** (num(gesture.deltaY) / 500), lim.minFrameWidth, lim.maxFrameWidth) };
    case 'pinch': {
      const s = gesture.scale > 0 && Number.isFinite(gesture.scale) ? gesture.scale : 1;
      return { ...frame, frameWidth: clamp(frame.frameWidth / s, lim.minFrameWidth, lim.maxFrameWidth) };
    }
    case 'altitude':
      if (frame.cameraAuto) return frame;
      return { ...frame, altitude: Math.max(lim.minAltitude, frame.altitude * 2 ** (-num(gesture.dy) / 200)) };
    default:
      return frame;
  }
}
