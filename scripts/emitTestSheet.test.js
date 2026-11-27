/**
 * Writes the pen and paper test sheet, for looking at.
 *
 *   SAMPLE_DIR=/tmp ./node_modules/.bin/vitest run scripts/emitTestSheet.test.js
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildTestSheet } from '../src/core/calibration';
import { writeSvg } from '../src/core/svgWriter';
import { FONT_ACKNOWLEDGEMENT } from '../src/core/text';

it.skipIf(!process.env.SAMPLE_DIR)('writes the test sheet', () => {
  const sheet = buildTestSheet({ penWidth: 0.3 });
  const svg = writeSvg({ page: sheet.page, layers: sheet.layers, title: 'pen and paper test', background: '#ffffff', attribution: FONT_ACKNOWLEDGEMENT });
  writeFileSync(join(process.env.SAMPLE_DIR, 'test-sheet.svg'), svg);
  console.log(JSON.stringify(sheet.blocks), 'notes end at', sheet.bottom.toFixed(1), 'mm');
});
