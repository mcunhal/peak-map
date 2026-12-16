import { describe, it, expect } from 'vitest';
import { createHorizonRegion, viewExtent, cameraForTarget, liftWeight } from '../dem/horizonRegion';
import { createHeightField, isNoData } from './heightField';
import { polylineLength } from './optimize';
import { createRenderCache } from './renderCache';
import { horizonGradient, rasteriseHorizon, buildHorizonLayers, horizonReach, bridgeGaps, depthLineDepths, contourTiers, thinCrowded, depthLinesBySpacing, MAX_RIDGE_LINES } from './horizon';

const drawable = { x: 10, y: 10, width: 180, height: 120 };
const page = { drawable };

/** A field on a horizon region, from elevation as a function of (depth, across) in metres. */
function fieldOn(region, W, H, elevation) {
  const data = new Float32Array(W * H);
  for (let y = 0; y < H; ++y) {
    const depth = region.depthAt(H, y);
    const e = region.pivotAt(H, y);
    for (let x = 0; x < W; ++x) data[y * W + x] = elevation(depth, e * region.slopeAt(W, x));
  }
  return createHeightField({ width: W, height: H, data });
}

const region = createHorizonRegion({ lng: -7.6, lat: 40.3, heading: 30, fov: 60, nearDistance: 200, farDistance: 20000 });

describe('createHorizonRegion', () => {
  it('maps samples to the ground and back', () => {
    for (const [x, y] of [[0, 0], [40, 70], [99, 149], [12.5, 3.25]]) {
      const { lng, lat } = region.sampleToLngLat(100, 150, x, y);
      const back = region.sampleFromLngLat(100, 150, lng, lat);
      expect(back.x).toBeCloseTo(x, 6);
      expect(back.y).toBeCloseTo(y, 6);
    }
  });

  it('runs rows from far at the top to near at the bottom', () => {
    expect(region.depthAt(150, -0.5)).toBeCloseTo(20000, 6);
    expect(region.depthAt(150, 149.5)).toBeCloseTo(200, 6);
    expect(region.rowOfDepth(150, region.depthAt(150, 37))).toBeCloseTo(37, 9);
  });

  it('has no sample behind the camera', () => {
    const behind = region.sampleFromLngLat(100, 150, -7.6 - 0.01 * Math.sin(Math.PI / 6), 40.3 - 0.01 * Math.cos(Math.PI / 6));
    expect(Number.isNaN(behind.x)).toBe(true);
  });

  it('starts the ground below the bottom edge of the sheet', () => {
    const { nearDistance, pivot } = viewExtent({ altitude: 300, fov: 60, pitch: 0, aspect: 1.5 });
    // A level camera 300 m up sees level ground at the bottom edge at
    // 300 / tan(depression); the region starts well short of that, for ground
    // that rises towards the camera.
    const halfTan = Math.tan(Math.PI / 6);
    expect(pivot).toBe(0);
    expect(nearDistance).toBeGreaterThan(20);
    expect(nearDistance).toBeLessThanOrEqual(300 / (halfTan / 1.5) / 2 + 1e-9);
  });

  it("looking down, puts the pivot behind the camera and the camera's foot in the field", () => {
    const steep = createHorizonRegion({ lng: -7.6, lat: 40.3, heading: 30, pitch: 60, altitude: 2000, aspect: 1.5 });
    expect(steep.camera.pivot).toBeCloseTo(2000 * Math.tan(Math.PI / 3), 6);
    // The near edge is behind the foot: the camera sees the ground under it.
    expect(steep.camera.nearDistance).toBeLessThan(0);
    const foot = steep.rowOfDepth(150, 0);
    expect(foot).toBeGreaterThan(0);
    expect(foot).toBeLessThan(149);
    // The top edge meets the ground, so the far edge is kilometres, not forty.
    expect(steep.camera.farDistance).toBeLessThan(20000);
    for (const [x, y] of [[0, 0], [50, 75], [99, 149]]) {
      const { lng, lat } = steep.sampleToLngLat(100, 150, x, y);
      const back = steep.sampleFromLngLat(100, 150, lng, lat);
      expect(back.x).toBeCloseTo(x, 6);
      expect(back.y).toBeCloseTo(y, 6);
    }
  });
});

describe('horizonGradient', () => {
  it('measures slope in ground metres, across and towards the viewer', () => {
    const W = 80, H = 120;
    const field = fieldOn(region, W, H, (depth, across) => 0.1 * depth + 0.2 * across);
    const g = horizonGradient(field, region);
    const i = 60 * W + 40;
    expect(g.valid[i]).toBe(1);
    expect(g.dzdx[i]).toBeCloseTo(0.2, 2);
    // Rising away from the viewer is falling towards them.
    expect(g.dzdy[i]).toBeCloseTo(-0.1, 2);
  });
});

