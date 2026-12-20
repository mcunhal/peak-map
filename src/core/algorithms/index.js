/**
 * The algorithm registry.
 *
 * Every terrain-to-line algorithm has the same shape:
 *
 *     run(field, options) -> Array<{ name, polylines, weight }>
 *
 * A group is a set of strokes meant for one pen. Most algorithms return a single
 * group; the ones that vary line weight to convey relief return several, because a
 * pen cannot change width partway along a stroke. Weight is a hint in 0..1 that the
 * caller maps onto pen widths or extra passes.
 *
 * Occlusion belongs to the ridgeline family alone: contours and hatching are
 * top-down, and nothing is behind anything. `planar` records that, since it decides
 * whether GPX tracks get occlusion modes or a knockout corridor.
 */
import { ridgeline } from './ridgeline';
import { contours, contourLevels, tanakaClasses, smoothedShadeClasses, chooseLevels } from './contours';
import { computeGradient, computeSlope, computeDarkness, computeSlopeDegrees } from '../derived';
import { evenlySpacedStreamlines } from './streamlines';
import { hachures } from './hachures';
import { toneHatching, ruledHatching, stipple, dotsAsPolylines } from './tone';
import { chaikin } from '../smooth';
import { drainage } from './drainage';
import { coastline, COAST_EDGES } from './coastline';
import { SURROUNDS } from '../sea/surround';
import { seaBaseLines, finishSea } from './sea';
import { lehmannHachures, lehmannInterval } from './lehmann';
import { curvatureStreamlines } from './curvature';
import { castShadow } from './shadow';
import { crossHatching } from './crosshatch';
import { rockAndScree } from './rockscree';
import { ridgesAndValleys } from './ridges';

/** A typical ground size of one sample, metres, from the per-row table or a number. */
function metresPerSample(cellSize) {
  if (!cellSize) return 1;
  if (typeof cellSize === 'number') return cellSize;
  const xs = Array.from(cellSize.x || []).filter((v) => v > 0).sort((a, b) => a - b);
  return xs.length ? xs[xs.length >> 1] : 1;
}

/**
 * Vertical exaggeration for every algorithm lit by a hillshade.
 *
 * Tanaka and the hatching render the same hillshade from the same sun, so they
 * have to exaggerate it by the same amount or one light gives a sheet two
 * different reliefs. They disagreed — 4 against 3 — because Tanaka's lived as a
 * `?? 4` inside `run`, where the defaults table could not see it and the UI
 * could not report it. One constant, read by both.
 */
const HILLSHADE_Z_FACTOR = 3;

/**
 * The two lit algorithms both need the gradient in ground units, not sample ones.
 *
 * `composite.js` measures the ground a sample covers and puts it in the options
 * bag; a field with no geography behind it has none, and `computeGradient` then
 * falls back to its own unit run. Both callers go through here so they cannot
 * drift apart the way the exaggeration above once did.
 */
const litGradient = (field, options) =>
  computeGradient(field, { cellSize: options.groundCellSize });

/**
 * Altitude of the sun for every lit algorithm, for the same reason as the
 * exaggeration above: one light.
 */
const SUN_ALTITUDE = 45;

/** Darkness relative to level ground, from the one sun. */
const litDarkness = (field, options) =>
  computeDarkness(litGradient(field, options), {
    azimuth: options.azimuth,
    altitude: options.altitude ?? SUN_ALTITUDE,
    zFactor: options.zFactor,
    gamma: options.toneGamma ?? 0.8,
  });

/**
 * Marching squares turns at every cell it crosses. Two rounds of corner cutting
 * take the staircase out, moving the line by at most a quarter of a cell.
 */
const smoothLines = (lines, iterations) =>
  iterations > 0 ? lines.map((line) => chaikin(line, iterations)) : lines;

/**
 * Conditions for the shading layer's options (`showIf` in the schema), carried
 * over from the panel before the layer stack: an option that the layer's own
 * style, direction or the view would ignore is hidden, and keeps its value.
 * `options` is the layer's option bag in state form, `context.horizon` says
 * the camera view is on.
 */
const hatchStyle = (options) => (options.toneStyle ?? 'hatch') === 'hatch';
const dotStyle = (options) => !hatchStyle(options);
const fixedAngle = (options) => (options.hatchDirection ?? 'contour') === 'angle';

