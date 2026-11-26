/**
 * Prototypes from the 2026-11 algorithm review. Not production code: each one is
 * the smallest thing that shows what a fix or a new generator looks like on real
 * terrain, so the review's recommendations rest on rendered sheets rather than
 * on argument. See docs/review/2026-11-algorithm-review.md.
 *
 *   REVIEW=1 SAMPLE_DIR=/some/dir ./node_modules/.bin/vitest run scripts/reviewPrototypes.test.js
 *
 * Everything here works on a *low-passed* field. The single biggest defect the
 * review found is that the raw field is point-sampled from a DEM at almost its
 * own pitch, which aliases into stripes, and every gradient-driven algorithm
 * draws those stripes faithfully.
 */
import { it } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { createNodeTileLoader } from './pngDecode';
import { buildHeightField } from '../src/dem/buildHeightField';
import { DEM_SOURCES } from '../src/dem/sources';
import { createHeightField, isNoData, NODATA, computeRange } from '../src/core/heightField';
import { createPage, createPageMapper } from '../src/core/page';
import { writeSvg } from '../src/core/svgWriter';
import { optimizeLayers, measurePlot } from '../src/core/optimize';
import { computeGradient, computeHillshade, sampleGrid, sampleGradientInto } from '../src/core/derived';
import { contourLevels } from '../src/core/algorithms/contours';
import { regionCellSizes } from '../src/dem/tileMath';

const enabled = !!process.env.REVIEW;
const OUT = process.env.SAMPLE_DIR || './review-out';
const ONLY = process.env.REGION || null;

const REGIONS = {
  estrela: { west: -7.78, south: 40.2, east: -7.42, north: 40.45 },
  zermatt: { west: 7.55, south: 45.9, east: 7.9, north: 46.08 },
  fuji: { west: 138.55, south: 35.22, east: 138.92, north: 35.48 },
  canyon: { west: -112.3, south: 36.0, east: -111.95, north: 36.2 },
};

// ---------------------------------------------------------------- utilities

/** Separable Gaussian, nodata-aware: a hole is skipped and the weights renormalised. */
function blurField(field, sigma) {
  const { width: w, height: h, data } = field;
  const r = Math.ceil(sigma * 3);
  const k = [];
  for (let i = -r; i <= r; i++) k.push(Math.exp(-(i * i) / (2 * sigma * sigma)));
  const pass = (src, horizontal) => {
    const dst = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const c = src[y * w + x];
        if (isNoData(c)) { dst[y * w + x] = NODATA; continue; }
        let s = 0, ws = 0;
        for (let i = -r; i <= r; i++) {
          const xx = horizontal ? x + i : x, yy = horizontal ? y : y + i;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const v = src[yy * w + xx];
          if (isNoData(v)) continue;
          s += v * k[i + r]; ws += k[i + r];
        }
        dst[y * w + x] = s / ws;
      }
    }
    return dst;
  };
  return createHeightField({ width: w, height: h, data: pass(pass(data, true), false),
    bbox: field.bbox, region: field.region, sheetHeight: field.sheetHeight });
}

/**
 * Darkness relative to level ground, in 0..1.
 *
 * The shipped hatching uses 1 - hillshade, which gives *flat* ground a darkness
 * of 1 - sin(45deg) = 0.29: half the passes are always drawn on a plain, so the
 * whole sheet reads mid-grey and a cone like Fuji vanishes into it. Measured
 * against the flat value instead, a plain is paper-white, lit faces are white,
 * and only faces turned from the sun carry ink — which is how relief shading on
 * paper has always worked.
 */
function darknessGrid(groundGradient, { azimuth = 315, altitude = 45, zFactor = 2, gamma = 0.8 } = {}) {
  const shade = computeHillshade(groundGradient, { azimuth, altitude, zFactor });
  const flat = Math.sin((altitude * Math.PI) / 180);
  const out = new Float32Array(shade.data.length);
  for (let i = 0; i < out.length; i++) {
    const s = shade.data[i];
    out[i] = isNoData(s) ? NODATA : Math.pow(Math.min(1, Math.max(0, (flat - s) / flat)), gamma);
  }
  return { width: shade.width, height: shade.height, data: out };
}

