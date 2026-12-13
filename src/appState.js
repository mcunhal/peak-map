import tinycolor from 'tinycolor2';
import { DEFAULT_DEM_SOURCE, listSources } from './dem/sources';
import { listAlgorithms, DEFAULT_ALGORITHM } from './core/algorithms/index';
import { PAPER_SIZES } from './core/page';

/**
 * The tile cache URL, remembered per browser.
 *
 * Kept out of the URL hash deliberately: it is a property of the machine you are
 * sitting at, not of the map you are looking at, and sharing a link should not
 * hand someone an address they cannot reach.
 */
const CACHE_URL_KEY = 'peak-map.lidarCacheUrl';

function loadCacheUrl() {
  const fallback = import.meta.env.VITE_LIDAR_CACHE_URL || '';
  try {
    const stored = window.localStorage.getItem(CACHE_URL_KEY);
    return stored === null ? fallback : stored;
  } catch {
    // Private windows and blocked site data both throw rather than return null.
    return fallback;
  }
}

export function rememberCacheUrl(value) {
  try {
    window.localStorage.setItem(CACHE_URL_KEY, String(value || ''));
  } catch {
    // Not remembering it is a small loss; failing the render is not worth it.
  }
}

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
  boundarySearchQuery: '',
  boundarySearchResults: [],
  showBoundaryDetails: false,

  // --- algorithm ---------------------------------------------------------
  selectedAlgorithms: [DEFAULT_ALGORITHM],
  algorithms: listAlgorithms(),
  algorithmPens: listAlgorithms().reduce((acc, algo) => {
    acc[algo.id] = { color: '#161616', width: 0.25 };
    return acc;
  }, { skyline: { color: '#161616', width: 0.5 } }),
  // Planar algorithms drawn on the relief rather than flat, and hidden where it
  // hides them. Off keeps the plan-view stacking, which is a different picture
  // rather than a worse one.
  drape: false,
  lineDensity: 60,
  // Ridge lines by distance instead of count: the paper spacing in mm, or '' to use the count.
  ridgeSpacing: '',
  // Sizes are in millimetres on the paper, so changing detail does not change
  // how the map looks.
  heightScale: 26,
  oceanLevel: 0,
  occlude: true,
  separation: 4,
  contourInterval: '',
  contourCount: 25,
  // The light: following the view (top left from above, behind the left
  // shoulder tilted; see lighting.js), or fixed at sunAzimuth, a compass
  // bearing from true north.
  sunFollowsView: true,
  sunAzimuth: 315,
  weightMode: 'passes',
  weightPasses: 3,
  // Extra passes are drawn this far apart, side by side, so they read as one heavier line; 0 retraces.
  passOffset: 0.1,
  tanakaClasses: 3,
  hachureMinStroke: 0.8,
  hachureMaxStroke: 3.5,
  hachureGap: 1.2,
  hatchAngle: 45,
  hatchSpacing: 0.6,
  hatchLevels: 4,
  // Shading algorithm: hatching or dots, and how strokes run.
  toneStyle: 'hatch',
  hatchDirection: 'contour',
  dotSpacing: 0.6,
  dotLength: 0.05,
  toneThreshold: 0.06,
  // Terrain smoothing, in mm of paper: one blur of the ground that every
  // algorithm, the relief and the tracks all read, in every view.
  terrainSmoothing: 0.5,

  // --- view: one camera, aimed at the map centre ---------------------------
  // Degrees below level. 90 is straight down, the classic map; anything less
  // is drawn by the camera. The map's tilt follows it, and the other way round.
  lookDown: 90,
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

  // --- rivers and banded hachures --------------------------------------------
  // Smallest catchment drawn as a river, as a percentage of the sheet's ground.
  riverCatchment: 0.1,
  showLakes: true,
  // Banded (Lehmann) hachures: mm between strokes along a band, and metres
  // between bands ('' picks one from the terrain).
  hachureSpacing: 1.1,
  bandInterval: '',

  // --- text ----------------------------------------------------------------
  // Plotted lettering, in a single-stroke font. Each item:
  // {id, text, font, size (cap height, mm), anchor, dx, dy, rotation, color, width, clear}
  textItems: [],

  // --- symbols at coordinates ----------------------------------------------
  // Each: {id, coords (as typed), symbol, size (mm), color, width, label, alwaysShow}
  markers: [],
  // What became of each in the last plot: id -> drawn | hidden | off-sheet.
  markerReport: {},
  // Waiting for a click on the map: a marker's id, 'new', or null.
  picking: null,

  // --- compass -----------------------------------------------------------
  showCompass: true,
  compassRadius: 12,
  compassCorner: 'bottom-right',
  compassCorners: ['bottom-right', 'bottom-left', 'top-right', 'top-left'],
  compassColor: '#161616',
  compassPenWidth: 0.35,

  // --- gpx ---------------------------------------------------------------
  trackFiles: [],
  // Which GPX files are expanded to their sections. Panel state, like
  // `settingsOpen`: it is deliberately absent from RENDER_INPUTS and from the
  // worker request, so opening a file redraws nothing.
  expanded: {},
  trackMode: 'dotted',
  trackModes: ['dotted', 'hidden', 'visible'],

  // --- lidar (Portugal, close-ups only) -----------------------------------
  lidarEnabled: false,
  lidarKind: 'terrain',
  lidarResolution: 'auto',
  lidarResolutions: ['auto', '50cm', '2m'],
  // Where cached tiles are fetched from. The build supplies a default, but it
  // is a runtime setting so the same deployed page can be pointed at a bucket,
  // at a server on the LAN, or at nothing at all.
  lidarCacheUrl: loadCacheUrl(),
  lidarTiles: [],
  lidarLoaded: [],
  lidarStatus: null,
  lidarBusy: false,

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
  // Whether the plot figures describe the optimised path (after an export) or the drawing as made.
  metricsOptimized: false,
  exporting: false,
  debugCopied: false,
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

// TODO: This should probably live in App.vue
let theme = appState.themes.find((theme) => theme.name === appState.selectedTheme);
appState.backgroundColor = tinycolor(theme.backgroundColor).toRgb();
appState.lineBackground = tinycolor(theme.lineBackground).toRgb();
appState.lineColor = tinycolor(theme.lineColor).toRgb();

export default appState;
