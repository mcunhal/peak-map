/**
 * Probe: why does each ridge line end where it does? Classifies every stroke end
 * against the horizon buffers and writes an overlay PNG.
 *
 *   REVIEW=1 SAMPLE_DIR=/tmp/zoomprobe SMOOTH=2.2 ./node_modules/.bin/vitest run scripts/probeBreaks.test.js
 *
 * Reads tiles from probeZoom's cache, fetching any it lacks, and SAMPLE_DIR/request.json,
 * the `request` from the app's debug copy.
 */
import { it } from 'vitest';
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { createNodeTileLoader } from './pngDecode';
import { buildHeightField } from '../src/dem/buildHeightField';
import { getDemSource } from '../src/dem/sources';
import { computeRange, isNoData } from '../src/core/heightField';
import { planCameraView, composeCameraView } from '../src/core/sheet';
import { buildHorizonLayers } from '../src/core/horizon';

const enabled = !!process.env.REVIEW;
const OUT = process.env.SAMPLE_DIR || './review-out';
const SMOOTH = Number(process.env.SMOOTH ?? 2.2);
const ZOOM = process.env.ZOOM === 'auto' ? null : Number(process.env.ZOOM ?? 7);

function cachedLoader() {
  const fetchTile = createNodeTileLoader();
  return async (url, opts) => {
    const file = `${OUT}/tiles/${createHash('sha1').update(url).digest('hex')}.json`;
    if (existsSync(file)) {
      const t = JSON.parse(readFileSync(file, 'utf8'));
      return { ...t, data: Uint8ClampedArray.from(Buffer.from(t.data, 'base64')) };
    }
    return fetchTile(url, opts);
  };
}

function png(w, h, rgb) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; ++k) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; ++y) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

