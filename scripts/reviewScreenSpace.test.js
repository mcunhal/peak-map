/**
 * Review prototype: draw every layer from the *view*, not from the plan.
 *
 * The lifted surface is rasterised once into screen-space buffers, front to
 * back with a per-column horizon (the voxel-space heightmap trick): for every
 * pixel of paper, which ground point is visible there (GX, GY), its elevation
 * (Z) and its shade. Each layer is then an isoline or a hatch of a buffer:
 *
 *   ridge lines   isolines of GY      (the classic look, occlusion for free)
 *   contours      isolines of Z       (hidden where the ground hides them)
 *   shaded ridges extra GY isolines, kept only where the visible face is dark
 *   stipple       dots whose density follows the visible face's shade
 *
 * Because every layer comes from the same buffers they cannot disagree about
 * where the ground is, and tilting or rotating the sheet re-renders them all.
 *
 *   REVIEW=1 SAMPLE_DIR=/some/dir ./node_modules/.bin/vitest run scripts/reviewScreenSpace.test.js
 */
import { it } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { createNodeTileLoader } from './pngDecode';
import { buildHeightField } from '../src/dem/buildHeightField';
import { DEM_SOURCES } from '../src/dem/sources';
import { createRegion, regionRowScales, regionCellSizes } from '../src/dem/tileMath';
import { createHeightField, computeRange, isNoData, NODATA, sheetRows } from '../src/core/heightField';
import { createPage, createPageMapper } from '../src/core/page';
import { writeSvg } from '../src/core/svgWriter';
import { optimizeLayers, measurePlot } from '../src/core/optimize';
import { computeGradient, computeHillshade, sampleGrid } from '../src/core/derived';
import { contourLevels } from '../src/core/algorithms/contours';

const enabled = !!process.env.REVIEW;
const OUT = process.env.SAMPLE_DIR || './review-out';

const C = { lng: -7.6, lat: 40.325 };
function corners(bearingDeg = 0, farWiden = 1, farPush = 1, halfW = 15.3, halfH = 10.5) {
  const kx = 111.32 * Math.cos((C.lat * Math.PI) / 180), ky = 110.57;
  const b = (bearingDeg * Math.PI) / 180;
  const at = (u, v) => {
    const x = u * Math.cos(b) + v * Math.sin(b), y = -u * Math.sin(b) + v * Math.cos(b);
    return { lng: C.lng + x / kx, lat: C.lat + y / ky };
  };
  return { nw: at(-halfW * farWiden, halfH * farPush), ne: at(halfW * farWiden, halfH * farPush), sw: at(-halfW, -halfH), se: at(halfW, -halfH) };
}
const VIEWS = { north: corners(0), rotated35: corners(35), tilted: corners(0, 2.2, 2.4) };

function blurField(field, sigma) {
  const { width: w, height: h, data } = field;
  const r = Math.ceil(sigma * 3);
  const k = []; for (let i = -r; i <= r; i++) k.push(Math.exp(-(i * i) / (2 * sigma * sigma)));
  const pass = (src, horiz) => {
    const dst = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (isNoData(src[y * w + x])) { dst[y * w + x] = NODATA; continue; }
      let s = 0, ws = 0;
      for (let i = -r; i <= r; i++) {
        const xx = horiz ? x + i : x, yy = horiz ? y : y + i;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const v = src[yy * w + xx]; if (isNoData(v)) continue;
        s += v * k[i + r]; ws += k[i + r];
      }
      dst[y * w + x] = s / ws;
    }
    return dst;
  };
  return createHeightField({ width: w, height: h, data: pass(pass(data, true), false), bbox: field.bbox, region: field.region, sheetHeight: field.sheetHeight });
}

/**
 * Rasterise the lifted surface. `k` is pixels per field sample. Returns buffers
 * in pixel space; unfilled pixels (sky, or below the near edge) are NODATA, and
 * a pixel across an occlusion jump is also NODATA so isolines stop at the edge
 * instead of running along it.
 */
