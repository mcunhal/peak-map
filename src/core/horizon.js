/**
 * The aircraft view: the land seen from a camera in the air, in perspective.
 *
 * Everything else in this app draws the map from above and lifts the relief off
 * it. This draws what a camera actually sees, at any altitude and any angle
 * down: from a few hundred metres up looking at the horizon — near hills large,
 * far ranges small and stacked behind one another, the sky above — through a
 * steep look down from high up, to nearly straight down, where it becomes the
 * map view's ridge-line profiles drawn in true perspective.
 *
 * It works by rendering the view once into screen buffers and then drawing every
 * layer from them, rather than drawing each layer and projecting it:
 *
 *   1. The field (see `horizonRegion.js`) is a mesh of ground. Every sample is
 *      projected through a real pitched camera and every cell drawn as two
 *      triangles into a depth buffer, so each pixel keeps the nearest ground
 *      that reaches it.
 *   2. Each pixel records which ground it shows (field column and row), its
 *      elevation, its distance from the camera and how far ahead it is.
 *   3. Every layer is then an isoline of one of those buffers. Lines of equal
 *      distance ahead are the ridge lines; lines of equal elevation are the
 *      contours; the shading reads how dark the visible ground is. A track is
 *      drawn where the pixel it projects to shows the ground it is on.
 *
 * Because every layer comes from the same buffers they cannot disagree about
 * where the ground is, and hidden-line removal costs nothing: ground that is
 * hidden never reaches a buffer.
 *
 * Where nearer ground hides farther ground, two neighbouring pixels show ground
 * far apart. Such an edge is found from a jump in distance that its neighbours
 * do not share, and the far side is left blank for half a millimetre: the gap a
 * pen-and-ink artist leaves where a line passes behind a ridge, and what stops
 * every line that grazes a silhouette from drawing a row of slivers along it.
 */
import { createHeightField, isNoData, NODATA, computeRange, cutSea } from './heightField';
import { cacheKey, memoOrCompute, GEOMETRY_PRECISION } from './renderCache';
import { maskCriteria, maskBitmap } from './mask';
import { sampleGrid, computeDarkness } from './derived';
import { contourLevels, chooseLevels, smoothedShadeClasses } from './algorithms/contours';
import { blurGrid, chaikin } from './smooth';
import { stipple, dotsAsPolylines } from './algorithms/tone';
import { renderTerrain, getAlgorithm } from './algorithms/index';
import { seaPenOptions } from './algorithms/sea';
import { splitByVisibility } from './scene';
import { heightAt } from './variables';
import { buildLayers } from './layers';
import { LINE_STYLES } from './dash';
import { DEFAULT_PEN, layersFromLegacy, layerRecord } from './layerRecords';
import { MILLIMETRE_OPTIONS } from './composite';

// Field-sized results (cuts, smoothed fields, raster buffers) are kept few per owner.
const BULKY = { bulky: true };

export const EARTH_RADIUS = 6371000;
// The paper spacing, in millimetres, that Distant detail 0.5 lets terrain lines
// close up to. Twice that at 0, none at 1.
const RELAXED_SPACING_MM = 1.5;
// Algorithms placed on the ground whose lines thin out where they crowd.
const CROWDING = new Set(['streamlines', 'streamlines-contour', 'hachures', 'hachures-lehmann', 'curvature', 'cast-shadow', 'cross-hatch', 'rock-scree']);
// The sizes the ground-computed path always converts, with the millimetres each
// falls back to when the layer does not carry it. Any other key of the map
// view's MILLIMETRE_OPTIONS is converted only when the layer carries it.
const GENERIC_MM = { separation: 4, minStroke: 0.8, maxStroke: 3.5, gap: 1.2, spacing: 0.9, hachureSpacing: 1.1 };
// Standard terrestrial refraction: light bends with the Earth and lifts distant
// ground by about a seventh of the curvature drop.
export const REFRACTION = 0.13;
const DEG = Math.PI / 180;

// Millimetres: ridge-line pieces closer than this are one line (`bridgeGaps`).
export const RIDGE_BRIDGE_GAP = 1;

/** Defaults for the camera, in the units the app sends. */
export const HORIZON_DEFAULTS = {
  altitude: 300,
  fov: 60,
  // Degrees below level. About 10 puts the horizon a fifth of the way down an
  // A3 landscape sheet.
  pitch: 10,
  maxDistance: 40000,
  exaggeration: 1.5,
  distantDetail: 0.5,
  skyline: true,
  depthBands: 1,
  pxPerMm: 4,
  // Metres on the ground: about the elevation data's own pixel.
  smoothing: 15,
  // Millimetres of clear paper where a line passes behind a ridge.
  halo: 0.5,
  // How much of the Earth's curvature to keep, 0 to 1. At 1 the ground falls away
  // below the horizon as it does for a real camera, so a coast 600 km off from
  // 12 km up is hidden. At 0 the ground is flat, and everything out to the max
  // distance can be drawn, which is what a map of a far coast wants.
  curvature: 1,
  // How big a jump in distance between neighbouring pixels counts as one thing
  // hiding another: this share of the distance, plus this many times the
  // steps either side of it (so steep ground, which changes fast but smoothly,
  // is not cut).
  occlusionStep: 0.004,
  occlusionRamp: 3,
};

// The highest and lowest ground anywhere, in metres: bounds for `horizonReach`,
// which is worked out before any elevation is loaded.
const HIGHEST_GROUND = 8849;
const DEEPEST_GROUND = -10935;

/**
 * The farthest ground the camera could possibly see over the Earth's curve, in
 * metres ahead, or Infinity when the ground is flat (curvature 0).
 *
 * In the curve `rasteriseHorizon` draws (a parabola, `drop` per metre squared),
 * an eye `a` above the lowest surface sees ground `b` above it no farther than
 * sqrt(a / drop) + sqrt(b / drop). The lowest surface is the sea once it is cut
 * (it hides what is beyond it: see `water` there), or the deepest seabed if not.
 * Nothing is known yet about the ground here, so the ground under the camera,
 * which exaggeration stretches about, and the highest peak are taken at their
 * worst: this never clips anything visible, it only stops sampling, and paying
 * tiles and rows for, ground the curve hides. A view at 3,000 km from 29 km up
 * kept two thirds of its far range past this.
 *
 * @param {object} camera - `altitude` (above the ground under it), or an absolute
 *   `eye`; `exaggeration`; `curvature`
 * @param {number} [seaLevel] - the cut ocean level, if the sea is cut
 */
export function horizonReach({ altitude, eye, exaggeration = 1, curvature = HORIZON_DEFAULTS.curvature }, seaLevel) {
  const drop = (Math.min(1, Math.max(0, curvature)) * (1 - REFRACTION)) / (2 * EARTH_RADIUS);
  if (!(drop > 0)) return Infinity;
  const lowest = Number.isFinite(seaLevel) ? Math.max(seaLevel, DEEPEST_GROUND) : DEEPEST_GROUND;
  const x = Math.max(0, exaggeration);
  // Heights are exaggerated about the ground under the camera, g: a height z is
  // drawn at g + (z - g) x. The eye above the lowest surface is linear in g, so
  // its worst is at one end of g's range.
  const eyeAbove = (g) => (Number.isFinite(eye) ? eye : g + altitude) - (g + (lowest - g) * x);
  const a = Math.max(eyeAbove(lowest), eyeAbove(HIGHEST_GROUND));
  const b = (HIGHEST_GROUND - lowest) * x;
  if (!(a > 0)) return Infinity;
  return Math.sqrt(a / drop) + Math.sqrt(Math.max(0, b) / drop);
}

/**
 * Smooth a horizon field by a distance on the ground.
 *
 * Across a row the samples are (distance from the pivot) x the step in slope
 * apart; down a column they are that distance x the step in its log. Both
 * shrink towards the camera, so a fixed width in metres is many samples in
 * front and a fraction of one far away, where nothing happens. Gaussian,
 * separable, and blind to holes like `blurField`.
 */
export function smoothByDistance(field, region, metres) {
  if (!(metres > 0)) return field;
  const { width: W, height: H } = field;
  const src = field.data;
  const across = new Float32Array(W * H);
  const out = new Float32Array(W * H);
  const slopeStep = (2 * region.slopeMax) / W;
  const logStep = Math.log(region.camera.farPivot / region.camera.nearPivot) / H;
  const maxSigma = Math.max(W, H) / 8;

  const pass = (input, output, along) => {
    for (let y = 0; y < H; ++y) {
      const e = region.pivotAt(H, y);
      const sigma = Math.min(maxSigma, metres / (e * (along ? slopeStep : logStep)));
      if (!(sigma > 0.35)) {
        for (let x = 0; x < W; ++x) output[y * W + x] = input[y * W + x];
        continue;
      }
      const radius = Math.ceil(sigma * 3);
      const weights = new Float64Array(radius + 1);
      for (let k = 0; k <= radius; ++k) weights[k] = Math.exp(-(k * k) / (2 * sigma * sigma));
      for (let x = 0; x < W; ++x) {
        const i = y * W + x;
        if (isNoData(input[i])) {
          output[i] = NODATA;
          continue;
        }
        let sum = 0;
        let total = 0;
        for (let k = -radius; k <= radius; ++k) {
          const xx = along ? x + k : x;
          const yy = along ? y : y + k;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          const value = input[yy * W + xx];
          if (isNoData(value)) continue;
          const w = weights[k < 0 ? -k : k];
          sum += value * w;
          total += w;
        }
        output[i] = sum / total;
      }
    }
  };
  pass(src, across, true);
  pass(across, out, false);
  return createHeightField({ width: W, height: H, data: out, bbox: field.bbox, region: field.region });
}

