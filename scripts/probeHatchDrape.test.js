import { it } from 'vitest';
import { createNodeTileLoader } from './pngDecode';
import { buildHeightField } from '../src/dem/buildHeightField';
import { DEM_SOURCES } from '../src/dem/sources';
import { createRegion, regionRowScales } from '../src/dem/tileMath';
import { createPage, createPageMapper } from '../src/core/page';
import { computeRange, sheetRows, cutBelow, isNoData } from '../src/core/heightField';

const enabled = !!process.env.PROBE;
const CENTRE = { lng: -7.5962, lat: 40.334 };

function pitchedCorners(nearWidthDeg, depthDeg, spread) {
  const halfNear = nearWidthDeg / 2, halfFar = (nearWidthDeg * spread) / 2;
  return {
    nw: { lng: CENTRE.lng - halfFar, lat: CENTRE.lat + depthDeg / 2 },
    ne: { lng: CENTRE.lng + halfFar, lat: CENTRE.lat + depthDeg / 2 },
    sw: { lng: CENTRE.lng - halfNear, lat: CENTRE.lat - depthDeg / 2 },
    se: { lng: CENTRE.lng + halfNear, lat: CENTRE.lat - depthDeg / 2 },
  };
}

const pct = (arr, p) => arr[Math.min(arr.length - 1, Math.floor((p / 100) * arr.length))];

it.skipIf(!enabled)('local vertical stretch the drape applies', async () => {
  const page = createPage({ paper: 'A3', orientation: 'landscape', margin: 15 });
  const aspect = page.drawable.width / page.drawable.height;
  const detail = 900;
  const fieldWidth = detail;
  const sheetRowCount = Math.round(detail / aspect);
  const overplot = 0.12;
  const fieldHeight = Math.round(sheetRowCount * (1 + overplot));
  const sheetHeight = fieldHeight / (1 + overplot);
  const BANDS = 6;

  for (const [spread, heightScale] of [[1, 26], [6, 26], [6, 60]]) {
    const region = createRegion(pitchedCorners(0.28, 0.30, spread));
    const built = await buildHeightField({
      source: DEM_SOURCES.terrarium, region, fieldWidth, fieldHeight, sheetHeight,
      tileBudget: 160, loadTile: createNodeTileLoader(),
    });
    const field = cutBelow(built.field, 0);
    field.sheetHeight = sheetHeight;
    const mapper = createPageMapper(page, field);
    const spm = 1 / mapper.scale;
    const rowScale = regionRowScales(region, fieldWidth, fieldHeight, {
      normaliseRow: sheetRows(field) / 2,
    });
    const range = computeRange(field, { floor: 0 });
    const lift0 = (heightScale * spm) / range.heightRange;

    console.log(`\n=== spread=${spread} heightScale=${heightScale}mm  zoom=${built.zoom} ===`);
    console.log('band  0=horizon        p5     p25     p50     p75     p95    folded(<=0)   >2x crush');
    for (let b = 0; b < BANDS; ++b) {
      const y0 = Math.max(1, Math.floor((b / BANDS) * fieldHeight));
      const y1 = Math.floor(((b + 1) / BANDS) * fieldHeight);
      const s = [];
      let folded = 0, crushed = 0;
      for (let y = y0; y < y1; ++y) {
        for (let x = 0; x < fieldWidth; x += 3) {
          const e0 = field.get(x, y - 1), e1 = field.get(x, y);
          if (isNoData(e0) || isNoData(e1)) continue;
          const p0 = (y - 1) - (e0 - range.minHeight) * lift0 * (rowScale ? rowScale[y - 1] : 1);
          const p1 = y - (e1 - range.minHeight) * lift0 * (rowScale ? rowScale[y] : 1);
          const d = p1 - p0;
          s.push(d);
          if (d <= 0) folded++;
          if (d > 0 && d < 0.5) crushed++;
        }
      }
      s.sort((a, b) => a - b);
      console.log(
        `  ${b}: ` +
        [5, 25, 50, 75, 95].map((p) => pct(s, p).toFixed(2).padStart(7)).join(' ') +
        `   ${(100 * folded / s.length).toFixed(1).padStart(6)}%   ${(100 * crushed / s.length).toFixed(1).padStart(6)}%`
      );
    }
  }
}, 600000);
