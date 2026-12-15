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