describe('rasteriseHorizon', () => {
  const W = 120, H = 180;

  it('puts level ground below the horizon and sky above it', () => {
    const field = fieldOn(region, W, H, () => 500);
    const pitch = 10;
    const buffers = rasteriseHorizon(field, region, { drawable, altitude: 300, pitch });
    // Pitched down, the horizon rises above the middle of the sheet by
    // focal x tan(pitch).
    const focal = buffers.width / 2 / region.halfTan;
    const horizonRow = buffers.height / 2 - focal * Math.tan((pitch * Math.PI) / 180);
    const at = (u, v) => buffers.FY[v * buffers.width + u];
    const mid = buffers.width >> 1;
    expect(isNoData(at(mid, Math.floor(horizonRow) - 3))).toBe(true);
    expect(isNoData(at(mid, buffers.height - 1))).toBe(false);
    // The far edge of level ground sits just under the horizon: the Earth's
    // curve drops it a little.
    expect(buffers.skyline[mid]).toBeGreaterThan(horizonRow);
    expect(buffers.skyline[mid]).toBeLessThan(horizonRow + 0.05 * buffers.height);
  });

  it('hides the ground behind a ridge', () => {
    // A wall 200 m high at 2-2.4 km, level ground either side of it. Its top is
    // below the 800 m eye, so ground far enough behind it shows over it again:
    // past about 7 km, where 300 m below the eye subtends less than 100 m at 2.4 km.
    const field = fieldOn(region, W, H, (depth) => (depth > 2000 && depth < 2400 ? 700 : 500));
    const buffers = rasteriseHorizon(field, region, { drawable, altitude: 300, pitch: 10, exaggeration: 1 });
    const mid = buffers.width >> 1;
    const behind = region.rowOfDepth(H, 2800);
    let shown = false;
    for (let v = 0; v < buffers.height; ++v) {
      const fy = buffers.FY[v * buffers.width + mid];
      if (!isNoData(fy) && Math.abs(fy - behind) < 1) shown = true;
    }
    expect(shown).toBe(false);
    // ...and the ground far behind it, which rises over the wall in view, is seen.
    const veryFar = region.rowOfDepth(H, 15000);
    let farShown = false;
    for (let v = 0; v < buffers.height; ++v) {
      const fy = buffers.FY[v * buffers.width + mid];
      if (!isNoData(fy) && fy < veryFar) farShown = true;
    }
    expect(farShown).toBe(true);
  });
});

describe('an absolute eye', () => {
  const W = 120, H = 180;
  const field = fieldOn(region, W, H, (depth, across) => 500 + 300 * Math.sin(depth / 900) * Math.cos(across / 700));
  const same = (a, b) => {
    for (const key of ['FX', 'FY', 'Z', 'D', 'ZC', 'skyline']) {
      expect(a[key].length).toBe(b[key].length);
      for (let i = 0; i < a[key].length; ++i) {
        if (!Object.is(a[key][i], b[key][i])) throw new Error(`${key}[${i}] differs: ${a[key][i]} vs ${b[key][i]}`);
      }
    }
    expect(a.eye).toBe(b.eye);
    expect(a.ground).toBe(b.ground);
  };

  it('with eye = ground + altitude gives the same buffers as today', () => {
    const today = rasteriseHorizon(field, region, { drawable, altitude: 300, pitch: 10 });
    const given = rasteriseHorizon(field, region, { drawable, altitude: 300, pitch: 10, eye: today.ground + 300 });
    same(today, given);
  });

  it('uses the eye it is given, and still reports the ground it is exaggerated about', () => {
    const today = rasteriseHorizon(field, region, { drawable, altitude: 300, pitch: 10 });
    const high = rasteriseHorizon(field, region, { drawable, altitude: 300, pitch: 10, eye: today.ground + 900 });
    expect(high.eye).toBe(today.ground + 900);
    expect(high.ground).toBe(today.ground);
  });

  it('keeps buffers apart by eye in the render cache', () => {
    const cache = createRenderCache();
    const camera = { altitude: 300, pitch: 10, exaggeration: 1 };
    const draw = (extra) => buildHorizonLayers({ field, region, page, cache, camera: { ...camera, ...extra }, algorithmIds: ['ridgeline'], algorithmOptions: {} }).buffers;
    const low = draw({ eye: 800 });
    const high = draw({ eye: 1400 });
    expect(high).not.toBe(low);
    expect(high.eye).toBe(1400);
    expect(low.eye).toBe(800);
    // The same eye again is the same, cached buffers.
    expect(draw({ eye: 800 })).toBe(low);
  });
});

