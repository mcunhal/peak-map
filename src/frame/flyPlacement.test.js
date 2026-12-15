import { describe, it, expect } from 'vitest';
import appState from '../appState';
import { cameraSettingsFor } from './frameState';
import { placeFromMap, completeFlyCamera, focalToFov } from './flyCamera';
import { frameCamera, lngLatToLocal } from './frameCamera';
import { sheetFootprint } from '../dem/horizonRegion';
import { createPage } from '../core/page';

const { drawable } = createPage({ paper: appState.paper, orientation: appState.orientation, margin: Number(appState.margin) });
const aspect = drawable.width / drawable.height;
const center = { lng: -7.6, lat: 40.33 };
const GROUND = 1200;

describe('Place camera from map does not move the picture', () => {
  let worst = 0;
  for (const lookDown of [45, 20]) {
    for (const bearing of [0, 37, -120]) {
      for (const extra of [0, 400]) {
        it(`look-down ${lookDown}, bearing ${bearing}, ground under the foot ${extra} m off`, () => {
          const state = { ...appState, cameraMode: 'map', flyCamera: null, lookDown, cameraAuto: true };
          const map = cameraSettingsFor({ center, bearing, frameWidth: 30000 }, state);
          // What the worker reports for the map camera: the eye is the ground plus the altitude.
          const eye = GROUND + map.altitude;
          const fly = placeFromMap({ camera: { eye, ground: GROUND, lifted: false } }, map);
          const flyState = { ...appState, cameraMode: 'fly', flyCamera: fly };
          const settings = cameraSettingsFor({}, flyState);
          // The worker reads the ground at the foot; it may differ from the target's.
          const groundFoot = GROUND - extra;
          const { camera } = completeFlyCamera(settings, groundFoot);

          const ring = sheetFootprint({ ...map, aspect, maxDistance: map.maxDistance }).ring;
          const a = frameCamera({ camera: map, ground: GROUND, eye, drawable });
          const b = frameCamera({ camera, ground: GROUND, eye: camera.eye, drawable });
          expect(camera.eye).toBeCloseTo(eye, 6);
          ring.forEach((p) => {
            const pa = a.toPage(...lngLatToLocal(p.lng, p.lat, a.origin), GROUND);
            const pb = b.toPage(...lngLatToLocal(p.lng, p.lat, b.origin), GROUND);
            expect(pa).not.toBeNull();
            expect(pb).not.toBeNull();
            const err = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
            worst = Math.max(worst, err);
            expect(err).toBeLessThan(0.5);
          });
        });
      }
    }
  }
  it('reports the worst error', () => console.log('max placement corner error (mm):', worst));
});
