/**
 * The render request, built from the settings and a description of the view.
 *
 * Pure: no DOM, no MapLibre. main.js reads the map and hands the result in.
 */
import { sheetAzimuth } from './lighting';
import { createPage } from './core/page';
import { MAX_RIDGE_LINES } from './core/horizon';
import { parseCoordinates } from './core/coordinates';
import { flattenForRequest } from './gpx/trackFiles';
import { draftDetail } from './renderPolicy';

export function pageSettings(state) {
  return {
    paper: state.paper,
    orientation: state.orientation,
    margin: Number(state.margin),
  };
}

/** The optimiser's settings. They act at export, not at render; see `exportToSVG`. */
export function optimizeRequest(state) {
  return {
    dedupTolerance: state.optimizeDedup ? Number(state.dedupTolerance) : 0,
    mergeTolerance: state.optimizeMerge ? Number(state.mergeTolerance) : 0,
    simplifyTolerance: state.optimizeSimplify ? Number(state.simplifyTolerance) : 0,
    sort: state.optimizeSort,
    reloop: state.optimizeReloop,
    allowReverse: true,
    minStrokeLength: Number(state.minStrokeLength) || 0,
    minLoopDiameter: Number(state.minLoopDiameter) || 0,
    passOffset: Number(state.passOffset) || 0,
    shortStrokeAction: state.shortStrokeAction,
    shortJoinDistance:
      state.shortJoinDistance === '' || state.shortJoinDistance === null
        ? null
        : Number(state.shortJoinDistance),
  };
}

/**
 * How many ridge lines to ask for: the count, or as many as fit at the distance
 * set. In the map view the rows are evenly spaced down the sheet, so a distance
 * is the drawable height over it.
 */
function ridgeRowCount(state) {
  const spacing = Number(state.ridgeSpacing);
  if (!(spacing > 0)) return Number(state.lineDensity);
  const { drawable } = createPage(pageSettings(state));
  return Math.max(2, Math.min(MAX_RIDGE_LINES, Math.floor(drawable.height / spacing) + 1));
}

/**
 * The render request, from the settings and a description of the view.
 *
 * Pure: everything that comes from the map arrives in `view`, so a test can build
 * the request without one. `view` is `{ camera, bearing, horizon, corners, overplot }`:
 * the camera settings as sent, the map bearing, whether the camera pipeline draws
 * the sheet, and the region with how much of it is below the sheet.
 */
export function buildRenderRequest(state, view, { draft = false } = {}) {
  const { camera, bearing, horizon, corners, overplot } = view;
  // Files carry the styling; the worker takes a flat list and a pen per entry.
  const { tracks: trackList, pens: trackPens } = flattenForRequest(state.trackFiles);

  const minStroke = Number(state.minStrokeLength) || 0;

  const detail = draft ? draftDetail(Number(state.detail)) : Number(state.detail);

  return {
    // Whether this render is a reduced-detail draft; the worker passes it back.
    draft: draft && detail !== Number(state.detail),
    view: horizon ? 'horizon' : 'map',
    camera: camera,
    regionCorners: corners,
    // How much of that region is below the sheet, and gets cut off at the edge.
    overplot,
    sourceId: state.demSource,
    detail,
    algorithms: state.selectedAlgorithms,
    drape: state.drape,
    algorithmOptions: {
      rowCount: ridgeRowCount(state),
      // In the camera view the distance is measured on the paper down the middle
      // of the sheet; see `depthLinesBySpacing`.
      ridgeSpacing: Number(state.ridgeSpacing) > 0 ? Number(state.ridgeSpacing) : null,
      heightScale: Number(state.heightScale),
      oceanLevel: Number(state.oceanLevel),
      occlude: state.occlude,
      separation: Number(state.separation),
      minStroke: Number(state.hachureMinStroke),
      maxStroke: Number(state.hachureMaxStroke),
      gap: Number(state.hachureGap),
      interval: state.contourInterval ? Number(state.contourInterval) : null,
      count: Number(state.contourCount),
      // Every pipeline wants it from the top of the sheet; see lighting.js.
      azimuth: sheetAzimuth({
        followsView: state.sunFollowsView,
        bearing: Number(state.sunAzimuth),
        lookDown: Number(state.lookDown),
        mapBearing: bearing,
      }),
      classes: Number(state.tanakaClasses),
      angle: Number(state.hatchAngle),
      spacing: Number(state.hatchSpacing),
      toneLevels: Number(state.hatchLevels),
      toneStyle: state.toneStyle,
      hatchDirection: state.hatchDirection,
      dotSpacing: Number(state.dotSpacing),
      dotLength: Number(state.dotLength),
      toneThreshold: Number(state.toneThreshold),
      smoothing: Number(state.terrainSmoothing),
      riverCatchment: Number(state.riverCatchment),
      lakes: !!state.showLakes,
      hachureSpacing: Number(state.hachureSpacing),
      bandInterval: state.bandInterval ? Number(state.bandInterval) : null,
    },
    tracks: trackList,
    trackMode: state.trackMode,
    page: pageSettings(state),
    pens: {
      terrain: { color: state.terrainPenColor, width: Number(state.terrainPenWidth) },
      tracks: trackPens,
      algorithmPens: state.algorithmPens,
    },
    optimize: optimizeRequest(state),
    machine: {
      drawSpeed: Number(state.drawSpeed),
      travelSpeed: Number(state.travelSpeed),
      penLiftTime: Number(state.penLiftTime),
      minStrokeLength: minStroke > 0 ? minStroke : 1,
    },
    background: state.includeBackground ? state.paperColor : null,
    weightMode: state.weightMode,
    weightPasses: Number(state.weightPasses),
    compass: {
      show: state.showCompass,
      radius: Number(state.compassRadius),
      corner: state.compassCorner,
      color: state.compassColor,
      width: Number(state.compassPenWidth),
      // Read from the map rather than from state, so it is whatever the sheet
      // was actually framed at.
      bearing: bearing,
    },
    title: state.mapName || 'peak map',
    // Today, where the user is, for the {date} variable.
    date: new Date().toLocaleDateString('en-CA'),
    text: state.textItems.map((t) => ({ ...t })),
    markers: placedMarkers(state),
  };
}

/** The symbols whose coordinates can be read, with them read. */
export function placedMarkers(state) {
  return state.markers.flatMap((marker) => {
    const at = parseCoordinates(marker.coords);
    return at ? [{ ...marker, ...at }] : [];
  });
}
