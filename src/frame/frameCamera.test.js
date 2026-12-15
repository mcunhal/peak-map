import { describe, it, expect } from 'vitest';
import { frameCamera, frameHeight, lngLatToLocal, localToLngLat, curvatureDrop } from './frameCamera';
import { cameraForTarget, autoAltitude, createHorizonRegion, sheetFootprint } from '../dem/horizonRegion';
import { rasteriseHorizon, REFRACTION, EARTH_RADIUS } from '../core/horizon';
import { createHeightField } from '../core/heightField';
import { completeFlyCamera } from './flyCamera';

const drawable = { x: 15, y: 15, width: 267, height: 180 };
const aspect = drawable.width / drawable.height;
const target = { lng: -7.6, lat: 40.33 };
const GROUND = 1200;

function mulberry(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function cameraFor(lookDown, heading, frameWidth = 30000) {
  const camera = cameraForTarget({
    ...target,
    heading,
    lookDown,
    altitude: autoAltitude(frameWidth, lookDown),
    frameWidth,
  });
  const maxDistance = Math.max(40000, camera.targetAhead * 1.6 + frameWidth);
  return { ...camera, frameWidth, maxDistance };
}

describe('frameHeight', () => {
  it('is project\'s height: exaggerated about the ground, dropped by distance squared', () => {
    const drop = curvatureDrop(1);
    expect(drop).toBeCloseTo((1 - REFRACTION) / (2 * EARTH_RADIUS), 20);
    expect(frameHeight(1500, 0, { ground: 1000, exaggeration: 2, drop })).toBe(2000);
    expect(frameHeight(1000, 1e8, { ground: 1000, exaggeration: 2, drop })).toBeCloseTo(1000 - 1e8 * drop, 9);
  });
});

describe('lngLatToLocal', () => {
  it('round-trips and puts the origin at zero', () => {
    expect(lngLatToLocal(target.lng, target.lat, target)).toEqual([0, 0]);
    const [x, y] = lngLatToLocal(-7.4, 40.5, target);
    const back = localToLngLat(x, y, target);
    expect(back.lng).toBeCloseTo(-7.4, 12);
    expect(back.lat).toBeCloseTo(40.5, 12);
    expect(x).toBeGreaterThan(0);
    expect(y).toBeGreaterThan(0);
  });
});

describe('frameCamera: the sheet footprint lands on the drawable corners', () => {
  const corners = [
    [drawable.x, drawable.y + drawable.height], // near-left
    [drawable.x + drawable.width, drawable.y + drawable.height], // near-right
    [drawable.x + drawable.width, drawable.y], // far-right
    [drawable.x, drawable.y], // far-left
  ];
  let worst = 0;
  for (const heading of [0, 37]) {
    for (const lookDown of [90, 75, 45, 20, 5]) {
      it(`look-down ${lookDown}, heading ${heading}`, () => {
        const camera = cameraFor(lookDown, heading);
        const fp = sheetFootprint({ ...camera, aspect, maxDistance: camera.maxDistance });
        const fc = frameCamera({ camera, ground: GROUND, drawable });
        fp.ring.forEach((p, i) => {
          const sky = fp.farClipped && i >= 2;
          if (sky) return;
          const [x, y] = lngLatToLocal(p.lng, p.lat, fc.origin);
          const page = fc.toPage(x, y, GROUND);
          expect(page).not.toBeNull();
          const err = Math.hypot(page[0] - corners[i][0], page[1] - corners[i][1]);
          worst = Math.max(worst, err);
          expect(err).toBeLessThan(0.5);
        });
      });
    }
  }
  it('reports the worst error', () => {
    console.log('max footprint corner error (mm):', worst);
  });
});

/** A synthetic field of hills on a horizon region, rasterised with everything on. */
function scene(lookDown, { heading = 20, curvature = 1, exaggeration = 2, liftMm = 0 } = {}) {
  const camera = cameraFor(lookDown, heading, 20000);
  const region = createHorizonRegion({ ...camera, aspect, exaggeration });
  const W = 160;
  const H = 240;
  const data = new Float32Array(W * H);
  for (let y = 0; y < H; ++y) {
    for (let x = 0; x < W; ++x) {
      data[y * W + x] = GROUND + 400 * Math.sin(x / 9) * Math.cos(y / 11) + 300 * Math.sin((x + y) / 23);
    }
  }
  const field = createHeightField({ width: W, height: H, data, region });
  const liftMmPerMetre = liftMm / 800;
  const liftBase = 700;
  const buffers = rasteriseHorizon(field, region, {
    drawable,
    pxPerMm: 2,
    altitude: camera.altitude,
    pitch: camera.pitch,
    exaggeration,
    curvature,
    liftMmPerMetre: liftMm ? liftMmPerMetre : undefined,
    liftBase: liftMm ? liftBase : undefined,
  });
  const fc = frameCamera({
    camera,
    ground: buffers.ground,
    drawable,
    pxPerMm: 2,
    curvature,
    exaggeration,
    lift: liftMm ? liftMmPerMetre : 0,
    liftBase,
  });
  return { camera, region, W, H, buffers, fc };
}

describe('frameCamera agrees with rasteriseHorizon.project', () => {
  let worst = 0;
  let compared = 0;
  for (const lookDown of [85, 45, 20, 5]) {
    it(`terrain points at look-down ${lookDown}, exaggeration 2, curvature 1, lift ${lookDown === 85 ? 'on' : 'off'}`, () => {
      const { region, W, H, buffers, fc } = scene(lookDown, { liftMm: lookDown === 85 ? 12 : 0 });
      const rand = mulberry(lookDown);
      let n = 0;
      for (let i = 0; i < 200; ++i) {
        const fx = rand() * (W - 1);
        const fy = rand() * (H - 1);
        const z = 800 + rand() * 1200;
        const p = buffers.project(fx, fy, z);
        const ll = region.sampleToLngLat(W, H, fx, fy);
        const [x, y] = lngLatToLocal(ll.lng, ll.lat, fc.origin);
        const page = fc.toPage(x, y, z);
        if (!p) {
          expect(page).toBeNull();
          continue;
        }
        expect(page).not.toBeNull();
        const [mx, my] = buffers.toMm(p.u, p.v);
        const err = Math.hypot(page[0] - mx, page[1] - my);
        worst = Math.max(worst, err);
        expect(err).toBeLessThan(0.5);
        ++n;
      }
      compared += n;
      expect(n).toBeGreaterThan(100);
    });
  }
  it('reports the worst error', () => {
    console.log('max terrain point error (mm):', worst, 'over', compared, 'points');
  });
});

describe('view and projection matrices', () => {
  const cases = [[85, 12], [45, 0], [20, 0], [5, 0]];
  for (const [lookDown, liftMm] of cases) {
    it(`give toPage's page position at look-down ${lookDown}`, () => {
      const { fc, camera } = scene(lookDown, { liftMm });
      const rand = mulberry(7);
      expect(fc.view).toBeInstanceOf(Float64Array);
      expect(fc.projection).toBeInstanceOf(Float64Array);
      expect(fc.view.length).toBe(16);
      let n = 0;
      for (let i = 0; i < 100; ++i) {
        const x = (rand() - 0.5) * camera.frameWidth;
        const y = (rand() - 0.5) * camera.frameWidth;
        const z = 800 + rand() * 1200;
        const page = fc.toPage(x, y, z);
        if (!page) continue;
        // What a vertex shader does: height, then view, projection, divide, lift.
        const h = frameHeight(z, fc.d2(x, y), { ground: fc.ground, exaggeration: fc.exaggeration, drop: fc.drop });
        const m = (a, v) => [0, 1, 2, 3].map((r) => a[r] * v[0] + a[4 + r] * v[1] + a[8 + r] * v[2] + a[12 + r] * v[3]);
        const clip = m(fc.projection, m(fc.view, [x, y, h, 1]));
        expect(clip[3]).toBeGreaterThan(0);
        const ndcX = clip[0] / clip[3];
        const ndcY = clip[1] / clip[3] + fc.liftNdc(z);
        expect(clip[2] / clip[3]).toBeGreaterThan(-1);
        expect(clip[2] / clip[3]).toBeLessThan(1);
        const [mx, my] = fc.ndcToPage(ndcX, ndcY);
        expect(mx).toBeCloseTo(page[0], 6);
        expect(my).toBeCloseTo(page[1], 6);
        ++n;
      }
      expect(n).toBeGreaterThan(50);
    });
  }
});

describe('at look-down 90 it frames what the map frames', () => {
  for (const heading of [0, 63]) {
    it(`spans frameWidth across the drawable at the target, heading ${heading}`, () => {
      const frameWidth = 30000;
      const camera = cameraFor(89.5, heading, frameWidth);
      expect(camera.fovClamped).toBe(false);
      const fc = frameCamera({ camera, ground: GROUND, drawable });
      const h = (heading * Math.PI) / 180;
      const right = [Math.cos(h), -Math.sin(h)];
      const left = fc.toPage(-right[0] * frameWidth / 2, -right[1] * frameWidth / 2, GROUND);
      const rightPt = fc.toPage(right[0] * frameWidth / 2, right[1] * frameWidth / 2, GROUND);
      const mmPerMetreWanted = drawable.width / frameWidth;
      const got = (rightPt[0] - left[0]) / frameWidth;
      expect(Math.abs(got / mmPerMetreWanted - 1)).toBeLessThan(0.005);
      // The target itself is on the middle of the drawable.
      const mid = fc.toPage(0, 0, GROUND);
      expect(mid[0]).toBeCloseTo(drawable.x + drawable.width / 2, 1);
      expect(mid[1]).toBeCloseTo(drawable.y + drawable.height / 2, 1);
    });
  }
});

/**
 * A camera set above sea level, completed as the worker does, on the same hills.
 * `groundFoot` is the ground at the foot; `altitude` the eye ASL.
 */
function seaScene(pitch, { altitude, groundFoot, heading = 20, curvature = 1, exaggeration = 2, liftMm = 0 }) {
  const { camera, geometry } = completeFlyCamera(
    { lng: target.lng, lat: target.lat, heading, pitch, fov: 50, altitude, maxDistance: 40000 },
    groundFoot,
  );
  const region = createHorizonRegion({ ...camera, aspect, exaggeration });
  const W = 160;
  const H = 240;
  const data = new Float32Array(W * H);
  for (let y = 0; y < H; ++y) {
    for (let x = 0; x < W; ++x) {
      data[y * W + x] = GROUND + 400 * Math.sin(x / 9) * Math.cos(y / 11) + 300 * Math.sin((x + y) / 23);
    }
  }
  const field = createHeightField({ width: W, height: H, data, region });
  const liftMmPerMetre = liftMm / 800;
  const liftBase = 700;
  const buffers = rasteriseHorizon(field, region, {
    drawable,
    pxPerMm: 2,
    altitude: camera.altitude,
    eye: camera.eye,
    pitch: camera.pitch,
    exaggeration,
    curvature,
    liftMmPerMetre: liftMm ? liftMmPerMetre : undefined,
    liftBase: liftMm ? liftBase : undefined,
  });
  const fc = frameCamera({
    camera,
    ground: buffers.ground,
    eye: buffers.eye,
    drawable,
    pxPerMm: 2,
    curvature,
    exaggeration,
    lift: liftMm ? liftMmPerMetre : 0,
    liftBase,
  });
  return { camera, geometry, region, W, H, buffers, fc };
}

describe('frameCamera agrees with rasteriseHorizon.project for a camera above sea level', () => {
  let worst = 0;
  let compared = 0;
  const cases = [
    { name: 'lifted eye, pitch 30', pitch: 30, altitude: 900, groundFoot: 1200, lifted: true },
    { name: 'clear eye, pitch 30, lift on', pitch: 30, altitude: 3200, groundFoot: 1200, lifted: false, liftMm: 12 },
    { name: 'lifted eye, pitch 0', pitch: 0, altitude: 1100, groundFoot: 1200, lifted: true },
    { name: 'clear eye, pitch 0', pitch: 0, altitude: 1900, groundFoot: 1200, lifted: false },
    { name: 'lifted eye, pitch 89.5', pitch: 89.5, altitude: 1000, groundFoot: 1200, lifted: true, liftedLow: true },
    { name: 'clear eye, pitch 89.5, lift on', pitch: 89.5, altitude: 4500, groundFoot: 1200, lifted: false, liftMm: 12 },
  ];
  for (const c of cases) {
    it(`${c.name}: terrain points`, () => {
      const { geometry, region, W, H, buffers, fc } = seaScene(c.pitch, c);
      expect(geometry.lifted).toBe(c.lifted);
      expect(buffers.eye).toBe(geometry.eye);
      expect(fc.eye[2]).toBe(geometry.eye);
      const rand = mulberry(c.pitch + 3);
      let n = 0;
      for (let i = 0; i < 200; ++i) {
        const fx = rand() * (W - 1);
        const fy = rand() * (H - 1);
        const z = 800 + rand() * 1200;
        const p = buffers.project(fx, fy, z);
        const ll = region.sampleToLngLat(W, H, fx, fy);
        const [x, y] = lngLatToLocal(ll.lng, ll.lat, fc.origin);
        const page = fc.toPage(x, y, z);
        if (!p) {
          expect(page).toBeNull();
          continue;
        }
        expect(page).not.toBeNull();
        const [mx, my] = buffers.toMm(p.u, p.v);
        const err = Math.hypot(page[0] - mx, page[1] - my);
        worst = Math.max(worst, err);
        expect(err).toBeLessThan(0.5);
        ++n;
      }
      compared += n;
      // A camera 10 m up looking straight down sees little of the 800-1999 m hills.
      expect(n).toBeGreaterThan(c.liftedLow ? 50 : 100);
      console.log(`sea camera ${c.name}: ${n} points, max error so far (mm):`, worst);
    });
  }
  it('reports the worst error', () => {
    console.log('max sea-camera terrain point error (mm):', worst, 'over', compared, 'points');
  });
});
