/**
 * Probe: the sea layer with ridge lines and the coastline on a real coast, False Bay.
 *
 *   PROBE=1 SAMPLE_DIR=/tmp ./node_modules/.bin/vitest run scripts/probeSea.test.js
 *
 * Writes the draped sheet at three wave styles (flat, choppy, curly) so the
 * waves, the motifs and how they meet the coast can be judged by eye. Needs the
 * network for tiles.
 *
 * MOTIF_PEN (mm, default 0.3) is the sea's pen, motifs included, and the
 * width its strokes are drawn at; SEA_BOATS, SEA_SEEDS, SEA_MONSTERS,
 * SEA_MONSTER_SEEDS, SEA_MONSTER_SIZE and SEA_MONSTER_SURROUND set the boats,
 * their seed list, and the sea monsters, their seeds, size and surround.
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
const STYLES = (process.env.SEA_STYLES || '0,0.5,1').split(',').map(Number);
const PEN = Number(process.env.MOTIF_PEN || 0.3);
const MOTIFS = {
  ...(process.env.SEA_BOATS ? { seaBoats: Number(process.env.SEA_BOATS) } : {}),
  ...(process.env.SEA_SEEDS ? { seaBoatSeeds: process.env.SEA_SEEDS } : {}),
  ...(process.env.SEA_MONSTERS ? { seaMonsters: Number(process.env.SEA_MONSTERS) } : {}),
  ...(process.env.SEA_MONSTER_SEEDS ? { seaMonsterSeeds: process.env.SEA_MONSTER_SEEDS } : {}),
  ...(process.env.SEA_MONSTER_SIZE ? { seaMonsterSize: Number(process.env.SEA_MONSTER_SIZE) } : {}),
  ...(process.env.SEA_MONSTER_SURROUND ? { seaMonsterSurround: process.env.SEA_MONSTER_SURROUND } : {}),
};

it.skipIf(!enabled)('sea in False Bay', async () => {
  const { field } = await buildHeightField({
    source: DEM_SOURCES.terrarium, bbox: BBOX, fieldWidth: 900, fieldHeight: 640, tileBudget: 64,
    loadTile: createNodeTileLoader(),
  });
  const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });
  const mapper = createPageMapper(page, field);
  for (const style of STYLES) {
    const started = Date.now();
    const layers = buildTerrainLayers({
      field, mapper, algorithmIds: ['ridgeline', 'coastline', 'sea'], drape: true,
      algorithmOptions: { oceanLevel: 0, rowCount: 120, heightScale: 12, occlude: true, seaWaveStyle: style, ...MOTIFS, ...(process.env.COAST_EDGES ? { coastEdges: process.env.COAST_EDGES } : {}) },
      pens: {
        terrain: { color: '#161616', width: 0.3 },
        algorithmPens: { coastline: { color: '#161616', width: 0.5 }, sea: { color: '#0b3d91', width: PEN } },
      },
    });
    const name = `${OUT}/sea-${style}${process.env.COAST_EDGES ? `-${process.env.COAST_EDGES}` : ""}${process.env.MOTIF_PEN ? `-pen${PEN}` : ''}.svg`;
    writeFileSync(name, writeSvg({ page, layers, title: 'False Bay' }));
    console.log(name, `${Date.now() - started}ms`, layers.map((l) => `${l.id}:${l.polylines.length}`).join(' '));
  }
}, 300000);
