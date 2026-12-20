import tinycolor from 'tinycolor2';
import { DEFAULT_DEM_SOURCE, listSources } from './dem/sources';
import { listAlgorithms, DEFAULT_ALGORITHM } from './core/algorithms/index';
import { newLayer } from './layers';
import { PAPER_SIZES } from './core/page';

const appState = {
  angle: 0,
  currentState: 'intro',

  // --- region and data ---------------------------------------------------
  demSource: DEFAULT_DEM_SOURCE,
  demSources: listSources(),
  detail: 900,
  bounds: null,
  mapName: null,
  selectedBoundShortName: null,
  // What opening a share link has to tell the person (see shareLink/index.js).
  // Not saved: a notice is about this page load only.
  linkNotices: [],
  boundarySearchQuery: '',
  boundarySearchResults: [],
  showBoundaryDetails: false,

  // --- algorithm ---------------------------------------------------------
  // The sheet is a list of layers, plotted in array order (index 0 first):
  // { id, technique, name, enabled, options, pens, mask }. See layers.js. The
  // default state gets its one layer below; ids are never reused.
  layers: [],
  nextLayerId: 1,
  // The catalogue of techniques, for the panel.
  algorithms: listAlgorithms(),
  // The camera view's skyline is the sheet's, not a layer's.
  skylinePen: { color: '#161616', width: 0.5 },
  // Planar algorithms drawn on the relief rather than flat, and hidden where it
  // hides them. Off keeps the plan-view stacking, which is a different picture
  // rather than a worse one.
  drape: false,
  // Sizes are in millimetres on the paper, so changing detail does not change
  // how the map looks.
  heightScale: 26,
  oceanLevel: 0,
  occlude: true,
  // The light: following the view (top left from above, behind the left
  // shoulder tilted; see lighting.js), or fixed at sunAzimuth, a compass
  // bearing from true north.
  sunFollowsView: true,
  sunAzimuth: 315,
  weightMode: 'passes',
  weightPasses: 3,
  // Extra passes are drawn this far apart, side by side, so they read as one heavier line; 0 retraces.
  passOffset: 0.1,
  // Pen defaults for hatching and dots: what the pen can physically draw. A layer
  // uses these unless its options override spacing / dotSpacing / dotLength.
  hatchSpacing: 0.6,
  dotSpacing: 0.6,
  dotLength: 0.05,
  // Terrain smoothing, in mm of paper: one blur of the ground that every
  // algorithm, the relief and the tracks all read, in every view.
  terrainSmoothing: 0.5,

  // --- view: one camera, aimed at the map centre ---------------------------
  // Degrees below level. 90 is straight down, the classic map; anything less
  // is drawn by the camera. The map's tilt follows it, and the other way round.
  lookDown: 90,
  // 'map': the camera is aimed at the map centre (lookDown, cameraAltitude and
  // the zoom set it). 'fly': it is placed in the world by `flyCamera`.
  cameraMode: 'map',
  // The fly camera: `{ lng, lat, altitude, heading, lookDown, focalMm }`, or
  // null. (lng, lat) is the point under it; altitude is the eye in metres above
  // SEA LEVEL; the lens is a focal length in mm across a 36 mm sheet.
  flyCamera: null,
  // The panel's hint: the last edit left the eye lower than the ground allows, and it was raised.
  flyRaised: false,
  // 'map' (the MapLibre map and the true preview) or 'frame' (the 3D draft that
  // frames the sheet). Panel state, not a render input. The Frame / True preview switch is in App.vue.
  viewMode: 'map',
  // Frame mode's own framing `{ target, heading, lookDown, frameWidth }`, set by
  // FrameView while it is open so the panel's camera readout follows it live.
  frame: null,
  // Whether the last true render is not what is on screen now, so an export runs a True preview first.
  exportStale: true,
  // Map mode: the Frame draft over the true preview, at half opacity.
  overlayDraft: false,
  // The last Frame to map sync: the width the map landed on and the one asked for.
  frameFit: null,
  // Metres above the ground the camera is aimed at. Sets how strong the
  // perspective is; the map zoom sets how much is framed. While cameraAuto is
  // on, the altitude follows the zoom to hold one lens, and this is unused.
  cameraAuto: true,
  cameraAltitude: 8000,
  cameraMaxDistanceKm: 40,
  // How much Earth curvature to keep, in per cent; see HORIZON_DEFAULTS.curvature.
  cameraCurvature: 100,
  cameraExaggeration: 1.5,
  distantDetail: 0.5,
  showSkyline: true,
  depthBands: 1,

  // --- page --------------------------------------------------------------
  paper: 'A3',
  papers: Object.keys(PAPER_SIZES),
  orientation: 'landscape',
  margin: 15,
  paperColor: '#ffffff',
  includeBackground: true,
  // Preview only; the exported file is unaffected.
  paperOpacity: 100,
  terrainPenColor: '#161616',
  terrainPenWidth: 0.25,

  // The pen preset last applied ('' once nothing has been, or for your own).
  presetId: '',


  // --- text ----------------------------------------------------------------
  // Plotted lettering, in a single-stroke font. Each item:
  // {id, text, font, size (cap height, mm), anchor, dx, dy, rotation, color, width, clear}
  textItems: [],

  // --- symbols at coordinates ----------------------------------------------
  // Each: {id, coords (as typed), symbol, size (mm), color, width, label, alwaysShow}
  markers: [],
  // Paper left between the ink of lettering or symbols and the drawing round them, mm.
  letteringGap: 0.5,
  // What became of each in the last plot: id -> drawn | hidden | off-sheet.
  markerReport: {},
  // Waiting for a click on the map: a marker's id, 'new', or null.
  picking: null,
  // Drawing a mask area on the map: the id of the layer it is for, or null.
  // Panel state, not a render input: only the finished ring changes the layer.
  drawingMaskFor: null,

  // --- compass -----------------------------------------------------------
  showCompass: true,
  compassRadius: 12,
  compassCorner: 'bottom-right',
  compassCorners: ['bottom-right', 'bottom-left', 'top-right', 'top-left'],
  compassColor: '#161616',
  compassPenWidth: 0.35,

  // --- QR code -----------------------------------------------------------
  // A code on the sheet that opens this map (shareLink/qrCode.js, core/qr.js).
  showQr: false,
  qrCorner: 'bottom-left',
  // The side of the code with its quiet zone, mm.
  qrSize: 30,
  qrColor: '#161616',
  qrPenWidth: 0.4,
  qrCaption: true,
  // What the last render's code came to: {version, size, module, tooBig, room}. Not a setting.
  qrInfo: null,

  // --- gpx ---------------------------------------------------------------
  trackFiles: [],
  // Which GPX files are expanded to their sections. Panel state, like
  // `settingsOpen`: it is deliberately absent from RENDER_INPUTS and from the
  // worker request, so opening a file redraws nothing.
  expanded: {},
  trackMode: 'dotted',
  trackModes: ['dotted', 'hidden', 'visible'],

  // --- optimizer ---------------------------------------------------------
  optimizeDedup: true,
  optimizeMerge: true,
  optimizeSimplify: true,
  optimizeSort: true,
  optimizeReloop: true,
  dedupTolerance: 0.05,
  mergeTolerance: 0.15,
  simplifyTolerance: 0.08,
  // The machine, for the time estimate only. Measure them with the test sheet.
  drawSpeed: 60,
  travelSpeed: 150,
  penLiftTime: 0.2,
  // Measured times of the test sheet's three blocks, seconds; and its fit.
  timingT1: '',
  timingT2: '',
  timingT3: '',
  timingFit: null,
  // Pen and paper profiles, kept in this browser (see penProfiles.js).
  penProfiles: [],
  penProfileName: 'A3 HP paper',
  // Short strokes. 0 = off; about 1 mm suits a Cricut pen.
  minStrokeLength: 0.4,
  // Closed loops smaller than this are dropped; 0 = off.
  minLoopDiameter: 1,
  shortStrokeAction: 'join-or-drop',
  shortStrokeActions: [
    { value: 'keep', name: 'leave them' },
    { value: 'join', name: 'join to the nearest stroke end' },
    { value: 'join-or-drop', name: 'join, then drop what is still short' },
    { value: 'drop', name: 'remove them' },
    { value: 'extend', name: 'lengthen to the minimum' },
  ],
  // Empty = same as the minimum length.
  shortJoinDistance: '',

  // --- results and ui ----------------------------------------------------
  // The last plot as pens: steps in plotting order, times, short-stroke share.
  penPlan: null,
  // Which setting's (i) is open, if any.
  infoKey: null,
  // What the camera would draw with, refreshed as the map moves.
  cameraInfo: null,
  metrics: null,
  vpypeRecipe: null,
  renderInfo: null,
  sheetPitch: 0,
  sheetClamped: false,
  aboutVisible: false,
  error: null,
  settingsOpen: false,
  // Which stage the panel shows (see panelStages.js). Panel state, not a render input.
  panelStage: 'layers',
  // The Layers stage: which row is expanded (a layer id) and which handle is being dragged. Panel state too.
  expandedLayerId: null,
  // Whether the Add layer sheet of technique tiles is open.
  addLayerOpen: false,
  layerDrag: null,
  // Whether the plot figures describe the optimised path (after an export) or the drawing as made.
  metricsOptimized: false,
  exporting: false,
  debugCopied: false,
  linkCopied: false,
  /** Copy link was pressed before the map had written its view into the address. */
  linkNotReady: false,
  // The settings are docked beside the map rather than over it: wide windows, panel open.
  settingsDocked: false,
  windowWidth: typeof window === 'undefined' ? 0 : window.innerWidth,
  shouldDraw: false,
  renderProgress: null,
  // Newest last, capped at 200: { requestedAt, finishedAt, draft, kind }, times
  // from performance.now(). kind is 'render' | 'restyle'.
  renderLog: [],
  // A range slider is held: renders are drafts until it is let go. Neither this
  // nor previewDraft is a render input.
  dragging: false,
  // The preview on show came from a draft render.
  previewDraft: false,
  showLess: false,
  showThemeDetails: false,
  selectedTheme: 'white',
  themes: [
    { value: 'white', name: 'white', backgroundColor: '#ffffff', lineBackground: '#ffffff', lineColor: '#161616' },
    { value: 'beige', name: 'beige', backgroundColor: '#F7F2E8', lineBackground: '#F7F2E8', lineColor: 'rgb(22, 22, 22)' },
    { value: 'dark', name: 'dark', backgroundColor: '#3C3D3D', lineBackground: '#3C3D3D', lineColor: '#ffffff' },
    { value: 'blue', name: 'blue', backgroundColor: '#101E33', lineBackground: '#101E33', lineColor: '#D1D8E3' },
    { value: 'emerald', name: 'emerald', backgroundColor: '#182217', lineBackground: '#182217', lineColor: '#2CFA8A' },
  ],
};

appState.layers.push(newLayer(appState, DEFAULT_ALGORITHM));

// TODO: This should probably live in App.vue
let theme = appState.themes.find((theme) => theme.name === appState.selectedTheme);
appState.backgroundColor = tinycolor(theme.backgroundColor).toRgb();
appState.lineBackground = tinycolor(theme.lineBackground).toRgb();
appState.lineColor = tinycolor(theme.lineColor).toRgb();

export default appState;
