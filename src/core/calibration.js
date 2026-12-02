/**
 * A pen-and-paper test sheet, and fitting the machine's timings from it.
 *
 * Most of the settings that decide whether a plot comes out clean are not about
 * the map at all: how close two lines can be before a pen fills the gap, how
 * close dots can be before they merge, how short a stroke can be before it
 * blots, how many passes make a line read heavier. They belong to a pen on a
 * paper, and the only way to know them is to plot them. This sheet plots every
 * one of them at a ladder of values, labelled, on one A4.
 *
 * It also plots three timing blocks, each its own layer, built so that one is
 * mostly drawing, one mostly travel and one mostly pen lifts. Timing the three
 * separately gives three equations in the three unknowns the estimate uses —
 * draw speed, travel speed and lift time — which one total time cannot separate.
 *
 * Pure, like the rest of core/: geometry in page millimetres.
 */
import { createPage } from './page';
import { layoutText } from './text';
import { polylineLength, multipassPolylines } from './optimize';

export const LINE_SPACINGS = [0.2, 0.25, 0.3, 0.35, 0.4, 0.5, 0.6, 0.8, 1.0, 1.2];
export const DOT_SPACINGS = [0.3, 0.4, 0.5, 0.6, 0.8, 1.0, 1.2, 1.5];
export const DOT_LENGTHS = [0.05, 0.1, 0.2, 0.4];
export const STROKE_LENGTHS = [0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1.0, 1.5, 2.0, 3.0];
export const PASS_COUNTS = [1, 2, 3, 4];
/** How far apart the sheet draws its extra passes, mm; the app's default. */
export const PASS_OFFSET = 0.1;
export const CIRCLE_DIAMETERS = [0.5, 1, 1.5, 2, 3, 5];

const fmt = (v) => String(Number(v.toFixed(2)));

/** Text strokes placed with their top-left at (x, y). */
function label(out, text, x, y, size, align = 'start', width = 0) {
  const block = layoutText(text, { size, align });
  const dx = align === 'middle' ? x + (width - block.width) / 2 : align === 'end' ? x + width - block.width : x;
  for (const line of block.polylines) {
    const moved = new Array(line.length);
    for (let i = 0; i < line.length; i += 2) {
      moved[i] = line[i] + dx;
      moved[i + 1] = line[i + 1] + y;
    }
    out.push(moved);
  }
}

/** Parallel horizontal strokes filling a box, alternating direction so the pen does not travel back. */
function ruled(out, x, y, w, h, spacing) {
  let flip = false;
  for (let yy = y; yy <= y + h + 1e-9; yy += spacing) {
    out.push(flip ? [x + w, yy, x, yy] : [x, yy, x + w, yy]);
    flip = !flip;
  }
}

/** A square grid of dots, each a short stroke, in a serpentine order. */
function dotGrid(out, x, y, w, h, spacing, length) {
  const cols = Math.floor(w / spacing + 1e-9) + 1;
  const rows = Math.floor(h / spacing + 1e-9) + 1;
  for (let r = 0; r < rows; ++r) {
    for (let k = 0; k < cols; ++k) {
      const c = r % 2 ? cols - 1 - k : k;
      const px = x + c * spacing;
      const py = y + r * spacing;
      out.push([px - length / 2, py, px + length / 2, py]);
    }
  }
}

function circle(out, cx, cy, d, segments = 48) {
  const line = [];
  for (let i = 0; i <= segments; ++i) {
    const a = (i / segments) * Math.PI * 2;
    line.push(cx + (d / 2) * Math.cos(a), cy + (d / 2) * Math.sin(a));
  }
  out.push(line);
}

/**
 * The three timing blocks, as strokes in drawing order.
 *
 * Order matters and is fixed here: the optimizer is not run on this sheet, so
 * the path the machine takes is exactly the one measured.
 */