function slopeDegGrid(g) {
  const out = new Float32Array(g.width * g.height);
  for (let i = 0; i < out.length; i++) {
    out[i] = g.valid[i] ? (Math.atan(Math.hypot(g.dzdx[i], g.dzdy[i])) * 180) / Math.PI : NODATA;
  }
  return { width: g.width, height: g.height, data: out };
}

/** Point grid that knows which line a point belongs to, so a line can avoid itself. */
function pointGrid(cell, w, h) {
  const cols = Math.ceil(w / cell) + 1, rows = Math.ceil(h / cell) + 1;
  const cells = new Array(cols * rows);
  return {
    add(x, y, id, idx) {
      const i = Math.min(rows - 1, Math.max(0, Math.floor(y / cell))) * cols + Math.min(cols - 1, Math.max(0, Math.floor(x / cell)));
      (cells[i] || (cells[i] = [])).push(x, y, id, idx);
    },
    /** Any point within d, ignoring the last `lag` points of line `id`. */
    near(x, y, d, id = -1, idx = 0, lag = 0) {
      const cx = Math.floor(x / cell), cy = Math.floor(y / cell), reach = Math.ceil(d / cell), d2 = d * d;
      for (let gy = cy - reach; gy <= cy + reach; gy++) {
        if (gy < 0 || gy >= rows) continue;
        for (let gx = cx - reach; gx <= cx + reach; gx++) {
          if (gx < 0 || gx >= cols) continue;
          const b = cells[gy * cols + gx];
          if (!b) continue;
          for (let i = 0; i < b.length; i += 4) {
            if (b[i + 2] === id && Math.abs(b[i + 3] - idx) <= lag) continue;
            const dx = b[i] - x, dy = b[i + 1] - y;
            if (dx * dx + dy * dy < d2) return true;
          }
        }
      }
      return false;
    },
  };
}

const lineLength = (l) => { let s = 0; for (let i = 2; i < l.length; i += 2) s += Math.hypot(l[i] - l[i - 2], l[i + 1] - l[i - 1]); return s; };

/** Chaikin corner cutting, open polylines. */
function chaikin(l, iterations = 2) {
  let p = l;
  for (let k = 0; k < iterations; k++) {
    if (p.length < 6) return p;
    const closed = p[0] === p[p.length - 2] && p[1] === p[p.length - 1];
    const q = closed ? [] : [p[0], p[1]];
    for (let i = 0; i + 2 < p.length; i += 2) {
      q.push(0.75 * p[i] + 0.25 * p[i + 2], 0.75 * p[i + 1] + 0.25 * p[i + 3]);
      q.push(0.25 * p[i] + 0.75 * p[i + 2], 0.25 * p[i + 1] + 0.75 * p[i + 3]);
    }
    if (closed) q.push(q[0], q[1]); else q.push(p[p.length - 2], p[p.length - 1]);
    p = q;
  }
  return p;
}

// ------------------------------------------------- A. form-following hatching

/**
 * Variable-density Jobard–Lefer: the separation follows the tone, so spacing
 * carries the shading and direction carries the form. `mode` picks contour-
 * parallel lines (an engraver's form lines) or fall-line strokes.
 *
 * Also fixes the shipped streamlines' orbit bug: a line here is tested against
 * its own earlier points (with a lag), so a contour-mode line around a summit
 * closes and stops instead of circling 1500 samples over itself.
 */
