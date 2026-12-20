import { describe, it, expect } from 'vitest';
import { seaBaseLines, finishSea, dealSeeds, migrateSeaOptions } from './sea';
import { placeMotifs } from '../sea/motifs';
import { pointInPolygon } from '../clip';
import { monsterStrokes } from '../sea/monsters';
import { withoutShapesUnder } from '../compass';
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
      for (const [x, y] of pts) expect(landAt(field, Math.round(x), y)).toBe(false);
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
    // A row through the island has a run ending half a sample from a land column.
    const touching = lines.filter((line) => {
      const pts = points(line);
      return [pts[0], pts[pts.length - 1]].some(([x, y]) =>
        landAt(field, Math.floor(x), y) || landAt(field, Math.ceil(x), y));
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

describe('the sea layer, the review cases', () => {
  const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });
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

  it('a masked sea still draws only on the water', () => {
    const field = islandField();
    const mapper = createPageMapper(page, field);
    const layers = buildTerrainLayers({
      field, mapper, sheetOptions: { oceanLevel: 0 },
      layers: [{ id: 'L1', technique: 'sea', options: { oceanLevel: 0, seaWaveStyle: 0 }, mask: { mode: 'exclude', elevation: [0, 10000] } }],
    });
    const sea = layers.find((l) => l.id.startsWith('sea@'));
    expect(sea).toBeDefined();
    const [cx, cy] = mapper.toMm(80, 60);
    for (const line of sea.polylines) {
      for (let i = 0; i < line.length; i += 2) {
        expect(Math.hypot(line[i] - cx, line[i + 1] - cy)).toBeGreaterThan(24 * mapper.scale);
      }
    }
  });

  it('fog hides the body and the waves', () => {
    // Flat water: long lines of wave across the sheet, one fog monster on them.
    const lines = [];
    for (let y = 20; y <= 120; y += 3) lines.push([0, y, 200, y]);
    const options = { seaWaveStyle: 0, seaMonsters: 1, seaMonsterSize: 25, seaMonsterSurround: 'fog', seaBoats: 0, seaSharks: 0, seaWhirlpools: 0, seaSeed: 4 };
    const out = finishSea([{ name: 'sea', polylines: lines }], options);
    const motifs = out.find((g) => g.name === 'sea-motifs');
    const [seed] = dealSeeds('', 1, 4, 2);
    expect(monsterStrokes(seed, 25, 0.3, { surround: 'fog' }).drawn.has('fog')).toBe(true);
    expect(motifs.solids.length).toBeGreaterThan(0);
    const waves = out.find((g) => g.name === 'sea').polylines;
    for (const wave of waves) {
      for (let i = 2; i < wave.length - 2; i += 2) {
        for (const ring of motifs.solids) expect(pointInPolygon(ring, wave[i], wave[i + 1])).toBe(false);
      }
    }
  });

  it('fog stays off the land', () => {
    const field = islandField();
    const mapper = createPageMapper(page, field);
    const layers = buildTerrainLayers({
      field, mapper, sheetOptions: { oceanLevel: 0 },
      layers: [{ id: 'L1', technique: 'sea', options: { oceanLevel: 0, seaWaveStyle: 0, seaMonsters: 3, seaMonsterSize: 25, seaMonsterSurround: 'fog', seaBoats: 0, seaSharks: 0 }, mask: null }],
    });
    const motifs = layers.find((l) => l.id.startsWith('sea-motifs'));
    expect(motifs && motifs.polylines.length).toBeGreaterThan(0);
    for (const line of motifs.polylines) {
      for (let i = 0; i < line.length; i += 2) {
        const x = Math.round((line[i] - mapper.offsetX) / mapper.scale), y = Math.round((line[i + 1] - mapper.offsetY) / mapper.scale);
        if (x < 0 || y < 0 || x >= field.width || y >= field.height) continue;
        expect(isNoData(field.get(x, y)), `motif point at cell ${x}, ${y}`).toBe(true);
      }
    }
  });

  it('draws the boats for the Motifs pen it is given', () => {
    const w = 220, h = 140;
    const data = new Float32Array(w * h);
    for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) data[y * w + x] = x > 200 ? 100 : NODATA;
    const field = createHeightField({ width: w, height: h, data });
    const mapper = createPageMapper(page, field);
    const motifPoints = (width) => {
      const layers = buildTerrainLayers({
        field, mapper, sheetOptions: { oceanLevel: 0 },
        layers: [{
          id: 'L1', technique: 'sea', enabled: true, mask: null,
          options: { oceanLevel: 0, seaWaveStyle: 0, seaBoats: 4, seaBoatSize: 15, seaBoatSeeds: '8, 11', seaSharks: 0, seaWhirlpools: 0 },
          pens: { sea: { color: '#111', width: 0.3 }, 'sea-beads': { color: '#111', width: 0.3 }, 'sea-motifs': { color: '#111', width } },
        }],
      });
      const motifs = layers.find((l) => l.id.includes('sea-motifs'));
      return motifs ? motifs.polylines.reduce((n, s) => n + s.length / 2, 0) : 0;
    };
    const thin = motifPoints(0.3);
    expect(thin).toBeGreaterThan(0);
    expect(motifPoints(1)).toBeLessThan(thin);
  });

  it('keeps boats on the sheet, not in the over-plot below it', () => {
    const lines = Array.from({ length: 30 }, (_, i) => {
      const out = [];
      for (let x = 0; x <= 100; x += 0.5) out.push(x, 10 + i * 3);
      return out;
    });
    const bounds = { x0: 0, y0: 0, x1: 100, y1: 60 };
    const placed = placeMotifs(lines, [{ kind: 'shark', count: 20, size: 8 }], { seed: 3, bounds });
    expect(placed.length).toBeGreaterThan(0);
    for (const m of placed) {
      expect(Math.max(m.footprint[5], m.footprint[7])).toBeLessThanOrEqual(60);
    }
  });

  it('still places motifs when the lines are far apart', () => {
    for (const gap of [10, 12]) {
      const lines = Array.from({ length: 8 }, (_, i) => {
        const out = [];
        for (let x = 0; x <= 150; x += 0.5) out.push(x, 10 + i * gap);
        return out;
      });
      const placed = placeMotifs(lines, [{ kind: 'shark', count: 2, size: 8 }, { kind: 'whirlpool', count: 2, size: 10 }], { seed: 1 });
      expect(placed.length, `gap ${gap}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('adding a boat does not reshuffle the crests elsewhere', () => {
    const lines = Array.from({ length: 20 }, (_, i) => {
      const out = [];
      for (let x = 0; x <= 100; x += 0.5) out.push(x, 10 + i * 3);
      return out;
    });
    const crests = (count) => {
      const groups = finishSea([{ name: 'sea', polylines: lines }], { seaWaveStyle: 0.6, seaBoats: count, seaSharks: 0, seaWhirlpools: 0 });
      // The crests on the nearest line, which no boat is on.
      return groups[0].polylines.filter((l) => l[1] > 66).map((l) => l[0].toFixed(3));
    };
    expect(crests(1)).toEqual(crests(0));
  });

  it('takes whole boats away under the compass, never part of one', () => {
    const groups = finishSea(
      [{ name: 'sea', polylines: Array.from({ length: 20 }, (_, i) => { const o = []; for (let x = 0; x <= 100; x += 0.5) o.push(x, 10 + i * 3); return o; }) }],
      { seaBoats: 3, seaSharks: 0, seaWhirlpools: 0 },
    );
    const motifs = groups.find((g) => g.name === 'sea-motifs');
    expect(motifs.shapeOf.length).toBe(motifs.polylines.length);
    // A cutout round the first boat's anchor.
    const [x, y] = [motifs.polylines[0][0], motifs.polylines[0][1]];
    const cutout = [x - 1, y - 1, x + 1, y - 1, x + 1, y + 1, x - 1, y + 1];
    const layer = { id: 'sea-motifs', polylines: motifs.polylines, shapeOf: motifs.shapeOf };
    const out = withoutShapesUnder(layer, cutout);
    const first = motifs.shapeOf[0];
    expect(out.shapeOf.includes(first)).toBe(false);
    expect(out.polylines.length).toBe(motifs.shapeOf.filter((s) => s !== first).length);
  });
});

describe('boat and monster seeds', () => {
  it('takes an old layer\'s boat size only from the kinds it drew, and keeps the count in range', () => {
    expect(migrateSeaOptions({ seaSailboats: 2, seaSailboatSize: 8, seaSteamships: 0, seaSteamshipSize: 20 }))
      .toEqual({ seaBoats: 2, seaBoatSize: 8 });
    expect(migrateSeaOptions({ seaSailboats: 20, seaRowboats: 20, seaSteamships: 20 }).seaBoats).toBe(20);
  });

  it('deals the count round the seeds', () => {
    expect(dealSeeds('3,8', 4, 1, 1)).toEqual([3, 8, 3, 8]);
    const five = dealSeeds('3,8', 5, 1, 1);
    expect(five.filter((s) => s === 3).length).toBe(3);
    expect(five.filter((s) => s === 8).length).toBe(2);
  });

  it('reads messy lists and names', () => {
    expect(dealSeeds(' 12,, 7, ', 2, 1, 1)).toEqual([12, 7]);
    const named = dealSeeds('Victory', 2, 1, 1);
    expect(named[0]).toBe(named[1]);
    expect(Number.isFinite(named[0])).toBe(true);
  });

  it('gives every motif its own seed when the list is empty', () => {
    const seeds = dealSeeds('', 3, 5, 1);
    expect(new Set(seeds).size).toBe(3);
    expect(dealSeeds('', 3, 5, 1)).toEqual(seeds);
    expect(dealSeeds('', 3, 6, 1)).not.toEqual(seeds);
    expect(dealSeeds('', 3, 5, 2)).not.toEqual(seeds);
  });

  it('migrates the old boat settings, and leaves new ones alone', () => {
    const old = migrateSeaOptions({ seaSailboats: 2, seaSteamships: 1, seaSailboatSize: 8, seaSteamshipSize: 12, seaSharks: 2 });
    expect(old).toEqual({ seaBoats: 3, seaBoatSize: 12, seaSharks: 2 });
    const current = { seaBoats: 4, seaSharks: 1 };
    expect(migrateSeaOptions(current)).toEqual(current);
  });

  it('draws two boats of one seed alike', () => {
    const lines = Array.from({ length: 24 }, (_, i) => {
      const out = [];
      for (let x = 0; x <= 160; x += 0.5) out.push(x, 10 + i * 3);
      return out;
    });
    const groups = finishSea([{ name: 'sea', polylines: lines }], { seaBoats: 2, seaBoatSeeds: '4', seaSharks: 0, seaWhirlpools: 0, seaBoatSize: 10 });
    const motifs = groups.find((g) => g.name === 'sea-motifs');
    const byShape = [0, 1].map((k) => motifs.polylines.filter((_, i) => motifs.shapeOf[i] === k));
    expect(byShape[0].length).toBeGreaterThan(0);
    // Relative to each boat's first point, the two drawings are the same.
    const rel = (strokes) => strokes.map((s) => s.map((v, i) => +(v - strokes[0][i % 2]).toFixed(6)));
    expect(rel(byShape[1])).toEqual(rel(byShape[0]));
  });
});