function rasterise(field, { k, lift, minHeight, jump = 3 }) {
  const W = Math.round((field.width - 1) * k) + 1;
  const H = Math.round((field.height - 1) * k) + 1;
  const GX = new Float32Array(W * H).fill(NODATA);
  const GY = new Float32Array(W * H).fill(NODATA);
  const Z = new Float32Array(W * H).fill(NODATA);
  const sub = 0.2 / Math.max(1, k / 2); // sub-sample step in rows
  for (let u = 0; u < W; u++) {
    const fx = u / k;
    let horizon = H; // pixels above this are already drawn (v grows downward)
    let prevV = null, prevFy = null, prevZ = null;
    for (let fy = field.height - 1; fy >= 0; fy -= sub) {
      const z = sampleGrid(field, fx, fy);
      if (isNoData(z)) { prevV = null; continue; }
      const v = (fy - (z - minHeight) * lift(fy)) * k;
      // The nearest ground starts the horizon; nothing below it is drawn, or
      // the near edge smears down the paper as a curtain.
      if (horizon === H) horizon = Math.min(H, v + 1e-6);
      if (prevV !== null && v < horizon) {
        const top = Math.max(0, Math.ceil(v));
        const bottom = Math.min(H - 1, Math.floor(horizon - 1e-9));
        for (let px = bottom; px >= top; px--) {
          const t = prevV === v ? 0 : Math.min(1, Math.max(0, (prevV - px) / (prevV - v)));
          const i = px * W + u;
          GX[i] = fx; GY[i] = prevFy + (fy - prevFy) * t; Z[i] = prevZ + (z - prevZ) * t;
        }
        horizon = v;
      }
      prevV = v; prevFy = fy; prevZ = z;
    }
  }
  // A pixel whose neighbour shows ground far nearer or further is on an
  // occlusion edge; blank the far side so isolines stop there instead of
  // running along the silhouette. Marked first, applied after, so it cannot cascade.
  const cut = new Uint8Array(W * H);
  for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) {
    const i = v * W + u, a = GY[i];
    if (isNoData(a)) continue;
    if (u + 1 < W && !isNoData(GY[i + 1]) && Math.abs(a - GY[i + 1]) > jump) cut[a < GY[i + 1] ? i : i + 1] = 1;
    if (v + 1 < H && !isNoData(GY[i + W]) && Math.abs(a - GY[i + W]) > jump) cut[a < GY[i + W] ? i : i + W] = 1;
  }
  for (let i = 0; i < cut.length; i++) if (cut[i]) { GX[i] = NODATA; GY[i] = NODATA; Z[i] = NODATA; }
  return { W, H, GX, GY, Z };
}

const asField = (W, H, data) => createHeightField({ width: W, height: H, data });
const lineLength = (l) => { let s = 0; for (let i = 2; i < l.length; i += 2) s += Math.hypot(l[i] - l[i - 2], l[i + 1] - l[i - 1]); return s; };

