/**
 * Lettering as pen strokes.
 *
 * A plotter cannot set type: an SVG <text> is a font reference the machine has
 * no way to follow, and an outline font would be drawn as the outline of each
 * letter, twice over and hollow. Hershey fonts are single strokes, so each
 * letter is drawn once, as a pen draws it.
 *
 * Sizes are millimetres on the paper. `size` is the height of a capital letter,
 * which is how lettering on a map is specified; lowercase descenders hang below
 * it. Everything here is pure, like the rest of `core/`.
 */
import { FONTS, FONT_ACKNOWLEDGEMENT } from './fonts/hershey';
import { subtractPolygon } from './clip';
import { viewSquash } from './compass';

export { FONT_ACKNOWLEDGEMENT };

export const FONT_IDS = Object.keys(FONTS);
export const TEXT_ANCHORS = [
  'top-left', 'top', 'top-right',
  'left', 'centre', 'right',
  'bottom-left', 'bottom', 'bottom-right',
];

/** Descender depth below the baseline, as a fraction of the cap height. */
const DESCENT = 0.35;

/**
 * Lay out text in its own frame: x right from the left of the block, y down
 * from the top of the first line's capitals, in millimetres.
 *
 * @param {string} text - may hold several lines
 * @param {object} [options]
 * @param {string} [options.font]        - 'sans' | 'serif' | 'script'
 * @param {number} [options.size]        - cap height, mm
 * @param {number} [options.lineSpacing] - baseline to baseline, in cap heights
 * @param {number} [options.tracking]    - extra space between letters, in cap heights
 * @param {'start'|'middle'|'end'} [options.align]
 * @returns {{polylines: number[][], lines: {x, y, width, height}[], width, height}}
 */
export function layoutText(text, { font = 'sans', size = 4, lineSpacing = 1.7, tracking = 0, align = 'start' } = {}) {
  const f = FONTS[font] || FONTS.sans;
  const scale = size / f.capHeight;
  const glyphs = f.glyphs;
  const fallback = glyphs['?'];
  const rows = String(text ?? '').replace(/\r/g, '').split('\n');

  // Each row set from x = 0, then measured by its ink rather than by advance
  // widths: a glyph's advance carries side bearings, so aligning on advances
  // leaves a centred or right-aligned line visibly off by a bearing.
  const measured = rows.map((row, r) => {
    const top = r * size * lineSpacing;
    const strokes = [];
    let x = 0;
    for (const ch of Array.from(row)) {
      const g = glyphs[ch] || (ch === '\t' ? glyphs[' '] : fallback);
      for (const stroke of g.s) {
        const out = new Array(stroke.length);
        for (let i = 0; i < stroke.length; i += 2) {
          out[i] = x + stroke[i] * scale;
          // Font units are y up from the baseline; the page is y down.
          out[i + 1] = top + (f.capHeight - stroke[i + 1]) * scale;
        }
        strokes.push(out);
      }
      x += g.a * scale + tracking * size;
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of strokes) {
      for (let i = 0; i < s.length; i += 2) {
        if (s[i] < lo) lo = s[i];
        if (s[i] > hi) hi = s[i];
      }
    }
    if (!(hi >= lo)) {
      lo = 0;
      hi = 0;
    }
    return { strokes, top, lo, width: hi - lo };
  });
  const width = Math.max(0, ...measured.map((m) => m.width));

  const polylines = [];
  const lines = [];
  for (const { strokes, top, lo, width: rowWidth } of measured) {
    const left = align === 'middle' ? (width - rowWidth) / 2 : align === 'end' ? width - rowWidth : 0;
    const shift = left - lo;
    for (const s of strokes) {
      for (let i = 0; i < s.length; i += 2) s[i] += shift;
      polylines.push(s);
    }
    if (strokes.length) lines.push({ x: left, y: top, width: rowWidth, height: size * (1 + DESCENT) });
  }

  const height = rows.length ? (rows.length - 1) * size * lineSpacing + size * (1 + DESCENT) : 0;
  return { polylines, lines, width, height };
}

/** Where on a box an anchor name puts the point, as fractions across and down. */
function anchorFractions(anchor) {
  const a = String(anchor || 'top-left');
  const fx = a.includes('left') ? 0 : a.includes('right') ? 1 : 0.5;
  const fy = a.startsWith('top') ? 0 : a.startsWith('bottom') ? 1 : 0.5;
  return [fx, fy];
}

/**
 * Place one text item on the page.
 *
 * The anchor names a point of the drawable area, and the same point of the text
 * block is put on it, so "bottom-right" sits the block in the bottom-right
 * corner, inside the margins. `dx`/`dy` then nudge it, in millimetres, right and
 * down; `rotation` turns it about the anchor, in degrees clockwise.
 *
 * With `item.at` ({x, y}, millimetres from the drawable area's top-left) the
 * point of the block the anchor names is put on that spot instead of on the
 * anchor's point of the drawable area.
 *
 * The block is turned first and then flattened vertically, about the anchor, by
 * the tilt of the view, so a label that runs down the page is shortened like
 * one lying on the ground. `item.perspective` (degrees below level, 90 flat)
 * overrides `lookDown`; empty means follow it. No `lookDown`, no flattening.
 *
 * @param {object} [options]
 * @param {number} [options.pad]      - clear paper around each line, mm
 * @param {number} [options.lookDown] - the view's look-down angle, degrees
 * @returns {{polylines, cutouts}} page millimetres; one cut-out ring per line
 */
