import { describe, it, expect } from 'vitest';
import { cameraForTarget, autoAltitude } from '../dem/horizonRegion';
import appState from '../appState';
import { cameraSettingsFor, frameSetup, frameRequestParts, groundAt, groundAtFrame, groundLikeWorker, fitSheetRect } from './frameState';
import { meshStepFor } from './frameMesh';
import { cameraLiftMm, liftFromRange } from '../core/sheet';
import { liftWeight } from '../dem/horizonRegion';

/** The body main.js's cameraSettings() had before it was extracted, verbatim, as the reference. */
function referenceCameraSettings(center, bearing, frameWidth, state) {
  const lookDown = Number(state.lookDown);
  const cam = cameraForTarget({
    lng: center.lng,
    lat: center.lat,
    heading: bearing,
    lookDown,
    altitude: state.cameraAuto ? autoAltitude(frameWidth, lookDown) : Number(state.cameraAltitude),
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

const state = (over = {}) => ({ ...appState, layers: [], ...over });

describe('cameraSettingsFor', () => {
  const cases = [
    [{ lng: -7.6136, lat: 40.3217 }, 0, 9000, { lookDown: 30 }],
    [{ lng: 6.86, lat: 45.83 }, 137.5, 24000, { lookDown: 10, cameraAuto: false, cameraAltitude: 3000 }],
    [{ lng: -122.4, lat: 37.8 }, -45, 400, { lookDown: 90, cameraCurvature: 40, cameraExaggeration: 2 }],
    [{ lng: 0, lat: 0 }, 359, 120000, { lookDown: 62.5, cameraMaxDistanceKm: 5 }],
  ];
  for (const [center, bearing, frameWidth, over] of cases) {
    it(`equals the old cameraSettings() at ${JSON.stringify(over)}`, () => {
      const s = state(over);
      expect(cameraSettingsFor({ center, bearing, frameWidth }, s)).toEqual(referenceCameraSettings(center, bearing, frameWidth, s));
    });
  }
});

describe('frameSetup', () => {
  const near = {
    bbox: { west: -7.7, east: -7.5, south: 40.2, north: 40.4 },
    width: 11,
    height: 11,
    heights: Float32Array.from({ length: 121 }, (_, i) => 1000 + (i % 11) * 10),
  };
  const frame = { target: { lng: -7.6, lat: 40.3 }, heading: 20, lookDown: 40, frameWidth: 10000 };

  it('has the camera, drawable, lift and ground the camera view would', () => {
    const s = state({ layers: [{ id: 'a', technique: 'ridgeline', enabled: true, options: {}, pens: {} }] });
    const range = { min: 800, max: 1800 };
    const setup = frameSetup(s, frame, { near, range });
    expect(setup.camera).toEqual(referenceCameraSettings(frame.target, 20, 10000, { ...s, lookDown: 40 }));
    expect(setup.pxPerMm).toBe(4);
    expect(setup.exaggeration).toBe(Number(s.cameraExaggeration));
    expect(setup.curvature).toBe(1);
    // The same two functions sheet.js uses.
    const liftMm = cameraLiftMm({ layers: s.layers, sheetOptions: { heightScale: s.heightScale }, drape: s.drape }, setup.camera.pitch);
    expect(liftMm).toBeCloseTo(s.heightScale * liftWeight(40));
    const lift = liftFromRange(liftMm, { isEmpty: false, heightRange: 1000, minHeight: 800 });
    expect(setup.lift).toBeCloseTo(lift.liftMmPerMetre);
    expect(setup.liftBase).toBe(800);
    expect(setup.ground).toBeGreaterThanOrEqual(1000);
    expect(setup.ground).toBeLessThanOrEqual(1100);
    expect(setup.mmPerMetreAtTarget).toBeCloseTo(setup.drawable.width / 10000);
  });

  it('does not lift a sheet of flat layers', () => {
    const s = state({ layers: [{ id: 'c', technique: 'contours', enabled: true, options: {}, pens: {} }], drape: false });
    expect(frameSetup(s, frame, { near, range: { min: 800, max: 1800 } }).lift).toBe(0);
  });

  it('groundAt is bilinear and null off the grid', () => {
    const mid = groundAt(near, -7.6, 40.3);
    expect(mid).toBeGreaterThan(1000);
    expect(groundAt(near, 3, 3)).toBeNull();
  });
});

describe('frameRequestParts', () => {
  const frame = { target: { lng: -7.6, lat: 40.3 }, heading: 30, lookDown: 40, frameWidth: 10000 };
  const layer = { id: 'l1', technique: 'contours', name: 'c', enabled: true, options: {}, pens: { contours: { color: '#112233', width: 0.2 } } };

  it('does not change the geometry key with a pen colour', () => {
    const a = frameRequestParts(state({ layers: [layer] }), frame);
    const b = frameRequestParts(state({ layers: [{ ...layer, pens: { contours: { color: '#ff0000', width: 0.4 } } }] }), frame);
    expect(a.geometryKey).toBe(b.geometryKey);
  });

  it('changes the geometry key with a layer option', () => {
    const a = frameRequestParts(state({ layers: [layer] }), frame);
    const b = frameRequestParts(state({ layers: [{ ...layer, options: { interval: 77 } }] }), frame);
    expect(a.geometryKey).not.toBe(b.geometryKey);
  });

  it('puts the light in world terms: sheet azimuth plus the heading', () => {
    const a = frameRequestParts(state({ layers: [layer], sunFollowsView: false, sunAzimuth: 300 }), frame);
    expect(a.lightAzimuth).toBeCloseTo(300);
    const b = frameRequestParts(state({ layers: [layer], sunFollowsView: false, sunAzimuth: 300 }), { ...frame, heading: 80 });
    expect(b.lightAzimuth).toBeCloseTo(300);
  });
});

describe('fitSheetRect and meshStepFor', () => {
  it('fits and centres by aspect', () => {
    expect(fitSheetRect(2, 1000, 400)).toEqual({ x: 100, y: 0, width: 800, height: 400 });
    expect(fitSheetRect(2, 400, 1000)).toEqual({ x: 0, y: 400, width: 400, height: 200 });
  });
  it('keeps the near mesh under about a million triangles', () => {
    expect(meshStepFor(1024, 768)).toBe(2);
    expect(meshStepFor(600, 600)).toBe(1);
    expect(meshStepFor(1536, 1536)).toBe(3);
    for (const [w, h] of [[1024, 768], [1536, 1536], [256, 256]]) {
      const step = meshStepFor(w, h);
      expect(2 * Math.ceil(w / step) * Math.ceil(h / step)).toBeLessThanOrEqual(1_100_000);
    }
  });
});

describe('groundLikeWorker', () => {
  // A level plain at 500 m with a 2000 m spike on the target alone: the worker's
  // rule (the median across the middle of the target's row) stands on the plain,
  // where the height at the target alone would lift the eye by 1500 m.
  const target = { lng: -7.6136, lat: 40.3217 };
  const near = {
    bbox: { west: target.lng - 0.5, south: target.lat - 0.4, east: target.lng + 0.5, north: target.lat + 0.4 },
    width: 401,
    height: 401,
  };
  near.heights = new Float32Array(near.width * near.height).fill(500);
  const spikeState = state({ lookDown: 30 });
  const camera = cameraSettingsFor({ center: target, bearing: 20, frameWidth: 30000 }, spikeState);

  it('stands on the plain beside a spike at the target', () => {
    const heights = Float32Array.from(near.heights);
    const p = { x: 200, y: 200 };
    for (let dy = -1; dy <= 1; ++dy) for (let dx = -1; dx <= 1; ++dx) heights[(p.y + dy) * near.width + p.x + dx] = 2000;
    const spiked = { ...near, heights };
    expect(groundAt(spiked, target.lng, target.lat)).toBeGreaterThan(1000);
    expect(groundLikeWorker(spikeState, camera, spiked, [])).toBe(500);
  });

  it('is null where the near field has no ground on that row', () => {
    const empty = { ...near, heights: new Float32Array(near.width * near.height).fill(Number.NEGATIVE_INFINITY) };
    expect(groundLikeWorker(spikeState, camera, empty, [])).toBeNull();
  });
});

describe('cameraSettingsFor in fly mode', () => {
  const fly = { lng: -7.6, lat: 40.3, altitude: 2500, heading: 75, lookDown: 30, focalMm: 50 };
  const state = { ...appState, cameraMode: 'fly', flyCamera: fly };

  it('is a camera above sea level, as the worker takes it', () => {
    const s = cameraSettingsFor({ center: { lng: 0, lat: 0 }, bearing: 5, frameWidth: 1 }, state);
    expect(s).toMatchObject({ altitudeReference: 'sea', lng: -7.6, lat: 40.3, altitude: 2500, heading: 75, pitch: 30 });
    expect(s.fov).toBeCloseTo(39.6, 1);
    expect(s.maxDistance).toBe(Number(state.cameraMaxDistanceKm) * 1000);
    expect(s.exaggeration).toBe(Number(state.cameraExaggeration));
    expect(s.skyline).toBe(!!state.showSkyline);
    expect(s.depthBands).toBe(Number(state.depthBands));
    for (const key of ['targetAhead', 'targetLng', 'targetLat', 'frameWidth']) expect(key in s).toBe(false);
  });

  it('caps the look-down at MAX_PITCH and floors it at level', () => {
    expect(cameraSettingsFor({}, { ...state, flyCamera: { ...fly, lookDown: 90 } }).pitch).toBe(89.5);
    expect(cameraSettingsFor({}, { ...state, flyCamera: { ...fly, lookDown: -5 } }).pitch).toBe(0);
  });

  it('is the map camera when the mode is map, or there is no fly camera', () => {
    const view = { center: { lng: -7.6, lat: 40.33 }, bearing: 10, frameWidth: 20000 };
    const want = referenceCameraSettings(view.center, 10, 20000, appState);
    expect(cameraSettingsFor(view, { ...appState, cameraMode: 'map', flyCamera: fly })).toEqual(want);
    expect(cameraSettingsFor(view, { ...appState, cameraMode: 'fly', flyCamera: null })).toEqual(want);
  });
});

describe('groundAtFrame', () => {
  const field = (bbox, h) => ({ bbox, width: 5, height: 5, heights: new Float32Array(25).fill(h) });
  const result = {
    near: field({ west: -7.7, east: -7.5, south: 40.2, north: 40.4 }, 1200),
    far: field({ west: -8.7, east: -6.5, south: 39.2, north: 41.4 }, 900),
  };
  it('reads the near field where it has the place, else the far ring, else null', () => {
    expect(groundAtFrame(result, -7.6, 40.3)).toBe(1200);
    expect(groundAtFrame(result, -8.2, 40.3)).toBe(900);
    expect(groundAtFrame(result, 3, 3)).toBeNull();
    expect(groundAtFrame(null, -7.6, 40.3)).toBeNull();
    expect(groundAtFrame({ near: result.near }, -8.2, 40.3)).toBeNull();
  });
});

describe('frameSetup with a fly camera', () => {
  const field = (h) => ({ bbox: { west: -7.7, east: -7.5, south: 40.2, north: 40.4 }, width: 5, height: 5, heights: new Float32Array(25).fill(h) });
  const frame = { target: { lng: -7.6, lat: 40.3 }, heading: 0, lookDown: 90, frameWidth: 1 };
  const flying = (altitude) => ({ ...appState, layers: [], cameraMode: 'fly', flyCamera: { lng: -7.6, lat: 40.3, altitude, heading: 75, lookDown: 30, focalMm: 50 } });
  const result = { near: field(1200), range: { min: 1100, max: 1300 } };

  it('stands the eye at max(altitude, ground at the foot + 10), the ground from the frame result', () => {
    const low = frameSetup(flying(1000), frame, result);
    expect(low.eye).toBe(1210);
    expect(low.lifted).toBe(true);
    expect(low.height).toBe(10);
    const high = frameSetup(flying(3000), frame, result);
    expect(high.eye).toBe(3000);
    expect(high.lifted).toBe(false);
    expect(high.camera.altitude).toBe(1800);
    expect(high.camera).toMatchObject({ eye: 3000 });
    expect(Number.isFinite(high.camera.targetAhead)).toBe(true);
    expect(high.ground).toBeGreaterThan(1000);
  });

  it('takes the far ring when the near field lacks the foot, and the caller\'s ground over both', () => {
    const farOnly = { near: { ...field(1200), bbox: { west: 0, east: 1, south: 0, north: 1 } }, far: field(1500), range: result.range };
    expect(frameSetup(flying(1000), frame, farOnly).eye).toBe(1510);
    expect(frameSetup(flying(1000), frame, result, { groundFoot: 1300 }).eye).toBe(1310);
  });

  it('leaves the altitude alone where nothing knows the ground', () => {
    const none = { near: { ...field(1200), bbox: { west: 0, east: 1, south: 0, north: 1 } }, range: result.range };
    expect(frameSetup(flying(500), frame, none).eye).toBe(500);
  });

  it('frameRequestParts completes the camera with the ground it is given', () => {
    const parts = frameRequestParts(flying(1000), frame, { groundFoot: 1200 });
    expect(parts.camera.eye).toBe(1210);
    expect(parts.camera.altitude).toBe(10);
  });

  it('is unchanged in map mode', () => {
    const map = frameSetup({ ...appState, layers: [] }, frame, result);
    expect(map.eye).toBeUndefined();
    expect(map.lifted).toBe(false);
  });
});
