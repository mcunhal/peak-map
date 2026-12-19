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
import { placeMotifs, clearMotifs, solidsOf, motifStrokes } from '../sea/motifs';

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
function lengthOf(line) {
  let n = 0;
  for (let i = 2; i < line.length; i += 2) n += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
  return n;
}

export const SEA_MOTIF_OPTIONS = [
  { kind: 'sailboat', count: 'seaSailboats', size: 'seaSailboatSize' },
  { kind: 'rowboat', count: 'seaRowboats', size: 'seaRowboatSize' },
  { kind: 'steamship', count: 'seaSteamships', size: 'seaSteamshipSize' },
  { kind: 'shark', count: 'seaSharks', size: 'seaSharkSize' },
  { kind: 'whirlpool', count: 'seaWhirlpools', size: 'seaWhirlpoolSize' },
  { kind: 'whale', count: 'seaWhales', size: 'seaWhaleSize' },
];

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

  const requests = SEA_MOTIF_OPTIONS.map(({ kind, count, size }) => ({
    kind,
    count: Math.max(0, Math.round(Number(options[count]) || 0)),
    size: Math.max(1, Number(options[size]) || 8),
  })).filter((request) => request.count > 0);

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
    const strokes = motifStrokes(motif.kind, motif.size, { ...whirl, seed: seed * 31 + i });
    for (const ring of solidsOf(strokes, motif.size)) solids.push(moved(ring, motif));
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
    { name: 'sea', slot: 'sea', thin: false, polylines: clearMotifs(waves, motifs, { solids }) },
    { name: 'sea-beads', slot: 'sea-beads', thin: false, dots: true, polylines: clearMotifs(beads, motifs, { solids, minPiece: 0 }) },
    { name: 'sea-motifs', slot: 'sea-motifs', thin: false, polylines: motifs, shapeOf },
  ];
}
