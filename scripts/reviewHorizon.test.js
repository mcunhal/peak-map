/**
 * Probe: the horizon view on real terrain, written out as SVG for a look.
 *
 *   REVIEW=1 SAMPLE_DIR=/some/dir ./node_modules/.bin/vitest run scripts/reviewHorizon.test.js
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
import { optimizeLayers, measurePlot } from '../src/core/optimize';

const enabled = !!process.env.REVIEW;
const OUT = process.env.SAMPLE_DIR || './review-out';

const VIEWS = {
  // From over Unhais da Serra towards the Torre plateau and the Zêzere valley.
  estrela: { lng: -7.66, lat: 40.24, heading: 20, altitude: 300, pitch: 10, maxDistance: 30000 },
  // Higher, looking down into the Zêzere glacial valley towards Manteigas.
  'estrela-35': { lng: -7.6, lat: 40.29, heading: 30, altitude: 2500, pitch: 35, maxDistance: 30000 },
  // High above the plateau, nearly straight down: the map view, in perspective.
  'estrela-75': { lng: -7.6, lat: 40.31, heading: 0, altitude: 9000, pitch: 75, maxDistance: 30000, exaggeration: 5 },
  // From over Täsch up the valley to the Matterhorn.
  zermatt: { lng: 7.775, lat: 46.075, heading: 205, altitude: 500, pitch: 10, maxDistance: 25000 },
  'zermatt-40': { lng: 7.72, lat: 46.04, heading: 220, altitude: 3500, pitch: 40, maxDistance: 25000 },
};

const SETS = {
  ridges: { algorithms: ['ridgeline'] },
  'ridges-shaded': { algorithms: ['ridgeline', 'hillshade-hatching'] },
  'ridges-dots': { algorithms: ['ridgeline', 'hillshade-hatching'], options: { toneStyle: 'dots' } },
  contours: { algorithms: ['contours-by-level'], options: { count: 40 } },
  tanaka: { algorithms: ['tanaka'], options: { count: 40 } },
  'ridges-bands': { algorithms: ['ridgeline'], camera: { depthBands: 3 } },
  hachures: { algorithms: ['ridgeline', 'hachures'] },
};

const BAND_COLOURS = { near: '#161616', mid: '#2a5d8f', far: '#8aa9c8' };

it.skipIf(!enabled)('horizon view on real terrain', async () => {
  const page = createPage({ paper: 'A3', orientation: 'landscape', margin: 15 });
  const aspect = page.drawable.width / page.drawable.height;
  const opt = { dedupTolerance: 0.05, mergeTolerance: 0.15, simplifyTolerance: 0.05, minStrokeLength: 1, shortStrokeAction: 'join' };
  const machine = { drawSpeed: 60, travelSpeed: 150, penLiftTime: 0.2, minStrokeLength: 1 };
  mkdirSync(`${OUT}/horizon`, { recursive: true });

  for (const [view, cam] of Object.entries(VIEWS)) {
    const camera = { ...HORIZON_DEFAULTS, ...cam };
    const region = createHorizonRegion({ ...camera, aspect });
    const nearDistance = region.camera.nearDistance;
    const fieldWidth = 900, fieldHeight = 1350;
    const t0 = Date.now();
    const { field, zoom, tileCount } = await buildHeightField({
      source: DEM_SOURCES.terrarium, region, fieldWidth, fieldHeight, tileBudget: 128, interpolation: 'bilinear', loadTile: createNodeTileLoader(),
    });
    console.log(`${view}: near ${nearDistance.toFixed(0)} m, zoom ${zoom}, ${tileCount} tiles, ${Date.now() - t0} ms`);

    for (const [id, set] of Object.entries(SETS)) {
      const t1 = Date.now();
      const { layers } = buildHorizonLayers({
        field, region, page, algorithmIds: set.algorithms, algorithmOptions: set.options || {}, camera: { ...camera, ...(set.camera || {}) },
      });
      for (const layer of layers) {
        const band = layer.id.split('-').pop();
        if (BAND_COLOURS[band] && set.camera && set.camera.depthBands > 1) layer.penColor = BAND_COLOURS[band];
        if (layer.id === 'shading' || layer.id === 'dots') layer.penColor = '#5a5a5a';
      }
      const o = optimizeLayers(layers.filter((l) => l.polylines.length), opt);
      const m = measurePlot(o, machine);
      writeFileSync(`${OUT}/horizon/${view}__${id}.svg`, writeSvg({ page, layers: o, background: '#ffffff', title: `${view} ${id}` }));
      console.log(
        `  ${id}: ${Date.now() - t1} ms, strokes ${o.reduce((n, l) => n + l.polylines.length, 0)}, pen ${(m.penDownMm / 1000).toFixed(1)} m, ` +
          `short ${m.shortStrokes}, dots ${m.dots}, ${Math.round(m.seconds / 60)} min`
      );
    }
  }
}, 600000);
