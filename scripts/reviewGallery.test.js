/**
 * Review gallery: every algorithm over several contrasting real terrains,
 * through the same path the app takes (buildTerrainLayers, sizes in mm, the
 * app's own defaults), so what comes out is what a user would actually plot.
 *
 * Gated behind REVIEW so `npm test` never runs it; it goes to the network.
 *
 *   REVIEW=1 SAMPLE_DIR=/some/dir ./node_modules/.bin/vitest run scripts/reviewGallery.test.js
 *
 * Writes, per region: one SVG per algorithm, a hillshade PNG of the field for
 * reference, and a metrics JSON (stroke counts, stroke-length distribution,
 * ink per area) that puts numbers on "this looks like static".
 */
import { it } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { createNodeTileLoader } from './pngDecode';
import { buildHeightField } from '../src/dem/buildHeightField';
import { DEM_SOURCES } from '../src/dem/sources';
import { computeRange } from '../src/core/heightField';
import { ALGORITHMS } from '../src/core/algorithms/index';
import { createPage, createPageMapper } from '../src/core/page';
import { buildTerrainLayers } from '../src/core/composite';
import { writeSvg } from '../src/core/svgWriter';
import { optimizeLayers, measurePlot } from '../src/core/optimize';
import { computeGradient, computeHillshade } from '../src/core/derived';
import { regionCellSizes } from '../src/dem/tileMath';

const enabled = !!process.env.REVIEW;
const OUT = process.env.SAMPLE_DIR || './review-out';
const ONLY = process.env.REGION || null;

const REGIONS = {
  estrela: { west: -7.78, south: 40.2, east: -7.42, north: 40.45 },
  zermatt: { west: 7.55, south: 45.9, east: 7.9, north: 46.08 },
  canyon: { west: -112.3, south: 36.0, east: -111.95, north: 36.2 },
  fuji: { west: 138.55, south: 35.22, east: 138.92, north: 35.48 },
  lakes: { west: -3.3, south: 54.38, east: -2.9, north: 54.6 },
};

// The app's defaults, mapped exactly as main.js maps appState.
const APP_OPTIONS = {
  rowCount: 60,
  heightScale: 26,
  smoothSteps: 0.9,
  oceanLevel: 0,
  occlude: true,
  separation: 4,
  minStroke: 0.8,
  maxStroke: 3.5,
  gap: 1.2,
  interval: null,
  count: 25,
  azimuth: 315,
  classes: 3,
  angle: 45,
  spacing: 0.9,
  toneLevels: 4,
};

const DETAIL = Number(process.env.DETAIL || 900);

function crc32(buf) {
  let c;
  const table = crc32.table || (crc32.table = Array.from({ length: 256 }, (_, n) => {
    c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  }));
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function encodeGreyPng(width, height, grey) {
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0;
    for (let x = 0; x < width; x++) raw[y * (width + 1) + 1 + x] = grey[y * width + x];
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function strokeStats(layers) {
  const lengths = [];
  for (const layer of layers) {
    for (const line of layer.polylines) {
      let L = 0;
      for (let i = 2; i < line.length; i += 2) L += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
      lengths.push(L);
    }
  }
  lengths.sort((a, b) => a - b);
  const q = (p) => (lengths.length ? lengths[Math.min(lengths.length - 1, Math.floor(p * lengths.length))] : 0);
  return {
    strokes: lengths.length,
    p10: +q(0.1).toFixed(2), median: +q(0.5).toFixed(2), p90: +q(0.9).toFixed(2),
    under1mm: lengths.length ? +(lengths.filter((l) => l < 1).length / lengths.length).toFixed(3) : 0,
    under2mm: lengths.length ? +(lengths.filter((l) => l < 2).length / lengths.length).toFixed(3) : 0,
  };
}

it.skipIf(!enabled)('review gallery', async () => {
  const loadTile = createNodeTileLoader();
  const page = createPage({ paper: 'A3', orientation: 'landscape', margin: 15 });
  const aspect = page.drawable.width / page.drawable.height;
  const fieldWidth = Math.round(aspect >= 1 ? DETAIL : DETAIL * aspect);
  const fieldHeight = Math.round(aspect >= 1 ? DETAIL / aspect : DETAIL);
  const machine = { drawSpeed: 60, travelSpeed: 150, penLiftTime: 0.2 };
  const optimizeOptions = { dedupTolerance: 0.05, mergeTolerance: 0.15, simplifyTolerance: 0.08 };

  for (const [name, bbox] of Object.entries(REGIONS)) {
    if (ONLY && name !== ONLY) continue;
    const dir = `${OUT}/${name}`;
    mkdirSync(dir, { recursive: true });

    const { field, zoom, missingTiles } = await buildHeightField({
      source: DEM_SOURCES.terrarium, bbox, fieldWidth, fieldHeight, tileBudget: 64, loadTile,
    });
    const range = computeRange(field, { floor: 0 });
    const mapper = createPageMapper(page, field);
    const metrics = { name, zoom, missingTiles, field: [field.width, field.height],
      minHeight: range.minHeight, maxHeight: range.maxHeight, mmPerSample: mapper.scale, algorithms: {} };

    // Reference hillshade of the field, ground units, same sun as the app.
    const cell = regionCellSizes(field.region, field.width, field.height);
    const shade = computeHillshade(computeGradient(field, { cellSize: cell }), { azimuth: 315, zFactor: 3 });
    const grey = new Uint8Array(field.width * field.height);
    for (let i = 0; i < grey.length; i++) grey[i] = shade.data[i] < 0 ? 255 : Math.round(shade.data[i] * 255);
    writeFileSync(`${dir}/_hillshade.png`, encodeGreyPng(field.width, field.height, grey));

    for (const id of Object.keys(ALGORITHMS)) {
      const t0 = Date.now();
      const raw = buildTerrainLayers({
        field, mapper, algorithmIds: [id], algorithmOptions: APP_OPTIONS,
        pens: { terrain: { color: '#161616', width: 0.25 } },
        // Show weight as width, so a raster preview can see it; passes stack invisibly.
        weightMode: 'pen',
      });
      const ms = Date.now() - t0;
      const layers = optimizeLayers(raw, optimizeOptions);
      const m = measurePlot(layers, machine);
      const s = strokeStats(layers);
      const areaCm2 = (page.drawable.width * page.drawable.height) / 100;
      metrics.algorithms[id] = {
        ms, layers: layers.length, ...s,
        penDownM: +(m.penDownMm / 1000).toFixed(1),
        inkMmPerCm2: +(m.penDownMm / areaCm2).toFixed(1),
        lifts: m.paths, minutes: +(m.seconds / 60).toFixed(0),
      };
      writeFileSync(`${dir}/${id}.svg`, writeSvg({ page, layers, background: '#ffffff', title: `${name} — ${id}` }));
      console.log(`${name.padEnd(8)} ${id.padEnd(20)} ${JSON.stringify(metrics.algorithms[id])}`);
    }
    writeFileSync(`${dir}/_metrics.json`, JSON.stringify(metrics, null, 2));
  }
}, 900000);