describe('looking down from high up', () => {
  const W = 120, H = 180;
  const steep = createHorizonRegion({ lng: -7.6, lat: 40.3, heading: 0, pitch: 75, altitude: 3000, aspect: 1.5, maxDistance: 40000 });
  const hills = (depth, across) => 500 + 300 * Math.sin(depth / 400) * Math.cos(across / 500);

  it('fills the whole sheet with ground, and has no sky', () => {
    const field = fieldOn(steep, W, H, hills);
    const buffers = rasteriseHorizon(field, steep, { drawable, altitude: 3000, pitch: 75 });
    let filled = 0;
    for (let i = 0; i < buffers.ZC.length; ++i) if (buffers.ZC[i] < Infinity) filled += 1;
    expect(filled / buffers.ZC.length).toBeGreaterThan(0.98);
    for (const v of buffers.skyline) expect(!(v > 0.5)).toBe(true);
  });

  it('draws the ridge lines as profiles across the sheet, top to bottom', () => {
    const field = fieldOn(steep, W, H, hills);
    const { layers } = buildHorizonLayers({ field, region: steep, page, algorithmIds: ['ridgeline'], camera: { altitude: 3000, pitch: 75 } });
    expect(layers.map((l) => l.id)).toEqual(['ridgeline']);
    const lines = layers[0].polylines;
    expect(lines.length).toBeGreaterThan(20);
    // Every line runs across, not down: the profiles of a map seen from above.
    const ys = [];
    for (const line of lines) {
      const xs = line.filter((_, i) => i % 2 === 0);
      const yv = line.filter((_, i) => i % 2 === 1);
      if (Math.max(...xs) - Math.min(...xs) < 60) continue;
      expect(Math.max(...yv) - Math.min(...yv)).toBeLessThan(Math.max(...xs) - Math.min(...xs));
      ys.push(yv.reduce((a, b) => a + b) / yv.length);
    }
    // ...and they reach from near the top of the sheet to near the bottom.
    expect(Math.min(...ys)).toBeLessThan(drawable.y + drawable.height * 0.2);
    expect(Math.max(...ys)).toBeGreaterThan(drawable.y + drawable.height * 0.8);
  });
});

describe('depthLineDepths', () => {
  it('runs from near to far, more spread out at full distant detail', () => {
    const even = depthLineDepths(20, 400, 20000, 0);
    const proportional = depthLineDepths(20, 400, 20000, 1);
    for (const list of [even, proportional]) {
      for (let i = 1; i < list.length; ++i) expect(list[i]).toBeGreaterThan(list[i - 1]);
      expect(list[0]).toBeGreaterThan(400);
      expect(list[list.length - 1]).toBeLessThan(20000);
    }
    // Even on paper puts the middle line much nearer than proportional does.
    expect(even[10]).toBeLessThan(proportional[10]);
  });
});