function toneHatching(gradient, tone, { minSep, maxSep, threshold = 0.06, mode = 'contour', minLength, maxLength = Infinity }) {
  const { width: w, height: h } = gradient;
  const step = minSep / 4;
  const grid = pointGrid(minSep * 0.5, w, h);
  const scratch = { dx: 0, dy: 0 };
  const sepAt = (x, y) => {
    const t = sampleGrid(tone, x, y);
    if (isNoData(t) || t < threshold) return null;
    return maxSep + (minSep - maxSep) * Math.min(1, (t - threshold) / (1 - threshold));
  };
  const dirAt = (x, y, out) => {
    if (!sampleGradientInto(gradient, x, y, scratch)) return false;
    const m = Math.hypot(scratch.dx, scratch.dy);
    if (m < 1e-6) return false;
    if (mode === 'contour') { out.x = -scratch.dy / m; out.y = scratch.dx / m; }
    else { out.x = -scratch.dx / m; out.y = -scratch.dy / m; }
    return true;
  };
  const lines = [];
  const queue = [];
  let nextId = 0;
  const k1 = { x: 0, y: 0 }, k2 = { x: 0, y: 0 };

  const trace = (sx, sy, sign, id) => {
    const pts = [];
    let x = sx, y = sy, prevX = null, prevY = null, len = 0, idx = 0;
    const lag = Math.ceil((maxSep * 2) / step);
    for (let n = 0; n < 20000; n++) {
      if (!dirAt(x, y, k1)) break;
      // Keep orientation continuous: the contour field has no sign of its own.
      if (prevX !== null && k1.x * prevX + k1.y * prevY < 0) { k1.x = -k1.x; k1.y = -k1.y; }
      const mx = x + sign * k1.x * step * 0.5, my = y + sign * k1.y * step * 0.5;
      if (!dirAt(mx, my, k2)) break;
      if (k2.x * k1.x + k2.y * k1.y < 0) { k2.x = -k2.x; k2.y = -k2.y; }
      const nx = x + sign * k2.x * step, ny = y + sign * k2.y * step;
      if (nx < 0 || ny < 0 || nx > w - 1 || ny > h - 1) break;
      const sep = sepAt(nx, ny);
      if (sep === null) break;
      if (grid.near(nx, ny, sep * 0.5, id, idx, lag)) break;
      pts.push(nx, ny);
      prevX = k2.x; prevY = k2.y;
      x = nx; y = ny; len += step; idx++;
      if (len > maxLength) break;
    }
    return pts;
  };

  const grow = (sx, sy) => {
    const sep = sepAt(sx, sy);
    if (sep === null || grid.near(sx, sy, sep * 0.5)) return;
    const id = nextId++;
    const fwd = trace(sx, sy, +1, id);
    const back = trace(sx, sy, -1, id);
    const line = [];
    for (let i = back.length - 2; i >= 0; i -= 2) line.push(back[i], back[i + 1]);
    line.push(sx, sy, ...fwd);
    if (line.length < 6 || lineLength(line) < minLength) return;
    for (let i = 0; i < line.length; i += 2) grid.add(line[i], line[i + 1], id, i / 2);
    lines.push(line);
    queue.push(line);
  };

  // Candidates darkest first, so the densest areas set the pattern.
  const cand = [];
  const cs = Math.max(1, Math.floor(minSep));
  for (let y = 1; y < h - 1; y += cs) for (let x = 1; x < w - 1; x += cs) {
    const t = sampleGrid(tone, x, y);
    if (!isNoData(t) && t >= threshold) cand.push([x, y, t]);
  }
  cand.sort((a, b) => b[2] - a[2]);
  let ci = 0;
  const d = { x: 0, y: 0 };
  while (true) {
    if (!queue.length) {
      while (ci < cand.length && !queue.length) grow(cand[ci][0], cand[ci++][1]);
      if (!queue.length) break;
    }
    const line = queue.shift();
    for (let i = 0; i < line.length; i += 8) {
      const x = line[i], y = line[i + 1];
      if (!dirAt(x, y, d)) continue;
      const sep = sepAt(x, y);
      if (sep === null) continue;
      grow(x - d.y * sep, y + d.x * sep);
      grow(x + d.y * sep, y - d.x * sep);
    }
  }
  return lines;
}

// ----------------------------------------------------- B. Lehmann hachures

/**
 * Hachures the way Lehmann built them: auxiliary contours cut the slope into
 * bands, strokes start at even spacing along each contour and run down the fall
 * line to the next one, stopping a little short of both so the bands read as
 * rows. Length then *is* the horizontal distance between contours, so it reports
 * slope by itself; density is constant (Imhof's rule 5); level ground below an
 * absolute slope in degrees is blank. Strokes on the shadowed side go to a
 * second layer, for a heavier pen.
 */
