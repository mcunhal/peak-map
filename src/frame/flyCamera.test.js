import { describe, it, expect } from 'vitest';
import { flyGeometry, completeFlyCamera, CLEARANCE, focalToFov, fovToFocal, placeFromMap } from './flyCamera';
import { MAX_PITCH, MAX_FOV, MIN_FOV } from '../dem/horizonRegion';

const base = { lng: -7.6, lat: 40.3, heading: 0, pitch: 30, fov: 60, altitude: 2000, maxDistance: 40000 };
const DEG = Math.PI / 180;

describe('flyGeometry', () => {
  it('keeps an eye that clears the ground', () => {
    const g = flyGeometry({ camera: base, groundFoot: 1500 });
    expect(g.eye).toBe(2000);
    expect(g.lifted).toBe(false);
    expect(g.height).toBe(500);
  });

  it('lifts the eye to ground + 10 and says so', () => {
    const g = flyGeometry({ camera: { ...base, altitude: 1200 }, groundFoot: 1500 });
    expect(g.eye).toBe(1500 + CLEARANCE);
    expect(g.lifted).toBe(true);
    expect(g.height).toBe(CLEARANCE);
  });

  it('is not lifted at exactly ground + 10', () => {
    const g = flyGeometry({ camera: { ...base, altitude: 1510 }, groundFoot: 1500 });
    expect(g.eye).toBe(1510);
    expect(g.lifted).toBe(false);
  });

  it('aims where the axis meets level ground at the foot height (pitch 30)', () => {
    const g = flyGeometry({ camera: base, groundFoot: 1500 });
    expect(g.targetAhead).toBeCloseTo(500 / Math.tan(30 * DEG), 9);
    // Heading north: the target is straight north of the foot.
    expect(g.target.lng).toBeCloseTo(base.lng, 12);
    expect(g.target.lat).toBeCloseTo(base.lat + g.targetAhead / 110574, 12);
  });

  it('puts the target east for heading 90, scaling longitude by the foot latitude', () => {
    const g = flyGeometry({ camera: { ...base, heading: 90 }, groundFoot: 1500 });
    expect(g.target.lat).toBeCloseTo(base.lat, 9);
    expect(g.target.lng).toBeCloseTo(base.lng + g.targetAhead / (111320 * Math.cos(base.lat * DEG)), 12);
  });

  it('at pitch 89.5 the target is almost under the camera', () => {
    const g = flyGeometry({ camera: { ...base, pitch: MAX_PITCH }, groundFoot: 1500 });
    expect(g.targetAhead).toBeCloseTo(500 / Math.tan(MAX_PITCH * DEG), 9);
    expect(g.targetAhead).toBeLessThan(5);
  });

  it('has no target at pitch 0', () => {
    const g = flyGeometry({ camera: { ...base, pitch: 0 }, groundFoot: 1500 });
    expect(g.targetAhead).toBeNull();
    expect(g.target).toBeNull();
    expect(g.frameWidth).toBeNull();
    expect(g.eye).toBe(2000);
  });

  it('measures the frame across the sheet at the target', () => {
    const g = flyGeometry({ camera: { ...base, fov: 40 }, groundFoot: 1500 });
    const distance = Math.hypot(g.targetAhead, 500);
    expect(g.frameWidth).toBeCloseTo(2 * distance * Math.tan(20 * DEG), 9);
  });

  it('caps targetAhead at maxDistance', () => {
    const g = flyGeometry({ camera: { ...base, pitch: 1, maxDistance: 5000, altitude: 3500 }, groundFoot: 500 });
    expect(g.targetAhead).toBe(5000);
    expect(g.frameWidth).toBeCloseTo(2 * Math.hypot(5000, 3000) * Math.tan(30 * DEG), 9);
  });

  it('with the ground unknown does not aim and keeps the altitude', () => {
    for (const groundFoot of [null, undefined, NaN]) {
      const g = flyGeometry({ camera: base, groundFoot });
      expect(g).toMatchObject({ eye: 2000, lifted: false, height: 2000, targetAhead: null, target: null, frameWidth: null });
    }
  });
});