describe('buildHorizonLayers', () => {
  const W = 120, H = 180;
  const hills = (depth, across) =>
    500 + 400 * Math.exp(-((depth - 6000) ** 2 + (across - 500) ** 2) / 2.5e6) + 900 * Math.exp(-((depth - 14000) ** 2 + (across + 2000) ** 2) / 1.5e7);
  const field = fieldOn(region, W, H, hills);

  const inside = (layers) => {
    for (const layer of layers) {
      for (const line of layer.polylines) {
        for (let i = 0; i < line.length; i += 2) {
          expect(line[i]).toBeGreaterThanOrEqual(drawable.x - 0.5);
          expect(line[i]).toBeLessThanOrEqual(drawable.x + drawable.width + 0.5);
          expect(line[i + 1]).toBeGreaterThanOrEqual(drawable.y - 0.5);
          expect(line[i + 1]).toBeLessThanOrEqual(drawable.y + drawable.height + 0.5);
        }
      }
    }
  };

  it('draws ridge lines and a skyline inside the drawable area', () => {
    const { layers } = buildHorizonLayers({ field, region, page, algorithmIds: ['ridgeline'] });
    const ids = layers.map((l) => l.id);
    expect(ids).toContain('ridgeline');
    expect(ids).toContain('skyline');
    expect(layers.find((l) => l.id === 'ridgeline').polylines.length).toBeGreaterThan(10);
    inside(layers);
  });

  it('splits into depth bands for separate pens', () => {
    const { layers } = buildHorizonLayers({ field, region, page, algorithmIds: ['ridgeline'], camera: { depthBands: 3 } });
    const ids = layers.map((l) => l.id);
    expect(ids).toEqual(expect.arrayContaining(['ridgeline-near', 'ridgeline-far']));
  });

  it('draws every algorithm the map views offer', () => {
    for (const id of ['contours', 'contours-by-level', 'tanaka', 'hillshade-hatching', 'hachures', 'streamlines']) {
      const { layers } = buildHorizonLayers({ field, region, page, algorithmIds: [id], camera: { skyline: false } });
      expect(layers.length, id).toBeGreaterThan(0);
      inside(layers);
    }
  });

  it('offers shading as dots, marked so the short-stroke filter leaves them', () => {
    const { layers } = buildHorizonLayers({
      field, region, page, algorithmIds: ['hillshade-hatching'], algorithmOptions: { toneStyle: 'dots' }, camera: { skyline: false },
    });
    expect(layers.every((l) => l.dots)).toBe(true);
  });

  it('draws a track where it is seen, and not behind the hill', () => {
    // A straight track running away from the camera through the near hill.
    const points = [];
    for (let d = 1000; d <= 12000; d += 100) {
      const { lng, lat } = region.sampleToLngLat(W, H, W / 2 + 4, region.rowOfDepth(H, d));
      points.push({ lon: lng, lat });
    }
    const drawn = (trackMode) => {
      const { layers } = buildHorizonLayers({
        field, region, page, algorithmIds: ['ridgeline'], tracks: [{ name: 'ride', points }], trackMode, camera: { skyline: false },
      });
      const track = layers.find((l) => l.label === 'ride');
      expect(track).toBeTruthy();
      inside([track]);
      return track.polylines.reduce((n, line) => n + polylineLength(line), 0);
    };
    // The hill rises above the eye, so everything past its crest is hidden:
    // hidden mode draws much less of the track than visible mode does.
    expect(drawn('hidden')).toBeLessThan(drawn('visible') * 0.8);
    expect(drawn('hidden')).toBeGreaterThan(5);
  });
});

describe('a camera aimed at the map centre', () => {
  // The merged view: the map's centre and zoom say what is framed, the look-down
  // angle says from where, and altitude only how strong the perspective is.
  const target = { lng: -7.6, lat: 40.3 };
  const W = 160, H = 240;
  const flat = () => 700;

  const aimed = (lookDown, altitude, frameWidth = 8000, heading = 25) => {
    const cam = cameraForTarget({ ...target, heading, lookDown, altitude, frameWidth });
    const r = createHorizonRegion({ ...cam, aspect: drawable.width / drawable.height, maxDistance: Math.max(40000, cam.targetAhead * 1.5) });
    return { cam, r };
  };

  for (const [lookDown, altitude] of [[10, 600], [35, 2000], [70, 5000], [89, 40000]]) {
    it(`puts the target in the middle of the sheet at ${lookDown} degrees`, () => {
      const { cam, r } = aimed(lookDown, altitude);
      const field = fieldOn(r, W, H, flat);
      const buffers = rasteriseHorizon(field, r, { drawable, altitude: cam.altitude, pitch: cam.pitch });
      const { x, y } = r.sampleFromLngLat(W, H, target.lng, target.lat);
      const p = buffers.project(x, y, 700);
      expect(p.u).toBeCloseTo(buffers.width / 2 - 0.5, 0);
      expect(Math.abs(p.v - (buffers.height / 2 - 0.5))).toBeLessThan(1.5);
    });
  }

  it('frames the map width across the sheet at the target, whatever the altitude', () => {
    for (const altitude of [3000, 8000, 20000]) {
      const { cam, r } = aimed(50, altitude, 6000, 0);
      const field = fieldOn(r, W, H, flat);
      const buffers = rasteriseHorizon(field, r, { drawable, altitude: cam.altitude, pitch: cam.pitch });
      // Points 3km either side of the target, across the view (east, heading 0).
      const metresPerLng = 111320 * Math.cos((target.lat * Math.PI) / 180);
      const edge = (east) => {
        const s = r.sampleFromLngLat(W, H, target.lng + east / metresPerLng, target.lat);
        return buffers.project(s.x, s.y, 700).u;
      };
      expect(edge(3000) - edge(-3000)).toBeCloseTo(buffers.width, -1);
    }
  });

  it('needs a longer lens the higher it is', () => {
    expect(aimed(45, 20000).cam.fov).toBeLessThan(aimed(45, 1000).cam.fov);
  });

  it('keeps the sampled ground close to the sheet when looking nearly straight down', () => {
    const { cam } = aimed(89, 40000);
    const extent = viewExtent({ ...cam, aspect: 1.5, maxDistance: 1e6 });
    // Ahead distances of the sampled band, against the ground the sheet spans.
    const span = extent.farDistance - extent.nearDistance;
    expect(span).toBeLessThan(cam.distance * Math.tan((cam.fov * Math.PI) / 180) * 3);
  });
});