/**
 * The slope of the ground under each sample, in metres per metre.
 *
 * Neighbouring samples are not a fixed distance apart: across a row they are
 * (distance from the pivot) x the step in slope, and down a column they move
 * along a line through the pivot, which shifts sideways as well as away. Taking
 * the derivatives in the field's own coordinates and converting gives the slope
 * in true ground directions: x to the right of the view, y towards the viewer —
 * the same frame `computeHillshade` assumes, with "north" straight ahead.
 */
export function horizonGradient(field, region) {
  const { width, height } = field;
  const dzdx = new Float32Array(width * height);
  const dzdy = new Float32Array(width * height);
  const valid = new Uint8Array(width * height);

  for (let y = 0; y < height; ++y) {
    const e = region.pivotAt(height, y);
    const yA = Math.max(0, y - 1);
    const yB = Math.min(height - 1, y + 1);
    const run = region.pivotAt(height, yB) - region.pivotAt(height, yA);
    for (let x = 0; x < width; ++x) {
      const i = y * width + x;
      const xA = Math.max(0, x - 1);
      const xB = Math.min(width - 1, x + 1);
      const left = field.get(xA, y);
      const right = field.get(xB, y);
      const far = field.get(x, yA);
      const near = field.get(x, yB);
      if (isNoData(left) || isNoData(right) || isNoData(far) || isNoData(near)) continue;
      const slope = region.slopeAt(width, x);
      const runAcross = e * (region.slopeAt(width, xB) - region.slopeAt(width, xA));
      const across = (right - left) / runAcross;
      // Down a column the ground moves by (slope, 1) per metre from the pivot.
      const ahead = (near - far) / run - slope * across;
      dzdx[i] = across;
      dzdy[i] = -ahead;
      valid[i] = 1;
    }
  }
  return { width, height, dzdx, dzdy, valid };
}

/** Elevation of the ground under the camera. */
function groundUnderCamera(field, region) {
  const W = field.width;
  const H = field.height;
  // A camera aimed at a point stands its altitude above the ground *there*;
  // otherwise above the ground under it. The camera's foot is in the field when
  // it looks down steeply enough; otherwise the nearest row is the best there is.
  const ahead = Number.isFinite(region.camera.targetAhead) ? region.camera.targetAhead : 0;
  const footRow = region.rowOfDepth(H, ahead);
  const row = Number.isFinite(footRow) && footRow >= 0 && footRow <= H - 1 ? Math.round(footRow) : H - 1;
  const values = [];
  for (let x = Math.floor(W * 0.45); x <= Math.ceil(W * 0.55); ++x) {
    const v = field.get(x, row);
    if (!isNoData(v)) values.push(v);
  }
  if (values.length) {
    values.sort((a, b) => a - b);
    return values[values.length >> 1];
  }
  const range = computeRange(field);
  return range.isEmpty ? 0 : range.minHeight;
}

/**
 * Render the view into screen buffers.
 *
 * Buffer coordinates are pixel indices: pixel (u, v) is centred on (u, v), and
 * `toMm` takes them to the page.
 *
 * @param {object} field  - sampled on a horizon region
 * @param {object} region - from createHorizonRegion
 * @param {object} options
 * @param {object} options.drawable - {x, y, width, height} in mm
 * @param {number} [options.eye] - the eye's elevation in metres, absolute. Without
 *   it the eye stands `altitude` above `ground`. It is part of the buffers' cache
 *   key in `buildHorizonLayers` (via the camera), so a different eye never reuses them.
 * @returns {object} buffers and the projection that made them
 */