function timingBlocks(x, y, width) {
  // T1, drawing: one long serpentine, a single stroke and no travel.
  const t1 = [];
  const serp = [];
  const w1 = 56;
  for (let r = 0; r < 24; ++r) {
    const yy = y + r * 1.2;
    if (r % 2) serp.push(x + w1, yy, x, yy);
    else serp.push(x, yy, x + w1, yy);
  }
  t1.push(serp);

  // T2, travel: dots thrown from one side of its band to the other.
  const t2 = [];
  const x2 = x + w1 + 8;
  const w2 = width - (x2 - x);
  for (let i = 0; i < 16; ++i) {
    const yy = y + (i * 27) / 15;
    const px = i % 2 ? x2 + w2 : x2;
    t2.push([px - 0.4, yy, px + 0.4, yy]);
  }

  // T3, lifts: many dots, each a hair from the last.
  const t3 = [];
  const y3 = y + 34;
  for (let r = 0; r < 8; ++r) {
    for (let k = 0; k < 25; ++k) {
      const c = r % 2 ? 24 - k : k;
      const px = x + c * 1.2;
      t3.push([px - 0.2, y3 + r * 1.2, px + 0.2, y3 + r * 1.2]);
    }
  }
  return { t1, t2, t3, bottom: y3 + 8 * 1.2 };
}

/**
 * What a block costs, from its first pen-down to its last pen-up: the window a
 * person can time with a stopwatch. A cycle is one lift and one drop.
 */
export function blockCost(polylines) {
  let down = 0;
  let up = 0;
  for (let i = 0; i < polylines.length; ++i) {
    const line = polylines[i];
    down += polylineLength(line);
    if (i > 0) {
      const prev = polylines[i - 1];
      up += Math.hypot(line[0] - prev[prev.length - 2], line[1] - prev[prev.length - 1]);
    }
  }
  return { penDownMm: down, penUpMm: up, cycles: Math.max(0, polylines.length - 1) };
}

/**
 * Build the sheet.
 *
 * @param {object} [options]
 * @param {string} [options.color]
 * @param {number} [options.penWidth] - mm, for the file and preview only
 * @returns {{page, layers, blocks}} blocks: the timing blocks' costs, in order
 */
