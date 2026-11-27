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
import { createHeightField, isNoData, NODATA, computeRange } from './heightField';
import { sampleGrid, computeDarkness } from './derived';
import { contourLevels, chooseLevels, smoothedShadeClasses } from './algorithms/contours';
import { blurGrid, chaikin } from './smooth';
import { stipple, dotsAsPolylines } from './algorithms/tone';
import { renderTerrain, getAlgorithm } from './algorithms/index';
import { splitByVisibility } from './scene';
import { buildLayers } from './layers';
import { LINE_STYLES } from './dash';

const EARTH_RADIUS = 6371000;
// Standard terrestrial refraction: light bends with the Earth and lifts distant
// ground by about a seventh of the curvature drop.
const REFRACTION = 0.13;
const DEG = Math.PI / 180;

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
};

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
  const eye = ground + altitude;
  const drop = (1 - REFRACTION) / (2 * EARTH_RADIUS);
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

  // Every sample, projected once.
  const n = W * H;
  const PU = new Float32Array(n);
  const PV = new Float32Array(n);
  const PZ = new Float32Array(n).fill(NaN);
  for (let y = 0; y < H; ++y) {
    for (let x = 0; x < W; ++x) {
      const i = y * W + x;
      const z = field.data[i];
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
  // The top of the ground in each column, exactly rather than to the pixel: the
  // skyline is drawn from it, and a heavy pen shows a pixel staircase.
  const top = new Float32Array(bw).fill(Infinity);
  // Whether that top is only where the sampled ground ends: its sides, or its
  // far edge when that is not the view's limit. That is not a skyline.
  const topIsEdge = new Uint8Array(bw);
  const farIsLimit = region.camera.farIsLimit !== false;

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
    const edge = ax === 0 || ax >= W - 2 || (ay === 0 && !farIsLimit);
    if (maxU < 0 || minU > bw - 1 || maxV < 0 || minV > bh - 1) {
      // Above the sheet still counts for the skyline: it means there is no sky.
      if (maxV < 0 && maxU >= 0 && minU <= bw - 1) topOf(ua, va, ub, vb, uc, vc, minU, maxU, edge);
      return;
    }
    topOf(ua, va, ub, vb, uc, vc, minU, maxU, edge);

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
  const scan = (start, stride, count) => {
    for (let k = 0; k + 1 < count; ++k) {
      const i = start + k * stride;
      const j = i + stride;
      if (!has(i) || !has(j)) continue;
      const step = ZC[j] - ZC[i];
      const before = k > 0 && has(i - stride) ? Math.abs(ZC[i] - ZC[i - stride]) : 0;
      const after = k + 2 < count && has(j + stride) ? Math.abs(ZC[j + stride] - ZC[j]) : 0;
      if (Math.abs(step) <= 0.004 * Math.min(ZC[i], ZC[j]) + 3 * Math.max(before, after)) continue;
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
  for (let u = 0; u < bw; ++u) if (top[u] < Infinity && !topIsEdge[u]) skyline[u] = top[u];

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
 */
export function buildHorizonLayers({
  field: suppliedField,
  region,
  page,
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
}) {
  const view = { ...HORIZON_DEFAULTS, ...camera };
  // Heavier lines, as the map view makes them: retraced with one pen, or a
  // wider pen per layer. See `layersFromGroups` in composite.js.
  const byPasses = (weightMode || 'passes') === 'passes';
  const maxPasses = Math.max(1, Math.round(weightPasses || 3));
  const weighted = (pen, weight) =>
    byPasses
      ? { penWidth: Number(pen.width), passes: Math.max(1, Math.round(weight * maxPasses)) }
      : { penWidth: Number((0.15 + weight * 0.35).toFixed(2)), passes: 1 };
  const ids = algorithmIds && algorithmIds.length ? algorithmIds : ['ridgeline'];
  const drawable = page.drawable;
  // The foreground is sampled far finer than any DEM: a 10 m pixel spans dozens
  // of samples there, and its facets show as kinks in every line. Smoothing by
  // a distance on the ground rather than a count of samples removes them in
  // front and leaves the far ranges, where a sample is already coarser than a
  // pixel, untouched.
  const field = smoothByDistance(suppliedField, region, view.smoothing);
  const W = field.width;
  const H = field.height;

  const buffers = rasteriseHorizon(field, region, { ...view, drawable });
  const { width: bw, height: bh, pxPerMm } = buffers;
  // Distances from the pivot (see horizonRegion.js): the buffers' D, and what
  // the ridge lines and depth bands are spaced in.
  const near = region.camera.nearPivot;
  const far = region.camera.farPivot;

  // How dark the visible ground is. The light is measured like every other
  // view's, clockwise from the top of the sheet — here, from straight ahead —
  // so the default from behind the viewer's left shoulder is about 225.
  const azimuth = Number.isFinite(algorithmOptions.azimuth) ? algorithmOptions.azimuth : 225;
  const lit = field;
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
  const darkBuffer = { width: bw, height: bh, data: dark };

  const bands = Math.max(1, Math.min(3, Math.round(view.depthBands || 1)));
  const bandOf = (u, v) => {
    if (bands === 1) return 0;
    const i = Math.min(bh - 1, Math.max(0, Math.round(v))) * bw + Math.min(bw - 1, Math.max(0, Math.round(u)));
    const d = buffers.D[i];
    if (isNoData(d)) return -1;
    return Math.min(bands - 1, Math.max(0, Math.floor((Math.log(d / near) / Math.log(far / near)) * bands)));
  };

  /** Pixel polylines to millimetres, split into depth bands. */
  const toBands = (lines) => {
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

  const lineCount = Math.max(2, Math.round(algorithmOptions.rowCount || 60));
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
  const depths = depthLineDepths(lineCount, lineFrom, lineTo, view.distantDetail);
  const depthRows = depths.map((e) => region.rowOfPivot(H, e)).filter((r) => r > 0 && r < H - 1);

  const layers = [];
  const penFor = (id) =>
    (pens.algorithmPens && pens.algorithmPens[id]) || pens.terrain || { color: '#161616', width: 0.3 };
  const bandName = (base, b) => (bands === 1 ? base : `${base}-${['near', 'mid', 'far'][bands === 2 ? b * 2 : b]}`);

  const pushBanded = (id, lines, extra = {}) => {
    const pen = penFor(extra.penOf || id);
    toBands(lines).forEach((polylines, b) => {
      if (!polylines.length) return;
      const name = bandName(id, b);
      layers.push({ id: name, label: name, penColor: pen.color, penWidth: Number(pen.width), polylines, ...(extra.dots ? { dots: true } : {}) });
    });
  };

  const samplesPerMm = W / drawable.width;
  const zLevels = (options) =>
    chooseLevels(field, {
      interval: options.interval || null,
      count: options.count || 25,
      oceanLevel: Number.isFinite(algorithmOptions.oceanLevel) ? algorithmOptions.oceanLevel : -Infinity,
    });

  for (const id of ids) {
    let definition;
    try {
      definition = getAlgorithm(id);
    } catch {
      continue;
    }
    const options = { ...definition.defaults, ...algorithmOptions };

    if (id === 'ridgeline') {
      pushBanded('ridgeline', isolines(buffers.FY, depthRows));
      continue;
    }

    if (id === 'contours') {
      pushBanded('contours', isolines(buffers.Z, zLevels(options)));
      continue;
    }

    if (id === 'contours-by-level') {
      const levels = zLevels(options);
      const every = options.indexEvery || 5;
      const index = levels.filter((_, i) => i % every === 0);
      const minor = levels.filter((_, i) => i % every !== 0);
      pushBanded('contours', isolines(buffers.Z, minor), { penOf: id });
      const indexLines = isolines(buffers.Z, index);
      const pen = penFor(id);
      toBands(indexLines).forEach((polylines, b) => {
        if (!polylines.length) return;
        const name = bandName('index-contours', b);
        // Index contours are heavier, as on a printed map: a second pass with one
        // pen, or a wider pen if the plot is set up for swapping.
        layers.push({ id: name, label: name, penColor: pen.color, ...weighted(pen, 1), polylines });
      });
      continue;
    }

    if (id === 'tanaka') {
      const lines = isolines(buffers.Z, zLevels(options));
      const groups = smoothedShadeClasses(lines, darkBuffer, {
        classes: Math.max(2, options.classes || 3),
        window: 1.5 * pxPerMm,
        minRun: 4 * pxPerMm,
      });
      const pen = penFor(id);
      groups.forEach((group, g) => {
        toBands(group.polylines).forEach((polylines, b) => {
          if (!polylines.length) return;
          const name = bandName(`tanaka-${g + 1}`, b);
          layers.push({
            id: name,
            label: name,
            penColor: pen.color,
            ...weighted(pen, group.weight),
            polylines,
          });
        });
      });
      continue;
    }

    if (id === 'hillshade-hatching') {
      const threshold = Number.isFinite(options.toneThreshold) ? options.toneThreshold : 0.06;
      if (options.toneStyle === 'dots') {
        const spacing = (Number.isFinite(algorithmOptions.dotSpacing) ? algorithmOptions.dotSpacing : 0.85) * pxPerMm;
        const length = (Number.isFinite(algorithmOptions.dotLength) ? algorithmOptions.dotLength : 0.2) * pxPerMm;
        const dots = stipple(darkBuffer, { spacing, threshold });
        pushBanded('dots', dotsAsPolylines(dots, length), { penOf: id, dots: true });
        continue;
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
      const minGap = (Number.isFinite(algorithmOptions.spacing) ? algorithmOptions.spacing : 0.9) * pxPerMm;
      const rows = [...depthRows].sort((a, b) => a - b);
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
      pushBanded('shading', all, { penOf: id });
      continue;
    }

    // Anything else is computed on the ground and kept where it is seen.
    const sized = {};
    for (const [key, fallback] of Object.entries({ separation: 4, minStroke: 0.8, maxStroke: 3.5, gap: 1.2, spacing: 0.9, hachureSpacing: 1.1 })) {
      sized[key] = (Number.isFinite(algorithmOptions[key]) ? algorithmOptions[key] : fallback) * samplesPerMm;
    }
    if (sized.separation) sized.stepSize = Math.max(0.25, sized.separation / 8);
    const groups = renderTerrain(lit, id, { ...options, ...sized, groundCellSize: groundCells() });
    // One layer per group, as the map view makes them: a weighted algorithm's
    // heavier group keeps its extra passes or wider pen. Poured into one layer
    // they all drew alike, and the weight and light controls did nothing.
    const pen = penFor(id);
    for (const group of groups) {
      const visible = [];
      for (const line of group.polylines) visible.push(...seenRuns(line, field, buffers, region));
      if (groups.length === 1) {
        pushBanded(id, visible, group.dots ? { dots: true } : {});
        continue;
      }
      toBands(visible).forEach((polylines, b) => {
        if (!polylines.length) return;
        const name = bandName(group.name, b);
        layers.push({ id: name, label: name, penColor: pen.color, ...weighted(pen, group.weight), polylines });
      });
    }
  }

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
    const pen = (pens.algorithmPens && pens.algorithmPens.skyline) || penFor('ridgeline');
    const polylines = lines.map((line) => {
      const out = [];
      for (let i = 0; i < line.length; i += 2) out.push(...buffers.toMm(line[i], line[i + 1]));
      return out;
    });
    if (polylines.length) {
      layers.push({ id: 'skyline', label: 'skyline', penColor: pen.color, penWidth: Number(pen.width), passes: 2, polylines });
    }
  }

  if (tracks.length) {
    const scene = { terrain: [], tracks: tracks.map((track) => ({ ...track, polylines: trackRuns(track) })) };
    layers.push(...buildLayers(scene, { polylineToMm: (line) => line }, { trackPens: pens.tracks || [] }));
  }

  return { layers, buffers };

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
function seenAt(fx, fy, field, buffers) {
  let z = sampleGrid(field, fx, fy);
  if (isNoData(z)) z = field.get(Math.round(fx), Math.round(fy));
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
function seenRuns(line, field, buffers) {
  const out = [];
  let run = [];
  for (let i = 0; i < line.length; i += 2) {
    const seen = seenAt(line[i], line[i + 1], field, buffers);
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