export function rasteriseHorizon(field, region, options) {
  const {
    drawable,
    pxPerMm = HORIZON_DEFAULTS.pxPerMm,
    altitude = HORIZON_DEFAULTS.altitude,
    exaggeration = HORIZON_DEFAULTS.exaggeration,
  } = options;
  const pitch = Number.isFinite(options.pitch) ? options.pitch : region.camera.pitch;
  const W = field.width;
  const H = field.height;
  const bw = Math.max(2, Math.round(drawable.width * pxPerMm));
  const bh = Math.max(2, Math.round(drawable.height * pxPerMm));
  const focal = (bw / 2) / region.halfTan;
  const sin = Math.sin(pitch * DEG);
  const cos = Math.cos(pitch * DEG);
  const ground = groundUnderCamera(field, region);
  // An absolute eye (a camera placed above sea level) replaces ground + altitude.
  // `ground` still comes from `groundUnderCamera`: it is the exaggeration base.
  const eye = Number.isFinite(options.eye) ? options.eye : ground + altitude;
  const curvature = Number.isFinite(options.curvature) ? Math.min(1, Math.max(0, options.curvature)) : HORIZON_DEFAULTS.curvature;
  const drop = (curvature * (1 - REFRACTION)) / (2 * EARTH_RADIUS);
  const nearClip = 1;
  // Relief lifted straight up the page, in buffer pixels per metre above
  // `liftBase`: the map view's Relief height, carried into tilted views so a
  // nearly straight-down camera draws what the map view draws. It moves where
  // things land on the paper but not their distance, so the z-buffer still
  // decides what hides what.
  const lift = Number.isFinite(options.liftMmPerMetre) ? options.liftMmPerMetre * pxPerMm : 0;
  const liftBase = Number.isFinite(options.liftBase) ? options.liftBase : 0;

  /**
   * Where a ground point lands: buffer column, row, and distance along the
   * camera's axis. Null behind the camera.
   */
  const project = (fx, fy, z) => {
    const e = region.pivotAt(H, fy);
    const ahead = e - region.camera.pivot;
    const across = e * region.slopeAt(W, fx);
    const height = ground + (z - ground) * exaggeration - (ahead * ahead + across * across) * drop;
    const dz = height - eye;
    const zc = ahead * cos - dz * sin;
    if (!(zc > nearClip)) return null;
    const yc = ahead * sin + dz * cos;
    return {
      u: bw / 2 + (focal * across) / zc - 0.5,
      v: bh / 2 - (focal * yc) / zc - 0.5 - (lift ? lift * (z - liftBase) : 0),
      zc,
    };
  };

  // The sea, once cut, is a hole in the field, but it is still a surface: with
  // the Earth's curve it is what hides land beyond the horizon. Without it, land
  // 1,600 km off showed through the Atlantic beside a coast 200 km away and cut
  // every ridge line along the shore. Water samples are projected at the sea's
  // level and rasterised into the depth buffer only, so they hide what is behind
  // them and draw nothing.
  const water = options.water || null;
  const waterLevel = Number.isFinite(options.waterLevel) ? options.waterLevel : 0;

  // Every sample, projected once.
  const n = W * H;
  const PU = new Float32Array(n);
  const PV = new Float32Array(n);
  const PZ = new Float32Array(n).fill(NaN);
  for (let y = 0; y < H; ++y) {
    for (let x = 0; x < W; ++x) {
      const i = y * W + x;
      const z = water && water[i] ? waterLevel : field.data[i];
      if (isNoData(z)) continue;
      const p = project(x, y, z);
      if (!p) continue;
      PU[i] = p.u;
      PV[i] = p.v;
      PZ[i] = p.zc;
    }
  }

  const size = bw * bh;
  const FX = new Float32Array(size).fill(NODATA);
  const FY = new Float32Array(size).fill(NODATA);
  const Z = new Float32Array(size).fill(NODATA);
  const D = new Float32Array(size).fill(NODATA);
  const ZC = new Float32Array(size).fill(Infinity);
  // Pixels where the nearest thing is the sea.
  const wet = water ? new Uint8Array(size) : null;
  // The top of the ground in each column, exactly rather than to the pixel: the
  // skyline is drawn from it, and a heavy pen shows a pixel staircase.
  const top = new Float32Array(bw).fill(Infinity);
  // Whether that top is only where the sampled ground ends: its sides, or its
  // far edge when that is not the view's limit. That is not a skyline.
  const topIsEdge = new Uint8Array(bw);
  const farIsLimit = region.camera.farIsLimit !== false;

  const besideHole = (i) => {
    const x = i % W;
    const y = (i - x) / W;
    return (
      (x > 0 && isNoData(field.data[i - 1])) ||
      (x < W - 1 && isNoData(field.data[i + 1])) ||
      (y > 0 && isNoData(field.data[i - W])) ||
      (y < H - 1 && isNoData(field.data[i + W]))
    );
  };

  const triangle = (a, b, c) => {
    const za = PZ[a], zb = PZ[b], zc = PZ[c];
    if (!(za > 0 && zb > 0 && zc > 0)) return;
    const ua = PU[a], ub = PU[b], uc = PU[c];
    const va = PV[a], vb = PV[b], vc = PV[c];
    const minU = Math.min(ua, ub, uc);
    const maxU = Math.max(ua, ub, uc);
    const minV = Math.min(va, vb, vc);
    const maxV = Math.max(va, vb, vc);
    const ax = a % W;
    const ay = (a - ax) / W;
    // A triangle with any corner in the sea is sea: it only hides, and is no skyline.
    const sea = water !== null && (water[a] === 1 || water[b] === 1 || water[c] === 1);
    // Ground that ends at a hole in the data (the sea, once it is cut) ends
    // against nothing: that is a coast, not a silhouette against the sky.
    const edge = ax === 0 || ax >= W - 2 || (ay === 0 && !farIsLimit) || besideHole(a) || besideHole(b) || besideHole(c);
    if (maxU < 0 || minU > bw - 1 || maxV < 0 || minV > bh - 1) {
      // Above the sheet still counts for the skyline: it means there is no sky.
      if (!sea && maxV < 0 && maxU >= 0 && minU <= bw - 1) topOf(ua, va, ub, vb, uc, vc, minU, maxU, edge);
      return;
    }
    if (!sea) topOf(ua, va, ub, vb, uc, vc, minU, maxU, edge);

    const area = (ub - ua) * (vc - va) - (uc - ua) * (vb - va);
    if (Math.abs(area) < 1e-12) return;
    const u0 = Math.max(0, Math.ceil(minU));
    const u1 = Math.min(bw - 1, Math.floor(maxU));
    const v0 = Math.max(0, Math.ceil(minV));
    const v1 = Math.min(bh - 1, Math.floor(maxV));
    if (u0 > u1 || v0 > v1) return;

    const xa = a % W, ya = (a - xa) / W;
    const xb = b % W, yb = (b - xb) / W;
    const xc = c % W, yc = (c - xc) / W;
    const ea = region.pivotAt(H, ya), eb = region.pivotAt(H, yb), ec = region.pivotAt(H, yc);
    const ha = field.data[a], hb = field.data[b], hc = field.data[c];
    const inv = 1 / area;
    for (let v = v0; v <= v1; ++v) {
      for (let u = u0; u <= u1; ++u) {
        const w0 = ((ub - u) * (vc - v) - (uc - u) * (vb - v)) * inv;
        const w1 = ((uc - u) * (va - v) - (ua - u) * (vc - v)) * inv;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-7 || w1 < -1e-7 || w2 < -1e-7) continue;
        const depth = w0 * za + w1 * zb + w2 * zc;
        const i = v * bw + u;
        if (!(depth < ZC[i])) continue;
        ZC[i] = depth;
        if (sea) {
          wet[i] = 1;
          FX[i] = NODATA;
          FY[i] = NODATA;
          Z[i] = NODATA;
          D[i] = NODATA;
          continue;
        }
        if (wet) wet[i] = 0;
        FX[i] = w0 * xa + w1 * xb + w2 * xc;
        FY[i] = w0 * ya + w1 * yb + w2 * yc;
        Z[i] = w0 * ha + w1 * hb + w2 * hc;
        D[i] = w0 * ea + w1 * eb + w2 * ec;
      }
    }
  };

  /** Lower `top` to the highest point of a triangle in each column it spans. */
  function topOf(ua, va, ub, vb, uc, vc, minU, maxU, isEdge) {
    const u0 = Math.max(0, Math.ceil(minU));
    const u1 = Math.min(bw - 1, Math.floor(maxU));
    for (let u = u0; u <= u1; ++u) {
      const before = top[u];
      let best = before;
      const edge = (p, q, r, s) => {
        if ((p <= u && u <= r) || (r <= u && u <= p)) {
          const v = p === r ? Math.min(q, s) : q + ((u - p) / (r - p)) * (s - q);
          if (v < best) best = v;
        }
      };
      edge(ua, va, ub, vb);
      edge(ub, vb, uc, vc);
      edge(uc, vc, ua, va);
      if (best < before) {
        top[u] = best;
        topIsEdge[u] = isEdge ? 1 : 0;
      }
    }
  }

  for (let y = 0; y + 1 < H; ++y) {
    for (let x = 0; x + 1 < W; ++x) {
      const a = y * W + x;
      triangle(a, a + 1, a + W);
      triangle(a + 1, a + W + 1, a + W);
    }
  }

  // Occlusion edges. On continuous ground the distance to the camera changes
  // smoothly from pixel to pixel, even where it changes fast, as it does on
  // ground seen at a grazing angle. Where nearer ground hides farther ground it
  // jumps, and its neighbours on either side do not. The far side is cut, with
  // a halo running away from the edge.
  const cut = new Uint8Array(size);
  const halo = Math.max(1, Math.round((options.halo ?? HORIZON_DEFAULTS.halo) * pxPerMm));
  const has = (i) => ZC[i] < Infinity;
  const occlusionStep = options.occlusionStep ?? HORIZON_DEFAULTS.occlusionStep;
  const occlusionRamp = options.occlusionRamp ?? HORIZON_DEFAULTS.occlusionRamp;
  const scan = (start, stride, count) => {
    for (let k = 0; k + 1 < count; ++k) {
      const i = start + k * stride;
      const j = i + stride;
      if (!has(i) || !has(j)) continue;
      const step = ZC[j] - ZC[i];
      const before = k > 0 && has(i - stride) ? Math.abs(ZC[i] - ZC[i - stride]) : 0;
      const after = k + 2 < count && has(j + stride) ? Math.abs(ZC[j + stride] - ZC[j]) : 0;
      if (Math.abs(step) <= occlusionStep * Math.min(ZC[i], ZC[j]) + occlusionRamp * Math.max(before, after)) continue;
      // The far side, and onwards away from the near one.
      const farIndex = step > 0 ? k + 1 : k;
      const dir = step > 0 ? 1 : -1;
      for (let h = 0; h < halo; ++h) {
        const kk = farIndex + dir * h;
        if (kk < 0 || kk >= count) break;
        cut[start + kk * stride] = 1;
      }
    }
  };
  for (let v = 0; v < bh; ++v) scan(v * bw, 1, bw);
  for (let u = 0; u < bw; ++u) scan(u, bw, bh);
  for (let i = 0; i < size; ++i) {
    if (cut[i]) {
      FX[i] = NODATA;
      FY[i] = NODATA;
      Z[i] = NODATA;
      D[i] = NODATA;
    }
  }

  const skyline = new Float32Array(bw).fill(NaN);
  for (let u = 0; u < bw; ++u) {
    if (!(top[u] < Infinity) || topIsEdge[u]) continue;
    // Land whose top the sea hides (beyond the horizon) is not the skyline.
    const v = Math.round(top[u]);
    if (wet && v >= 0 && v < bh && wet[v * bw + u]) continue;
    skyline[u] = top[u];
  }

  return {
    width: bw,
    height: bh,
    pxPerMm,
    FX,
    FY,
    Z,
    D,
    ZC,
    skyline,
    ground,
    eye,
    project,
    /** Buffer pixel coordinates to page millimetres. */
    toMm: (u, v) => [drawable.x + (u + 0.5) / pxPerMm, drawable.y + (v + 0.5) / pxPerMm],
  };
}

/**
 * How coarse the contour interval has to be at each pixel for its lines to stay
 * `minGap` pixels apart, as a power of two: 0 keeps every level, 1 every second,
 * 2 every fourth.
 *
 * Contours are drawn at fixed heights, so on paper their spacing is the interval
 * over the slope as the camera sees it. Far away, and on ground seen at a
 * grazing angle, a metre of height is a fraction of a pixel and the lines run
 * together into a solid blob. Spacing on the paper is interval / |gradient of
 * the height buffer|, so the tier follows directly. The measure is blurred so
 * that rugged ground does not flip tiers from pixel to pixel and chop the lines.
 */
export function contourTiers(Z, bw, bh, interval, minGap, { blur = 0, maxTier = 6 } = {}) {
  const need = new Float32Array(bw * bh).fill(NODATA);
  const at = (u, v) => (u < 0 || v < 0 || u >= bw || v >= bh ? NODATA : Z[v * bw + u]);
  for (let v = 0; v < bh; ++v) {
    for (let u = 0; u < bw; ++u) {
      const c = Z[v * bw + u];
      if (isNoData(c)) continue;
      const slope = (a, b) => {
        // Central where both sides are ground, one-sided where only one is.
        if (!isNoData(a) && !isNoData(b)) return (b - a) / 2;
        if (!isNoData(b)) return b - c;
        if (!isNoData(a)) return c - a;
        return NaN;
      };
      const gx = slope(at(u - 1, v), at(u + 1, v));
      const gy = slope(at(u, v - 1), at(u, v + 1));
      if (Number.isNaN(gx) && Number.isNaN(gy)) continue;
      const g = Math.hypot(Number.isNaN(gx) ? 0 : gx, Number.isNaN(gy) ? 0 : gy);
      // log2 of how many intervals must be merged for the lines to clear minGap.
      need[v * bw + u] = Math.log2(Math.max(1e-6, (minGap * g) / interval));
    }
  }
  const smooth = blurGrid(need, bw, bh, blur);
  const tiers = new Uint8Array(bw * bh).fill(255);
  for (let i = 0; i < tiers.length; ++i) {
    const t = smooth[i];
    if (isNoData(t)) continue;
    tiers[i] = Math.max(0, Math.min(maxTier, Math.ceil(t - 1e-6)));
  }
  return tiers;
}

