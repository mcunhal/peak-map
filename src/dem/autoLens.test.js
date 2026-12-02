import { describe, it, expect } from 'vitest';
import { cameraForTarget, autoAltitude, AUTO_LENS } from './horizonRegion';

/**
 * "Match the zoom": at the old fixed 8 km the lens was pinned at its 120°
 * limit from about 40° of look-down at the default zoom, so the sheet showed
 * less than the zoom framed.
 */
describe('autoAltitude', () => {
  for (const [frameWidth, lookDown] of [[800, 5], [50000, 20], [50000, 89], [2e6, 60]]) {
    it(`gives the same lens framing ${frameWidth} m, looking ${lookDown}° down`, () => {
      const altitude = autoAltitude(frameWidth, lookDown);
      const camera = cameraForTarget({ lng: 0, lat: 40, lookDown, altitude, frameWidth });
      expect(camera.fov).toBeCloseTo(AUTO_LENS, 6);
      expect(camera.fovClamped).toBe(false);
    });
  }
});