describe('relief height in tilted views', () => {
  it('is full straight down and gone by 30 degrees', () => {
    expect(liftWeight(90)).toBe(1);
    expect(liftWeight(30)).toBe(0);
    expect(liftWeight(10)).toBe(0);
    expect(liftWeight(60)).toBeCloseTo(0.5, 5);
  });

  it('lifts higher ground further up the page', () => {
    const r = createHorizonRegion({ lng: -7.6, lat: 40.3, heading: 0, pitch: 85, altitude: 30000, fov: 10, aspect: 1.5 });
    const field = fieldOn(r, 80, 120, () => 500);
    const plain = rasteriseHorizon(field, r, { drawable, altitude: 30000, pitch: 85 });
    const lifted = rasteriseHorizon(field, r, { drawable, altitude: 30000, pitch: 85, liftMmPerMetre: 0.01, liftBase: 0 });
    const a = plain.project(40, 60, 1000);
    const b = lifted.project(40, 60, 1000);
    // 1000 m above the base at 0.01 mm a metre is 10 mm, at 4 px a mm.
    expect(a.v - b.v).toBeCloseTo(40, 3);
    expect(b.zc).toBeCloseTo(a.zc, 6);
  });
});

describe('the sea in the camera view', () => {
  // Land on one side, open water (elevation 0, as Terrarium gives it) on the
  // other. The plan view cuts the sea; the camera view once drew it as a plain.
  const W = 120, H = 180;
  const bay = (depth, across) => (across > 0 ? 300 + 200 * Math.sin(depth / 1500) : 0);
  const field = fieldOn(region, W, H, bay);
  const ink = (oceanLevel) => {
    const { layers } = buildHorizonLayers({
      field,
      region,
      page,
      algorithmIds: ['ridgeline'],
      algorithmOptions: oceanLevel === undefined ? {} : { oceanLevel },
      camera: { skyline: false },
    });
    return layers.flatMap((l) => l.polylines).reduce((sum, line) => sum + polylineLength(line), 0);
  };

  it('draws nothing over water at or below the ocean level', () => {
    const withSea = ink(undefined);
    const withoutSea = ink(0);
    expect(withoutSea).toBeGreaterThan(0);
    expect(withoutSea).toBeLessThan(withSea * 0.75);
  });
});

describe('the sea hides what is beyond the horizon', () => {
  // From 5 km up, over a sea at 0, the horizon is about 270 km off, and land
  // rising to 2,000 m (3,000 m exaggerated) shows over it out to about 480 km.
  // Cut, the sea used to be a hole the far land showed through: a Cape Town view
  // drew Namibia, 1,600 km off, beside the coast.
  const camera = { altitude: 5000, pitch: 2, fov: 60, skyline: false, curvature: 1, exaggeration: 1.5 };
  const far = createHorizonRegion({ lng: 18.5, lat: -34.9, heading: 0, fov: 60, pitch: 2, altitude: 5000, nearDistance: 2000, farDistance: 1000000 });
  const W = 120, H = 300;
  const ink = (landFrom) => {
    const rising = (depth) => (depth > landFrom ? Math.min(2000, ((depth - landFrom) / 100000) * 2000) : 0);
    const { layers } = buildHorizonLayers({
      field: fieldOn(far, W, H, rising),
      region: far,
      page,
      algorithmIds: ['ridgeline'],
      algorithmOptions: { oceanLevel: 0, rowCount: 80 },
      camera,
    });
    return layers.flatMap((l) => l.polylines).reduce((sum, line) => sum + polylineLength(line), 0);
  };

  it('draws land across the sea that is above its horizon', () => {
    expect(ink(150000)).toBeGreaterThan(0);
  });

  it('hides land the curve of the sea puts out of sight', () => {
    expect(ink(600000)).toBe(0);
  });
});

