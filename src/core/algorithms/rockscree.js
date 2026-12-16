/**
 * Rock and scree, as the Swiss survey draws them.
 *
 * After erzberg's Rock & Scree mode (https://github.com/sorny/erzberg, MIT,
 * `docs/Draw-Modes.md` §13 and `src/utils/builders/tone.js`
 * `buildSwissRockScree`, read at 7c4c035). Two pens:
 *
 *   rock   on cliffs, short strokes straight down the slope, longer on steeper
 *          rock, each turned a little to one side or the other, as an
 *          engraver's hand would.
 *   scree  on the steep ground below the cliffs, dots whose chance rises
 *          toward the cliff, so the debris thickens where it falls from.
 *
 * Where erzberg grades by the slope over the sheet's steepest, this reads the
 * slope in degrees of real ground (`computeSlopeDegrees` on a gradient in
 * ground metres), so a cliff is a cliff on any sheet. A zoomed-out sheet
 * averages a cliff into the ground around it, so it shows less rock, which is
 * what the data can say.
 *
 * Seeded, so the same sheet draws the same strokes twice.
 */
import { isNoData } from '../heightField';
import { computeGradient, computeSlopeDegrees, sampleGrid, sampleGradientInto } from '../derived';
import { dotsAsPolylines } from './tone';

/** A small, fast, seeded generator (mulberry32), as erzberg uses. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Vertices along a straight stroke, so the camera view can keep what it sees of it. */
function stroke(x0, y0, x1, y1, pieces = 4) {
  const out = [];
  for (let k = 0; k <= pieces; ++k) out.push(x0 + ((x1 - x0) * k) / pieces, y0 + ((y1 - y0) * k) / pieces);
  return out;
}

/**
 * @param {object} field - the smoothed surface
 * @param {object} options - sizes in samples
 * @param {number} options.rockSpacing - the grid strokes and dots are placed on
 * @param {number} options.rockLength  - a stroke's length, before the steepness stretches it
 * @param {number} options.cliffSlope  - degrees; at least this is rock
 * @param {number} options.screeSlope  - degrees; from this to the cliff is scree
 * @param {number} options.screeDensity - the chance of a dot just below the cliff
 * @param {number} options.dotLength   - a scree dot's mark
 * @param {object} [options.groundCellSize] - ground metres per sample
 * @returns {{rock: Array, scree: Array}}
 */
export function rockAndScree(field, options = {}) {
  const {
    rockSpacing = 3,
    rockLength = 4,
    cliffSlope = 40,
    screeSlope = 25,
    screeDensity = 0.5,
    dotLength = 0.4,
    rockSeed = 42,
    groundCellSize = null,
  } = options;
  const { width, height } = field;
  const step = Math.max(0.5, rockSpacing);
  const cliff = Math.min(89, Math.max(1, cliffSlope));
  const scree = Math.min(cliff, Math.max(0, screeSlope));
  const density = Math.min(1, Math.max(0, screeDensity));
  const slope = computeSlopeDegrees(computeGradient(field, { cellSize: groundCellSize || 1 }));
  // Downhill on the sheet: the gradient in samples, as the hachures take it.
  const gradient = computeGradient(field);
  const random = mulberry32(rockSeed);
  const scratch = { dx: 0, dy: 0 };
  const onGround = (x, y) => x >= 0 && y >= 0 && x <= width - 1 && y <= height - 1 && !isNoData(sampleGrid(field, x, y));

  const rock = [];
  const dots = [];
  for (let gy = step / 2; gy < height - 1; gy += step) {
    for (let gx = step / 2; gx < width - 1; gx += step) {
      // Three draws per cell, always, so one cell's outcome never shifts the next's.
      const jx = random() - 0.5;
      const jy = random() - 0.5;
      const roll = random();
      const x = gx + jx * step;
      const y = gy + jy * step;
      const s = sampleGrid(slope, x, y);
      if (isNoData(s) || s < scree) continue;

      if (s >= cliff) {
        if (!sampleGradientInto(gradient, x, y, scratch)) continue;
        const m = Math.hypot(scratch.dx, scratch.dy);
        if (!(m > 1e-9)) continue;
        const ux = -scratch.dx / m;
        const uy = -scratch.dy / m;
        const length = rockLength * (0.6 + 1.2 * (s / 90));
        // The hand: a seeded turn to one side, about ±10°.
        const turn = (roll - 0.5) * 0.35;
        const dx = (ux - uy * turn) * length;
        const dy = (uy + ux * turn) * length;
        // A cliff is where a sheet's data is most often cut: shorten a stroke
        // that runs off the ground, and drop it if it never comes back on.
        let f = 1;
        while (f > 0.2 && !onGround(x + dx * f, y + dy * f)) f -= 0.25;
        if (f <= 0.2) continue;
        rock.push(stroke(x, y, x + dx * f, y + dy * f));
      } else if (roll < density * ((s - scree) / Math.max(1e-6, cliff - scree))) {
        dots.push([x, y]);
      }
    }
  }
  return { rock, scree: dotsAsPolylines(dots, dotLength) };
}
