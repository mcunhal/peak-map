/**
 * The sea: wave lines and nautical motifs over the water.
 *
 * Two halves, run at two different times. `seaBaseLines` runs with the other
 * techniques, in field samples, and makes only the straight lines the waves will
 * be drawn along: one per row, over the stretches of the row that are sea. Those
 * lines are then placed like any other drape, except that a point over water is
 * put at sea level instead of being dropped (see `projectFieldPolyline`), so the
 * land nearer the viewer hides them.
 *
 * `finishSea` runs after placement, on the visible stretches in paper
 * millimetres. That is where the waves get their shape, the beads go in, and the
 * boats, fins and whirlpools are placed and drawn: in millimetres so a wave or a
 * boat is the same size at the back of a raised sheet as at the front, which it
 * would not be if it were drawn on the ground and projected.
 *
 * The sea is the nodata the sea cut left. A missing tile is nodata too and cannot
 * be told apart here, so nothing is drawn unless the sheet has an ocean level.
 */
import { isNoData } from '../heightField';
import { createRowIterator } from './ridgeline';
import { shapeWaves } from '../sea/waves';
import { placeMotifs, clearMotifs, solidsOf, motifStrokes, MAX_PER_KIND } from '../sea/motifs';
import { monsterStrokes } from '../sea/monsters';
import { seedOf } from '../sea/draw';

/**
 * @param {object} field
 * @param {object} options
 * @param {number} [options.oceanLevel] - nothing is drawn without one
 * @param {boolean} [options.seaJoin] - put the lines on the relief's ridge rows
 * @param {number} [options.seaJoinEvery] - keep every nth ridge row
 * @param {number} [options.seaRidgeRows] - the relief's row count; absent, no join
 * @param {number} options.seaSpacing - samples between lines when not joined
 * @param {number} [options.seaCoastGap] - samples kept clear of land when not joined
 * @returns {number[][]} flat polylines in samples, nearest row first
 */
export function seaBaseLines(field, options = {}) {
  const {
    oceanLevel,
    seaJoin = true,
    seaJoinEvery = 2,
    seaRidgeRows,
    seaSpacing = 4,
    seaCoastGap = 0,
  } = options;
  if (!Number.isFinite(oceanLevel)) return [];

  const { width, height } = field;
  const joined = Boolean(seaJoin) && Number.isFinite(seaRidgeRows) && seaRidgeRows >= 2;

  let rows;
  if (joined) {
    const every = Math.max(1, Math.round(seaJoinEvery) || 1);
    rows = [...createRowIterator(seaRidgeRows, height).rows].filter((_, i) => i % every === 0);
  } else {
    const step = Math.max(1, seaSpacing);
    rows = [];
    for (let y = height - 1; y >= 0; y -= step) rows.push(Math.round(y));
  }

  const gap = joined ? 0 : Math.max(0, Math.round(seaCoastGap));
  const isSea = (x, y) => isNoData(field.get(x, y));
  const lines = [];

  for (const y of rows) {
    let x = 0;
    while (x < width) {
      if (!isSea(x, y)) { ++x; continue; }
      let end = x;
      while (end + 1 < width && isSea(end + 1, y)) ++end;
      const landBefore = x > 0;
      const landAfter = end < width - 1;
      let from = x;
      let to = end;
      if (joined) {
        // Reach half a sample toward the land column the ridge row ends on, so
        // the two meet. Not onto it: a point on land is lifted with the land,
        // and at a cliff the sea pen would climb the cliff face to get there.
        // Just under half a sample out still rounds to the water, so it stays
        // at sea level (0.5 would round onto the land at the far end).
        if (landBefore) from = x - 0.49;
        if (landAfter) to = end + 0.49;
      } else {
        if (landBefore) from = x + gap;
        if (landAfter) to = end - gap;
      }
      if (to > from) {
        const line = [from, y];
        for (let c = Math.floor(from) + 1; c < to; ++c) line.push(c, y);
        line.push(to, y);
        lines.push(line);
      }
      x = end + 1;
    }
  }
  return lines;
}

const MIN_PIECE_MM = 1.5;
/** A pen width in mm, or the usual 0.3 when none is known. */
const widthOf = (w) => (Number(w) > 0 ? Number(w) : 0.3);
function lengthOf(line) {
  let n = 0;
  for (let i = 2; i < line.length; i += 2) n += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
  return n;
}

