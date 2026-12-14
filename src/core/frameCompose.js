/**
 * Frame mode's lines: the planar layers of a request, drawn on a plan field and
 * kept in FIELD coordinates (x in [0, width - 1], y in [0, height - 1], in
 * samples), so the Frame view can lift them onto the mesh itself.
 *
 * It is `buildTerrainLayers` with a mapper that does not move anything, so the
 * layers, masks, smoothing and cache behave exactly as in the map view. The name
 * is `composeFrame`, not `composeDraft`: `request.draft` already means a
 * low-detail true render.
 *
 * Ridge lines are not planar: their lines depend on the camera. Frame mode draws
 * them as evenly spaced stripes in the shader, so a ridge-line layer comes back
 * as `stripes: { spacingMm }` and no lines.
 */
import { buildTerrainLayers } from './composite';
import { getAlgorithm } from './algorithms/index';

/**
 * The page height a ridge-line layer's row count is spread over when the caller
 * does not say (an A4 landscape sheet less 10 mm margins). Only used when the
 * layer has a row count and no explicit spacing.
 */
export const DEFAULT_DRAWABLE_HEIGHT_MM = 190;

/** Paper spacing of a ridge-line layer's stripes, in millimetres. */
export function stripeSpacingMm(layer, sheetOptions = {}, drawableHeightMm = DEFAULT_DRAWABLE_HEIGHT_MM) {
  const options = layer.options || {};
  // An explicit spacing is what the user asked for in mm: use it as is.
  const spacing = Number(options.ridgeSpacing);
  if (spacing > 0) return spacing;
  // Otherwise the row count is a count of lines over the drawable height, which
  // is how the request builder derives it (`ridgeRowCount`): n rows, n - 1 gaps.
  const rows = Number(options.rowCount ?? sheetOptions.rowCount);
  if (rows >= 2) return drawableHeightMm / (rows - 1);
  return drawableHeightMm / (getAlgorithm('ridgeline').defaults.rowCount - 1);
}

/**
 * @param {{layers: Array, sheetOptions?: object}} request
 * @param {object} field - the plan field
 * @param {object} range - `computeRange` of the field (the lines read the field itself)
 * @param {object} [options]
 * @param {object} [options.cache] - the render cache
 * @param {number} [options.mmPerSample=1] - paper millimetres per field sample.
 *   Sizes in the layers' options are millimetres of paper and are converted to
 *   samples with this; at 1 a millimetre is a sample. The lines come back in
 *   samples whatever it is.
 * @param {number} [options.drawableHeightMm] - for the ridge-line stripe spacing
 * @returns {Array<{id, layerId, penRef, polylines}|{id, layerId, penRef, stripes: {spacingMm}}>}
 */
export function composeFrame(request, field, range, { cache, mmPerSample = 1, drawableHeightMm } = {}) {
  const sheetOptions = request.sheetOptions || {};
  const enabled = (request.layers || []).filter((layer) => layer.enabled !== false);
  const planar = enabled.filter((layer) => getAlgorithm(layer.technique).planar);

  const scale = mmPerSample;
  const mapper = {
    scale,
    offsetX: 0,
    offsetY: 0,
    toMm: (x, y) => [x * scale, y * scale],
    polylineToMm: (points) => points.map((value) => value * scale),
  };

  const drawn = planar.length
    ? buildTerrainLayers({ field, mapper, layers: planar, sheetOptions, drape: false, cache })
    : [];

  const out = [];
  for (const layer of enabled) {
    if (!getAlgorithm(layer.technique).planar) {
      const slot = getAlgorithm(layer.technique).pens[0].slot;
      out.push({
        id: `${layer.technique}@${layer.id}`,
        layerId: layer.id,
        penRef: `layer:${layer.id}/${slot}`,
        stripes: { spacingMm: stripeSpacingMm(layer, sheetOptions, drawableHeightMm) },
      });
      continue;
    }
    // Every output of this layer, whichever of its pen slots it is drawn in.
    const prefix = `layer:${layer.id}/`;
    for (const item of drawn) {
      if (!String(item.penRef).startsWith(prefix)) continue;
      out.push({
        id: item.id,
        layerId: layer.id,
        penRef: item.penRef,
        polylines: scale === 1 ? item.polylines : item.polylines.map((line) => line.map((v) => v / scale)),
        ...(item.dots ? { dots: true } : {}),
      });
    }
  }
  return out;
}