it.skipIf(!enabled)('classifies ridge-line ends', async () => {
  const base = JSON.parse(readFileSync(`${OUT}/request.json`, 'utf8'));
  const request = { ...base, sheetOptions: { ...base.sheetOptions, smoothing: SMOOTH }, layers: base.layers.map((l) => ({ ...l, options: { ...l.options, smoothing: SMOOTH } })) };
  const plan = planCameraView(request);
  const { region, fieldWidth, fieldHeight, page } = plan;
  const built = await buildHeightField({ source: getDemSource(base.sourceId), region, fieldWidth, fieldHeight, zoom: ZOOM, tileBudget: 128, interpolation: 'bilinear', loadTile: cachedLoader() });
  const range = computeRange(built.field, { floor: 0 });
  console.log(`far distance ${(region.camera.farDistance / 1000).toFixed(0)} km, tile zoom ${built.zoom}, ${built.tileCount} tiles`);
  // composeCameraView completes plan.camera (smoothing in metres, lift); the same
  // call it makes then hands back the buffers the lines were traced from.
  composeCameraView(request, plan, built.field, range, {});
  const { layers: drawn, buffers } = buildHorizonLayers({
    field: built.field, region, page, layers: request.layers, sheetOptions: request.sheetOptions, camera: plan.camera, pens: request.pens,
  });
  const composed = { layers: drawn };
  const { width: bw, height: bh, pxPerMm, D, ZC } = buffers;
  const d = page.drawable;
  const lines = composed.layers.flatMap((l) => l.polylines);

  const cut = (i) => isNoData(D[i]) && ZC[i] < Infinity;
  const hole = (i) => !(ZC[i] < Infinity);
  const R = 4;
  const counts = {};
  const unexplained = [];
  for (const line of lines) {
    for (const k of [0, line.length - 2]) {
      const u = (line[k] - d.x) * pxPerMm - 0.5;
      const v = (line[k + 1] - d.y) * pxPerMm - 0.5;
      let kind;
      if (u < R || v < R || u > bw - 1 - R || v > bh - 1 - R) kind = 'edge';
      else {
        let c = false, h = false;
        for (let dv = -R; dv <= R; ++dv) for (let du = -R; du <= R; ++du) {
          const i = Math.round(v + dv) * bw + Math.round(u + du);
          if (cut(i)) c = true;
          if (hole(i)) h = true;
        }
        kind = c && h ? 'cut+hole' : c ? 'cut' : h ? 'hole' : 'none';
        if (kind === 'none') unexplained.push([line[k].toFixed(1), line[k + 1].toFixed(1)]);
      }
      counts[kind] = (counts[kind] || 0) + 1;
    }
  }
  console.log(`smoothing ${SMOOTH} mm, zoom ${ZOOM}: ${lines.length} strokes, buffer ${bw}x${bh} @ ${pxPerMm} px/mm`);
  console.log('stroke ends by cause:', JSON.stringify(counts));
  console.log('unexplained ends (mm):', JSON.stringify(unexplained.slice(0, 20)));

  // Overlay: ground grey, occlusion cuts red, holes in the ground (no ZC) blue, lines white.
  const rgb = Buffer.alloc(bw * bh * 3);
  for (let i = 0; i < bw * bh; ++i) {
    const [r, g, b] = cut(i) ? [220, 40, 40] : hole(i) ? [20, 30, 90] : ZC[i] > Number(process.env.FAR ?? 900000) ? [200, 160, 0] : [60, 60, 60];
    rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b;
  }
  for (const line of lines) {
    for (let k = 0; k + 3 < line.length; k += 2) {
      const u0 = (line[k] - d.x) * pxPerMm - 0.5, v0 = (line[k + 1] - d.y) * pxPerMm - 0.5;
      const u1 = (line[k + 2] - d.x) * pxPerMm - 0.5, v1 = (line[k + 3] - d.y) * pxPerMm - 0.5;
      const n = Math.ceil(Math.hypot(u1 - u0, v1 - v0) * 2) + 1;
      for (let s = 0; s <= n; ++s) {
        const u = Math.round(u0 + ((u1 - u0) * s) / n), v = Math.round(v0 + ((v1 - v0) * s) / n);
        if (u >= 0 && v >= 0 && u < bw && v < bh) { const i = (v * bw + u) * 3; rgb[i] = rgb[i + 1] = rgb[i + 2] = 255; }
      }
    }
  }
  // From 29.5 km up nothing past ~900 km can be seen, even a 3.7 km (exaggerated) peak.
  const FAR = Number(process.env.FAR ?? 900000);
  const zcAt = (x, y) => { const u = Math.round((x - d.x) * pxPerMm - 0.5), v = Math.round((y - d.y) * pxPerMm - 0.5); return u >= 0 && v >= 0 && u < bw && v < bh ? ZC[v * bw + u] : NaN; };
  let farStrokes = 0, farMm = 0, allMm = 0, cutEndsBesideFar = 0, cutEnds = 0;
  for (const line of lines) {
    let len = 0;
    for (let k = 2; k + 1 < line.length; k += 2) len += Math.hypot(line[k] - line[k - 2], line[k + 1] - line[k - 1]);
    allMm += len;
    const mid = 2 * Math.floor(line.length / 4);
    if (zcAt(line[mid], line[mid + 1]) > FAR) { farStrokes += 1; farMm += len; }
    for (const k of [0, line.length - 2]) {
      const u = Math.round((line[k] - d.x) * pxPerMm - 0.5), v = Math.round((line[k + 1] - d.y) * pxPerMm - 0.5);
      let c = false, f = false;
      for (let dv = -R; dv <= R; ++dv) for (let du = -R; du <= R; ++du) {
        const i = (v + dv) * bw + (u + du);
        if (i < 0 || i >= bw * bh) continue;
        if (cut(i)) c = true;
        if (ZC[i] > FAR && ZC[i] < Infinity) f = true;
      }
      if (c) { cutEnds += 1; if (f) cutEndsBesideFar += 1; }
    }
  }
  console.log(`strokes drawn on ground past ${FAR / 1000} km: ${farStrokes} of ${lines.length} (${(farMm / 1000).toFixed(1)} of ${(allMm / 1000).toFixed(1)} m of ink)`);
  console.log(`cut ends touching ground past ${FAR / 1000} km: ${cutEndsBesideFar} of ${cutEnds}`);
  for (const [u, v0, v1] of JSON.parse(process.env.DUMP || '[]')) {
    console.log(`column ${u}, rows ${v0}..${v1}: v  ZC(m)  step  Z(m)  FX  FY  cut`);
    for (let v = v0; v <= v1; ++v) {
      const i = v * bw + u;
      const step = ZC[i] - ZC[i - bw];
      console.log(`  ${v}  ${ZC[i].toFixed(0)}  ${step.toFixed(0)}  ${Number(buffers.Z[i]).toFixed(0)}  ${Number(buffers.FX[i]).toFixed(1)}  ${Number(buffers.FY[i]).toFixed(1)}  ${cut(i) ? 'CUT' : hole(i) ? 'hole' : ''}`);
    }
  }
  writeFileSync(`${OUT}/breaks_z${ZOOM}_s${SMOOTH}.png`, png(bw, bh, rgb));
}, 10 * 60 * 1000);
