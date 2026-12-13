/**
 * Which settings do what when they change. `renderInputs.test.js` reads
 * `main.js` and fails if a setting the request reads is in none of these lists,
 * so a new setting cannot quietly be left unwatched.
 */

/**
 * Settings that change the geometry, and so need the worker to render again.
 * `lidarLoaded` is here because new tiles change the ground.
 */
export const GEOMETRY_INPUTS = [
  'demSource', 'detail', 'drape',
  'lidarEnabled', 'lidarLoaded',
  'lineDensity', 'ridgeSpacing', 'heightScale', 'oceanLevel', 'occlude',
  'separation', 'contourInterval', 'contourCount', 'sunAzimuth', 'sunFollowsView', 'tanakaClasses',
  'hatchAngle', 'hatchSpacing', 'hatchLevels',
  'toneStyle', 'hatchDirection', 'dotSpacing', 'dotLength', 'toneThreshold', 'terrainSmoothing',
  'lookDown', 'cameraAuto', 'cameraAltitude', 'cameraMaxDistanceKm', 'cameraCurvature', 'mapName',
  'cameraExaggeration', 'distantDetail', 'showSkyline', 'depthBands',
  'paper', 'orientation', 'margin',
  'hachureMinStroke', 'hachureMaxStroke', 'hachureGap',
  'weightMode', 'weightPasses',
  'riverCatchment', 'showLakes', 'hachureSpacing', 'bandInterval',
  'showCompass', 'compassRadius', 'compassCorner',
  'angle',
  'trackMode',
  // Short strokes change what is drawn (they join up the dashes a hidden-line
  // view leaves), so they redraw. The rest of the optimiser (dedup, sort,
  // simplify) only acts when the SVG is exported, so it is not here.
  'minStrokeLength', 'minLoopDiameter', 'shortStrokeAction', 'shortJoinDistance', 'optimizeMerge', 'mergeTolerance',
  // Objects edited in place (pen, width and line style live inside them), so
  // they are watched deeply; see DEEP_INPUTS.
  'trackFiles', 'selectedAlgorithms', 'textItems', 'markers',
];

/** The members of GEOMETRY_INPUTS that need a deep watch. */
export const DEEP_INPUTS = ['trackFiles', 'selectedAlgorithms', 'textItems', 'markers'];

/**
 * Settings that only re-colour or re-order what was already rendered.
 *
 * Track styles, marker and text colours stay in GEOMETRY_INPUTS: tracks with the
 * same pen merge into one layer in `buildLayers`, so re-colouring one could
 * split a layer, and a restyle cannot do that.
 */
export const STYLE_INPUTS = [
  'algorithmPens', 'terrainPenColor', 'terrainPenWidth',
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