describe('bridgeGaps', () => {
  const run = (x0, x1, y = 0) => {
    const line = [];
    const step = x1 > x0 ? 1 : -1;
    for (let x = x0; x !== x1 + step; x += step) line.push(x, y);
    return line;
  };

  it('joins two pieces of a line across a gap narrower than the pen', () => {
    const out = bridgeGaps([run(0, 10), run(12, 20)], 3);
    expect(out).toEqual([[...run(0, 10), ...run(12, 20)]]);
  });

  it('leaves a gap wider than that alone', () => {
    const lines = [run(0, 10), run(14, 20)];
    expect(bridgeGaps(lines, 3)).toEqual(lines);
  });

  it('turns a piece round to join it end to end', () => {
    const out = bridgeGaps([run(0, 10), run(20, 12)], 3);
    expect(out).toEqual([[...run(0, 10), ...run(12, 20)]]);
  });

  it('chains several pieces into one line, closest gaps first', () => {
    const out = bridgeGaps([run(24, 30), run(0, 10), run(12, 22)], 3);
    expect(out).toHaveLength(1);
    expect(out[0].length / 2).toBe(11 + 11 + 7);
  });

  it('does not join ends that point away from each other', () => {
    // A hairpin: the second piece comes back above the first.
    const lines = [run(0, 10), run(10, 0, 2)];
    expect(bridgeGaps(lines, 3)).toEqual(lines);
  });

  it('never closes a line on itself', () => {
    const ring = [0, 0, 10, 0, 10, 10, 0, 10, 0, 1];
    expect(bridgeGaps([ring], 3)).toEqual([ring]);
  });

  it('changes nothing at 0, and does not modify its input', () => {
    const lines = [run(0, 10), run(11, 20)];
    const copy = lines.map((l) => l.slice());
    expect(bridgeGaps(lines, 0)).toBe(lines);
    bridgeGaps(lines, 3);
    expect(lines).toEqual(copy);
  });
});

describe('horizonReach', () => {
  it('is unbounded on flat ground', () => {
    expect(horizonReach({ altitude: 30000, curvature: 0 }, 0)).toBe(Infinity);
  });

  it('bounds a high view well short of a 3,000 km limit', () => {
    const reach = horizonReach({ altitude: 29494, exaggeration: 1.5, curvature: 1 }, 0);
    expect(reach).toBeGreaterThan(1.2e6);
    expect(reach).toBeLessThan(1.3e6);
  });

  it('is never nearer than the real horizon, whatever the ground under the camera', () => {
    const drop = (1 - 0.13) / (2 * 6371000);
    for (const g of [0, 1500, 4000, 8849]) {
      for (const x of [0.5, 1, 1.5, 5]) {
        const eyeAbove = g + 1000 - (g + (0 - g) * x);
        const peakAbove = (8849 - 0) * x;
        const real = Math.sqrt(eyeAbove / drop) + Math.sqrt(peakAbove / drop);
        expect(horizonReach({ altitude: 1000, exaggeration: x, curvature: 1 }, 0)).toBeGreaterThanOrEqual(real - 1e-6);
      }
    }
  });
});

describe('contourTiers', () => {
  const ramp = (perPixel, w = 20, h = 20) => {
    const Z = new Float32Array(w * h);
    for (let v = 0; v < h; ++v) for (let u = 0; u < w; ++u) Z[v * w + u] = v * perPixel;
    return Z;
  };

  it('keeps every level where they are far enough apart on the paper', () => {
    // 0.25 m per pixel and a 1 m interval: contours are 4 pixels apart.
    const tiers = contourTiers(ramp(0.25), 20, 20, 1, 4);
    expect(tiers[10 * 20 + 10]).toBe(0);
  });

  it('merges levels where they would close up', () => {
    // 1 m per pixel: one pixel apart, and 4 are wanted, so every fourth level.
    expect(contourTiers(ramp(1), 20, 20, 1, 4)[10 * 20 + 10]).toBe(2);
    // 2 m per pixel: every eighth.
    expect(contourTiers(ramp(2), 20, 20, 1, 4)[10 * 20 + 10]).toBe(3);
  });

  it('marks pixels without ground', () => {
    const Z = ramp(1);
    Z[5] = -Infinity;
    expect(contourTiers(Z, 20, 20, 1, 4)[5]).toBe(255);
  });
});