function lehmannHachures(field, gradient, slopeDeg, darkness, { interval, spacing, minSlopeDeg = 3, maxLength, gapFraction = 0.1, shadowAt = 0.3 }) {
  const levels = [];
  const range = computeRange(field);
  for (let L = Math.ceil(range.minHeight / interval) * interval + interval; L < range.maxHeight; L += interval) levels.push(L);
  const groups = contourLevels(field, { levels });
  const grid = pointGrid(spacing * 0.5, field.width, field.height);
  const scratch = { dx: 0, dy: 0 };
  const light = [], shadow = [];
  let id = 0;

  groups.forEach((group, gi) => {
    const top = group.level - interval * gapFraction;
    const bottom = group.level - interval * (1 - gapFraction);
    for (const line of group.polylines) {
      // Stagger alternate rows by half a spacing, as engravers did.
      let carry = gi % 2 ? spacing / 2 : 0;
      for (let i = 2; i < line.length; i += 2) {
        const x0 = line[i - 2], y0 = line[i - 1];
        const seg = Math.hypot(line[i] - x0, line[i + 1] - y0);
        let t = carry;
        while (t < seg) {
          const sx = x0 + ((line[i] - x0) * t) / seg, sy = y0 + ((line[i + 1] - y0) * t) / seg;
          t += spacing;
          const sl = sampleGrid(slopeDeg, sx, sy);
          if (isNoData(sl) || sl < minSlopeDeg) continue;
          // Trace downhill from the contour to the band's bottom.
          const pts = [];
          let x = sx, y = sy, len = 0, ux = null, uy = null;
          const myId = id++;
          for (let n = 0; n < 4000; n++) {
            if (!sampleGradientInto(gradient, x, y, scratch)) break;
            const m = Math.hypot(scratch.dx, scratch.dy);
            if (m < 1e-6) break;
            const dx = -scratch.dx / m, dy = -scratch.dy / m;
            if (ux === null) { ux = dx; uy = dy; } else if (dx * ux + dy * uy < Math.cos(Math.PI / 4)) break;
            x += dx * 0.25; y += dy * 0.25; len += 0.25;
            const z = sampleGrid(field, x, y);
            if (isNoData(z) || len > maxLength) { pts.length = 0; break; }
            if (z > top) continue; // still in the gap under the contour
            if (z < bottom) break;
            if (grid.near(x, y, spacing * 0.45, myId, 0, 1e9)) break;
            pts.push(x, y);
          }
          if (pts.length < 6) continue;
          for (let p = 0; p < pts.length; p += 2) grid.add(pts[p], pts[p + 1], myId, 0);
          const mid = (pts.length / 4) | 0;
          const dk = sampleGrid(darkness, pts[mid * 2], pts[mid * 2 + 1]);
          (!isNoData(dk) && dk > shadowAt ? shadow : light).push(pts);
        }
        carry = t - seg;
      }
    }
  });
  return { light, shadow };
}

// ------------------------------------------------------------- C. stipple

/** Variable-radius dart throwing: blue noise whose spacing follows the tone. */
function stipple(tone, { minPitch, threshold = 0.05, seed = 1 }) {
  const { width: w, height: h } = tone;
  let s = seed >>> 0;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const maxPitch = minPitch / Math.sqrt(threshold);
  const grid = pointGrid(minPitch, w, h);
  const dots = [];
  const tries = Math.ceil(((w * h) / (minPitch * minPitch)) * 3);
  for (let n = 0; n < tries; n++) {
    const x = rand() * (w - 1), y = rand() * (h - 1);
    const t = sampleGrid(tone, x, y);
    if (isNoData(t) || t < threshold) continue;
    const r = Math.min(maxPitch, minPitch / Math.sqrt(t));
    if (grid.near(x, y, r)) continue;
    grid.add(x, y, 0, 0);
    dots.push([x, y]);
  }
  return dots;
}

// ------------------------------------------------------------ D. drainage

