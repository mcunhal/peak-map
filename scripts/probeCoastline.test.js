/**
 * Probe: the coastline layer over ridge lines on a real coast, False Bay.
 *
 *   PROBE=1 SAMPLE_DIR=/tmp ./node_modules/.bin/vitest run scripts/probeCoastline.test.js
 *
 * Writes the sheet with and without the coastline (draped on the ridge lines),
 * so the coast, Seal Island and the sheet's sides can be compared by eye. Needs
 * the network for tiles.
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { createNodeTileLoader } from './pngDecode';
import { buildHeightField } from '../src/dem/buildHeightField';
import { DEM_SOURCES } from '../src/dem/sources';
import { createPage, createPageMapper } from '../src/core/page';
import { buildTerrainLayers } from '../src/core/composite';
import { writeSvg } from '../src/core/svgWriter';

const enabled = !!process.env.PROBE;
const OUT = process.env.SAMPLE_DIR || '.';
const BBOX = { west: 18.30, south: -34.40, east: 19.00, north: -33.90 };

it.skipIf(!enabled)('coastline around False Bay', async () => {
  const { field } = await buildHeightField({
    source: DEM_SOURCES.terrarium, bbox: BBOX, fieldWidth: 900, fieldHeight: 640, tileBudget: 64,
    loadTile: createNodeTileLoader(),
  });
  const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });
  const mapper = createPageMapper(page, field);
  for (const coast of [false, true]) {
    const layers = buildTerrainLayers({
      field, mapper, algorithmIds: coast ? ['ridgeline', 'coastline'] : ['ridgeline'], drape: coast,
      algorithmOptions: { oceanLevel: 0, rowCount: 120, heightScale: 12, occlude: true },
      pens: { terrain: { color: '#161616', width: 0.3 }, algorithmPens: { coastline: { color: '#161616', width: 0.5 } } },
    });
    const name = `${OUT}/coast-${coast ? 'on' : 'off'}.svg`;
    writeFileSync(name, writeSvg({ page, layers, title: 'False Bay' }));
    console.log(name, layers.map((l) => `${l.id}:${l.polylines.length}`).join(' '));
  }
}, 120000);
