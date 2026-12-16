/**
 * Writes a LayerSet to plot-ready SVG.
 *
 * Three properties matter for plotting, and each is asserted by a test:
 *
 *  - The root is declared in millimetres with a numerically identical viewBox, so
 *    one user unit is one millimetre and the sheet comes out the size it says.
 *  - Every layer is an Inkscape layer group, and also carries a plain `id` and
 *    `stroke`, so toolchains that ignore the Inkscape namespace still see pens.
 *  - Nothing is ever filled, and no dash array is emitted. Dashes are unreliable
 *    across plotter toolchains, so a dotted line is drawn as real short subpaths.
 *
 * A layer group may also carry hints for the plotter, which does the optimising:
 * `data-dots` (short on purpose: never merge, retrace, widen or drop as short),
 * `data-no-merge` (its gaps are drawing: do not join stroke ends) and
 * `data-min-gap` (the smallest deliberate gap, mm, to keep a merge under).
 */

const INKSCAPE_NS = 'http://www.inkscape.org/namespaces/inkscape';
const SODIPODI_NS = 'http://sodipodi.sourceforge.net/DTD/sodipodi-0.0.dtd';

function escapeAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Millimetres, rounded to a micron. Below any plotter's resolution, and short. */
function round(value) {
  return Math.round(value * 1000) / 1000;
}

/** Number formatting that drops a trailing ".0" without going exponential. */
function num(value) {
  const r = round(value);
  return Object.is(r, -0) ? '0' : String(r);
}

function polylineToPathData(points) {
  const parts = [];
  for (let i = 0; i < points.length; i += 2) {
    parts.push(`${i === 0 ? 'M' : 'L'}${num(points[i])} ${num(points[i + 1])}`);
  }
  return parts.join(' ');
}

function writeLayer(layer) {
  const stroke = escapeAttr(layer.penColor || '#000000');
  const strokeWidth = num(layer.penWidth ?? 0.3);

  const paths = [];
  for (const points of layer.polylines || []) {
    // A single point is not a stroke; it would be a pen-down with nowhere to go.
    if (!points || points.length < 4) continue;
    // Stroke and width are repeated on every path rather than left to inherit
    // from the group. Inheritance is correct SVG, but plenty of simple viewers
    // (phone galleries, image previews, some plotter front-ends) do not apply it
    // and draw nothing at all. The group keeps them too, for Inkscape.
    paths.push(
      `    <path fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" ` +
        `stroke-linecap="round" stroke-linejoin="round" d="${polylineToPathData(points)}"/>`
    );
  }
  if (paths.length === 0) return '';

  const label = escapeAttr(layer.label ?? layer.id);
  const attrs = [
    `id="${escapeAttr(layer.id)}"`,
    `inkscape:groupmode="layer"`,
    `inkscape:label="${label}"`,
    `fill="none"`,
    `stroke="${stroke}"`,
    `stroke-width="${strokeWidth}"`,
    `stroke-linecap="round"`,
    `stroke-linejoin="round"`,
  ];
  // Hints for the plotting side, which optimises and passes the lines (see the
  // map/plotter split spec). The map says what must survive; the plotter decides
  // how. Absent means nothing is promised either way.
  if (layer.dots) attrs.push('data-dots="true"');
  if (layer.noMerge) attrs.push('data-no-merge="true"');
  if (Number(layer.minGap) > 0) attrs.push(`data-min-gap="${num(Number(layer.minGap))}"`);

  return `  <g ${attrs.join(' ')}>\n${paths.join('\n')}\n  </g>`;
}

/**
 * @param {object} options
 * @param {object} options.page - from createPage(); supplies the physical size.
 * @param {Array} options.layers - [{id, label, penColor, penWidth, polylines}]
 *   with polylines already in millimetres.
 * @param {string} [options.background] - paint a background rect in this colour.
 *   Off by default: a plotter does not draw it, and it only gets in the way.
 * @param {string} [options.title]
 */
const RDF_NS = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const DC_NS = 'http://purl.org/dc/elements/1.1/';

/** A comment cannot contain `--`, and must not end with a dash. */
function escapeComment(text) {
  return String(text).replace(/--+/g, '-').replace(/-$/, '');
}

export function writeSvg({ page, layers = [], background = null, title = null, attribution = null, description = null }) {
  const width = num(page.widthMm);
  const height = num(page.heightMm);

  const parts = [];
  parts.push('<?xml version="1.0" encoding="utf-8"?>');
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
      `xmlns:inkscape="${INKSCAPE_NS}" xmlns:sodipodi="${SODIPODI_NS}" ` +
      `version="1.1" width="${width}mm" height="${height}mm" ` +
      `viewBox="0 0 ${width} ${height}">`
  );
  if (title) parts.push(`  <title>${escapeAttr(title)}</title>`);
  // The pen plan travels with the file: which pen goes in at each step. Plain
  // text in <desc>, which every toolchain ignores for plotting.
  if (description) parts.push(`  <desc>${escapeAttr(description)}</desc>`);
  // Some data carries an attribution requirement, and a plotted sheet outlives
  // the page that made it. Both a comment and dc:rights, so it survives
  // whichever of the two a downstream tool preserves.
  if (attribution) {
    parts.push(`  <!-- ${escapeComment(attribution)} -->`);
    parts.push(
      `  <metadata><rdf:RDF xmlns:rdf="${RDF_NS}" xmlns:dc="${DC_NS}">` +
        `<rdf:Description><dc:rights>${escapeAttr(attribution)}</dc:rights>` +
        `</rdf:Description></rdf:RDF></metadata>`
    );
  }
  if (background) {
    parts.push(
      `  <rect id="background" fill="${escapeAttr(background)}" ` +
        `x="0" y="0" width="${width}" height="${height}"/>`
    );
  }

  for (const layer of layers) {
    const rendered = writeLayer(layer);
    if (rendered) parts.push(rendered);
  }

  parts.push('</svg>');
  return parts.join('\n');
}