/**
 * Join the pieces of one line across gaps narrower than `gap`.
 *
 * A ridge line is cut wherever nearer ground hides it, and from high up most of
 * those cuts are slivers: a knoll a few hundred metres across, seen edge on,
 * hides less of the line behind it than the pen is wide, and the cut plus its
 * halo leaves a dash and a dot where the eye reads one line. Two ends are joined
 * when they are closer than `gap` and each points towards the other (within 90
 * degrees of its last step), closest pairs first; a line is never closed on
 * itself. Pieces of different lines are never joined: call this per level.
 *
 * @param {number[][]} lines - flat [x, y, x, y, ...] polylines, one isoline level
 * @param {number} gap       - the widest gap to close, in the lines' own units
 * @returns {number[][]} the joined lines; the input is not modified
 */
export function bridgeGaps(lines, gap) {
  const n = lines.length;
  if (!(gap > 0) || n < 2) return lines;
  // End k of line i is 2i (its start) or 2i + 1 (its end): where it is, and the
  // way it points, off the line.
  const where = (e) => {
    const line = lines[e >> 1];
    const last = line.length - 2;
    const [k, back] = e & 1 ? [last, Math.max(0, last - 2)] : [0, Math.min(last, 2)];
    return { x: line[k], y: line[k + 1], dx: line[k] - line[back], dy: line[k + 1] - line[back + 1] };
  };
  const ends = Array.from({ length: 2 * n }, (_, e) => where(e));
  const pairs = [];
  for (let a = 0; a < 2 * n; ++a) {
    const p = ends[a];
    for (let b = a + 1; b < 2 * n; ++b) {
      if (b >> 1 === a >> 1) continue;
      const q = ends[b];
      const cx = q.x - p.x;
      const cy = q.y - p.y;
      const d = Math.hypot(cx, cy);
      if (d > gap) continue;
      // Under a pixel apart, which way the ends point says nothing.
      if (d > 1 && (p.dx * cx + p.dy * cy <= 0 || -(q.dx * cx + q.dy * cy) <= 0)) continue;
      pairs.push([d, a, b]);
    }
  }
  if (!pairs.length) return lines;
  pairs.sort((s, t) => s[0] - t[0]);

  // Which chain each line is in, so no join closes a loop.
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const partner = new Int32Array(2 * n).fill(-1);
  for (const [, a, b] of pairs) {
    if (partner[a] !== -1 || partner[b] !== -1) continue;
    const ra = find(a >> 1);
    const rb = find(b >> 1);
    if (ra === rb) continue;
    parent[ra] = rb;
    partner[a] = b;
    partner[b] = a;
  }

  // Walk each chain from a free end. A line is entered at one end and left by
  // the other, reversed when it is entered at its end.
  const used = new Uint8Array(n);
  const out = [];
  const reversed = (line) => {
    const r = new Array(line.length);
    for (let k = 0; k < line.length; k += 2) {
      r[line.length - 2 - k] = line[k];
      r[line.length - 1 - k] = line[k + 1];
    }
    return r;
  };
  for (let start = 0; start < 2 * n; ++start) {
    if (used[start >> 1] || partner[start] !== -1) continue;
    let chain = [];
    let enter = start;
    while (enter !== -1) {
      const i = enter >> 1;
      used[i] = 1;
      const piece = enter & 1 ? reversed(lines[i]) : lines[i];
      chain = chain.length ? chain.concat(piece) : piece.slice();
      const leave = enter ^ 1;
      enter = partner[leave];
    }
    out.push(chain);
  }
  return out;
}

/**
 * Drop strokes where they crowd the ones already placed, so a far range of
 * streamlines or hatching thins out instead of running together.
 *
 * Longest first, so the lines that say the most win. Each stroke is walked at
 * half the gap; a sample within 0.7 of the gap of another stroke's sample is
 * crowded, and the stroke is cut there. A stroke with nothing crowded is
 * returned as it was, vertices and all.
 *
 * @param {number[][]} lines - flat [x, y, x, y, ...] polylines
 * @param {number} gap       - the least spacing wanted, in the lines' own units
 */
export function thinCrowded(lines, gap) {
  if (!(gap > 0) || lines.length < 2) return lines;
  const reach = gap * 0.7;
  const step = gap / 2;
  const grid = new Map();
  const key = (cx, cy) => cx * 100003 + cy;
  const crowded = (x, y, id) => {
    const cx = Math.floor(x / reach);
    const cy = Math.floor(y / reach);
    for (let dy = -1; dy <= 1; ++dy) {
      for (let dx = -1; dx <= 1; ++dx) {
        const cell = grid.get(key(cx + dx, cy + dy));
        if (!cell) continue;
        for (let k = 0; k < cell.length; k += 3) {
          if (cell[k + 2] !== id && Math.hypot(cell[k] - x, cell[k + 1] - y) < reach) return true;
        }
      }
    }
    return false;
  };
  const place = (x, y, id) => {
    const k = key(Math.floor(x / reach), Math.floor(y / reach));
    const cell = grid.get(k);
    if (cell) cell.push(x, y, id);
    else grid.set(k, [x, y, id]);
  };
  const lengthOf = (line) => {
    let s = 0;
    for (let i = 2; i < line.length; i += 2) s += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
    return s;
  };

  const order = lines.map((line, id) => ({ id, length: lengthOf(line) })).sort((a, b) => b.length - a.length);
  const kept = new Array(lines.length);
  for (const { id } of order) {
    const line = lines[id];
    const samples = [];
    for (let i = 0; i + 1 < line.length; i += 2) {
      if (i === 0) {
        samples.push(line[0], line[1]);
        continue;
      }
      const x0 = line[i - 2], y0 = line[i - 1], x1 = line[i], y1 = line[i + 1];
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
      for (let s = 1; s <= n; ++s) samples.push(x0 + ((x1 - x0) * s) / n, y0 + ((y1 - y0) * s) / n);
    }
    const ok = [];
    let all = true;
    for (let i = 0; i < samples.length; i += 2) {
      const good = !crowded(samples[i], samples[i + 1], id);
      ok.push(good);
      if (!good) all = false;
    }
    for (let i = 0; i < ok.length; ++i) if (ok[i]) place(samples[i * 2], samples[i * 2 + 1], id);
    if (all) {
      kept[id] = [line];
      continue;
    }
    const runs = [];
    let run = [];
    const flush = () => {
      if (run.length >= 4 && lengthOf(run) >= gap) runs.push(run);
      run = [];
    };
    for (let i = 0; i < ok.length; ++i) {
      if (ok[i]) run.push(samples[i * 2], samples[i * 2 + 1]);
      else flush();
    }
    flush();
    kept[id] = runs;
  }
  return kept.flat();
}

/** The most lines a distance can ask for; 0.1 mm on an A3 would be thousands. */
export const MAX_RIDGE_LINES = 800;

/**
 * Depths for ridge lines that are at least `spacing` pixels apart on the paper,
 * as many as fit, from `near` to `far`.
 *
 * Candidates are dense and geometric, walked from the nearest; one is kept when
 * its line has risen at least `spacing` pixels above the last one kept. Even on
 * the paper, which packs nothing and leaves nothing: a far range gets exactly as
 * many lines as the paper has room for. `verticalAt(depth)` is where a line at
 * that depth lands on the page, in pixels from the top, or null if it is
 * behind the camera.
 */
export function depthLinesBySpacing(near, far, spacing, verticalAt, candidates = 4000) {
  if (!(spacing > 0) || !(far > near)) return [];
  const ratio = Math.pow(far / near, 1 / candidates);
  const out = [];
  let last = null;
  for (let i = 0; i <= candidates && out.length < MAX_RIDGE_LINES; ++i) {
    const e = near * Math.pow(ratio, i);
    const v = verticalAt(e);
    if (v === null || !Number.isFinite(v)) continue;
    if (last === null || Math.abs(last - v) >= spacing) {
      out.push(e);
      last = v;
    }
  }
  return out;
}

/**
 * Depths for the ridge lines.
 *
 * Two natural spacings, and neither is right alone. Even on paper (equal steps
 * in 1/depth) crowds every line into the foreground and leaves a far range with
 * two lines across it. Even in proportion (equal steps in log-depth) gives the
 * far ranges their lines and stacks flat distant ground into a grey band.
 * `distantDetail` blends between them: 0 is even on paper, 1 is proportional.
 */
export function depthLineDepths(count, near, far, distantDetail = 0.5) {
  const out = [];
  const b = Math.min(1, Math.max(0, distantDetail));
  for (let k = 0; k < count; ++k) {
    const t = (k + 0.5) / count;
    const even = 1 / (1 / near + t * (1 / far - 1 / near));
    const proportional = near * Math.pow(far / near, t);
    out.push(Math.exp((1 - b) * Math.log(even) + b * Math.log(proportional)));
  }
  return out;
}