it.skipIf(!enabled)('screen-space review', async () => {
  const page = createPage({ paper: 'A3', orientation: 'landscape', margin: 15 });
  const aspect = page.drawable.width / page.drawable.height;
  const fieldWidth = 900, fieldHeight = Math.round(900 / aspect);
  const opt = { dedupTolerance: 0.05, mergeTolerance: 0.15, simplifyTolerance: 0.08 };
  const machine = { drawSpeed: 60, travelSpeed: 150, penLiftTime: 0.2 };
  mkdirSync(`${OUT}/screen`, { recursive: true });

  for (const [view, c] of Object.entries(VIEWS)) {
    const region = createRegion(c);
    const { field: raw } = await buildHeightField({ source: DEM_SOURCES.terrarium, region, fieldWidth, fieldHeight, tileBudget: 96, loadTile: createNodeTileLoader() });
    const field = blurField(raw, 1.6);
    const mapper = createPageMapper(page, field);
    const mmToSamples = (v) => v / mapper.scale;
    const range = computeRange(field, { floor: 0 });
    const rowScale = regionRowScales(field.region, field.width, field.height, { normaliseRow: sheetRows(field) / 2 });
    const perMetre = mmToSamples(26) / range.heightRange;
    const lift = (fy) => perMetre * (rowScale ? rowScale[Math.min(field.height - 1, Math.max(0, Math.round(fy)))] : 1);

    const k = 5 * mapper.scale; // 5 px per mm
    const buf = rasterise(field, { k, lift, minHeight: range.minHeight });

    // Shade of the visible ground. The light is relative to the *view*: from
    // the front-left, so the faces the viewer actually sees are the lit ones.
    const ground = computeGradient(field, { cellSize: regionCellSizes(field.region, field.width, field.height) });
    const shadeGrid = computeHillshade(ground, { azimuth: 240, altitude: 40, zFactor: 2 });
    const flat = Math.sin((40 * Math.PI) / 180);
    const dark = new Float32Array(buf.W * buf.H).fill(NODATA);
    for (let i = 0; i < dark.length; i++) {
      if (isNoData(buf.GY[i])) continue;
      const s = sampleGrid(shadeGrid, buf.GX[i], buf.GY[i]);
      dark[i] = isNoData(s) ? 0 : Math.min(1, Math.max(0, (flat - s) / flat)) ** 0.8;
    }

    // Isolines of a buffer, optionally only where the visible face is dark enough.
    const iso = (data, levels, minDark = null) => {
      let d = data;
      if (minDark !== null) { d = new Float32Array(data); for (let i = 0; i < d.length; i++) if (isNoData(dark[i]) || dark[i] < minDark) d[i] = NODATA; }
      return contourLevels(asField(buf.W, buf.H, d), { levels }).flatMap((g) => g.polylines)
        .filter((l) => lineLength(l) / 5 >= 1.0)
        .map((l) => mapper.polylineToMm(l.map((v) => v / k)));
    };

    const rows = 60;
    const pitch = sheetRows(field) / rows;
    const rowLevels = (div, phase = 0) => { const out = []; for (let y = field.height - 1 - phase * pitch / div; y > 0; y -= pitch / div) out.push(y); return out; };
    const ridges = iso(buf.GY, rowLevels(1));
    const half = iso(buf.GY, rowLevels(2, 1), 0.3);
    const quarter = iso(buf.GY, [...rowLevels(4, 1), ...rowLevels(4, 3)], 0.55);
    const zLevels = []; for (let z = Math.ceil(range.minHeight / 100) * 100; z < range.maxHeight; z += 100) zLevels.push(z);
    const contours = iso(buf.Z, zLevels);
    const index = iso(buf.Z, zLevels.filter((z) => z % 500 === 0));

    // Stipple on the visible surface only, in paper space.
    let seed = 7; const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const dots = []; const minPitch = 0.8; const cell = minPitch; const grid = new Map();
    const pageW = buf.W / 5, pageH = buf.H / 5;
    for (let n = 0; n < (pageW * pageH) / (minPitch * minPitch) * 3; n++) {
      const x = rand() * pageW, y = rand() * pageH;
      const i = Math.floor(y * 5) * buf.W + Math.floor(x * 5);
      const t = dark[i]; if (isNoData(t) || t < 0.08) continue;
      const r = minPitch / Math.sqrt(t);
      const cx = Math.floor(x / cell), cy = Math.floor(y / cell), reach = Math.ceil(r / cell);
      let close = false;
      for (let gy = cy - reach; gy <= cy + reach && !close; gy++) for (let gx = cx - reach; gx <= cx + reach && !close; gx++) {
        const b = grid.get(gy * 100000 + gx); if (!b) continue;
        for (let j = 0; j < b.length; j += 2) if ((b[j] - x) ** 2 + (b[j + 1] - y) ** 2 < r * r) { close = true; break; }
      }
      if (close) continue;
      const key = cy * 100000 + cx; (grid.get(key) || grid.set(key, []).get(key)).push(x, y);
      dots.push(mapper.polylineToMm([x * 5 / k, y * 5 / k, (x + 0.15) * 5 / k, y * 5 / k]));
    }

    const emit = (id, layers) => {
      const o = optimizeLayers(layers.filter((l) => l.polylines.length), opt);
      const m = measurePlot(o, machine);
      writeFileSync(`${OUT}/screen/${view}__${id}.svg`, writeSvg({ page, layers: o, background: '#ffffff', title: `${view} ${id}` }));
      console.log(`${view} ${id} strokes=${o.reduce((n, l) => n + l.polylines.length, 0)} penDown=${(m.penDownMm / 1000).toFixed(1)}m min=${Math.round(m.seconds / 60)}`);
    };
    const L = (id, color, width, polylines) => ({ id, label: id, penColor: color, penWidth: width, polylines });

    emit('ridges', [L('ridges', '#161616', 0.25, ridges)]);
    emit('ridges-shaded', [L('ridges', '#161616', 0.25, ridges), L('half', '#161616', 0.25, half), L('quarter', '#161616', 0.25, quarter)]);
    emit('ridges+contours', [L('ridges', '#161616', 0.25, ridges), L('contours', '#d0202a', 0.25, contours)]);
    emit('contours-3d', [L('contours', '#5a3a1e', 0.25, contours), L('index', '#5a3a1e', 0.5, index), L('shade', '#5a3a1e', 0.25, [...half, ...quarter])]);
    emit('stipple-3d+ridges', [L('ridges', '#1f3f6f', 0.25, ridges), L('dots', '#161616', 0.3, dots)]);
  }
}, 900000);