/**
 * The motifs the layer scatters, in the order they are placed. Boats and
 * monsters are generated, one drawing per seed (see dealSeeds); `k` keeps the
 * two from drawing the same numbers when no seeds are given.
 */
export const SEA_MOTIF_OPTIONS = [
  { kind: 'boat', count: 'seaBoats', size: 'seaBoatSize', seeds: 'seaBoatSeeds', k: 1 },
  { kind: 'periscope', count: 'seaPeriscopes', size: 'seaPeriscopeSize' },
  { kind: 'monster', count: 'seaMonsters', size: 'seaMonsterSize', seeds: 'seaMonsterSeeds', k: 2 },
  { kind: 'shark', count: 'seaSharks', size: 'seaSharkSize' },
  { kind: 'whirlpool', count: 'seaWhirlpools', size: 'seaWhirlpoolSize' },
  { kind: 'whale', count: 'seaWhales', size: 'seaWhaleSize' },
];

/**
 * The seed of each of `count` boats (or monsters) from what the user typed: a
 * comma-separated list, dealt round, so 4 boats from `3, 8` are two of each.
 * Blanks between commas are skipped and a word is hashed (see seedOf). With no
 * seeds at all, each gets its own from the sea's seed, its place and `k`.
 *
 * @param {string} text
 * @param {number} count
 * @param {number} base - the sea's seed
 * @param {number} k - a constant per kind of motif
 * @returns {number[]}
 */
export function dealSeeds(text, count, base, k) {
  const seeds = String(text ?? '').split(',').map((t) => t.trim()).filter(Boolean).map(seedOf);
  return Array.from({ length: count }, (_, i) => (seeds.length ? seeds[i % seeds.length] : base * 7919 + i * 31 + k));
}

/** The most boats the setting offers (optionRanges.js). */
const BOAT_LIMIT = 20;

/** The boat settings of the layer before boats were generated: [count, size]. */
const LEGACY_BOATS = [['seaSailboats', 'seaSailboatSize'], ['seaRowboats', 'seaRowboatSize'], ['seaSteamships', 'seaSteamshipSize']];

/**
 * A saved sea layer's options brought up to date: its sailboats, rowing boats
 * and steamships become that many boats (at most the setting's 20), at the
 * largest size of the kinds it drew. A
 * layer that already has boats is left as it is.
 */
export function migrateSeaOptions(bag) {
  if (!bag || bag.seaBoats !== undefined || !LEGACY_BOATS.some(([count]) => count in bag)) return bag;
  const out = { ...bag };
  let boats = 0, size = 0;
  for (const [count, sized] of LEGACY_BOATS) {
    // A kind set to none had a size it never drew: the new boats don't take it.
    const n = count in out ? Math.max(0, Math.round(Number(out[count]) || 0)) : 0;
    boats += n;
    if (n > 0 && sized in out && Number(out[sized]) > size) size = Number(out[sized]);
    delete out[count];
    delete out[sized];
  }
  out.seaBoats = Math.min(boats, BOAT_LIMIT);
  if (size > 0) out.seaBoatSize = size;
  return out;
}

/**
 * The widths of a sea layer's three pens, as the options `finishSea` reads:
 * the motifs are drawn for theirs, and cleared out of the waves and beads by
 * the gap between the inks.
 *
 * @param {{penFor: (slot: string) => {width}}} layer
 */
export function seaPenOptions(layer) {
  const width = (slot) => {
    const w = Number(layer.penFor(slot).width);
    return w > 0 ? w : 0.3;
  };
  return { seaMotifPen: width('sea-motifs'), seaWavePen: width('sea'), seaBeadPen: width('sea-beads') };
}

/** The box a drawn motif needs clear about its anchor, from its strokes; a little water below it at least. */
function boxOfStrokes(strokes, size) {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const s of strokes) for (let i = 0; i < s.length; i += 2) {
    left = Math.min(left, s[i]); right = Math.max(right, s[i]);
    top = Math.min(top, s[i + 1]); bottom = Math.max(bottom, s[i + 1]);
  }
  return { left, right, top, bottom: Math.max(bottom, 0.08 * size) };
}

