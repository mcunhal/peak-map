/**
 * Probe: how fragmented are the ridge lines in a rugged, distant view?
 *
 *   PROBE=1 npx vitest run scripts/probeFragments.test.js
 *
 * The view is the False Bay / Hottentots Holland one from a user report: a
 * camera 25 km up over the sea, looking north at a mountain range 50 km away.
 * Needs the network for elevation tiles.
 */
import { it } from 'vitest';
import { createNodeTileLoader } from './pngDecode';
import { buildHeightField } from '../src/dem/buildHeightField';
import { DEM_SOURCES } from '../src/dem/sources';
import { createHorizonRegion } from '../src/dem/horizonRegion';
import { buildHorizonLayers, HORIZON_DEFAULTS } from '../src/core/horizon';
import { createPage } from '../src/core/page';
import { optimizeLayers } from '../src/core/optimize';

const enabled = !!process.env.PROBE;

/** The node loader, a few tiles at a time: a hundred at once is refused. */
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
  lng: 18.731, lat: -34.61478199065429, heading: 0, altitude: 25276.274366578444, fov: 45, pitch: 26,
  targetAhead: 51824.04243460808, maxDistance: 130685.18669330399, exaggeration: 1.5, distantDetail: 0.5, skyline: true, depthBands: 1,
};

export function describeLines(layers, id = 'ridgeline') {
  const lines = layers.find((l) => l.id === id).polylines;
  const lens = lines.map((p) => {
    let s = 0;
    for (let i = 2; i < p.length; i += 2) s += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
    return s;
  });
  const sorted = [...lens].sort((a, b) => a - b);
  return {
    pieces: lines.length,
    under1mm: lens.filter((x) => x < 1).length,
    median: sorted[Math.floor(sorted.length / 2)].toFixed(2),
    totalMm: lens.reduce((a, b) => a + b, 0).toFixed(0),
  };
}

it.skipIf(!enabled)('ridge line fragmentation on a rugged distant range', async () => {
  const page = createPage({ paper: 'A3', orientation: 'landscape', margin: 15 });
  const aspect = page.drawable.width / page.drawable.height;
  const camera = { ...HORIZON_DEFAULTS, ...CAMERA };
  const region = createHorizonRegion({ ...camera, aspect });
  const { field, zoom } = await buildHeightField({
    source: DEM_SOURCES.terrarium, region, fieldWidth: 900, fieldHeight: 1350, tileBudget: 128, interpolation: 'bilinear', loadTile: politeLoader(),
  });
  console.log('zoom', zoom);
  const run = (label, extra) => {
    const { layers } = buildHorizonLayers({ field, region, page, algorithmIds: ['ridgeline'], algorithmOptions: { oceanLevel: 0 }, camera: { ...camera, ...extra } });
    console.log(label, JSON.stringify(describeLines(layers)));
  };
  run('as drawn', {});
  run('no occlusion cut (not usable: lines hug silhouettes)', { occlusionStep: 1e9 });
  const { layers } = buildHorizonLayers({ field, region, page, algorithmIds: ['ridgeline'], algorithmOptions: { oceanLevel: 0 }, camera });
  for (const [label, opt] of [
    ['export default (join)', { dedupTolerance: 0.05, mergeTolerance: 0.15, simplifyTolerance: 0.05, sort: true, minStrokeLength: 0, shortStrokeAction: 'join' }],
    ['join-or-drop 1mm', { dedupTolerance: 0.05, mergeTolerance: 0.15, simplifyTolerance: 0.05, sort: true, minStrokeLength: 1, shortStrokeAction: 'join-or-drop' }],
    ['join-or-drop 2mm', { dedupTolerance: 0.05, mergeTolerance: 0.15, simplifyTolerance: 0.05, sort: true, minStrokeLength: 2, shortStrokeAction: 'join-or-drop' }],
  ]) {
    console.log(label, JSON.stringify(describeLines(optimizeLayers(layers, opt))));
  }
}, 600000);
