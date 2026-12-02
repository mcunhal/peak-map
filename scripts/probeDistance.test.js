/**
 * Probe: distant detail for contours and streamlines, and Earth curvature, on the
 * view from a user report (looking north from over False Bay, 14 degrees down).
 *
 *   PROBE=1 npx vitest run scripts/probeDistance.test.js
 *
 * Needs the network for elevation tiles.
 */
import { it } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { createNodeTileLoader } from './pngDecode';
import { buildHeightField } from '../src/dem/buildHeightField';
import { DEM_SOURCES } from '../src/dem/sources';
import { createHorizonRegion } from '../src/dem/horizonRegion';
import { buildHorizonLayers, HORIZON_DEFAULTS } from '../src/core/horizon';
import { createPage } from '../src/core/page';
import { writeSvg } from '../src/core/svgWriter';

const enabled = !!process.env.PROBE;
const OUT = process.env.SAMPLE_DIR || './review-out';

function politeLoader(limit = 6) {
  const load = createNodeTileLoader();
  let running = 0;
  const waiting = [];
  const next = () => {
    while (running < limit && waiting.length) {
      const { url, resolve, reject } = waiting.shift();
      running++;
      const attempt = async (tries) => {
        try { return await load(url); } catch (e) { if (tries > 0) return attempt(tries - 1); throw e; }
      };
      attempt(2).then(resolve, reject).finally(() => { running--; next(); });
    }
  };
  return (url) => new Promise((resolve, reject) => { waiting.push({ url, resolve, reject }); next(); });
}

const CAMERA = {
  lng: 18.6974, lat: -34.50751479182367, heading: 0, altitude: 12235.61635610129, fov: 45, pitch: 14,
  targetAhead: 49074.376791110386, exaggeration: 1.5, skyline: true, depthBands: 1,
};
const OPTIONS = { oceanLevel: 0, count: 25, rowCount: 60, separation: 4, hachureSpacing: 1.1, spacing: 0.9, heightScale: 26, smoothing: 0.5 };

it.skipIf(!enabled)('distant detail and curvature', async () => {
  const page = createPage({ paper: 'A3', orientation: 'landscape', margin: 15 });
  const aspect = page.drawable.width / page.drawable.height;
  mkdirSync(`${OUT}/distance`, { recursive: true });
  const fields = {};

  for (const [maxKm, curvature] of [[40000 / 1000, 1], [2000, 1], [2000, 0]]) {
    const camera = { ...HORIZON_DEFAULTS, ...CAMERA, maxDistance: maxKm * 1000, curvature };
    const region = createHorizonRegion({ ...camera, aspect });
    const key = `${maxKm}`;
    if (!fields[key]) {
      fields[key] = await buildHeightField({
        source: DEM_SOURCES.terrarium, region, fieldWidth: 900, fieldHeight: 1350, tileBudget: 128, interpolation: 'bilinear', loadTile: politeLoader(),
      });
    }
    const { field, zoom } = fields[key];
    for (const detail of [1, 0.5, 0]) {
      const t0 = Date.now();
      const { layers } = buildHorizonLayers({
        field, region, page, algorithmIds: ['contours', 'streamlines'], algorithmOptions: OPTIONS, camera: { ...camera, distantDetail: detail },
      });
      const stats = layers.filter((l) => l.id === 'contours' || l.id === 'streamlines').map((l) => {
        const lines = l.polylines;
        let mm = 0;
        for (const p of lines) for (let i = 2; i < p.length; i += 2) mm += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
        return `${l.id}: ${lines.length} lines ${mm.toFixed(0)} mm`;
      });
      // Ink per 2 mm cell, over cells that have any: how dark the darkest places get.
      const cells = new Map();
      for (const l of layers.filter((x) => x.id === 'contours' || x.id === 'streamlines')) {
        for (const p of l.polylines) {
          for (let i = 2; i < p.length; i += 2) {
            const len = Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
            const k = `${Math.floor(p[i] / 2)},${Math.floor(p[i + 1] / 2)}`;
            cells.set(k, (cells.get(k) || 0) + len);
          }
        }
      }
      const dens = [...cells.values()].sort((a, b) => a - b);
      const q = (f) => dens[Math.floor(f * (dens.length - 1))].toFixed(1);
      console.log(`max ${maxKm} km, curvature ${curvature}, zoom ${zoom}, detail ${detail}: ${stats.join(' | ')} cell ink p50 ${q(0.5)} p95 ${q(0.95)} max ${q(1)} mm per 4 mm2 (${Date.now() - t0} ms)`);
      writeFileSync(`${OUT}/distance/max${maxKm}_curv${curvature}_detail${detail}.svg`, writeSvg({ page, layers, background: '#ffffff', title: 'probe' }));
    }
  }
}, 900000);
