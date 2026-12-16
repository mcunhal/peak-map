/**
 * Probe: does finer elevation data stop the ridge lines breaking up?
 * Renders one horizon request at several forced tile zooms and reports strokes.
 *
 *   REVIEW=1 SAMPLE_DIR=/tmp/zoomprobe ./node_modules/.bin/vitest run scripts/probeZoom.test.js
 *
 * Needs the network for elevation tiles. Reads SAMPLE_DIR/request.json: the
 * `request` from the app's debug copy.
 */
import { it } from 'vitest';
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createNodeTileLoader } from './pngDecode';
import { buildHeightField } from '../src/dem/buildHeightField';
import { getDemSource } from '../src/dem/sources';
import { computeRange } from '../src/core/heightField';
import { planCameraView, composeCameraView, finishLayers } from '../src/core/sheet';
import { measurePlot } from '../src/core/optimize';
import { writeSvg } from '../src/core/svgWriter';

const enabled = !!process.env.REVIEW;
const OUT = process.env.SAMPLE_DIR || './review-out';
const ZOOMS = (process.env.ZOOMS || '7,8,9').split(',').map(Number);
const SMOOTHINGS = (process.env.SMOOTHINGS || '0.5,0').split(',').map(Number);

// Tiles cached on disk so repeated runs do not refetch.
function cachedLoader() {
  const fetchTile = createNodeTileLoader();
  const dir = `${OUT}/tiles`;
  mkdirSync(dir, { recursive: true });
  return async (url, opts) => {
    const file = `${dir}/${createHash('sha1').update(url).digest('hex')}.json`;
    if (existsSync(file)) {
      const t = JSON.parse(readFileSync(file, 'utf8'));
      return { ...t, data: Uint8ClampedArray.from(Buffer.from(t.data, 'base64')) };
    }
    const t = await fetchTile(url, opts);
    writeFileSync(file, JSON.stringify({ ...t, data: Buffer.from(t.data.buffer, t.data.byteOffset, t.data.byteLength).toString('base64') }));
    return t;
  };
}

it.skipIf(!enabled)('ridge lines at several elevation zooms', async () => {
  const base = JSON.parse(readFileSync(`${OUT}/request.json`, 'utf8'));
  const source = getDemSource(base.sourceId);
  const loadTile = cachedLoader();
  for (const zoom of ZOOMS) {
    const plan = planCameraView(base);
    const { region, fieldWidth, fieldHeight, page } = plan;
    const t0 = Date.now();
    const built = await buildHeightField({ source, region, fieldWidth, fieldHeight, zoom, interpolation: 'bilinear', loadTile });
    const range = computeRange(built.field, { floor: base.sheetOptions.oceanLevel });
    for (const smoothing of SMOOTHINGS) {
      const request = { ...base, sheetOptions: { ...base.sheetOptions, smoothing }, layers: base.layers.map((l) => ({ ...l, options: { ...l.options, smoothing } })) };
      const composed = composeCameraView(request, plan, built.field, range, {});
      const layers = finishLayers(composed.layers, request.optimize);
      const m = measurePlot(layers, { ...request.machine, minStrokeLength: 0.4 });
      const lines = layers.flatMap((l) => l.polylines);
      const lens = lines.map((p) => { let s = 0; for (let i = 2; i + 1 < p.length; i += 2) s += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]); return s; }).sort((a, b) => a - b);
      const median = lens[Math.floor(lens.length / 2)] || 0;
      const name = `z${zoom}_s${smoothing}`;
      writeFileSync(`${OUT}/${name}.svg`, writeSvg({ page, layers, background: request.background, title: name }));
      console.log(`${name}: tiles ${built.tileCount} (${built.missingTiles} missing), ${Date.now() - t0} ms, strokes ${lines.length}, under 0.4 mm ${m.shortStrokes}, median ${median.toFixed(1)} mm, pen ${(m.penDownMm / 1000).toFixed(1)} m`);
    }
  }
}, 30 * 60 * 1000);