/** D8 flow accumulation on the smoothed field, cut into two orders by catchment. */
function drainage(field, { minCells, majorCells }) {
  const { width: w, height: h, data } = field;
  const n = w * h;
  const down = new Int32Array(n).fill(-1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, z = data[i];
    if (isNoData(z)) continue;
    let best = 0, bi = -1;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const v = data[yy * w + xx];
      if (isNoData(v)) continue;
      const drop = (z - v) / Math.hypot(dx, dy);
      if (drop > best) { best = drop; bi = yy * w + xx; }
    }
    down[i] = bi;
  }
  const order = Array.from({ length: n }, (_, i) => i).filter((i) => !isNoData(data[i]));
  order.sort((a, b) => data[b] - data[a]);
  const acc = new Float32Array(n).fill(1);
  for (const i of order) if (down[i] >= 0) acc[down[i]] += acc[i];
  const minor = [], major = [];
  for (const i of order) {
    if (acc[i] < minCells || down[i] < 0) continue;
    const seg = [i % w, (i / w) | 0, down[i] % w, (down[i] / w) | 0];
    (acc[i] >= majorCells ? major : minor).push(seg);
  }
  return { minor, major };
}

// ------------------------------------------------------- E. smoothed Tanaka

/**
 * Tanaka on the low-passed field, with the weight class decided per stretch of
 * line rather than per vertex: the shade is averaged over a window along the
 * contour and a class must hold for `minRun` before it may change. The shipped
 * version flips class on every vertex the shade crosses a boundary, which is
 * what turns 145 contours into 5230 strokes, a quarter of them under 1mm.
 */
function tanakaSmooth(lines, darkness, { window, minRun, split = 0.25 }) {
  const thin = [], thick = [];
  for (const line of lines) {
    const n = line.length / 2;
    const s = new Float32Array(n);
    for (let i = 0; i < n; i++) { const v = sampleGrid(darkness, line[2 * i], line[2 * i + 1]); s[i] = isNoData(v) ? 0 : v; }
    const cls = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      let sum = 0, c = 0;
      for (let j = Math.max(0, i - window); j <= Math.min(n - 1, i + window); j++) { sum += s[j]; c++; }
      cls[i] = sum / c > split ? 1 : 0;
    }
    // Absorb runs shorter than minRun into their predecessor.
    let start = 0;
    for (let i = 1; i <= n; i++) {
      if (i === n || cls[i] !== cls[start]) {
        if (i - start < minRun && start > 0) for (let j = start; j < i; j++) cls[j] = cls[start - 1];
        start = i;
      }
    }
    let run = [line[0], line[1]], c = cls[0];
    for (let i = 1; i < n; i++) {
      run.push(line[2 * i], line[2 * i + 1]);
      if (cls[i] !== c || i === n - 1) {
        if (run.length >= 4) (c ? thick : thin).push(run);
        run = [line[2 * i], line[2 * i + 1]];
        c = cls[i];
      }
    }
  }
  return { thin, thick };
}

// ------------------------------------------------------------------ driver

function stats(layers) {
  const L = [];
  for (const l of layers) for (const p of l.polylines) L.push(lineLength(p));
  L.sort((a, b) => a - b);
  const q = (p) => (L.length ? +L[Math.min(L.length - 1, Math.floor(p * L.length))].toFixed(2) : 0);
  return { strokes: L.length, median: q(0.5), under1mm: L.length ? +(L.filter((v) => v < 1).length / L.length).toFixed(3) : 0 };
}

