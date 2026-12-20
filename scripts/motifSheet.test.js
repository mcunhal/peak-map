/**
 * Probe: a contact sheet of the generated sea motifs, drawn at the pen's real width.
 *
 *   PROBE=1 SAMPLE_DIR=/tmp ./node_modules/.bin/vitest run scripts/motifSheet.test.js
 *
 * One SVG per pen (0.3, 0.5, 0.8, 1.0 mm, or MOTIF_PENS), each with boats for
 * seeds 1-12 and, once they exist, monsters and a periscope, at 8, 15 and 25 mm.
 * The strokes are drawn at the pen's width, so a blot shows as one. A dashed
 * line is each motif's waterline. No network.
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { shipStrokes } from '../src/core/sea/ships';
import * as motifs from '../src/core/sea/motifs';

const enabled = !!process.env.PROBE;
const OUT = process.env.SAMPLE_DIR || '.';
const PENS = (process.env.MOTIF_PENS || '0.3,0.5,0.8,1').split(',').map(Number);
const SIZES = [8, 15, 25];
const [FIRST, LAST] = (process.env.BOAT_SEEDS || '1-12').split('-').map(Number);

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
  for (const size of SIZES) {
    const row = [];
    for (let seed = 1; seed <= 6; ++seed) {
      const strokes = motifs.motifStrokes('monster', size, { seed, pen });
      if (strokes.length) row.push({ label: `monster ${seed}`, size, strokes });
    }
    const scope = motifs.motifStrokes('periscope', Math.max(3, size / 3), { seed: 1, pen });
    if (scope.length) row.push({ label: 'periscope', size: Math.max(3, size / 3), strokes: scope });
    if (row.length) out.push(row);
  }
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
        width = Math.max(width, 10 + cell * (i + 1) + 10);
      });
      y = top + size * 0.45 + 6;
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${y}mm" viewBox="0 0 ${width} ${y}"><rect width="100%" height="100%" fill="#fff"/><text x="10" y="6" font-size="3">pen ${pen} mm</text>${parts.join('')}</svg>`;
    writeFileSync(`${OUT}/motifs-pen${pen}${process.env.BOAT_SEEDS ? `-${FIRST}-${LAST}` : ''}.svg`, svg);
  }
});