/**
 * Shape the placed base lines into the sea, in paper millimetres.
 *
 * @param {Array} groups - the technique's groups, their polylines already placed
 *   and in millimetres; only the `sea` group is read
 * @param {object} options - the layer's options; the sizes here are millimetres
 * @returns {Array} new groups: waves, beads and motifs, each on its own pen
 */
export function finishSea(groups, options = {}) {
  const base = groups.find((group) => group.name === 'sea');
  // Slivers of sea glimpsed between nearer land are left out: a millimetre of
  // wave reads as a stray mark, not as water.
  const lines = (base ? base.polylines : []).filter((line) => lengthOf(line) >= MIN_PIECE_MM);
  const seed = Number.isFinite(options.seaSeed) ? options.seaSeed : 1;

  // The Motifs pen: a generated motif leaves out what that pen cannot draw.
  const pen = widthOf(options.seaMotifPen);
  const requests = [];
  for (const { kind, count: countKey, size: sizeKey, seeds, k } of SEA_MOTIF_OPTIONS) {
    const count = Math.min(MAX_PER_KIND, Math.max(0, Math.round(Number(options[countKey]) || 0)));
    const size = Math.max(1, Number(options[sizeKey]) || 8);
    if (!count) continue;
    if (!seeds) {
      requests.push({ kind, count, size });
      continue;
    }
    // Drawn first, so each is placed by its own outline: a tall ship needs more sky than a rowing boat.
    for (const motifSeed of dealSeeds(options[seeds], count, seed, k)) {
      // A monster knows what hides the water better than its strokes can say:
      // its fog is a cloud, not a ring of ink.
      const drawing = kind === 'monster'
        ? monsterStrokes(motifSeed, size, pen, { surround: options.seaMonsterSurround || 'random' })
        : { strokes: motifStrokes(kind, size, { seed: motifSeed, pen }) };
      const { strokes, solids } = drawing;
      if (strokes.length) requests.push({ kind, count: 1, size, strokes, solids, box: boxOfStrokes(strokes, size) });
    }
  }

  const placed = placeMotifs(lines, requests, { seed, bounds: options.seaBounds || null });

  // Waves first, on the whole lines, and the motifs cleared out of them after:
  // a crest lifted off its line cannot then reach into a boat, and clearing one
  // boat changes no wave anywhere else.
  const { waves, beads } = shapeWaves(lines, {
    style: Number(options.seaWaveStyle) || 0,
    // Not below 0.3 mm: smaller crests are more points than a pen can draw.
    size: Math.max(0.3, Number(options.seaWaveSize) || 1.2),
    seed,
  });

  const whirl = {
    turns: Number(options.seaWhirlTurns) || 3,
    arms: Math.max(1, Math.min(3, Math.round(Number(options.seaWhirlArms) || 1))),
    openness: Number(options.seaWhirlOpenness) || 1.4,
  };
  const motifs = [];
  // Which motif each stroke belongs to, so a later cut (the compass) can take a
  // whole boat away rather than biting a piece out of it.
  const shapeOf = [];
  const solids = [];
  const moved = (stroke, motif) => stroke.map((v, j) => v + (j % 2 ? motif.y : motif.x));
  placed.forEach((motif, i) => {
    const strokes = motif.strokes || motifStrokes(motif.kind, motif.size, { ...whirl, seed: seed * 31 + i, pen });
    for (const ring of motif.solids || solidsOf(strokes, motif.size)) solids.push(moved(ring, motif));
    for (const stroke of strokes) {
      shapeOf.push(i);
      const out = new Array(stroke.length);
      for (let j = 0; j < stroke.length; j += 2) {
        out[j] = stroke[j] + motif.x;
        out[j + 1] = stroke[j + 1] + motif.y;
      }
      motifs.push(out);
    }
  });

  return [
    { name: 'sea', slot: 'sea', thin: false, polylines: clearMotifs(waves, motifs, { solids, motifPen: pen, wavePen: widthOf(options.seaWavePen) }) },
    { name: 'sea-beads', slot: 'sea-beads', thin: false, dots: true, polylines: clearMotifs(beads, motifs, { solids, minPiece: 0, motifPen: pen, wavePen: widthOf(options.seaBeadPen) }) },
    { name: 'sea-motifs', slot: 'sea-motifs', thin: false, polylines: motifs, shapeOf, solids },
  ];
}
