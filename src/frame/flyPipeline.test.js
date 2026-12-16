import { describe, it, expect } from 'vitest';
import { planCameraView, composeCameraView } from '../core/sheet';
import { createHeightField } from '../core/heightField';
import { completeFlyCamera } from './flyCamera';

const base = { lng: -7.6, lat: 40.3, heading: 30, pitch: 20, fov: 50, maxDistance: 20000, altitudeReference: 'sea' };
const request = (camera) => ({ view: 'horizon', detail: 80, camera, algorithmIds: ['ridgeline'], algorithmOptions: {} });

function field(plan, ground) {
  const { width, height } = { width: plan.fieldWidth, height: plan.fieldHeight };
  const data = new Float32Array(width * height).fill(ground);
  return createHeightField({ width, height, data, region: plan.region });
}

describe('a camera set above sea level through the sheet', () => {
  it('is refused by planCameraView until its eye is worked out', () => {
    expect(() => planCameraView(request({ ...base, altitude: 2000 }))).toThrow(/above sea level/);
  });

  it('is aimed by flyGeometry and reports the eye, the ground and whether it was lifted', () => {
    const { camera, geometry } = completeFlyCamera({ ...base, altitude: 1100 }, 1200);
    const plan = planCameraView(request(camera));
    expect(plan.regionInputs.altitude).toBe(10);
    expect(plan.regionInputs.targetAhead).toBe(geometry.targetAhead);
    const out = composeCameraView(request(camera), plan, field(plan, 1200), { isEmpty: true, heightRange: 0, minHeight: 1200 }, {});
    expect(out.camera.eye).toBe(1210);
    expect(out.camera.ground).toBe(1200);
    expect(geometry.lifted).toBe(true);
  });

  it('a target camera reports eye = ground + altitude', () => {
    const camera = { lng: -7.6, lat: 40.3, heading: 30, pitch: 20, fov: 50, altitude: 500, maxDistance: 20000 };
    const plan = planCameraView(request(camera));
    const out = composeCameraView(request(camera), plan, field(plan, 800), { isEmpty: true, heightRange: 0, minHeight: 800 }, {});
    expect(out.camera.ground).toBe(800);
    expect(out.camera.eye).toBe(1300);
  });
});

describe('the camera view stops at the horizon', () => {
  // From 29.5 km up the curve hides everything past about 1,230 km, even the
  // highest ground exaggerated 1.5 times; sampling to 3,000 km spent four times
  // the tiles on ground no one could see.
  const high = { lng: 18.58, lat: -34.98, heading: 7, pitch: 13, fov: 45, altitude: 29494, exaggeration: 1.5, curvature: 1, maxDistance: 3000000 };
  const withSea = (camera, oceanLevel) => ({ ...request(camera), algorithmOptions: { oceanLevel } });

  it('samples no farther than the ground could be seen', () => {
    const plan = planCameraView(withSea(high, 0));
    expect(plan.regionInputs.maxDistance).toBeLessThan(1.3e6);
    expect(plan.region.camera.farDistance).toBeLessThan(1.3e6);
  });

  it('keeps the max distance when the ground is flat or the limit is nearer', () => {
    expect(planCameraView(withSea({ ...high, curvature: 0 }, 0)).regionInputs.maxDistance).toBe(3000000);
    expect(planCameraView(withSea({ ...high, maxDistance: 200000 }, 0)).regionInputs.maxDistance).toBe(200000);
  });
});