/**
 * Build every layer of a horizon sheet.
 *
 * Takes the same selection of algorithms the map views do and draws each the
 * way that reads in perspective:
 *
 *   ridgeline           lines of equal depth, hidden behind nearer ground
 *   contours, by level  lines of equal elevation on the visible ground
 *   tanaka              the same, heavier where the visible face is in shadow
 *   shading             extra depth lines, or dots, where the visible face is dark
 *   the rest            computed on the ground, then kept where they are seen
 *
 * plus the skyline, as its own layer for a heavier pen.
 *
 * Takes either a list of `layers` ({id, technique, options, pens}, enabled only,
 * in plotting order, with `sheetOptions` for what belongs to the sheet) or the old
 * input (`algorithmIds` and one shared `algorithmOptions` bag), which draws exactly
 * what it always did. With layers, every setting that is one technique's (line
 * count and spacing, contour levels, tanaka classes, hatching tone and spacing)
 * is read from that layer's options, and the output ids are `<name>@<layer id>`.
 * The cut, the smoothing, the buffers, the light and the skyline stay shared.
 *
 * `cache` (a `createRenderCache()`) keeps the cut, the smoothed field and the
 * screen buffers per field; without one nothing is kept.
 */
export function buildHorizonLayers({
  field: suppliedField,
  region,
  page,
  layers: suppliedLayers = null,
  sheetOptions: suppliedSheetOptions = null,
  algorithmIds,
  algorithmOptions = {},
  camera = {},
  pens = {},
  tracks = [],
  trackMode = 'dotted',
  dotPitch = 0.9,
  dotLength = 0.3,
  weightMode = 'passes',
  weightPasses = 3,
  points = [],
  cache = null,
}) {
  const view = { ...HORIZON_DEFAULTS, ...camera };
  // Heavier lines, as the map view makes them: retraced with one pen, or a
  // wider pen per layer. See `layersFromGroups` in composite.js.
  const byPasses = (weightMode || 'passes') === 'passes';
  const maxPasses = Math.max(1, Math.round(weightPasses || 3));
  const weighted = (layer, weight) => ({
    penRef: layer.penRef,
    ...(byPasses
      ? { penWidth: Number(layer.pen.width), passes: Math.max(1, Math.round(weight * maxPasses)) }
      : { penWidth: Number((0.15 + weight * 0.35).toFixed(2)), passes: 1, widthFromWeight: true }),
  });
  const sheetOptions = suppliedLayers ? (suppliedSheetOptions || {}) : algorithmOptions;
  const layerList = suppliedLayers
    ? suppliedLayers.map((layer) => layerRecord(layer, pens))
    : layersFromLegacy(algorithmIds, algorithmOptions, pens);
  const drawable = page.drawable;
  // The foreground is sampled far finer than any DEM: a 10 m pixel spans dozens
  // of samples there, and its facets show as kinks in every line. Smoothing by
  // a distance on the ground rather than a count of samples removes them in
  // front and leaves the far ranges, where a sample is already coarser than a
  // pixel, untouched.
  // The sea is cut here as it is in composite.js, and for the same reason: it is
  // a property of the ground, not of one way of drawing it. Without this the
  // camera view drew straight lines across a bay (False Bay) as if it were a
  // plain, so the coast and the flat land beside it read as one.
  //
  // The cut, the smoothing and the buffers are kept per field (see `renderCache.js`):
  // they depend on the ground and the camera, and on none of the algorithms, so
  // changing a contour interval or a pen redraws from the same buffers. The
  // smoothed field is the owner of the buffers, so a different sea level or
  // smoothing gets new ones. Kept results are shared by every later render and are
  // only read below: `Float32Array.from(buffers.Z)` and `new Float32Array(buffers.FY)`
  // copy before they write, and the isolines read the buffers as they are.
  // Rounded, or the same view drawn twice (a draft, then the full render) keys
  // its buffers apart: see GEOMETRY_PRECISION.
  const regionKey = cacheKey([region.camera, region.slopeMax, region.halfTan], { precision: GEOMETRY_PRECISION });
  const cut = Number.isFinite(sheetOptions.oceanLevel)
    ? memoOrCompute(cache, suppliedField, `cutSea:${sheetOptions.oceanLevel}`, () =>
        cutSea(suppliedField, sheetOptions.oceanLevel), BULKY)
    : suppliedField;
  const field = view.smoothing > 0 && regionKey !== null
    ? memoOrCompute(cache, cut, cacheKey(['smoothByDistance', regionKey, view.smoothing]), () =>
        smoothByDistance(cut, region, view.smoothing), BULKY)
    : smoothByDistance(cut, region, view.smoothing);
  const W = field.width;
  const H = field.height;

  // What `rasteriseHorizon` does not read is left out of the key, so the settings
  // that only shape the drawing (skyline, depth bands, distant detail) reuse it.
  const { skyline: _skyline, depthBands: _depthBands, distantDetail: _distantDetail, ...rasterView } = view;
  const rasterOptions = { ...rasterView, drawable };
  const rasterKey = regionKey === null ? null : cacheKey(['rasteriseHorizon', regionKey, rasterOptions]);
  // The sea `cutSea` took out, so the rasteriser can still hide what is behind it.
  // A function of `field` (through `cut`), so the buffers' key need not carry it.
  const waterOf = () => {
    if (cut === suppliedField) return null;
    const water = new Uint8Array(W * H);
    for (let i = 0; i < W * H; ++i) {
      if (isNoData(cut.data[i]) && !isNoData(suppliedField.data[i])) water[i] = 1;
    }
    return water;
  };
  const buffers = memoOrCompute(cache, field, rasterKey, () =>
    rasteriseHorizon(field, region, { ...view, drawable, water: waterOf(), waterLevel: sheetOptions.oceanLevel }), BULKY);
  const { width: bw, height: bh, pxPerMm } = buffers;
  // Distances from the pivot (see horizonRegion.js): the buffers' D, and what
  // the ridge lines and depth bands are spaced in.
  const near = region.camera.nearPivot;
  const far = region.camera.farPivot;

  // How dark the visible ground is. The light is measured like every other
  // view's, clockwise from the top of the sheet — here, from straight ahead —
  // so the default from behind the viewer's left shoulder is about 225.
  const azimuth = Number.isFinite(sheetOptions.azimuth) ? sheetOptions.azimuth : 225;
  const lit = field;
  // Worked out the first time a layer asks, so a render whose layers all come from
  // the cache does not pay for it.
  let shade = null;
  const shading = () => {
    if (shade) return shade;
    const darkGrid = computeDarkness(horizonGradient(lit, region), {
      azimuth,
      altitude: 45,
      zFactor: view.exaggeration,
      gamma: 0.8,
    });
    let dark = new Float32Array(bw * bh).fill(NODATA);
    for (let i = 0; i < dark.length; ++i) {
      if (isNoData(buffers.FY[i])) continue;
      const d = sampleGrid(darkGrid, buffers.FX[i], buffers.FY[i]);
      dark[i] = isNoData(d) ? 0 : d;
    }
    // A shadow edge that wanders from pixel to pixel chops the shading lines
    // into fragments; a little blur in paper space settles it.
    dark = blurGrid(dark, bw, bh, 0.4 * pxPerMm);
    shade = { dark, darkBuffer: { width: bw, height: bh, data: dark } };
    return shade;
  };

  const bands = Math.max(1, Math.min(3, Math.round(view.depthBands || 1)));
  const bandOf = (u, v) => {
    if (bands === 1) return 0;
    const i = Math.min(bh - 1, Math.max(0, Math.round(v))) * bw + Math.min(bw - 1, Math.max(0, Math.round(u)));
    const d = buffers.D[i];
    if (isNoData(d)) return -1;
    return Math.min(bands - 1, Math.max(0, Math.floor((Math.log(d / near) / Math.log(far / near)) * bands)));
  };

  // The layer being drawn's mask as a bitmap over the field's samples, or null.
  // Techniques draw unmasked, and the lines are clipped to it on the way to
  // millimetres (`toBands`), which is where every layer's output passes.
  let activeMask = null;
  const maskBitmaps = new Map();
  const maskOf = (layer) => {
    if (!maskCriteria(layer.mask)) return null;
    if (!maskBitmaps.has(layer)) {
      const key = cacheKey(layer.mask);
      maskBitmaps.set(layer, memoOrCompute(cache, field, key === null ? null : `mask:${key}`, () =>
        maskBitmap(cut, field, layer.mask, groundCells(), region)));
    }
    return maskBitmaps.get(layer);
  };

  /**
   * Whether the pixel (u, v) shows ground the mask lets through, read through the
   * buffers' `FX`/`FY` (the field sample each pixel shows). A pixel with no
   * ground is let through: nothing there to mask, and it keeps the ends of a
   * line from being cut on a neighbour that happens to be sky.
   */
  const unmasked = (bitmap, u, v) => {
    const i = Math.min(bh - 1, Math.max(0, Math.round(v))) * bw + Math.min(bw - 1, Math.max(0, Math.round(u)));
    if (isNoData(buffers.FX[i]) || isNoData(buffers.FY[i])) return true;
    const x = Math.min(W - 1, Math.max(0, Math.round(buffers.FX[i])));
    const y = Math.min(H - 1, Math.max(0, Math.round(buffers.FY[i])));
    return bitmap[y * W + x] === 1;
  };

  /** The runs of `lines` that stay inside the mask: lines are cut where it begins, not dropped. */
  const clipToMask = (lines, bitmap) => {
    const out = [];
    for (const line of lines) {
      let run = [];
      for (let i = 0; i < line.length; i += 2) {
        if (unmasked(bitmap, line[i], line[i + 1])) {
          run.push(line[i], line[i + 1]);
        } else {
          if (run.length >= 4) out.push(run);
          run = [];
        }
      }
      if (run.length >= 4) out.push(run);
    }
    return out;
  };

  /** Pixel polylines to millimetres, split into depth bands. */
  const toBands = (allLines) => {
    const lines = activeMask ? clipToMask(allLines, activeMask) : allLines;
    const out = Array.from({ length: bands }, () => []);
    for (const line of lines) {
      let run = [];
      let current = null;
      for (let i = 0; i < line.length; i += 2) {
        const b = bandOf(line[i], line[i + 1]);
        const [x, y] = buffers.toMm(line[i], line[i + 1]);
        if (current !== null && b !== current) {
          run.push(x, y);
          if (run.length >= 4 && current >= 0) out[current].push(run);
          run = [];
        }
        current = b;
        run.push(x, y);
      }
      if (run.length >= 4 && current >= 0) out[current].push(run);
    }
    return out;
  };

  const isolines = (data, levels) => {
    if (!levels.length) return [];
    const grid = createHeightField({ width: bw, height: bh, data });
    return contourLevels(grid, { levels })
      .flatMap((group) => group.polylines)
      .map((line) => chaikin(line, 2));
  };

  // Distant detail, for terrain lines that are not the ridge lines. The ridge
  // lines are spaced by depth directly; contours, streamlines and hatching are
  // fixed on the ground, so far away they close up on the paper into a solid
  // blob. This is the least gap, in pixels, they may close up to: wide at 0,
  // none at 1, where every line is kept however crowded.
  const detail = Number.isFinite(view.distantDetail) ? Math.min(1, Math.max(0, view.distantDetail)) : HORIZON_DEFAULTS.distantDetail;
  const relaxedGap = 2 * (1 - detail) * RELAXED_SPACING_MM * pxPerMm;
  const MAX_RANK = 6;

  /**
   * Contour lines, thinned where they would close up: every second level, every
   * fourth, and so on as the ground recedes or tilts away (see `contourTiers`).
   * Level k is drawn wherever its rank (how many times 2 divides k) is at least
   * the pixel's tier, so a thinned level ends where it stops being legible and
   * the coarser ones carry on without a gap. With `flat`, every level counts as
   * the finest: drawn only where nothing needs thinning.
   */
  const relaxedIsolines = (levels, subset = null, { flat = false } = {}) => {
    const use = subset || levels;
    const interval = levels.length > 1 ? Math.abs(levels[levels.length - 1] - levels[0]) / (levels.length - 1) : 0;
    if (!(relaxedGap > 0) || !(interval > 0)) return isolines(buffers.Z, use);
    const tiers = contourTiers(buffers.Z, bw, bh, interval, relaxedGap, { blur: 1.5 * pxPerMm, maxTier: MAX_RANK });
    const byRank = new Map();
    for (const level of use) {
      let k = levels.indexOf(level);
      let rank = 0;
      if (!flat) {
        if (k <= 0) rank = MAX_RANK;
        else while (k % 2 === 0 && rank < MAX_RANK) { k /= 2; rank++; }
      }
      if (!byRank.has(rank)) byRank.set(rank, []);
      byRank.get(rank).push(level);
    }
    const lines = [];
    for (const [rank, ofRank] of byRank) {
      const data = Float32Array.from(buffers.Z);
      for (let i = 0; i < data.length; ++i) if (tiers[i] > rank) data[i] = NODATA;
      lines.push(...isolines(data, ofRank));
    }
    return lines;
  };

  // From the nearest ground the camera actually sees. Level ground meets the
  // bottom edge at about twice the near distance, but a slope rising beside the
  // camera shows much nearer than that, and would otherwise be left blank.
  // And out to the farthest it sees: looking down, the top of the sheet meets
  // the ground well short of the far limit, and lines past it are never drawn.
  let nearestSeen = Infinity;
  let farthestSeen = 0;
  for (let i = 0; i < buffers.D.length; ++i) {
    const d = buffers.D[i];
    if (isNoData(d)) continue;
    if (d < nearestSeen) nearestSeen = d;
    if (d > farthestSeen) farthestSeen = d;
  }
  if (!Number.isFinite(nearestSeen)) nearestSeen = near + 0.1 * (far - near);
  const lineFrom = Math.max(near, nearestSeen);
  // Stop a little short of the sampled ground's far edge, by a share of the
  // span rather than of the distance: these are distances from the pivot, which
  // looking nearly straight down is thousands of kilometres behind the camera,
  // and 2% of that cut every line off the sheet.
  const farEdge = far - 0.02 * (far - near);
  const lineTo = Math.min(farEdge, farthestSeen > lineFrom ? farthestSeen : farEdge);
  // Either a number of lines, spaced as Distant detail says, or a distance: as
  // many lines as fit with that much paper between them. Measured down the
  // middle of the sheet over level ground, which is where the spacing is an
  // honest distance; hills then move lines about from there.
  //
  // A function of one layer's options, since two ridge-line layers may ask for
  // different densities; layers with the same inputs share the result. A layer
  // that does not set Distant detail reads the sheet's (the camera's).
  const depthRowsMemo = new Map();
  const depthRowsFor = (bag) => {
    const lineCount = Math.max(2, Math.round(bag.rowCount || 60));
    const ridgeSpacing = Number(bag.ridgeSpacing);
    const distant = Number.isFinite(bag.distantDetail) ? bag.distantDetail : view.distantDetail;
    const key = JSON.stringify([lineCount, ridgeSpacing > 0 ? ridgeSpacing : 0, distant]);
    if (!depthRowsMemo.has(key)) {
      const depths = ridgeSpacing > 0
        ? depthLinesBySpacing(lineFrom, lineTo, ridgeSpacing * pxPerMm, (e) => {
            const p = buffers.project(W / 2, region.rowOfPivot(H, e), buffers.ground);
            return p ? p.v : null;
          })
        : depthLineDepths(lineCount, lineFrom, lineTo, distant);
      depthRowsMemo.set(key, depths.map((e) => region.rowOfPivot(H, e)).filter((r) => r > 0 && r < H - 1));
    }
    return depthRowsMemo.get(key);
  };

  const layers = [];
  const bandName = (base, b) => (bands === 1 ? base : `${base}-${['near', 'mid', 'far'][bands === 2 ? b * 2 : b]}`);

  // What one layer drew, before any pen touches it: a list of parts, each the
  // polylines of one name in millimetres, split into depth bands. This is what
  // the render cache keeps; ids, pens and weights are applied on the way out
  // (`emitParts`), so restyling never recomputes, and the cached lines are
  // copied on the way out so nothing downstream can modify them.
  let drawn = null;
  const pushBanded = (_layer, base, lines, extra = {}) => {
    drawn.push({ base, bands: toBands(lines), dots: Boolean(extra.dots), ...(extra.slot ? { slot: extra.slot } : {}) });
  };
  const pushWeighted = (base, lines, weight) => {
    drawn.push({ base, bands: toBands(lines), weight });
  };
  const emitParts = (layer, list) => {
    for (const part of list) {
      // A part from a technique with several pens names its slot; the rest
      // draw with the layer's first.
      const pen = part.slot ? layer.penFor(part.slot) : layer.pen;
      const penRef = part.slot ? layer.penRefFor(part.slot) : layer.penRef;
      part.bands.forEach((polylines, b) => {
        if (!polylines.length) return;
        const name = layer.outId(bandName(part.base, b));
        const copy = polylines.map((line) => line.slice());
        if (part.weight !== undefined) {
          layers.push({ id: name, label: name, penColor: pen.color, ...weighted(layer, part.weight), polylines: copy });
        } else {
          layers.push({
            id: name, label: name, penColor: pen.color, penWidth: Number(pen.width), penRef, polylines: copy,
            ...(part.dots ? { dots: true } : {}),
            ...(part.shapeOf ? { shapeOf: part.shapeOf.slice() } : {}),
          });
        }
      });
    }
  };

  const samplesPerMm = W / drawable.width;
  const levelsMemo = new Map();
  const zLevels = (options) => {
    const interval = options.interval || null;
    const count = options.count || 25;
    const key = JSON.stringify([interval, count]);
    if (!levelsMemo.has(key)) {
      levelsMemo.set(key, chooseLevels(field, {
        interval,
        count,
        oceanLevel: Number.isFinite(sheetOptions.oceanLevel) ? sheetOptions.oceanLevel : -Infinity,
      }));
    }
    return levelsMemo.get(key);
  };

  /** Draw one layer into `drawn`: the lines, banded and in millimetres, before any pen. */
  const drawLayer = (layer, id, definition) => {
    // This layer's own settings: what a technique reads is read from here, never
    // from the sheet's bag.
    const bag = layer.options;
    const options = { ...definition.defaults, ...bag };
    activeMask = maskOf(layer);

    if (id === 'ridgeline') {
      // Joined per depth, before smoothing, so a bridge is smoothed into its line.
      const levels = depthRowsFor(bag);
      const gap = (Number.isFinite(bag.bridgeGap) ? bag.bridgeGap : RIDGE_BRIDGE_GAP) * pxPerMm;
      const lines = levels.length
        ? contourLevels(createHeightField({ width: bw, height: bh, data: buffers.FY }), { levels })
          .flatMap((group) => bridgeGaps(group.polylines, gap))
          .map((line) => chaikin(line, 2))
        : [];
      pushBanded(layer, 'ridgeline', lines);
      return;
    }

    if (id === 'contours') {
      pushBanded(layer, 'contours', relaxedIsolines(zLevels(options)));
      return;
    }

    if (id === 'contours-by-level') {
      const levels = zLevels(options);
      const every = options.indexEvery || 5;
      const index = levels.filter((_, i) => i % every === 0);
      const minor = levels.filter((_, i) => i % every !== 0);
      // Minor lines only where every one is legible; index lines thin out by
      // their own, wider, interval and carry the form further away.
      pushBanded(layer, 'contours', relaxedIsolines(levels, minor, { flat: true }));
      // Index contours are heavier, as on a printed map: a second pass with one
      // pen, or a wider pen if the plot is set up for swapping.
      pushWeighted('index-contours', relaxedIsolines(index), 1);
      return;
    }

    if (id === 'tanaka') {
      const lines = relaxedIsolines(zLevels(options));
      const groups = smoothedShadeClasses(lines, shading().darkBuffer, {
        classes: Math.max(2, options.classes || 3),
        window: 1.5 * pxPerMm,
        minRun: 4 * pxPerMm,
      });
      groups.forEach((group, g) => pushWeighted(`tanaka-${g + 1}`, group.polylines, group.weight));
      return;
    }

    if (id === 'hillshade-hatching') {
      const threshold = Number.isFinite(options.toneThreshold) ? options.toneThreshold : 0.06;
      if (options.toneStyle === 'dots') {
        const spacing = (Number.isFinite(bag.dotSpacing) ? bag.dotSpacing : 0.85) * pxPerMm;
        const length = (Number.isFinite(bag.dotLength) ? bag.dotLength : 0.2) * pxPerMm;
        const dots = stipple(shading().darkBuffer, { spacing, threshold });
        pushBanded(layer, 'dots', dotsAsPolylines(dots, length), { dots: true });
        return;
      }
      // Hatching in perspective is more lines of equal depth, between the ridge
      // lines, where the visible face is in shadow: half-way lines once it is
      // dark, quarter-way lines where it is darker, and so on. They follow the
      // form exactly as the ridge lines do, and they foreshorten with them.
      //
      // How far apart those lines land on paper depends on how the face is
      // turned: a slope facing the camera spreads them, ground seen at a grazing
      // angle packs them together. So each tier is drawn only where its lines
      // would still be at least `spacing` apart on the paper; past that, more
      // lines only make a solid grey.
      const levels = Math.max(1, Math.min(5, Math.round(options.toneLevels || 4)));
      const minGap = (Number.isFinite(bag.spacing) ? bag.spacing : 0.9) * pxPerMm;
      const rows = [...depthRowsFor(bag)].sort((a, b) => a - b);
      const rowGap = new Float32Array(H);
      for (let k = 0; k + 1 < rows.length; ++k) {
        for (let r = Math.max(0, Math.ceil(rows[k])); r <= Math.min(H - 1, Math.floor(rows[k + 1])); ++r) {
          rowGap[r] = rows[k + 1] - rows[k];
        }
      }
      // Pixels per field row, down the paper: how far apart on paper two lines
      // one row apart in depth would be.
      const stretch = new Float32Array(bw * bh);
      for (let v = 0; v < bh; ++v) {
        for (let u = 0; u < bw; ++u) {
          const i = v * bw + u;
          const a = v > 0 ? buffers.FY[i - bw] : NODATA;
          const b = v + 1 < bh ? buffers.FY[i + bw] : NODATA;
          const c = buffers.FY[i];
          if (isNoData(c)) continue;
          let change = 0;
          let span = 0;
          if (!isNoData(a)) { change += Math.abs(c - a); span += 1; }
          if (!isNoData(b)) { change += Math.abs(b - c); span += 1; }
          stretch[i] = span && change > 1e-6 ? span / change : 0;
        }
      }
      const { dark } = shading();
      const all = [];
      for (let level = 1; level <= levels; ++level) {
        const parts = 2 ** level;
        const at = [];
        for (let k = 0; k + 1 < rows.length; ++k) {
          for (let j = 1; j < parts; j += 2) at.push(rows[k] + ((rows[k + 1] - rows[k]) * j) / parts);
        }
        const due = threshold + ((level - 1) / levels) * (0.85 - threshold);
        const data = new Float32Array(buffers.FY);
        for (let i = 0; i < data.length; ++i) {
          if (isNoData(data[i])) continue;
          const r = Math.min(H - 1, Math.max(0, Math.round(data[i])));
          const gapPx = (rowGap[r] / parts) * stretch[i];
          if (!(dark[i] >= due) || !(gapPx >= minGap)) data[i] = NODATA;
        }
        all.push(...isolines(data, at));
      }
      pushBanded(layer, 'shading', all);
      return;
    }

    // Anything else is computed on the ground and kept where it is seen.
    const sized = {};
    for (const [key, fallback] of Object.entries(GENERIC_MM)) {
      sized[key] = (Number.isFinite(bag[key]) ? bag[key] : fallback) * samplesPerMm;
    }
    // Any other size the map view converts is converted here too, when the
    // layer carries it, so a technique's millimetres mean the same in both views.
    for (const key of Object.keys(MILLIMETRE_OPTIONS)) {
      if (!(key in GENERIC_MM) && Number.isFinite(bag[key])) sized[key] = bag[key] * samplesPerMm;
    }
    if (sized.separation) sized.stepSize = Math.max(0.25, sized.separation / 8);
    // `cameraView` tells a technique that a plan-view stroke (a fixed hatch
    // angle) would be straight in this field's rows of depth, not on the ground.
    const groups = renderTerrain(lit, id, { ...options, ...sized, groundCellSize: groundCells(), cameraView: true });
    // A technique that shapes its lines on paper (the sea) gets them seen, in
    // millimetres, and draws the rest itself. One band: its shapes are a fixed
    // size on paper, so there is nothing for depth bands to grade.
    if (definition.finish) {
      const seaLevel = Number.isFinite(sheetOptions.oceanLevel) ? sheetOptions.oceanLevel : undefined;
      const placed = groups.map((group) => {
        let visible = [];
        for (const line of group.polylines) {
          visible.push(...seenRuns(line, field, buffers, group.seaLevel ? seaLevel : undefined));
        }
        if (activeMask) visible = clipToMask(visible, activeMask);
        const polylines = visible.map((line) => {
          const out = [];
          for (let i = 0; i < line.length; i += 2) out.push(...buffers.toMm(line[i], line[i + 1]));
          return out;
        });
        return { ...group, polylines };
      });
      const { drawable } = page;
      const seaBounds = { x0: drawable.x, y0: drawable.y, x1: drawable.x + drawable.width, y1: drawable.y + drawable.height };
      // The sea's motifs are drawn for its pens, as in the map view.
      const pens = layer.technique === 'sea' ? seaPenOptions(layer) : {};
      for (const group of definition.finish(placed, { ...options, seaBounds, ...pens })) {
        drawn.push({
          base: group.name, bands: [group.polylines], dots: Boolean(group.dots),
          ...(group.slot ? { slot: group.slot } : {}),
          ...(group.shapeOf ? { shapeOf: group.shapeOf } : {}),
        });
      }
      return;
    }
    // One layer per group, as the map view makes them: a weighted algorithm's
    // heavier group keeps its extra passes or wider pen. Poured into one layer
    // they all drew alike, and the weight and light controls did nothing.
    for (const group of groups) {
      let visible = [];
      for (const line of group.polylines) visible.push(...seenRuns(line, field, buffers));
      // Streamlines and hatching are placed on the ground, so they crowd on the
      // paper as the ground recedes; thin them to what the gap allows. Never
      // dots, and never a group that outlines something (`thin: false`).
      if (CROWDING.has(id) && !group.dots && group.thin !== false) visible = thinCrowded(visible, relaxedGap);
      if (group.slot) {
        // A technique with several pens: each group is its own pen, unweighted.
        pushBanded(layer, group.name, visible, { dots: group.dots, slot: group.slot });
        continue;
      }
      if (groups.length === 1) {
        pushBanded(layer, id, visible, group.dots ? { dots: true } : {});
        continue;
      }
      pushWeighted(group.name, visible, group.weight);
    }
  };

  // What a layer's lines depend on beyond the buffers they are kept under (the
  // owner: a different field, camera, smoothing, sea level, drawable or pixel
  // density is a different buffers object): its technique, its options and mask
  // (every setting it reads comes through `layer.options`, including the sheet's
  // own merged in), and the view settings the buffers' key leaves out because the
  // rasteriser does not read them but the drawing does: depth bands and distant
  // detail (ridge-line rows, the relaxed gap, contour thinning), the light's
  // azimuth (the darkness that tanaka, shading and the ground algorithms read)
  // and the sea level (contour levels start above it). Not the id, name or pens:
  // those are applied on the way out, so a restyle or a renamed layer still hits,
  // and two layers with the same settings share one entry.
  const drawnKey = (layer) => {
    const key = cacheKey({
      technique: layer.technique,
      options: layer.options,
      mask: maskCriteria(layer.mask) ? layer.mask : null,
      bands,
      distantDetail: view.distantDetail,
      azimuth,
      oceanLevel: Number.isFinite(sheetOptions.oceanLevel) ? sheetOptions.oceanLevel : null,
    }, { precision: GEOMETRY_PRECISION });
    return key === null ? null : `lines:${key}`;
  };

  for (const layer of layerList) {
    const id = layer.technique;
    let definition;
    try {
      definition = getAlgorithm(id);
    } catch {
      continue;
    }
    // Kept under the buffers: they are the owner every result below is read from.
    const list = memoOrCompute(cache, buffers, drawnKey(layer), () => {
      drawn = [];
      drawLayer(layer, id, definition);
      const done = drawn;
      drawn = null;
      return done;
    }, { mask: Boolean(maskCriteria(layer.mask)) });
    emitParts(layer, list);
  }

  // The skyline and whatever follows the layers are never masked.
  activeMask = null;

  if (view.skyline) {
    const lines = [];
    let run = [];
    for (let u = 0; u < bw; ++u) {
      const v = buffers.skyline[u];
      if (Number.isFinite(v) && v > 0.5) run.push(u, v);
      else {
        if (run.length >= 4) lines.push(run);
        run = [];
      }
    }
    if (run.length >= 4) lines.push(run);
    // The sheet's own pen, else the first ridge-line layer's (the old pen for the
    // skyline was the ridge lines'), else the terrain pen. The old input keeps
    // the ridge lines' pen whether or not they are drawn.
    const firstRidge = suppliedLayers
      ? layerList.find((layer) => layer.technique === 'ridgeline')
      : layersFromLegacy(['ridgeline'], algorithmOptions, pens)[0];
    const pen = pens.skyline
      || (pens.algorithmPens && pens.algorithmPens.skyline)
      || (firstRidge && firstRidge.pen)
      || pens.terrain
      || DEFAULT_PEN;
    const polylines = lines.map((line) => {
      const out = [];
      for (let i = 0; i < line.length; i += 2) out.push(...buffers.toMm(line[i], line[i + 1]));
      return out;
    });
    if (polylines.length) {
      layers.push({ id: 'skyline', label: 'skyline', penColor: pen.color, penWidth: Number(pen.width), penRef: 'skyline', passes: 2, polylines });
    }
  }

  if (tracks.length) {
    const scene = { terrain: [], tracks: tracks.map((track) => ({ ...track, polylines: trackRuns(track) })) };
    layers.push(...buildLayers(scene, { polylineToMm: (line) => line }, { trackPens: pens.tracks || [] }));
  }

  return { layers, buffers, points: points.map(placePoint) };

  /**
   * Where a single place lands on the sheet, and whether it can be seen there:
   * {x, y, visible, elevation} in millimetres, or null off the sheet.
   */
  function placePoint(point) {
    const at = region.sampleFromLngLat(W, H, point.lon, point.lat);
    if (!(at.x >= 0 && at.y >= 0 && at.x <= W - 1 && at.y <= H - 1)) return null;
    let z = sampleGrid(field, at.x, at.y);
    if (isNoData(z)) z = field.get(Math.round(at.x), Math.round(at.y));
    if (isNoData(z)) return null;
    const p = buffers.project(at.x, at.y, z);
    if (!p || p.u < -0.5 || p.u > bw - 0.5 || p.v < -0.5 || p.v > bh - 0.5) return null;
    const [x, y] = buffers.toMm(p.u, p.v);
    return { x, y, visible: standsClear(p), elevation: heightAt(suppliedField, at.x, at.y) };
  }

  /**
   * Whether nothing nearer covers a projected point. Looser than the test a
   * track gets: anything within half a millimetre that shows ground no nearer
   * than the point, or sky, will do. A symbol usually marks a summit, and a
   * summit's own pixel is as likely to be sky as ground.
   */
  function standsClear(p) {
    const reach = Math.max(1, Math.round(0.5 * pxPerMm));
    for (let dv = -reach; dv <= reach; ++dv) {
      for (let du = -reach; du <= reach; ++du) {
        const u = Math.round(p.u) + du;
        const v = Math.round(p.v) + dv;
        if (u < 0 || v < 0 || u >= bw || v >= bh) continue;
        if (buffers.ZC[v * bw + u] >= p.zc * 0.99) return true;
      }
    }
    return false;
  }

  /**
   * The ground a field sample covers, per row, in metres: across, the distance
   * from the pivot times the step in slope; down, that distance times the step
   * in its log. What catchments and slopes in degrees are measured with.
   */
  function groundCells() {
    const slopeStep = (2 * region.slopeMax) / W;
    const logStep = Math.log(region.camera.farPivot / region.camera.nearPivot) / H;
    const x = new Float64Array(H);
    const y = new Float64Array(H);
    for (let r = 0; r < H; ++r) {
      const e = region.pivotAt(H, r);
      x[r] = e * slopeStep;
      y[r] = e * logStep;
    }
    return { x, y };
  }

  function trackRuns(track) {
    const points = [];
    for (const point of track.points) {
      const { x, y } = region.sampleFromLngLat(W, H, point.lon, point.lat);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > W - 1 || y > H - 1) {
        points.push(null);
        continue;
      }
      const seen = seenAt(x, y, field, buffers);
      if (!seen) {
        points.push(null);
        continue;
      }
      const [mx, my] = buffers.toMm(seen.u, seen.v);
      points.push({ x: mx, y: my, visible: seen.visible });
    }
    const pattern = LINE_STYLES[track.lineStyle] || null;
    const out = [];
    let run = [];
    const flush = () => {
      if (run.length >= 2) out.push(...splitByVisibility(run, trackMode, dotPitch, dotLength, pattern));
      run = [];
    };
    for (const p of points) {
      if (p) run.push(p);
      else flush();
    }
    flush();
    return out;
  }
}