export const ALGORITHMS = {
  ridgeline: {
    id: 'ridgeline',
    name: 'Ridge lines',
    description:
      'Horizontal scanlines displaced by elevation, with hidden-line removal. The Joy Division look.',
    planar: false,
    // What the layer stack needs: grouping, the pen slots, and the settings a layer
    // carries (see layerOptions.js). `stateKey` is today's appState / PARAM_INFO key.
    family: 'lines',
    pens: [{ slot: 'ridgeline', label: 'Ridge lines' }],
    options: [
      // Derived: the request builder computes rowCount from lineDensity and ridgeSpacing (ridgeRowCount),
      // so lineDensity is the state value and the algorithm never reads it directly.
      { key: 'rowCount', stateKey: 'lineDensity', default: 120, units: null, kind: 'number', derived: true },
      { key: 'ridgeSpacing', stateKey: 'ridgeSpacing', default: '', units: 'mm', kind: 'blankable' },
      { key: 'bridgeGap', stateKey: 'bridgeGap', default: 1, units: 'mm', kind: 'number' },
    ],
    // Ridge lines read the same smoothed surface as every other algorithm (see
    // composite.js), so they are not smoothed again along their rows by default.
    defaults: { rowCount: 60, heightScale: 60, smoothSteps: 0, occlude: true },
    run(field, options) {
      return [{ name: 'terrain', weight: 1, polylines: ridgeline(field, options) }];
    },
  },

  contours: {
    id: 'contours',
    name: 'Contour lines',
    description:
      'Isolines at fixed elevation intervals by marching squares. The classic topographic map.',
    planar: true,
    // What the layer stack needs: grouping, the pen slots, and the settings a layer
    // carries (see layerOptions.js). `stateKey` is today's appState / PARAM_INFO key.
    family: 'lines',
    pens: [{ slot: 'contours', label: 'Contours' }],
    options: [
      { key: 'interval', stateKey: 'contourInterval', default: '', units: 'm', kind: 'blankable' },
      { key: 'count', stateKey: 'contourCount', default: 25, units: null, kind: 'number' },
    ],
    defaults: { count: 25, interval: null, lineSmoothing: 2 },
    run(field, options) {
      return [
        {
          name: 'contours',
          weight: 1,
          polylines: smoothLines(contours(field, options), options.lineSmoothing),
        },
      ];
    },
  },

  'contours-by-level': {
    id: 'contours-by-level',
    name: 'Contour lines, one pen per level',
    description:
      'The same isolines, split by elevation so index contours can take a heavier pen.',
    planar: true,
    // What the layer stack needs: grouping, the pen slots, and the settings a layer
    // carries (see layerOptions.js). `stateKey` is today's appState / PARAM_INFO key.
    family: 'lines',
    pens: [{ slot: 'contours-by-level', label: 'Contours by level' }],
    options: [
      { key: 'interval', stateKey: 'contourInterval', default: '', units: 'm', kind: 'blankable' },
      { key: 'count', stateKey: 'contourCount', default: 25, units: null, kind: 'number' },
    ],
    defaults: { count: 20, interval: null, indexEvery: 5, lineSmoothing: 2 },
    run(field, options) {
      const { indexEvery = 5 } = options;
      return contourLevels(field, options).map((group, i) => ({
        name: `contour-${group.level}`,
        // Every nth contour is an index contour, drawn heavier, as on a paper map.
        weight: i % indexEvery === 0 ? 1 : 0.5,
        level: group.level,
        polylines: smoothLines(group.polylines, options.lineSmoothing),
      }));
    },
  },

  tanaka: {
    id: 'tanaka',
    name: 'Illuminated contours (Tanaka)',
    description:
      'Contours whose weight follows the light, so flat isolines read as relief.',
    planar: true,
    // What the layer stack needs: grouping, the pen slots, and the settings a layer
    // carries (see layerOptions.js). `stateKey` is today's appState / PARAM_INFO key.
    family: 'lines',
    pens: [{ slot: 'tanaka', label: 'Tanaka contours' }],
    options: [
      { key: 'interval', stateKey: 'contourInterval', default: '', units: 'm', kind: 'blankable' },
      { key: 'count', stateKey: 'contourCount', default: 25, units: null, kind: 'number' },
      { key: 'classes', stateKey: 'tanakaClasses', default: 3, units: null, kind: 'number' },
    ],
    defaults: {
      count: 25,
      azimuth: 315,
      classes: 3,
      useHillshade: true,
      zFactor: HILLSHADE_Z_FACTOR,
      lineSmoothing: 2,
      // Samples of arc; composite.js converts them from millimetres.
      tanakaWindow: 3,
      tanakaMinRun: 8,
      // Ground metres per sample; null means the run is one field unit.
      groundCellSize: null,
    },
    run(field, options) {
      const { azimuth = 315, classes = 3, useHillshade = true } = options;
      const lines = smoothLines(contours(field, options), options.lineSmoothing);

      const groups = useHillshade
        ? smoothedShadeClasses(lines, litDarkness(field, options), {
            classes,
            window: options.tanakaWindow,
            minRun: options.tanakaMinRun,
          })
        : tanakaClasses(lines, { azimuth, classes });

      return groups.map((group, i) => ({
        name: `tanaka-${i + 1}`,
        weight: group.weight,
        polylines: group.polylines,
      }));
    },
  },

  streamlines: {
    id: 'streamlines',
    name: 'Streamlines (Jobard & Lefer)',
    description:
      'Evenly-spaced strokes following the slope downhill, so the drawing reads as drainage and spurs.',
    planar: true,
    // What the layer stack needs: grouping, the pen slots, and the settings a layer
    // carries (see layerOptions.js). `stateKey` is today's appState / PARAM_INFO key.
    family: 'lines',
    pens: [{ slot: 'streamlines', label: 'Streamlines' }],
    options: [
      { key: 'separation', stateKey: 'separation', default: 4, units: 'mm', kind: 'number' },
    ],
    defaults: { separation: 5, mode: 'slope', stepSize: 0.5, minLength: 4 },
    run(field, options) {
      return [
        {
          name: 'streamlines',
          weight: 1,
          polylines: evenlySpacedStreamlines(computeGradient(field), options),
        },
      ];
    },
  },

  'streamlines-contour': {
    id: 'streamlines-contour',
    name: 'Streamlines along the hillside',
    description:
      'The same even spacing, but following the perpendicular: contour-like strokes at even spacing rather than at fixed elevations.',
    planar: true,
    // What the layer stack needs: grouping, the pen slots, and the settings a layer
    // carries (see layerOptions.js). `stateKey` is today's appState / PARAM_INFO key.
    family: 'lines',
    pens: [{ slot: 'streamlines-contour', label: 'Hillside streamlines' }],
    options: [
      { key: 'separation', stateKey: 'separation', default: 4, units: 'mm', kind: 'number' },
    ],
    defaults: { separation: 5, mode: 'contour', stepSize: 0.5, minLength: 4 },
    run(field, options) {
      return [
        {
          name: 'streamlines-contour',
          weight: 1,
          polylines: evenlySpacedStreamlines(computeGradient(field), {
            ...options,
            mode: 'contour',
          }),
        },
      ];
    },
  },

  curvature: {
    id: 'curvature',
    name: 'Curvature streamlines',
    description:
      'Evenly spaced strokes that follow how the ground bends rather than how it slopes: across the form they hoop round ridges like an engraver\'s burin, along it they comb out down the ridges and valleys.',
    planar: true,
    family: 'lines',
    pens: [{ slot: 'curvature', label: 'Curvature streamlines' }],
    options: [
      { key: 'separation', stateKey: 'separation', default: 4, units: 'mm', kind: 'number' },
      { key: 'curvatureDirection', stateKey: 'curvatureDirection', default: 'across', units: null, kind: 'choice', choices: ['across', 'along'] },
      { key: 'curvatureScale', stateKey: 'curvatureScale', default: 3, units: 'mm', kind: 'number' },
      { key: 'curvatureThreshold', stateKey: 'curvatureThreshold', default: 0.15, units: null, kind: 'number' },
    ],
    defaults: {
      // Samples; composite.js converts these from millimetres.
      separation: 5,
      curvatureScale: 4,
      curvatureThreshold: 0.15,
      curvatureDirection: 'across',
      stepSize: 0.5,
      minLength: 4,
    },
    run(field, options) {
      return [{ name: 'curvature', weight: 1, polylines: curvatureStreamlines(field, options) }];
    },
  },

  'ridges-valleys': {
    id: 'ridges-valleys',
    name: 'Ridge and valley lines',
    description:
      'The crests and the valley floors, each traced as one line: the skeleton of the land. Ridges and valleys each have a pen.',
    planar: true,
    family: 'lines',
    pens: [
      { slot: 'ridges-valleys', label: 'Ridges' },
      { slot: 'ridges-valleys-valley', label: 'Valleys' },
    ],
    options: [
      { key: 'featureShow', stateKey: 'featureShow', default: 'both', units: null, kind: 'choice', choices: ['both', 'ridges', 'valleys'] },
      { key: 'featureScale', stateKey: 'featureScale', default: 1.5, units: 'mm', kind: 'number' },
      { key: 'featureThreshold', stateKey: 'featureThreshold', default: 0.3, units: null, kind: 'number' },
      { key: 'featureMinLength', stateKey: 'featureMinLength', default: 4, units: 'mm', kind: 'number' },
    ],
    defaults: {
      featureShow: 'both',
      // Samples; composite.js converts these from millimetres.
      featureScale: 2,
      featureThreshold: 0.3,
      featureMinLength: 8,
    },
    run(field, options) {
      const { ridges, valleys } = ridgesAndValleys(field, options);
      return [
        // Outlines of the land's form: the camera view must not thin them.
        { name: 'ridges', slot: 'ridges-valleys', polylines: ridges, thin: false },
        { name: 'valleys', slot: 'ridges-valleys-valley', polylines: valleys, thin: false },
      ];
    },
  },

  hachures: {
    id: 'hachures',
    name: 'Hachures',
    description:
      'Short strokes down the slope, longer and denser where the ground is steeper. Level ground is left blank.',
    planar: true,
    // What the layer stack needs: grouping, the pen slots, and the settings a layer
    // carries (see layerOptions.js). `stateKey` is today's appState / PARAM_INFO key.
    family: 'shading',
    pens: [{ slot: 'hachures', label: 'Hachures' }],
    options: [
      { key: 'separation', stateKey: 'separation', default: 4, units: 'mm', kind: 'number' },
      { key: 'minStroke', stateKey: 'hachureMinStroke', default: 0.8, units: 'mm', kind: 'number' },
      { key: 'maxStroke', stateKey: 'hachureMaxStroke', default: 3.5, units: 'mm', kind: 'number' },
      { key: 'gap', stateKey: 'hachureGap', default: 1.2, units: 'mm', kind: 'number' },
    ],
    defaults: { separation: 4, minStroke: 1.5, maxStroke: 7, gap: 2.5 },
    run(field, options) {
      const gradient = computeGradient(field);
      return [
        {
          name: 'hachures',
          weight: 1,
          polylines: hachures(gradient, computeSlope(gradient), options),
        },
      ];
    },
  },

  'hachures-lehmann': {
    id: 'hachures-lehmann',
    name: 'Hachures, banded (Lehmann)',
    description:
      'Engraved-map hachures: rows of strokes between auxiliary contours, each running down the slope from one to the next, so steep ground gets short strokes and gentle ground long ones. Shadowed strokes go to a heavier pen.',
    planar: true,
    // What the layer stack needs: grouping, the pen slots, and the settings a layer
    // carries (see layerOptions.js). `stateKey` is today's appState / PARAM_INFO key.
    family: 'shading',
    pens: [{ slot: 'hachures-lehmann', label: 'Banded hachures' }],
    options: [
      { key: 'hachureSpacing', stateKey: 'hachureSpacing', default: 1.1, units: 'mm', kind: 'number' },
      { key: 'bandInterval', stateKey: 'bandInterval', default: '', units: 'm', kind: 'blankable' },
    ],
    defaults: {
      // Samples; composite.js converts it from millimetres.
      hachureSpacing: 1.1,
      // Metres between the bands; null picks one from the terrain.
      bandInterval: null,
      minSlopeDeg: 3,
      azimuth: 315,
      zFactor: HILLSHADE_Z_FACTOR,
      groundCellSize: null,
    },
    run(field, options) {
      const spacing = options.hachureSpacing;
      const lit = litGradient(field, options);
      const slopeDeg = computeSlopeDegrees(lit);
      const interval = Number.isFinite(options.bandInterval) && options.bandInterval > 0
        ? options.bandInterval
        // A stroke on the median slope about three spacings long.
        : lehmannInterval(slopeDeg, metresPerSample(options.groundCellSize), spacing * 3);
      const { light, shadow } = lehmannHachures(field, computeGradient(field), slopeDeg, litDarkness(field, options), {
        interval,
        spacing,
        minSlopeDeg: options.minSlopeDeg,
        ...(Number.isFinite(options.minRing) ? { minRing: options.minRing } : {}),
      });
      return [
        { name: 'hachures-light', weight: 1 / 3, polylines: light },
        { name: 'hachures-shadow', weight: 2 / 3, polylines: shadow },
      ];
    },
  },

  'rock-scree': {
    id: 'rock-scree',
    name: 'Rock and scree',
    description:
      'Alpine rock as the Swiss survey draws it: short strokes down the cliffs, longer on steeper rock, and dots of scree on the steep ground below them, thickening toward the cliff. Rock and scree each have a pen.',
    planar: true,
    family: 'rock',
    pens: [
      { slot: 'rock-scree', label: 'Rock' },
      { slot: 'rock-scree-dots', label: 'Scree' },
    ],
    options: [
      { key: 'cliffSlope', stateKey: 'cliffSlope', default: 40, units: '°', kind: 'number' },
      { key: 'screeSlope', stateKey: 'screeSlope', default: 25, units: '°', kind: 'number' },
      { key: 'rockSpacing', stateKey: 'rockSpacing', default: 0.8, units: 'mm', kind: 'number' },
      { key: 'rockLength', stateKey: 'rockLength', default: 1.2, units: 'mm', kind: 'number' },
      { key: 'screeDensity', stateKey: 'screeDensity', default: 0.5, units: null, kind: 'number' },
      { key: 'dotLength', stateKey: 'dotLength', default: 0.05, units: 'mm', kind: 'number' },
    ],
    defaults: {
      cliffSlope: 40,
      screeSlope: 25,
      // Samples; composite.js converts these from millimetres.
      rockSpacing: 3,
      rockLength: 4,
      screeDensity: 0.5,
      dotLength: 0.4,
      rockSeed: 42,
      // Ground metres per sample; null means the run is one field unit.
      groundCellSize: null,
    },
    run(field, options) {
      const { rock, scree } = rockAndScree(field, options);
      return [
        { name: 'rock', slot: 'rock-scree', polylines: rock },
        // Deliberately short: the short-stroke filter must leave these alone.
        { name: 'scree', slot: 'rock-scree-dots', dots: true, polylines: scree },
      ];
    },
  },

  drainage: {
    id: 'drainage',
    name: 'Rivers and lakes',
    description:
      'The drainage network, found by letting water run downhill over the terrain, with level water surfaces outlined as lakes. Larger rivers are drawn heavier.',
    planar: true,
    // What the layer stack needs: grouping, the pen slots, and the settings a layer
    // carries (see layerOptions.js). `stateKey` is today's appState / PARAM_INFO key.
    family: 'water',
    pens: [{ slot: 'drainage', label: 'Rivers and lakes' }],
    options: [
      { key: 'riverCatchment', stateKey: 'riverCatchment', default: 0.1, units: '%', kind: 'number' },
      { key: 'lakes', stateKey: 'showLakes', default: true, units: null, kind: 'bool' },
    ],
    defaults: {
      // Percent of the sheet's ground that must drain through a point for a river to be drawn there.
      riverCatchment: 0.1,
      majorFactor: 15,
      lakes: true,
      groundCellSize: null,
    },
    run(field, options) {
      const { minor, major, lakes } = drainage(field, options);
      return [
        { name: 'rivers', weight: 1 / 3, polylines: minor },
        { name: 'rivers-major', weight: 2 / 3, polylines: major },
        { name: 'lakes', weight: 1 / 3, polylines: lakes },
      ];
    },
  },

  coastline: {
    id: 'coastline',
    name: 'Coastline',
    description:
      'One line round the land where it meets the sea, softened and without the smallest islands. Beside ridge lines it covers the ends of the rows, where the pen lands and lifts, and gives the land a firm edge.',
    planar: true,
    family: 'water',
    pens: [{ slot: 'coastline', label: 'Coastline' }],
    options: [
      { key: 'coastSmoothing', stateKey: 'coastSmoothing', default: 0.6, units: 'mm', kind: 'number' },
      { key: 'coastMinSize', stateKey: 'coastMinSize', default: 10, units: 'mm', kind: 'number' },
      { key: 'coastEdges', stateKey: 'coastEdges', default: 'frame', units: null, kind: 'choice', choices: COAST_EDGES },
    ],
    defaults: {
      // Samples; composite.js converts these from millimetres.
      coastSmoothing: 1.5,
      coastMinSize: 30,
      coastEdges: 'frame',
    },
    run(field, options) {
      // An outline of the land: the camera view must not thin it.
      return [{ name: 'coastline', weight: 1, polylines: coastline(field, options), thin: false }];
    },
  },

  sea: {
    id: 'sea',
    name: 'Sea',
    description:
      'Wave lines across the water, from flat lines that carry on from the ridge lines to curling crests with beads between them, and boats, sea monsters, periscopes, shark fins, whirlpools and whales scattered over it. Kept at sea level, so nearer land hides it. Waves, beads and motifs each have a pen.',
    planar: true,
    family: 'water',
    // Draws on the water, which is nodata: a mask must cut its lines, not its
    // surface (see `layerGroups` in composite.js).
    drawsOnNodata: true,
    pens: [
      { slot: 'sea', label: 'Waves' },
      { slot: 'sea-beads', label: 'Beads' },
      { slot: 'sea-motifs', label: 'Motifs' },
    ],
    options: [
      { key: 'seaWaveStyle', stateKey: 'seaWaveStyle', default: 0.3, units: null, kind: 'number' },
      { key: 'seaWaveSize', stateKey: 'seaWaveSize', default: 1.2, units: 'mm', kind: 'number' },
      { key: 'seaJoin', stateKey: 'seaJoin', default: true, units: null, kind: 'bool' },
      { key: 'seaJoinEvery', stateKey: 'seaJoinEvery', default: 2, units: null, kind: 'number' },
      { key: 'seaSpacing', stateKey: 'seaSpacing', default: 3, units: 'mm', kind: 'number' },
      { key: 'seaCoastGap', stateKey: 'seaCoastGap', default: 1, units: 'mm', kind: 'number' },
      { key: 'seaBoats', stateKey: 'seaBoats', default: 3, units: null, kind: 'number' },
      { key: 'seaBoatSize', stateKey: 'seaBoatSize', default: 10, units: 'mm', kind: 'number' },
      { key: 'seaBoatSeeds', stateKey: 'seaBoatSeeds', default: '', units: null, kind: 'text' },
      { key: 'seaPeriscopes', stateKey: 'seaPeriscopes', default: 0, units: null, kind: 'number' },
      { key: 'seaPeriscopeSize', stateKey: 'seaPeriscopeSize', default: 5, units: 'mm', kind: 'number' },
      { key: 'seaMonsters', stateKey: 'seaMonsters', default: 0, units: null, kind: 'number' },
      { key: 'seaMonsterSize', stateKey: 'seaMonsterSize', default: 12, units: 'mm', kind: 'number' },
      { key: 'seaMonsterSeeds', stateKey: 'seaMonsterSeeds', default: '', units: null, kind: 'text' },
      { key: 'seaMonsterSurround', stateKey: 'seaMonsterSurround', default: 'random', units: null, kind: 'choice', choices: SURROUNDS },
      { key: 'seaSharks', stateKey: 'seaSharks', default: 2, units: null, kind: 'number' },
      { key: 'seaSharkSize', stateKey: 'seaSharkSize', default: 8, units: 'mm', kind: 'number' },
      { key: 'seaWhirlpools', stateKey: 'seaWhirlpools', default: 1, units: null, kind: 'number' },
      { key: 'seaWhirlpoolSize', stateKey: 'seaWhirlpoolSize', default: 10, units: 'mm', kind: 'number' },
      { key: 'seaWhirlTurns', stateKey: 'seaWhirlTurns', default: 3, units: null, kind: 'number' },
      { key: 'seaWhirlArms', stateKey: 'seaWhirlArms', default: 1, units: null, kind: 'number' },
      { key: 'seaWhirlOpenness', stateKey: 'seaWhirlOpenness', default: 1.4, units: null, kind: 'number' },
      { key: 'seaWhales', stateKey: 'seaWhales', default: 0, units: null, kind: 'number' },
      { key: 'seaWhaleSize', stateKey: 'seaWhaleSize', default: 8, units: 'mm', kind: 'number' },
      { key: 'seaSeed', stateKey: 'seaSeed', default: 1, units: null, kind: 'number' },
    ],
    defaults: {
      seaWaveStyle: 0.3,
      seaWaveSize: 1.2,
      seaJoin: true,
      seaJoinEvery: 2,
      // Samples; composite.js converts these two from millimetres.
      seaSpacing: 8,
      seaCoastGap: 2,
      seaBoats: 3, seaBoatSize: 10, seaBoatSeeds: '',
      seaPeriscopes: 0, seaPeriscopeSize: 5,
      seaMonsters: 0, seaMonsterSize: 12, seaMonsterSeeds: '', seaMonsterSurround: 'random',
      seaSharks: 2, seaSharkSize: 8,
      seaWhirlpools: 1, seaWhirlpoolSize: 10,
      seaWhirlTurns: 3, seaWhirlArms: 1, seaWhirlOpenness: 1.4,
      seaWhales: 0, seaWhaleSize: 8,
      seaSeed: 1,
    },
    run(field, options) {
      // Only the straight lines the waves follow; they are shaped in `finish`,
      // on paper, once placed. `seaLevel` keeps them over the water when draped.
      return [{ name: 'sea', slot: 'sea', thin: false, seaLevel: true, polylines: seaBaseLines(field, options) }];
    },
    finish(groups, options) {
      return finishSea(groups, options);
    },
  },
  'cast-shadow': {
    id: 'cast-shadow',
    name: 'Cast shadow',
    description:
      'Where the sun does not reach: hatching inside the shadow and a line along its edge. Unlike the shading, a ridge throws its shadow across the valley beside it.',
    planar: true,
    family: 'shading',
    pens: [
      { slot: 'cast-shadow', label: 'Shadow hatching' },
      { slot: 'cast-shadow-line', label: 'Shadow line' },
    ],
    options: [
      { key: 'shadowAltitude', stateKey: 'shadowAltitude', default: 30, units: '°', kind: 'number' },
      { key: 'shadowFill', stateKey: 'shadowFill', default: 'contour', units: null, kind: 'choice', choices: ['contour', 'angle', 'none'] },
      { key: 'shadowSpacing', stateKey: 'shadowSpacing', default: 0.8, units: 'mm', kind: 'number', showIf: (o) => (o.shadowFill ?? 'contour') !== 'none' },
      { key: 'shadowAngle', stateKey: 'shadowAngle', default: 45, units: '°', kind: 'number', showIf: (o, c) => o.shadowFill === 'angle' && !c.horizon },
      { key: 'shadowLine', stateKey: 'shadowLine', default: true, units: null, kind: 'bool' },
    ],
    defaults: {
      shadowAltitude: 30,
      shadowFill: 'contour',
      // Samples; composite.js converts it from millimetres.
      shadowSpacing: 3,
      shadowAngle: 45,
      shadowLine: true,
      azimuth: 315,
      zFactor: HILLSHADE_Z_FACTOR,
      // Ground metres per sample; null means the run is one field unit.
      groundCellSize: null,
    },
    run(field, options) {
      const { hatch, line } = castShadow(field, options);
      return [
        { name: 'shadow-hatch', slot: 'cast-shadow', polylines: hatch },
        // An outline: the camera view must not thin it where it crowds.
        { name: 'shadow-line', slot: 'cast-shadow-line', polylines: line, thin: false },
      ];
    },
  },

  'cross-hatch': {
    id: 'cross-hatch',
    name: 'Engraving cross-hatch',
    description:
      'Shadow built up in layers, as on a copperplate: the faintest shadow takes one direction of hatching, deeper shadow a second across it, and so on up to four, each with its own pen.',
    planar: true,
    family: 'shading',
    pens: [
      { slot: 'cross-hatch', label: 'Direction 1' },
      { slot: 'cross-hatch-2', label: 'Direction 2' },
      { slot: 'cross-hatch-3', label: 'Direction 3' },
      { slot: 'cross-hatch-4', label: 'Direction 4' },
    ],
    options: [
      { key: 'crossDirections', stateKey: 'crossDirections', default: 3, units: null, kind: 'number' },
      { key: 'crossSpacing', stateKey: 'crossSpacing', default: 1, units: 'mm', kind: 'number' },
      { key: 'crossStrokes', stateKey: 'crossStrokes', default: 'form', units: null, kind: 'choice', choices: ['form', 'ruled'], showIf: (o, c) => !c.horizon },
      { key: 'crossAngle', stateKey: 'crossAngle', default: 45, units: '°', kind: 'number', showIf: (o, c) => o.crossStrokes === 'ruled' && !c.horizon },
    ],
    defaults: {
      crossDirections: 3,
      // Samples; composite.js converts it from millimetres.
      crossSpacing: 3,
      crossStrokes: 'form',
      crossAngle: 45,
      azimuth: 315,
      altitude: SUN_ALTITUDE,
      zFactor: HILLSHADE_Z_FACTOR,
      toneGamma: 0.8,
      // Ground metres per sample; null means the run is one field unit.
      groundCellSize: null,
    },
    run(field, options) {
      const directions = crossHatching(field, litDarkness(field, options), options);
      return directions.map((polylines, k) => ({
        name: `cross-hatch-${k + 1}`,
        slot: k === 0 ? 'cross-hatch' : `cross-hatch-${k + 1}`,
        polylines,
      }));
    },
  },

  // The id is kept from when this was only ruled hatching, so saved settings and
  // links still find it.
  'hillshade-hatching': {
    id: 'hillshade-hatching',
    name: 'Shading (hatching or dots)',
    description:
      'Ink only where the ground is in shadow: lines whose spacing follows the tone, or dots whose density does. Level and sunlit ground stays white.',
    planar: true,
    // What the layer stack needs: grouping, the pen slots, and the settings a layer
    // carries (see layerOptions.js). `stateKey` is today's appState / PARAM_INFO key.
    family: 'shading',
    pens: [{ slot: 'hillshade-hatching', label: 'Shading' }],
    options: [
      { key: 'angle', stateKey: 'hatchAngle', default: 45, units: '°', kind: 'number', showIf: (o, c) => hatchStyle(o) && fixedAngle(o) && !c.horizon },
      { key: 'spacing', stateKey: 'hatchSpacing', default: 0.6, units: 'mm', kind: 'number', showIf: hatchStyle },
      { key: 'toneLevels', stateKey: 'hatchLevels', default: 4, units: null, kind: 'number', showIf: (o, c) => hatchStyle(o) && (c.horizon || fixedAngle(o)) },
      { key: 'toneStyle', stateKey: 'toneStyle', default: 'hatch', units: null, kind: 'choice', choices: ['hatch', 'dots'] },
      { key: 'hatchDirection', stateKey: 'hatchDirection', default: 'contour', units: null, kind: 'choice', choices: ['contour', 'fall', 'angle'], showIf: (o, c) => hatchStyle(o) && !c.horizon },
      { key: 'dotSpacing', stateKey: 'dotSpacing', default: 0.6, units: 'mm', kind: 'number', showIf: dotStyle },
      { key: 'dotLength', stateKey: 'dotLength', default: 0.05, units: 'mm', kind: 'number', showIf: dotStyle },
      { key: 'toneThreshold', stateKey: 'toneThreshold', default: 0.06, units: null, kind: 'number' },
    ],
    defaults: {
      toneStyle: 'hatch',
      hatchDirection: 'contour',
      angle: 45,
      // Samples; composite.js converts these from millimetres.
      spacing: 2,
      // Faintest-shadow spacing. Null means four times `spacing`, so it follows
      // the spacing in millimetres; a fixed default here was 8 *samples*, which
      // moved with the detail slider.
      maxSpacing: null,
      dotSpacing: 2,
      dotLength: 0.4,
      toneLevels: 4,
      toneThreshold: 0.06,
      toneGamma: 0.8,
      azimuth: 315,
      altitude: SUN_ALTITUDE,
      zFactor: HILLSHADE_Z_FACTOR,
      // Ground metres per sample; null means the run is one field unit.
      groundCellSize: null,
    },
    run(field, options) {
      const tone = litDarkness(field, options);
      const threshold = options.toneThreshold;

      if (options.toneStyle === 'dots') {
        const dots = stipple(tone, { spacing: options.dotSpacing, threshold });
        return [
          {
            name: 'dots',
            weight: 1,
            // Deliberately short: the short-stroke filter must leave these alone.
            dots: true,
            polylines: dotsAsPolylines(dots, options.dotLength),
          },
        ];
      }

      const polylines =
        options.hatchDirection === 'angle'
          ? ruledHatching(tone, {
              angle: options.angle,
              spacing: options.spacing,
              // Renamed at the registry boundary so it cannot collide with contour levels.
              levels: options.toneLevels,
              threshold,
              minRun: options.spacing,
            })
          : toneHatching(computeGradient(field), tone, {
              minSpacing: options.spacing,
              maxSpacing: Math.max(options.spacing, Number.isFinite(options.maxSpacing) ? options.maxSpacing : options.spacing * 4),
              threshold,
              direction: options.hatchDirection === 'fall' ? 'fall' : 'contour',
              minLength: options.spacing * 2,
              // Fall-line strokes are capped, or one runs the length of a valley.
              maxLength: options.hatchDirection === 'fall' ? options.spacing * 14 : Infinity,
            });

      return [{ name: 'hatching', weight: 1, polylines }];
    },
  },
};

/** Whether a schema entry is shown for `options` (state form) in `context` ({ horizon }); entries without `showIf` always are. */
export function optionVisible(option, options, context = {}) {
  return typeof option.showIf === 'function' ? !!option.showIf(options || {}, context) : true;
}

export const DEFAULT_ALGORITHM = 'ridgeline';

/** The algorithms a UI can offer, in a stable order. */
export function listAlgorithms() {
  return Object.values(ALGORITHMS).map(({ id, name, description, planar }) => ({
    id,
    name,
    description,
    planar,
  }));
}

export function getAlgorithm(id) {
  const algorithm = ALGORITHMS[id];
  if (!algorithm) {
    throw new Error(
      `Unknown algorithm "${id}"; expected one of ${Object.keys(ALGORITHMS).join(', ')}`
    );
  }
  return algorithm;
}

/**
 * Run an algorithm with its defaults filled in.
 *
 * @returns {Array<{name, polylines, weight}>}
 */
export function renderTerrain(field, id = DEFAULT_ALGORITHM, options = {}) {
  const algorithm = getAlgorithm(id);
  return algorithm.run(field, { ...algorithm.defaults, ...options });
}

export { chooseLevels };