describe('thinCrowded', () => {
  it('keeps strokes that are far enough apart exactly as they were', () => {
    const lines = [[0, 0, 10, 0], [0, 5, 10, 5]];
    const out = thinCrowded(lines, 1);
    expect(out).toHaveLength(2);
    expect(out[0]).toBe(lines[0]);
    expect(out[1]).toBe(lines[1]);
  });

  it('drops the shorter of two strokes laid on top of each other', () => {
    const long = [0, 0, 20, 0];
    const short = [5, 0.2, 10, 0.2];
    const out = thinCrowded([short, long], 1);
    expect(out).toEqual([long]);
  });

  it('cuts a stroke only where it crowds another', () => {
    const long = [0, 0, 20, 0];
    // Runs alongside the long stroke for the first half, then leaves it.
    const bent = [0, 0.2, 8, 0.2, 12, 6];
    const out = thinCrowded([long, bent], 1);
    expect(out).toContain(long);
    const rest = out.filter((l) => l !== long);
    expect(rest.length).toBe(1);
    // What is left is the part that left the long stroke.
    expect(rest[0][0]).toBeGreaterThan(7);
  });

  it('does nothing without a gap', () => {
    const lines = [[0, 0, 10, 0], [0, 0.1, 10, 0.1]];
    expect(thinCrowded(lines, 0)).toBe(lines);
  });
});

describe('Earth curvature', () => {
  it('drops far ground below where flat ground would put it', () => {
    const region = createHorizonRegion({ lng: 0, lat: 40, heading: 0, fov: 45, pitch: 5, altitude: 12000, aspect: 1.5, maxDistance: 600000 });
    const field = fieldOn(region, 40, 60, () => 0);
    const at = (curvature) => rasteriseHorizon(field, region, { drawable, altitude: 12000, curvature }).project(20, 0, 0);
    const round = at(1);
    const flat = at(0);
    expect(round.v).toBeGreaterThan(flat.v);
  });
});

describe('depthLinesBySpacing', () => {
  // A level-ground view: a line's place on the page is the reciprocal of its depth.
  const vOf = (e) => 1000 - 4e5 / e;

  it('keeps every line at least the spacing from the last', () => {
    const depths = depthLinesBySpacing(500, 20000, 8, vOf);
    expect(depths.length).toBeGreaterThan(5);
    for (let i = 1; i < depths.length; ++i) {
      expect(Math.abs(vOf(depths[i]) - vOf(depths[i - 1]))).toBeGreaterThanOrEqual(8 - 1e-9);
      expect(depths[i]).toBeGreaterThan(depths[i - 1]);
    }
  });

  it('puts more lines in where the spacing is smaller', () => {
    expect(depthLinesBySpacing(500, 20000, 4, vOf).length).toBeGreaterThan(depthLinesBySpacing(500, 20000, 16, vOf).length);
  });

  it('gives a far range as many lines as the paper has room for, not fewer', () => {
    // The last 20 percent of the page is the far range; it should hold about a fifth of the lines.
    const depths = depthLinesBySpacing(500, 20000, 8, vOf);
    const top = vOf(20000);
    const far = depths.filter((e) => vOf(e) < top + 0.2 * (vOf(500) - top));
    expect(far.length / depths.length).toBeGreaterThan(0.15);
  });

  it('never asks for more than the cap', () => {
    expect(depthLinesBySpacing(500, 20000, 0.01, vOf).length).toBeLessThanOrEqual(MAX_RIDGE_LINES);
  });

  it('skips depths behind the camera', () => {
    expect(depthLinesBySpacing(500, 20000, 8, () => null)).toEqual([]);
  });
});

