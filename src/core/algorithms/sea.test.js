import { describe, it, expect } from 'vitest';
import { seaBaseLines } from './sea';
import { createRowIterator } from './ridgeline';
import { createHeightField, NODATA, isNoData } from '../heightField';
import { buildTerrainLayers } from '../composite';
import { createPage, createPageMapper } from '../page';
import { createRenderCache } from '../renderCache';

/** Land (at 100 m) where the predicate holds, sea (nodata) elsewhere. */
function maskField(width, height, isLand) {
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; ++y) {
    for (let x = 0; x < width; ++x) data[y * width + x] = isLand(x, y) ? 100 : NODATA;
  }
  return createHeightField({ width, height, data });
}

const points = (line) => {
  const out = [];
  for (let i = 0; i < line.length; i += 2) out.push([line[i], line[i + 1]]);
  return out;
};
const disc = (cx, cy, r) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const island = () => maskField(120, 80, disc(60, 40, 20));
const landAt = (field, x, y) => !isNoData(field.get(x, y));

describe('seaBaseLines', () => {
  it('runs only over the sea and stops short of the coast when free', () => {
    const field = island();
    const lines = seaBaseLines(field, { oceanLevel: 0, seaJoin: false, seaSpacing: 4, seaCoastGap: 2 });
    expect(lines.length).toBeGreaterThan(10);
    for (const line of lines) {
      const pts = points(line);
      for (const [x, y] of pts) expect(landAt(field, x, y)).toBe(false);
      for (const [x, y] of [pts[0], pts[pts.length - 1]]) {
        // Ends that are not on the sheet's side are at least the gap from land.
        if (x === 0 || x === field.width - 1) continue;
        for (let d = 1; d <= 2; ++d) {
          expect(landAt(field, x - d, y) || landAt(field, x + d, y)).toBe(false);
        }
      }
    }
  });

  it('sits on the ridge rows when joined, and touches the land', () => {
    const field = island();
    const lines = seaBaseLines(field, { oceanLevel: 0, seaJoin: true, seaJoinEvery: 2, seaRidgeRows: 21, seaSpacing: 4, seaCoastGap: 2 });
    const { rows } = createRowIterator(21, 80);
    const expected = new Set([...rows].filter((_, i) => i % 2 === 0));
    const got = new Set(lines.map((line) => line[1]));
    expect(got).toEqual(expected);
    // A row through the island has a run ending on a land column.
    const touching = lines.filter((line) => {
      const pts = points(line);
      return [pts[0], pts[pts.length - 1]].some(([x, y]) => landAt(field, x, y));
    });
    expect(touching.length).toBeGreaterThan(0);
  });

  it('falls back to free spacing when there are no ridge rows to join', () => {
    const field = island();
    const free = seaBaseLines(field, { oceanLevel: 0, seaJoin: false, seaSpacing: 4, seaCoastGap: 2 });
    const joined = seaBaseLines(field, { oceanLevel: 0, seaJoin: true, seaJoinEvery: 2, seaSpacing: 4, seaCoastGap: 2 });
    expect(joined).toEqual(free);
  });

  it('draws nothing without a sea', () => {
    expect(seaBaseLines(island(), { seaSpacing: 4 })).toEqual([]);
    expect(seaBaseLines(maskField(40, 30, () => true), { oceanLevel: 0, seaSpacing: 4 })).toEqual([]);
  });

  it('runs nearest row first', () => {
    const lines = seaBaseLines(island(), { oceanLevel: 0, seaSpacing: 4, seaCoastGap: 1 });
    for (let i = 1; i < lines.length; ++i) expect(lines[i][1]).toBeLessThanOrEqual(lines[i - 1][1]);
  });
});

describe('the sea layer', () => {
  // A raised island in the middle of open water.
  const islandField = () => {
    const w = 160, h = 110;
    const data = new Float32Array(w * h);
    for (let y = 0; y < h; ++y) {
      for (let x = 0; x < w; ++x) {
        const d = Math.hypot(x - 80, y - 60);
        data[y * w + x] = d <= 25 ? 50 + 600 * (1 - d / 25) : NODATA;
      }
    }
    return createHeightField({ width: w, height: h, data });
  };
  const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });
  const run = (over = {}) => {
    const field = islandField();
    return buildTerrainLayers({
      field, mapper: createPageMapper(page, field), algorithmIds: ['ridgeline', 'sea'],
      algorithmOptions: { oceanLevel: 0, rowCount: 40, ...over.options },
      pens: { algorithmPens: { sea: { color: '#0000aa', width: 0.3 } } },
      drape: over.drape ?? true,
      cache: over.cache,
    });
  };
  const byPrefix = (layers, prefix) => layers.find((l) => l.id.startsWith(prefix));

  for (const drape of [true, false]) {
    it(`draws waves and motifs ${drape ? 'draped' : 'flat'}`, () => {
      const layers = run({ drape });
      const waves = layers.find((l) => l.id === 'sea');
      expect(waves).toBeDefined();
      expect(waves.penColor).toBe('#0000aa');
      expect(waves.polylines.length).toBeGreaterThan(10);
      expect(byPrefix(layers, 'sea-motifs').polylines.length).toBeGreaterThan(5);
    });
  }

  it('puts beads on their own dotted layer when curly', () => {
    const beads = byPrefix(run({ options: { seaWaveStyle: 1 } }), 'sea-beads');
    expect(beads).toBeDefined();
    expect(beads.dots).toBe(true);
    expect(beads.polylines.length).toBeGreaterThan(0);
  });

  it('gives the same sheet twice from a cache, without changing what it keeps', () => {
    const cache = createRenderCache();
    const field = islandField();
    const args = {
      field, mapper: createPageMapper(page, field), algorithmIds: ['ridgeline', 'sea'],
      algorithmOptions: { oceanLevel: 0, rowCount: 40, seaWaveStyle: 0.8 }, drape: true, cache,
    };
    const first = JSON.stringify(buildTerrainLayers(args));
    expect(JSON.stringify(buildTerrainLayers(args))).toBe(first);
  });
});