it.skipIf(!enabled)('review prototypes', async () => {
  const loadTile = createNodeTileLoader();
  const page = createPage({ paper: 'A3', orientation: 'landscape', margin: 15 });
  const aspect = page.drawable.width / page.drawable.height;
  const fieldWidth = 900, fieldHeight = Math.round(900 / aspect);
  const machine = { drawSpeed: 60, travelSpeed: 150, penLiftTime: 0.2 };
  const opt = { dedupTolerance: 0.05, mergeTolerance: 0.15, simplifyTolerance: 0.08 };

  for (const [name, bbox] of Object.entries(REGIONS)) {
    if (ONLY && name !== ONLY) continue;
    const dir = `${OUT}/${name}`;
    mkdirSync(dir, { recursive: true });
    const { field: raw } = await buildHeightField({ source: DEM_SOURCES.terrarium, bbox, fieldWidth, fieldHeight, tileBudget: 64, loadTile });
    const mapper = createPageMapper(page, raw);
    const mm = (v) => v / mapper.scale; // millimetres -> samples
    const toMm = (lines) => lines.map((l) => mapper.polylineToMm(l));

    const field = blurField(raw, 1.6);
    const cell = regionCellSizes(field.region, field.width, field.height);
    const ground = computeGradient(field, { cellSize: cell });
    const slope = slopeDegGrid(ground);
    const dark = darknessGrid(ground, { zFactor: 2 });
    const samplesGrad = computeGradient(field);
    const metresPerSample = cell.x ? (Array.isArray(cell.x) || ArrayBuffer.isView(cell.x) ? cell.x[(cell.x.length / 2) | 0] : cell.x) : 30;

    const emit = (id, layers, title) => {
      const optimized = optimizeLayers(layers.filter((l) => l.polylines.length), opt);
      const m = measurePlot(optimized, machine);
      writeFileSync(`${dir}/${id}.svg`, writeSvg({ page, layers: optimized, background: '#ffffff', title }));
      console.log(`${name.padEnd(8)} ${id.padEnd(22)} ${JSON.stringify({ ...stats(optimized), penDownM: +(m.penDownMm / 1000).toFixed(1), minutes: Math.round(m.seconds / 60) })}`);
    };

    // Contours on the low-passed field, tiny loops dropped, Chaikin-smoothed.
    const contourGroups = contourLevels(field, { count: 25 });
    const keep = (l) => lineLength(l) * mapper.scale >= 3;
    const allContours = contourGroups.flatMap((g) => g.polylines).filter(keep).map((l) => chaikin(l));
    const index = contourGroups.filter((_, i) => i % 5 === 4).flatMap((g) => g.polylines).filter(keep).map((l) => chaikin(l));
    const minorContours = contourGroups.filter((_, i) => i % 5 !== 4).flatMap((g) => g.polylines).filter(keep).map((l) => chaikin(l));
    emit('p-contours-smoothed', [{ id: 'contours', label: 'contours', penColor: '#161616', penWidth: 0.25, polylines: toMm(allContours) }], 'contours, low-passed');

    // E. Tanaka, two pens.
    const t = tanakaSmooth(allContours, dark, { window: Math.round(mm(1.5) * 2), minRun: Math.round(mm(4) * 2) });
    emit('p-tanaka-smoothed', [
      { id: 'lit', label: 'lit 0.25', penColor: '#161616', penWidth: 0.2, polylines: toMm(t.thin) },
      { id: 'shade', label: 'shade 0.5', penColor: '#161616', penWidth: 0.5, polylines: toMm(t.thick) },
    ], 'Tanaka, smoothed classes');

    // A. Tone hatching, contour-parallel and fall-line.
    const hatchContour = toneHatching(ground, dark, { minSep: mm(0.7), maxSep: mm(3.5), minLength: mm(2), mode: 'contour' });
    emit('p-tone-hatch-contour', [{ id: 'hatch', label: 'hatch', penColor: '#161616', penWidth: 0.25, polylines: toMm(hatchContour) }], 'tone hatching along the contours');
    const hatchFall = toneHatching(ground, dark, { minSep: mm(0.7), maxSep: mm(3.5), minLength: mm(1.5), mode: 'slope', maxLength: mm(12) });
    emit('p-tone-hatch-fall', [{ id: 'hatch', label: 'hatch', penColor: '#161616', penWidth: 0.25, polylines: toMm(hatchFall) }], 'tone hatching down the fall line');

    // B. Lehmann hachures. Interval chosen so a stroke at the median slope is ~3mm.
    const sl = Array.from(slope.data).filter((v) => !isNoData(v)).sort((a, b) => a - b);
    const medSlope = sl[(sl.length / 2) | 0];
    const nice = [5, 10, 20, 25, 50, 100, 200];
    const rough = mm(3) * metresPerSample * Math.tan((medSlope * Math.PI) / 180);
    const interval = nice.find((v) => v >= rough) || 200;
    const hach = lehmannHachures(field, samplesGrad, slope, dark, { interval, spacing: mm(1.1), maxLength: mm(8), minSlopeDeg: 3 });
    console.log(`${name} lehmann interval=${interval}m median slope=${medSlope.toFixed(1)}deg`);
    emit('p-hachures-lehmann', [
      { id: 'light', label: 'hachures 0.25', penColor: '#161616', penWidth: 0.25, polylines: toMm(hach.light) },
      { id: 'shadow', label: 'shadow hachures 0.4', penColor: '#161616', penWidth: 0.4, polylines: toMm(hach.shadow) },
    ], 'Lehmann hachures');

    // C. Stipple, drawn as 0.15mm dashes so every plotter makes a mark.
    const tone = { ...dark, data: dark.data.map((v, i) => (isNoData(v) ? v : Math.max(v, 0.25 * Math.min(1, slope.data[i] / 35)))) };
    const dots = stipple(tone, { minPitch: mm(0.85), threshold: 0.04 });
    const dash = mm(0.15);
    emit('p-stipple', [{ id: 'dots', label: `${dots.length} dots`, penColor: '#161616', penWidth: 0.3, polylines: toMm(dots.map(([x, y]) => [x, y, x + dash, y])) }], 'stipple');

    // D. Drainage, two orders. Catchments in km2 converted to cells.
    const cellKm2 = (metresPerSample * metresPerSample) / 1e6;
    const rawRivers = drainage(field, { minCells: 1.5 / cellKm2, majorCells: 25 / cellKm2 });
    // D8 moves in eight directions only, so chain the cell steps and round off the staircase.
    const smoothRivers = (segs) => optimizeLayers([{ id: 'r', label: 'r', penColor: '#000', penWidth: 0.3, polylines: segs }],
      { dedupTolerance: 0.01, mergeTolerance: 0.01, simplifyTolerance: 0 })[0]?.polylines.map((l) => chaikin(l, 3)) || [];
    const rivers = { minor: smoothRivers(rawRivers.minor), major: smoothRivers(rawRivers.major) };

    // Composites: the multi-pen sheets the review recommends.
    emit('c-swiss', [
      { id: 'hachures', label: 'hachures black 0.3', penColor: '#2b2622', penWidth: 0.25, polylines: toMm(hach.light) },
      { id: 'shadow', label: 'shadow hachures black 0.4', penColor: '#2b2622', penWidth: 0.45, polylines: toMm(hach.shadow) },
      { id: 'rivers', label: 'rivers blue 0.3', penColor: '#1f5fa8', penWidth: 0.3, polylines: toMm(rivers.minor.map((s) => s)) },
      { id: 'rivers-major', label: 'rivers blue 0.6', penColor: '#1f5fa8', penWidth: 0.6, polylines: toMm(rivers.major) },
    ], 'Swiss: hachures + drainage');
    emit('c-engraving', [
      { id: 'hatch', label: 'tone hatch black 0.3', penColor: '#1d1d1d', penWidth: 0.25, polylines: toMm(hatchContour) },
      { id: 'index', label: 'index contours sienna 0.4', penColor: '#a0522d', penWidth: 0.4, polylines: toMm(index) },
    ], 'Engraving: contour hatching + index contours');
    emit('c-stipple-contours', [
      { id: 'dots', label: 'stipple black', penColor: '#1d1d1d', penWidth: 0.3, polylines: toMm(dots.map(([x, y]) => [x, y, x + dash, y])) },
      { id: 'contours', label: 'contours brown 0.3', penColor: '#8a5a2b', penWidth: 0.25, polylines: toMm(minorContours) },
      { id: 'index', label: 'index contours brown 0.5', penColor: '#8a5a2b', penWidth: 0.5, polylines: toMm(index) },
      { id: 'rivers', label: 'rivers blue', penColor: '#1f5fa8', penWidth: 0.4, polylines: toMm([...rivers.minor, ...rivers.major]) },
    ], 'Stipple + contours + rivers');
  }
}, 900000);