describe('masks in the camera view', () => {
  const W = 120, H = 180;
  // Seen at 35 degrees below level, over a cone 1000 m high at (6000 m ahead, 0 across).
  const tilted = createHorizonRegion({ lng: -7.6, lat: 40.3, heading: 0, pitch: 35, altitude: 3000, aspect: 1.5, maxDistance: 40000 });
  const camera = { altitude: 3000, pitch: 35 };
  const cone = (depth, across) => 1000 * Math.max(0, 1 - Math.hypot(depth - 6000, across) / 5000);
  const field = fieldOn(tilted, W, H, cone);
  const draw = (layer, extra = {}) =>
    buildHorizonLayers({ field, region: tilted, page, layers: [layer], sheetOptions: {}, camera, ...extra });
  const contours = (mask) => ({ id: 'L1', technique: 'contours', options: { interval: 100 }, pens: {}, ...(mask === undefined ? {} : { mask }) });
  const band = { mode: 'include', elevation: [250, 650], slope: null, polygons: [] };

  /** The elevation under each point of every line drawn, read back through the buffers. */
  function elevationsUnder(result) {
    const { buffers } = result;
    const out = [];
    for (const layer of result.layers) {
      if (layer.id === 'skyline') continue;
      for (const line of layer.polylines) {
        for (let i = 0; i < line.length; i += 2) {
          const u = Math.round((line[i] - drawable.x) * buffers.pxPerMm - 0.5);
          const v = Math.round((line[i + 1] - drawable.y) * buffers.pxPerMm - 0.5);
          const at = Math.min(buffers.height - 1, Math.max(0, v)) * buffers.width + Math.min(buffers.width - 1, Math.max(0, u));
          const x = Math.round(buffers.FX[at]);
          const y = Math.round(buffers.FY[at]);
          if (!isNoData(buffers.FX[at])) out.push(field.data[y * W + x]);
        }
      }
    }
    return out;
  }

  it('keeps the lines inside an elevation band and nothing outside it', () => {
    const free = elevationsUnder(draw(contours(null)));
    expect(free.some((e) => e < 150)).toBe(true);
    expect(free.some((e) => e > 750)).toBe(true);
    const masked = elevationsUnder(draw(contours(band)));
    expect(masked.length).toBeGreaterThan(20);
    // A sample's elevation differs from the line's level by the slope across a pixel.
    for (const e of masked) {
      expect(e).toBeGreaterThan(250 - 60);
      expect(e).toBeLessThan(650 + 60);
    }
  });

  it('draws the rest of the sheet when the band is excluded', () => {
    const masked = elevationsUnder(draw(contours({ ...band, mode: 'exclude' })));
    expect(masked.length).toBeGreaterThan(20);
    for (const e of masked) expect(e < 250 + 60 || e > 650 - 60).toBe(true);
    expect(masked.some((e) => e < 150)).toBe(true);
    expect(masked.some((e) => e > 750)).toBe(true);
  });

  it('cuts a line where the mask begins instead of dropping it whole', () => {
    // A ridge line across the cone climbs over 450 m in the middle: only that
    // stretch goes, and the rest of the line, each side of it, stays.
    const ridges = (mask) => ({ id: 'L1', technique: 'ridgeline', options: { rowCount: 30 }, pens: {}, ...(mask === undefined ? {} : { mask }) });
    const length = (result) => result.layers.find((l) => l.id.startsWith('ridgeline')).polylines.reduce((n, line) => n + polylineLength(line), 0);
    const free = draw(ridges(null));
    const masked = draw(ridges({ mode: 'include', elevation: [null, 450], slope: null, polygons: [] }));
    expect(length(masked)).toBeLessThan(length(free));
    expect(length(masked)).toBeGreaterThan(0.5 * length(free));
    for (const e of elevationsUnder(masked)) expect(e).toBeLessThan(450 + 60);
  });

  it('does not change a layer without a mask, or with one that limits nothing', () => {
    const plain = draw(contours(undefined)).layers;
    expect(draw(contours(null)).layers).toEqual(plain);
    expect(draw(contours({ mode: 'exclude', elevation: null, slope: null, polygons: [] })).layers).toEqual(plain);
  });

  it('leaves the skyline alone', () => {
    // A level view, where the far hills against the sky make a skyline.
    const level = fieldOn(region, W, H, (depth, across) =>
      500 + 400 * Math.exp(-((depth - 6000) ** 2 + (across - 500) ** 2) / 2.5e6) + 900 * Math.exp(-((depth - 14000) ** 2 + (across + 2000) ** 2) / 1.5e7));
    const skyline = (mask) => buildHorizonLayers({ field: level, region, page, sheetOptions: {}, layers: [contours(mask)] })
      .layers.find((l) => l.id === 'skyline');
    const free = skyline(null);
    expect(free).toBeTruthy();
    expect(skyline({ mode: 'include', elevation: [800, null], slope: null, polygons: [] })).toEqual(free);
    expect(skyline({ mode: 'exclude', elevation: [800, null], slope: null, polygons: [] })).toEqual(free);
  });

  it('masks one layer and not another', () => {
    const result = buildHorizonLayers({
      field, region: tilted, page, sheetOptions: {}, camera,
      layers: [{ ...contours(band), id: 'L1' }, { ...contours(null), id: 'L2' }],
    });
    const under = (suffix) => elevationsUnder({ ...result, layers: result.layers.filter((l) => l.id.endsWith(suffix)) });
    expect(Math.max(...under('@L1'))).toBeLessThan(650 + 60);
    expect(Math.max(...under('@L2'))).toBeGreaterThan(750);
  });

  it('is not remembered across masks: a changed mask changes the lines', () => {
    const cache = createRenderCache();
    const a = draw(contours(band), { cache }).layers;
    const b = draw(contours({ ...band, elevation: [650, 1000] }), { cache }).layers;
    expect(b).not.toEqual(a);
    expect(draw(contours(band), { cache }).layers).toEqual(a);
  });
});