export function placeText(item, drawable, { pad = 1, lookDown } = {}) {
  const align = item.align || (String(item.anchor).includes('right') ? 'end' : String(item.anchor).includes('left') ? 'start' : 'middle');
  const block = layoutText(item.text, { font: item.font, size: Number(item.size) || 4, lineSpacing: item.lineSpacing, tracking: item.tracking, align });
  const [fx, fy] = anchorFractions(item.anchor);
  const at = item.at && Number.isFinite(item.at.x) && Number.isFinite(item.at.y) ? item.at : null;
  const ax = (at ? drawable.x + at.x : drawable.x + fx * drawable.width) + (Number(item.dx) || 0);
  const ay = (at ? drawable.y + at.y : drawable.y + fy * drawable.height) + (Number(item.dy) || 0);
  const ox = fx * block.width;
  const oy = fy * block.height;
  const theta = ((Number(item.rotation) || 0) * Math.PI) / 180;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const own = item.perspective === '' || item.perspective == null ? NaN : Number(item.perspective);
  const squash = viewSquash(Number.isFinite(own) ? own : lookDown);
  const to = (x, y) => {
    const lx = x - ox;
    const ly = y - oy;
    return [ax + lx * c - ly * s, ay + (lx * s + ly * c) * squash];
  };

  const polylines = block.polylines.map((line) => {
    const out = new Array(line.length);
    for (let i = 0; i < line.length; i += 2) {
      const [x, y] = to(line[i], line[i + 1]);
      out[i] = x;
      out[i + 1] = y;
    }
    return out;
  });

  const cutouts = block.lines.map(({ x, y, width, height }) => {
    const ring = [];
    for (const [px, py] of [[x - pad, y - pad], [x + width + pad, y - pad], [x + width + pad, y + height + pad], [x - pad, y + height + pad]]) {
      ring.push(...to(px, py));
    }
    return ring;
  });

  return { polylines, cutouts };
}

/**
 * A pixel on the drawn sheet as millimetres from the drawable area's top-left,
 * the position a click on the sheet gives a text item. `target` is where the
 * drawable area is drawn ({x, y, width, height}, in the same pixels as the
 * point), so this holds in the map view and the camera view alike. A click in
 * the margin is kept inside the drawable area; the result is to 0.1 mm.
 */
export function pointOnSheet(px, py, target, drawable) {
  const mm = (value, origin, span, size) => {
    const along = Math.min(size, Math.max(0, ((value - origin) / span) * size));
    return Math.round(along * 10) / 10;
  };
  return {
    x: mm(px, target.x, target.width, drawable.width),
    y: mm(py, target.y, target.height, drawable.height),
  };
}

/**
 * Every text item as plot layers, plus the paper to clear beneath them.
 *
 * Items sharing a pen colour and width are one layer, because a layer is a pen
 * change on a plotter. Empty items are skipped.
 *
 * @param {Array} items - {text, font, size, anchor, at, dx, dy, rotation, perspective, color, width, clear}
 * @param {object} drawable
 * @param {object} [options]
 * @param {number} [options.lookDown] - the view's look-down angle, degrees
 */
export function textLayers(items, drawable, { lookDown } = {}) {
  const byPen = new Map();
  const cutouts = [];
  (items || []).forEach((item) => {
    if (!item || !String(item.text || '').trim()) return;
    // Clear paper around the letters in proportion to their size: a third of
    // the cap height each side closes the gap between lines (0.7 of it at the
    // default spacing), so a block of lines clears as one, with no stray stroke
    // threading between them.
    const size = Number(item.size) || 4;
    const pad = Number.isFinite(item.pad) ? item.pad : Math.max(1, 0.36 * size);
    const { polylines, cutouts: rings } = placeText(item, drawable, { pad, lookDown });
    if (item.clear !== false) cutouts.push(...rings);
    const color = item.color || '#161616';
    const width = Number(item.width) || 0.3;
    const key = `${color}|${width}`;
    if (!byPen.has(key)) {
      byPen.set(key, { id: `text-${byPen.size + 1}`, label: 'text', penColor: color, penWidth: width, polylines: [] });
    }
    byPen.get(key).polylines.push(...polylines);
  });
  const layers = [...byPen.values()];
  if (layers.length === 1) layers[0].id = 'text';
  return { layers, cutouts };
}

/**
 * Put text on a finished set of layers: clear the paper under it, then add it.
 * Run before the optimizer, like the compass cut-out, so the plot path is
 * sorted once, around the text.
 */
export function addTextToLayers(layers, items, drawable, options = {}) {
  const { layers: text, cutouts } = textLayers(items, drawable, options);
  if (!text.length) return layers;
  let cleared = layers;
  for (const ring of cutouts) {
    cleared = cleared.map((layer) => ({ ...layer, polylines: subtractPolygon(layer.polylines, ring) }));
  }
  return cleared.filter((layer) => layer.polylines.length > 0).concat(text);
}
