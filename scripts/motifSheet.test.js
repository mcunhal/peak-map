/**
 * Probe: a contact sheet of the generated sea motifs, drawn at the pen's real width.
 *
 *   PROBE=1 SAMPLE_DIR=/tmp ./node_modules/.bin/vitest run scripts/motifSheet.test.js
 *
 * One SVG per pen (0.3, 0.5, 0.8, 1.0 mm, or MOTIF_PENS), each with boats for
 * seeds 1-12 (BOAT_SEEDS) at 8, 15 and 25 mm; sea monsters for seeds 1-24
 * (MONSTER_SEEDS, "a-b") at 6, 12, 25 and 40 mm, then one row of them at 25 mm
 * per surround, labelled with what each drew to which rung; and a periscope.
 * The strokes are drawn at the pen's width, so a blot shows as one. A dashed
 * line is each motif's waterline. No network.
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { shipStrokes } from '../src/core/sea/ships';
import * as motifs from '../src/core/sea/motifs';
import { monsterStrokes } from '../src/core/sea/monsters';
import { SURROUNDS } from '../src/core/sea/surround';

const enabled = !!process.env.PROBE;
const OUT = process.env.SAMPLE_DIR || '.';
const PENS = (process.env.MOTIF_PENS || '0.3,0.5,0.8,1').split(',').map(Number);
const SIZES = [8, 15, 25];
const [FIRST, LAST] = (process.env.BOAT_SEEDS || '1-12').split('-').map(Number);
const [M_FIRST, M_LAST] = (process.env.MONSTER_SEEDS || '1-24').split('-').map(Number);
const MONSTER_SIZES = [6, 12, 25, 40];

/** A monster's cell: its recipe and surround, and each part with its top rung. */
function monster(seed, size, pen, surround = 'random') {
  const m = monsterStrokes(seed, size, pen, { surround });
  const parts = [...m.rungs].map(([name, rung]) => `${name}${rung}`).join(' ');
  return { label: `${seed} ${m.recipe}${m.surround === 'none' ? '' : ` + ${m.surround}`}`, note: size >= 25 ? parts : '', size, strokes: m.strokes };
}

function rows(pen) {
  const out = [];
  for (const size of SIZES) {
    const row = [];
    for (let seed = FIRST; seed <= LAST; ++seed) {
      const { kind, strokes } = shipStrokes(seed, size, pen);
      row.push({ label: `${seed} ${kind}`, size, strokes });
    }
    out.push(row);
  }
  for (const size of MONSTER_SIZES) {
    const row = [];
    for (let seed = M_FIRST; seed <= M_LAST; ++seed) row.push(monster(seed, size, pen));
    out.push(row);
  }
  for (const surround of SURROUNDS.filter((k) => k !== 'random')) {
    const row = [];
    for (let seed = M_FIRST; seed < M_FIRST + 8; ++seed) row.push(monster(seed, 25, pen, surround));
    out.push(row);
  }
  const row = [];
  for (const size of SIZES) {
    const scope = motifs.motifStrokes('periscope', Math.max(3, size / 3), { seed: 1, pen });
    if (scope.length) row.push({ label: 'periscope', size: Math.max(3, size / 3), strokes: scope });
  }
  if (row.length) out.push(row);
  return out;
}

it.skipIf(!enabled)('motif contact sheets', () => {
  for (const pen of PENS) {
    const parts = [];
    let y = 10;
    let width = 0;
    for (const row of rows(pen)) {
      const size = Math.max(...row.map((m) => m.size));
      const cell = size * 1.5 + 4;
      const top = y + size * 1.3;
      row.forEach((m, i) => {
        const cx = 10 + cell * i + cell / 2;
        parts.push(`<line x1="${cx - m.size * 0.6}" y1="${top}" x2="${cx + m.size * 0.6}" y2="${top}" stroke="#9cf" stroke-width="0.15" stroke-dasharray="0.8 0.8"/>`);
        for (const s of m.strokes) {
          const pts = [];
          for (let k = 0; k < s.length; k += 2) pts.push(`${(cx + s[k]).toFixed(3)},${(top + s[k + 1]).toFixed(3)}`);
          parts.push(`<polyline points="${pts.join(' ')}" fill="none" stroke="#111" stroke-width="${pen}" stroke-linecap="round" stroke-linejoin="round"/>`);
        }
        parts.push(`<text x="${cx}" y="${top + size * 0.45 + 2}" font-size="2" text-anchor="middle" fill="#888">${m.label}</text>`);
        if (m.note) parts.push(`<text x="${cx}" y="${top + size * 0.45 + 4.5}" font-size="1.6" text-anchor="middle" fill="#aaa">${m.note}</text>`);
        width = Math.max(width, 10 + cell * (i + 1) + 10);
      });
      y = top + size * 0.45 + 6;
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${y}mm" viewBox="0 0 ${width} ${y}"><rect width="100%" height="100%" fill="#fff"/><text x="10" y="6" font-size="3">pen ${pen} mm</text>${parts.join('')}</svg>`;
    writeFileSync(`${OUT}/motifs-pen${pen}${process.env.BOAT_SEEDS ? `-${FIRST}-${LAST}` : ''}.svg`, svg);
  }
});
