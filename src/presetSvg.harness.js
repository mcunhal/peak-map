/**
 * Render a worker request to SVG without the worker or any tiles.
 *
 * The elevation is a synthetic hills field over the request's own region, and
 * everything after it is the worker's code: `core/sheet.js` plans and composes
 * the sheet, `core/exportSvg.js` optimises and writes it. So a request that
 * stops applying a setting changes the SVG this returns.
 *
 * The grid is small (the Pi is slow): 300 x ~206 samples in the map view, the
 * sheet's aspect as `planMapView` makes it, and 100 x 150 in the camera view.
 */
import { createHeightField, computeRange } from './core/heightField';
import {
  planMapView, composeMapView, planCameraView, composeCameraView, finishLayers, requestAttribution,
} from './core/sheet';
import { exportSvg } from './core/exportSvg';

export const MAP_DETAIL = 300;
export const CAMERA_DETAIL = 100;
/**
 * The camera view's screen buffers are 4 px per mm by default and cost the same
 * whatever the field (contours-by-level took 15 s on the Pi). Half that is
 * four times cheaper and still draws every setting. The request does not carry
 * it: it is a constant of the pipeline, not a setting.
 */
export const CAMERA_PX_PER_MM = 2;

/** A smooth, varied landscape, as in horizonGeneric.test.js, 600 to 1700 m and more. */
function hills(region, w, h) {
  const data = new Float32Array(w * h);
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      data[r * w + c] = 800 + 600 * Math.sin(c / 19) * Math.cos(r / 27) + 300 * Math.sin((c + r) / 6);
    }
  }
  return createHeightField({ width: w, height: h, data, region });
}

/** The request's SVG, and what the worker would have kept for the export. */
export function renderRequestToSvg(request) {
  const horizon = request.view === 'horizon';
  const sized = { ...request, detail: horizon ? CAMERA_DETAIL : MAP_DETAIL };
  if (horizon) sized.camera = { ...request.camera, pxPerMm: CAMERA_PX_PER_MM };
  const { optimize: optimizeSettings = {}, machine = {}, background = null } = request;

  const plan = horizon ? planCameraView(sized) : planMapView(sized);
  const field = hills(plan.region, plan.fieldWidth, plan.fieldHeight);
  // The sheet's own settings, as the worker reads them for a request with layers.
  const sheetOptions = request.sheetOptions || {};
  const range = computeRange(field, {
    floor: Number.isFinite(sheetOptions.oceanLevel) ? sheetOptions.oceanLevel : undefined,
  });

  const composed = horizon
    ? composeCameraView(sized, plan, field, range)
    : composeMapView(sized, plan, field, range);
  const layers = finishLayers(composed.layers, optimizeSettings);
  const title = request.title || 'peak map';
  const parts = { layers, page: plan.page, title, background, attribution: requestAttribution(request), machine };
  return exportSvg(parts, optimizeSettings).svg;
}

/**
 * The SVG as data: for each pen (`stroke width`) the path `d` strings, sorted.
 * Ids, labels, order of layers and of paths within a pen are left out; the
 * geometry and the pens are not.
 */
export function normaliseSvg(svg) {
  const pens = {};
  for (const tag of svg.match(/<path\b[^>]*>/g) || []) {
    const attr = (name) => {
      const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
      return m ? m[1] : null;
    };
    const key = `${attr('stroke')} ${attr('stroke-width')}`;
    (pens[key] = pens[key] || []).push(attr('d'));
  }
  // Anything else the writer might add later must not slip past unseen.
  const other = (svg.match(/<(polyline|line|polygon|circle|ellipse)\b/g) || []).length;
  if (other) throw new Error('presetSvg.harness: the SVG now has elements it does not normalise');
  const out = {};
  for (const key of Object.keys(pens).sort()) out[key] = pens[key].sort();
  return out;
}
