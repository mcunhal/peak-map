/**
 * Which settings do what when they change. `renderInputs.test.js` reads
 * `main.js` and fails if a setting the request reads is in none of these lists,
 * so a new setting cannot quietly be left unwatched.
 */

/**
 * Settings that change the geometry, and so need the worker to render again.
 */
export const GEOMETRY_INPUTS = [
  'demSource', 'detail', 'drape',
  'heightScale', 'oceanLevel', 'occlude',
  'sunAzimuth', 'sunFollowsView',
  // Pen defaults: what a layer draws with unless its own options override them.
  'hatchSpacing', 'dotSpacing', 'dotLength', 'terrainSmoothing',
  'lookDown', 'cameraMode', 'flyCamera', 'cameraAuto', 'cameraAltitude', 'cameraMaxDistanceKm', 'cameraCurvature', 'mapName',
  'cameraExaggeration', 'distantDetail', 'showSkyline', 'depthBands',
  'paper', 'orientation', 'margin',
  'weightMode', 'weightPasses',
  'showCompass', 'compassRadius', 'compassCorner',
  // The code holds the link, so anything in the link redraws it as well
  // (App.vue watches the link itself while the code is on).
  'showQr', 'qrCorner', 'qrSize', 'qrColor', 'qrPenWidth', 'qrCaption',
  'angle',
  'trackMode',
  // Short strokes change what is drawn (they join up the dashes a hidden-line
  // view leaves), so they redraw. The rest of the optimiser (dedup, sort,
  // simplify) only acts when the SVG is exported, so it is not here.
  'minStrokeLength', 'minLoopDiameter', 'shortStrokeAction', 'shortJoinDistance', 'optimizeMerge', 'mergeTolerance',
  // Objects edited in place (pen, width and line style live inside them), so
  // they are watched deeply; see DEEP_INPUTS.
  'trackFiles', 'textItems', 'markers',
  // The paper left round lettering and symbols, carried on each of them.
  'letteringGap',
];

/** The members of GEOMETRY_INPUTS that need a deep watch. */
export const DEEP_INPUTS = ['trackFiles', 'textItems', 'markers', 'flyCamera'];

/**
 * Settings that are geometry and style at once, so neither list alone is right.
 *
 * `layers` holds each layer's technique, options, mask and order (geometry: the
 * worker must render again) and its pens and name (style: re-colour the last
 * render). A deep watch cannot tell the two apart, so App.vue watches it deeply
 * and compares `layerGeometryKey(layers)` with the last one seen: unchanged
 * means only pens or names moved, so it restyles; changed means it renders.
 * With lettering or symbols on the sheet a pen's WIDTH is geometry too: the
 * paper cleared round them allows for it (`clearAround`), so the key then
 * carries the widths (`layerGeometryKey(layers, { penWidths: true })`).
 * `stylePens` reads the layers' pens, which is what a restyle applies.
 */
export const MIXED_INPUTS = ['layers'];

/**
 * Settings that only re-colour or re-order what was already rendered.
 *
 * Track styles, marker and text colours stay in GEOMETRY_INPUTS: tracks with the
 * same pen merge into one layer in `buildLayers`, so re-colouring one could
 * split a layer, and a restyle cannot do that.
 */
export const STYLE_INPUTS = [
  'skylinePen', 'terrainPenColor', 'terrainPenWidth',
  'compassColor', 'compassPenWidth',
  'paperColor', 'includeBackground',
];

/** Settings that only change how the preview is painted. */
export const PREVIEW_INPUTS = ['paperOpacity', 'passOffset'];

/**
 * Read by the request builders but not a reason to redraw: either not a setting
 * at all, or one that acts only when the SVG is exported (the optimiser's
 * switches and tolerances), or one that changes the time estimate and nothing
 * drawn (the machine's speeds), which refreshes with the next render or export.
 */
export const NOT_INPUTS = [
  'optimizeDedup', 'dedupTolerance', 'optimizeSimplify', 'simplifyTolerance',
  'optimizeSort', 'optimizeReloop',
  'drawSpeed', 'travelSpeed', 'penLiftTime',
  // Drag state: it picks the detail of a render, it is not a reason to start one.
  'dragging', 'previewDraft',
];
