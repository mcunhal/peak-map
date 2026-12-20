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
import { getAlgorithm } from './core/algorithms/index';
import { optionsForLayer } from './core/layerOptions';
import { maskForRequest } from './core/mask';
import { qrFor } from './shareLink/qrCode';

const CORNERS = ['bottom-left', 'bottom-right', 'top-left', 'top-right'];

/** The QR code's corner: the one asked for, unless the compass is there. */
export function qrCornerOf(state) {
  if (!state.showCompass || state.compassCorner !== state.qrCorner) return state.qrCorner;
  return CORNERS.find((corner) => corner !== state.compassCorner);
}

/**
 * The QR code's part of the request, or null when there is none to draw.
 * `link` is the URL the code opens, built from the same view as the render.
 */
export function qrRequest(state, link) {
  if (!state.showQr || !link) return null;
  const code = qrFor(link);
  return {
    show: !code.tooBig,
    matrix: code.tooBig ? null : { size: code.size, bits: code.bits },
    version: code.version,
    corner: qrCornerOf(state),
    size: Number(state.qrSize),
    color: state.qrColor,
    width: Number(state.qrPenWidth),
    caption: Boolean(state.qrCaption),
    gap: Number(state.letteringGap),
  };
}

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
 *
 * `rowCount` and `ridgeSpacing` are a ridge-line layer's options, in state form
 * (the count is what the panel calls "line count", stored as `rowCount`).
 */
function ridgeRowCount(state, { rowCount, ridgeSpacing }) {
  const spacing = Number(ridgeSpacing);
  if (!(spacing > 0)) return Number(rowCount);
  const { drawable } = createPage(pageSettings(state));
  return Math.max(2, Math.min(MAX_RIDGE_LINES, Math.floor(drawable.height / spacing) + 1));
}

/** One schema option's state value in request form: blank to null, numbers and flags as such. */
function requestValue(option, value) {
  switch (option.kind) {
    case 'blankable':
      return value === '' || value === null || value === undefined ? null : Number(value);
    case 'number':
      return Number(value);
    case 'bool':
      return !!value;
    default:
      return value;
  }
}

/**
 * Settings that belong to the sheet, whatever the layers: the one blur and the
 * one light, how the relief is drawn, and what the pen can physically draw. A
 * layer uses the pen defaults unless its own options override them.
 */
function sheetOptionsFor(state, bearing) {
  return {
    heightScale: Number(state.heightScale),
    oceanLevel: Number(state.oceanLevel),
    occlude: state.occlude,
    smoothing: Number(state.terrainSmoothing),
    // Every pipeline wants it from the top of the sheet; see lighting.js.
    azimuth: sheetAzimuth({
      followsView: state.sunFollowsView,
      bearing: Number(state.sunAzimuth),
      lookDown: Number(state.lookDown),
      mapBearing: bearing,
    }),
    spacing: Number(state.hatchSpacing),
    dotSpacing: Number(state.dotSpacing),
    dotLength: Number(state.dotLength),
  };
}

/**
 * The enabled layers as the worker takes them: `{id, technique, options, pens, mask?}`
 * in plot order, `options` being the sheet's with the layer's own on top, in
 * request form (blank to null, numbers as numbers, ridge lines' row count worked
 * out from the count and the distance).
 */
function layersFor(state, sheetOptions) {
  const enabled = state.layers.filter((layer) => layer.enabled);

  // The camera view hatches between depth lines, and reads those depth rows
  // (`depthRowsFor` in horizon.js) from the options of the layer being drawn.
  // Before layers, one shared bag gave every technique the sheet's ridge-line
  // count, so shading hatched at the ridge lines' density. Keep that: a layer
  // that is not ridge lines takes the count and distance of the first enabled
  // ridge-line layer, or the ridge lines' defaults (60 rows, no distance) if
  // there is none, which is what the old default line count gave.
  const firstRidge = enabled.find((layer) => layer.technique === 'ridgeline');
  const shared = firstRidge
    ? { rowCount: ridgeRowCount(state, firstRidge.options), ridgeSpacing: ridgeSpacingOf(firstRidge.options) }
    : { rowCount: 60, ridgeSpacing: null };

  return enabled.map((layer) => {
    const own = {};
    for (const option of getAlgorithm(layer.technique).options) {
      if (option.key in layer.options) own[option.key] = requestValue(option, layer.options[option.key]);
    }
    if (layer.technique === 'ridgeline') {
      own.rowCount = ridgeRowCount(state, layer.options);
      own.ridgeSpacing = ridgeSpacingOf(layer.options);
    } else {
      Object.assign(own, shared);
    }
    const pens = {};
    for (const [slot, pen] of Object.entries(layer.pens || {})) {
      pens[slot] = { color: pen.color, width: Number(pen.width) };
    }
    // Only a mask that limits something travels, so the request of a layer
    // without one is what it was before masks.
    const mask = maskForRequest(layer.mask);
    return {
      id: layer.id,
      technique: layer.technique,
      options: optionsForLayer(sheetOptions, { options: own }),
      pens,
      ...(mask ? { mask } : {}),
    };
  });
}

/** The ridge lines' distance in request form: mm, or null to use the count. */
function ridgeSpacingOf(options) {
  return Number(options.ridgeSpacing) > 0 ? Number(options.ridgeSpacing) : null;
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
  const { camera, bearing, horizon, corners, overplot, link = null } = view;
  // Files carry the styling; the worker takes a flat list and a pen per entry.
  const { tracks: trackList, pens: trackPens } = flattenForRequest(state.trackFiles);

  const minStroke = Number(state.minStrokeLength) || 0;

  const sheetOptions = sheetOptionsFor(state, bearing);

  const detail = draft ? draftDetail(Number(state.detail)) : Number(state.detail);

  const qr = qrRequest(state, link);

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
    drape: state.drape,
    // What the sheet itself decides, and the layers drawn on it, in plot order.
    sheetOptions,
    layers: layersFor(state, sheetOptions),
    tracks: trackList,
    trackMode: state.trackMode,
    page: pageSettings(state),
    pens: {
      terrain: { color: state.terrainPenColor, width: Number(state.terrainPenWidth) },
      tracks: trackPens,
      skyline: state.skylinePen,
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
    // Each carries the paper to leave between its ink and the drawing round it.
    text: state.textItems.map((t) => ({ ...t, gap: Number(state.letteringGap) })),
    markers: placedMarkers(state).map((m) => ({ ...m, gap: Number(state.letteringGap) })),
    // Only when on, so a sheet without a code makes the request it always did.
    ...(qr ? { qr } : {}),
  };
}

/** The symbols whose coordinates can be read, with them read. */
export function placedMarkers(state) {
  return state.markers.flatMap((marker) => {
    const at = parseCoordinates(marker.coords);
    return at ? [{ ...marker, ...at }] : [];
  });
}