export function buildTestSheet({ color = '#161616', penWidth = 0.3 } = {}) {
  const page = createPage({ paper: 'A4', orientation: 'portrait', margin: 10 });
  const { x: X, y: Y, width: W } = page.drawable;
  const test = [];
  const small = 2.2;
  const heading = 3;

  label(test, 'Pen and paper test', X, Y, 5);
  label(test, 'pen ____________   paper ____________   date ________', X, Y + 8, 2.8);

  // Line spacing.
  let y = Y + 17;
  label(test, 'Line spacing (mm): the finest whose lines stay apart', X, y, heading);
  y += 6;
  const cell = 15;
  const gap = (W - LINE_SPACINGS.length * cell) / (LINE_SPACINGS.length - 1);
  LINE_SPACINGS.forEach((s, i) => {
    const x = X + i * (cell + gap);
    ruled(test, x, y, cell, cell, s);
    label(test, fmt(s), x, y + cell + 1.5, small, 'middle', cell);
  });

  // Dots: rows are dot length, columns spacing.
  y += cell + 9;
  label(test, 'Dots (mm): rows are dot length, columns spacing', X, y, heading);
  y += 6;
  const dCell = 10;
  const dLeft = X + 12;
  const dGap = (W - 12 - DOT_SPACINGS.length * dCell) / (DOT_SPACINGS.length - 1);
  DOT_SPACINGS.forEach((s, i) => label(test, fmt(s), dLeft + i * (dCell + dGap), y, small, 'middle', dCell));
  y += 4;
  DOT_LENGTHS.forEach((len, r) => {
    const yy = y + r * (dCell + 3);
    label(test, fmt(len), X, yy + dCell / 2 - small / 2, small);
    DOT_SPACINGS.forEach((s, i) => dotGrid(test, dLeft + i * (dCell + dGap), yy, dCell, dCell, s, len));
  });

  // Short strokes.
  y += DOT_LENGTHS.length * (dCell + 3) + 4;
  label(test, 'Short strokes (mm): the shortest that is a line, not a blot', X, y, heading);
  y += 6;
  const sCell = 12;
  const sGap = (W - STROKE_LENGTHS.length * sCell) / (STROKE_LENGTHS.length - 1);
  STROKE_LENGTHS.forEach((len, i) => {
    const x = X + i * (sCell + sGap);
    for (let k = 0; k < 6; ++k) {
      const yy = y + k * 1.6;
      test.push([x + (sCell - len) / 2, yy, x + (sCell + len) / 2, yy]);
    }
    label(test, fmt(len), x, y + 6 * 1.6 + 1, small, 'middle', sCell);
  });

  // Passes and circles, side by side.
  y += 6 * 1.6 + 8;
  label(test, `Passes: heavier lines (${fmt(PASS_OFFSET)} mm apart)`, X, y, heading);
  label(test, 'Circles (mm): the smallest loop', X + W / 2 + 4, y, heading);
  y += 6;
  PASS_COUNTS.forEach((n, i) => {
    const yy = y + i * 4;
    const x0 = X + 8;
    const x1 = X + W / 2 - 6;
    // Side by side, as the app draws extra passes: one serpentine stroke.
    test.push(...multipassPolylines([[x0, yy, x1, yy]], n, { offset: PASS_OFFSET }));
    label(test, String(n), X, yy - small / 2, small);
  });
  const cx0 = X + W / 2 + 4;
  const cStep = (W / 2 - 4) / CIRCLE_DIAMETERS.length;
  CIRCLE_DIAMETERS.forEach((d, i) => {
    const cx = cx0 + cStep * (i + 0.5);
    circle(test, cx, y + 4, d);
    label(test, fmt(d), cx - cStep / 2, y + 9, small, 'middle', cStep);
  });

  // Timing.
  y += PASS_COUNTS.length * 4 + 8;
  label(test, 'Timing: time each block from first touch to last lift, in seconds', X, y, heading);
  y += 6;
  const blocks = timingBlocks(X, y + 5, W);
  label(test, 'T1 ______ s', X, y, small);
  label(test, 'T2 ______ s', X + 64, y, small);
  label(test, 'T3 ______ s', X, y + 34, small);

  // Notes.
  const notes = [
    'Plot with the pen and paper you mean to use, at your usual speed and pressure.',
    'Each timing block is its own layer: plot them one at a time, or watch for the pause between.',
    'Enter the three times and the finest clean values in the app, then save them as a pen profile.',
  ];
  let ny = blocks.bottom + 8;
  notes.forEach((n) => {
    label(test, n, X, ny, small);
    ny += small * 1.8;
  });

  const pen = { penColor: color, penWidth };
  const layers = [
    { id: 'test', label: 'test patterns', ...pen, polylines: test },
    { id: 'timing-1', label: 'T1 drawing', ...pen, polylines: blocks.t1 },
    { id: 'timing-2', label: 'T2 travel', ...pen, polylines: blocks.t2 },
    { id: 'timing-3', label: 'T3 lifts', ...pen, polylines: blocks.t3, dots: true },
  ];
  return {
    page,
    layers,
    blocks: [blockCost(blocks.t1), blockCost(blocks.t2), blockCost(blocks.t3)],
    bottom: ny,
  };
}

/**
 * Solve the machine's three timings from three measured block times.
 *
 *   seconds_i = penDown_i / drawSpeed + penUp_i / travelSpeed + cycles_i * liftTime
 *
 * is linear in (1/drawSpeed, 1/travelSpeed, liftTime), so three blocks give it
 * exactly, by Cramer's rule. A negative or infinite answer means the times do
 * not fit this model — most often a block timed with its approach travel
 * included — and is reported rather than used.
 *
 * @param {Array<{penDownMm, penUpMm, cycles}>} blocks
 * @param {number[]} seconds
 * @returns {{drawSpeed, travelSpeed, penLiftTime} | {error}}
 */
export function fitMachine(blocks, seconds) {
  if (!Array.isArray(seconds) || seconds.length !== 3 || seconds.some((s) => !(s > 0))) {
    return { error: 'Enter all three times, in seconds.' };
  }
  const A = blocks.map((b) => [b.penDownMm, b.penUpMm, b.cycles]);
  const det = (m) =>
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const d = det(A);
  if (Math.abs(d) < 1e-9) return { error: 'The blocks cannot separate the three timings.' };
  const solve = (col) => det(A.map((row, i) => row.map((v, j) => (j === col ? seconds[i] : v)))) / d;
  const invDraw = solve(0);
  const invTravel = solve(1);
  const lift = solve(2);
  if (!(invDraw > 0) || !(invTravel > 0) || !(lift >= 0)) {
    return {
      error:
        'Those times do not fit: check each was timed from the block\'s first touch to its last lift, without the move into it.',
    };
  }
  return { drawSpeed: 1 / invDraw, travelSpeed: 1 / invTravel, penLiftTime: lift };
}