/**
 * Where a ground point lands in the buffers, and whether it is the ground shown
 * there or something nearer is in front of it.
 */
function seenAt(fx, fy, field, buffers, seaLevel) {
  let z = sampleGrid(field, fx, fy);
  if (isNoData(z)) z = field.get(Math.round(fx), Math.round(fy));
  // The sea layer's lines lie on the water rather than stopping at the coast.
  if (isNoData(z) && Number.isFinite(seaLevel)) z = seaLevel;
  if (isNoData(z)) return null;
  const p = buffers.project(fx, fy, z);
  if (!p) return null;
  const { u, v } = p;
  const { width: bw, height: bh, ZC } = buffers;
  if (u < 0 || u > bw - 1 || v < 0 || v > bh - 1) return null;
  const i = Math.round(v) * bw + Math.round(u);
  const shown = ZC[i];
  let visible = false;
  if (shown < Infinity) {
    // Within a percent, or within the change in distance across a pixel here,
    // whichever is the more forgiving: ground at a grazing angle changes
    // distance fast from pixel to pixel.
    let spread = 0;
    for (const j of [i - 1, i + 1, i - bw, i + bw]) {
      if (j >= 0 && j < ZC.length && ZC[j] < Infinity) spread = Math.max(spread, Math.abs(ZC[j] - shown));
    }
    visible = p.zc <= shown + Math.max(0.01 * shown, 1.5 * spread);
  }
  return { u, v, visible };
}

/**
 * The runs of a field polyline that the camera can see, in buffer pixels.
 *
 * Pixels, not millimetres: they go on to toBands, which sorts them into depth
 * bands by pixel and converts them itself. Converting here as well once drew
 * every ground-computed algorithm a quarter size in the sheet's top-left corner.
 */
function seenRuns(line, field, buffers, seaLevel) {
  const out = [];
  let run = [];
  for (let i = 0; i < line.length; i += 2) {
    const seen = seenAt(line[i], line[i + 1], field, buffers, seaLevel);
    if (seen && seen.visible) {
      run.push(seen.u, seen.v);
    } else {
      if (run.length >= 4) out.push(run);
      run = [];
    }
  }
  if (run.length >= 4) out.push(run);
  return out;
}