describe('completeFlyCamera', () => {
  it('makes altitude the height above the foot, fills the target and floors maxDistance', () => {
    const { camera, geometry } = completeFlyCamera({ ...base, maxDistance: 1000 }, 1500);
    expect(camera.altitude).toBe(500);
    expect(camera.eye).toBe(2000);
    expect(camera.targetAhead).toBe(geometry.targetAhead);
    expect(camera.targetLng).toBe(geometry.target.lng);
    expect(camera.frameWidth).toBe(geometry.frameWidth);
    expect(camera.maxDistance).toBeCloseTo(geometry.targetAhead * 1.6 + geometry.frameWidth, 9);
  });

  it('leaves maxDistance alone when it is already beyond the target', () => {
    const { camera } = completeFlyCamera(base, 1500);
    expect(camera.maxDistance).toBe(40000);
  });

  it('leaves the target unset at pitch 0', () => {
    const { camera } = completeFlyCamera({ ...base, pitch: 0 }, 1500);
    expect(camera.targetAhead).toBeNull();
    expect(camera.targetLng).toBeUndefined();
    expect(camera.frameWidth).toBeUndefined();
    expect(camera.eye).toBe(2000);
    expect(camera.altitude).toBe(500);
  });
});

describe('the lens', () => {
  it('a 50 mm lens is about 39.6 degrees across the sheet', () => {
    expect(focalToFov(50)).toBeCloseTo(39.6, 1);
  });
  it('round-trips within the offered range', () => {
    for (const f of [24, 35, 50, 85, 135, 200]) expect(fovToFocal(focalToFov(f))).toBeCloseTo(f, 9);
  });
  it('clamps to the fov limits', () => {
    expect(focalToFov(1)).toBe(MAX_FOV);
    expect(focalToFov(100000)).toBe(MIN_FOV);
    expect(fovToFocal(500)).toBeCloseTo(36 / (2 * Math.tan((MAX_FOV * DEG) / 2)), 9);
    expect(Number.isFinite(fovToFocal(0))).toBe(true);
  });
});

describe('placeFromMap', () => {
  it('takes the foot, the reported eye, heading, look-down and lens', () => {
    const fly = placeFromMap(
      { camera: { eye: 2345, ground: 1200, lifted: false } },
      { lng: -7.7, lat: 40.2, heading: 30, pitch: 45, fov: focalToFov(35), altitude: 999 }
    );
    expect(fly.lng).toBe(-7.7);
    expect(fly.lat).toBe(40.2);
    expect(fly.altitude).toBe(2345);
    expect(fly.heading).toBe(30);
    expect(fly.lookDown).toBe(45);
    expect(fly.focalMm).toBeCloseTo(35, 9);
  });
});

describe('the aim plane a placed camera keeps', () => {
  const base = { lng: -7.6, lat: 40.2, altitude: 3000, heading: 30, pitch: 30, fov: 40, maxDistance: 60000 };

  it('aims at the placed plane while the camera stays where it was placed', () => {
    const placed = { ...base, aimGround: 1800, aimFrom: [base.lng, base.lat] };
    const g = flyGeometry({ camera: placed, groundFoot: 900 });
    expect(g.above).toBeCloseTo(1200, 9);
    expect(g.targetAhead).toBeCloseTo(1200 / Math.tan(Math.PI / 6), 6);
    expect(g.height).toBeCloseTo(2100, 9);
    expect(completeFlyCamera(placed, 900).camera.altitude).toBeCloseTo(1200, 9);
  });

  it('drops the placed plane once the camera has moved', () => {
    const moved = { ...base, lng: base.lng + 0.01, aimGround: 1800, aimFrom: [base.lng, base.lat] };
    expect(flyGeometry({ camera: moved, groundFoot: 900 }).above).toBeCloseTo(2100, 9);
  });

  it('ignores a placed plane that is not below the eye', () => {
    const high = { ...base, aimGround: 2995, aimFrom: [base.lng, base.lat] };
    expect(flyGeometry({ camera: high, groundFoot: 900 }).above).toBeCloseTo(2100, 9);
  });

  it('placeFromMap keeps the aimed camera\'s ground as the plane', () => {
    const fly = placeFromMap({ camera: { eye: 3000, ground: 1800 } }, { lng: -7.6, lat: 40.2, heading: 30, pitch: 30, fov: 40 });
    expect(fly.aimGround).toBe(1800);
    expect(fly.aimFrom).toEqual([-7.6, 40.2]);
  });
});
