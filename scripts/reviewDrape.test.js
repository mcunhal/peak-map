/**
 * Review probe: how combined algorithms line up with the relief, flat and
 * draped, north-up, rotated and tilted. Drapes are drawn in red over black
 * ridge lines so misregistration is visible at a glance.
 *
 *   REVIEW=1 SAMPLE_DIR=/some/dir ./node_modules/.bin/vitest run scripts/reviewDrape.test.js
 */
import { it } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { createNodeTileLoader } from './pngDecode';
import { buildHeightField } from '../src/dem/buildHeightField';
import { DEM_SOURCES } from '../src/dem/sources';
import { createRegion } from '../src/dem/tileMath';
import { createPage, createPageMapper } from '../src/core/page';
import { buildTerrainLayers } from '../src/core/composite';
import { writeSvg } from '../src/core/svgWriter';
import { optimizeLayers } from '../src/core/optimize';

const enabled = !!process.env.REVIEW;
const OUT = process.env.SAMPLE_DIR || './review-out';

const C = { lng: -7.6, lat: 40.325 };
const HALF_W_KM = 15.3, HALF_H_KM = 10.5;

/** Corners of a sheet centred on C, rotated by `bearing` and tilted by widening/pushing the far edge. */
function corners(bearingDeg = 0, farWiden = 1, farPush = 1) {
  const kx = 111.32 * Math.cos((C.lat * Math.PI) / 180), ky = 110.57;
  const b = (bearingDeg * Math.PI) / 180;
  const at = (u, v) => {
    // u east, v north in km, before rotation
    const x = u * Math.cos(b) + v * Math.sin(b), y = -u * Math.sin(b) + v * Math.cos(b);
    return { lng: C.lng + x / kx, lat: C.lat + y / ky };
  };
  return {
    nw: at(-HALF_W_KM * farWiden, HALF_H_KM * farPush), ne: at(HALF_W_KM * farWiden, HALF_H_KM * farPush),
    sw: at(-HALF_W_KM, -HALF_H_KM), se: at(HALF_W_KM, -HALF_H_KM),
  };
}

const VIEWS = {
  north: corners(0),
  rotated35: corners(35),
  tilted: corners(0, 2.2, 2.4),
};

const BASE = { rowCount: 60, heightScale: 26, smoothSteps: 0.9, oceanLevel: 0, occlude: true,
  separation: 4, minStroke: 0.8, maxStroke: 3.5, gap: 1.2, count: 25, classes: 3, angle: 45, spacing: 0.9, toneLevels: 4 };

const CASES = [
  { id: 'ridge+contours-flat', algos: ['ridgeline', 'contours'], drape: false },
  { id: 'ridge+contours-drape', algos: ['ridgeline', 'contours'], drape: true },
  { id: 'contours-drape-only', algos: ['contours'], drape: true },
  { id: 'ridge+hatch-drape-az315', algos: ['ridgeline', 'hillshade-hatching'], drape: true, opts: { azimuth: 315 } },
  { id: 'ridge+hatch-drape-az225', algos: ['ridgeline', 'hillshade-hatching'], drape: true, opts: { azimuth: 225 } },
  { id: 'ridge+hachures-drape', algos: ['ridgeline', 'hachures'], drape: true },
];

it.skipIf(!enabled)('drape review', async () => {
  const page = createPage({ paper: 'A3', orientation: 'landscape', margin: 15 });
  const aspect = page.drawable.width / page.drawable.height;
  const fieldWidth = 900, fieldHeight = Math.round(900 / aspect);
  const opt = { dedupTolerance: 0.05, mergeTolerance: 0.15, simplifyTolerance: 0.08 };
  mkdirSync(`${OUT}/drape`, { recursive: true });

  for (const [view, c] of Object.entries(VIEWS)) {
    const region = createRegion(c);
    const { field } = await buildHeightField({ source: DEM_SOURCES.terrarium, region, fieldWidth, fieldHeight,
      tileBudget: 96, loadTile: createNodeTileLoader() });
    const mapper = createPageMapper(page, field);
    for (const k of CASES) {
      const pens = { algorithmPens: Object.fromEntries(k.algos.map((a) => [a, { color: a === 'ridgeline' ? '#161616' : '#d0202a', width: 0.25 }])) };
      const layers = optimizeLayers(buildTerrainLayers({ field, mapper, algorithmIds: k.algos,
        algorithmOptions: { ...BASE, ...(k.opts || {}) }, pens, drape: k.drape, weightMode: 'pen' }), opt);
      writeFileSync(`${OUT}/drape/${view}__${k.id}.svg`, writeSvg({ page, layers, background: '#ffffff', title: `${view} ${k.id}` }));
      console.log(`${view} ${k.id} layers=${layers.length} strokes=${layers.reduce((n, l) => n + l.polylines.length, 0)}`);
    }
  }
}, 600000);
