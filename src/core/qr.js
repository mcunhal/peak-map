/**
 * A QR code drawn by the pen: the link to the map, in a corner of the sheet.
 *
 * The main thread encodes the link (`shareLink/qrCode.js`) and sends the module
 * matrix; this turns it into strokes. Unlike the compass it is never laid on
 * the ground: a code seen in perspective does not scan, so it is always square
 * on the page. Pure, like the rest of `core/`.
 */
import { subtractPolygon } from './clip';
import { withoutShapesUnder } from './compass';
import { placeText } from './text';

/** Light modules round the code that a reader needs to find it (ISO 18004). */
export const QUIET_MODULES = 4;

/** Words under the code, when the caption is on. */
export const QR_CAPTION = 'scan to open';

/** Cap height of the caption, as a fraction of the code's side. */
const CAPTION_SIZE = 1 / 16;

/** Whether module (row, col) of `matrix` ({size, bits}: '1' dark, row by row) is dark. */
export function isDark(matrix, row, col) {
  return matrix.bits.charCodeAt(row * matrix.size + col) === 49;
}

/**
 * The code's square and its caption, on the page.
 *
 * `size` is the side of the whole code with its quiet zone, which is the paper
 * it takes; the quiet zone sits flush with the drawable corner, since it is
 * blank paper already.
 *
 * @returns {{x, y, side, module, caption: ({x, y, size}|null), box: {x, y, width, height}}}
 */
export function placeQr(page, { size = 30, corner = 'bottom-left', modules, caption = false }) {
  const { drawable } = page;
  const side = Math.min(size, drawable.width, drawable.height);
  const module = side / (modules + 2 * QUIET_MODULES);
  const captionSize = caption ? side * CAPTION_SIZE : 0;
  // Capitals, descenders and a little paper above them.
  const captionHeight = caption ? captionSize * 1.6 : 0;
  const height = side + captionHeight;

  const left = drawable.x;
  const right = drawable.x + drawable.width - side;
  const top = drawable.y;
  const bottom = drawable.y + drawable.height - height;
  const positions = {
    'bottom-left': [left, bottom],
    'bottom-right': [right, bottom],
    'top-left': [left, top],
    'top-right': [right, top],
  };
  const position = positions[corner];
  if (!position) throw new Error(`Unknown QR corner "${corner}"`);
  const [x, y] = position;

  return {
    x,
    y,
    side,
    module,
    // Centred under the code, its capitals starting just below the last row of
    // the quiet zone (which is paper already, so the words can sit in it).
    caption: caption ? { x: x + side / 2, y: y + side - module * (QUIET_MODULES - 1), size: captionSize } : null,
    box: { x, y, width: side, height },
  };
}

/**
 * The dark modules as strokes, one polyline per run of dark modules in a row.
 *
 * A module wider than the pen is filled by `ceil(module / penWidth)` passes
 * across the run, joined end to end in a zigzag so the run is one stroke with
 * no lifts. The ink stays inside the module edges: every pass is inset by half
 * the pen, so neighbouring light modules keep their paper.
 *
 * @param {{size: number, bits: string}} matrix
 * @param {{x: number, y: number, module: number, penWidth: number}} at - top left of the first module
 * @returns {number[][]}
 */
export function qrStrokes(matrix, { x, y, module, penWidth }) {
  const width = Math.max(0.05, Number(penWidth) || 0.4);
  const passes = Math.max(1, Math.ceil(module / width - 1e-9));
  const inset = Math.min(width / 2, module / 2);
  // Pass centres from one edge of the row to the other, inset by half a pen.
  const span = module - 2 * inset;
  const offsets = Array.from({ length: passes }, (_, i) => (passes === 1 ? module / 2 : inset + (span * i) / (passes - 1)));

  const lines = [];
  for (let row = 0; row < matrix.size; ++row) {
    let col = 0;
    while (col < matrix.size) {
      if (!isDark(matrix, row, col)) { ++col; continue; }
      const start = col;
      while (col < matrix.size && isDark(matrix, row, col)) ++col;
      const x0 = x + start * module + inset;
      const x1 = x + col * module - inset;
      const line = [];
      offsets.forEach((offset, i) => {
        const yy = y + row * module + offset;
        if (i % 2 === 0) line.push(x0, yy, x1, yy);
        else line.push(x1, yy, x0, yy);
      });
      // A run one module long with a pen as wide as the module is a dot.
      if (line.length === 4 && line[0] === line[2]) line[2] += 1e-3;
      lines.push(line);
    }
  }
  return lines;
}

/** The paper to keep clear: the code (quiet zone included) and its caption, `gap` mm further out. */
export function qrCutout(box, gap = 0) {
  const g = Math.max(0, Number(gap) || 0);
  const x0 = box.x - g;
  const y0 = box.y - g;
  const x1 = box.x + box.width + g;
  const y1 = box.y + box.height + g;
  return [x0, y0, x1, y0, x1, y1, x0, y1];
}

/**
 * Put the QR code on a finished set of layers: clear the paper under it, then
 * add it as a layer of its own, as the compass is.
 *
 * The layer is marked `dots` (a module is short on purpose: never merged,
 * retraced, widened or dropped as short) and `noMerge`: a minimum stroke length
 * of 1 mm would otherwise delete every single module and break the code.
 *
 * @param {Array} layers
 * @param {object} page
 * @param {object} [qr] - {show, matrix: {size, bits}, corner, size, color, width, caption, gap}
 */
export function addQrToLayers(layers, page, qr) {
  if (!qr || !qr.show || !qr.matrix || !(qr.matrix.size > 0)) return layers;
  const width = Number(qr.width) || 0.4;
  const placed = placeQr(page, { size: Number(qr.size) || 30, corner: qr.corner, modules: qr.matrix.size, caption: Boolean(qr.caption) });
  const polylines = qrStrokes(qr.matrix, {
    x: placed.x + QUIET_MODULES * placed.module,
    y: placed.y + QUIET_MODULES * placed.module,
    module: placed.module,
    penWidth: width,
  });
  if (placed.caption) {
    const { polylines: words } = placeText(
      { text: QR_CAPTION, font: 'sans', size: placed.caption.size, anchor: 'top', at: null, dx: 0, dy: 0, rotation: 0, perspective: 90 },
      { x: placed.caption.x, y: placed.caption.y, width: 0, height: 0 },
      { pad: 0 }
    );
    polylines.push(...words);
  }
  const cutout = qrCutout(placed.box, qr.gap);
  return layers
    .map((layer) => {
      const kept = withoutShapesUnder(layer, cutout);
      return { ...kept, polylines: subtractPolygon(kept.polylines, cutout) };
    })
    .concat([{
      id: 'qr',
      label: 'QR code',
      penColor: qr.color || '#161616',
      penWidth: width,
      dots: true,
      noMerge: true,
      polylines,
    }]);
}
