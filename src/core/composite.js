/**
 * Turns a selection of algorithms into the layers that get plotted.
 *
 * More than one algorithm can share a sheet, and there are two ways to put them
 * there:
 *
 *   flat    every algorithm draws in plan view, one layer after another. They
 *           overlap as ink on paper overlaps, and nothing hides anything.
 *   draped  the planar algorithms are lifted onto the same displaced surface the
 *           ridge lines are drawn on, and hidden-line removed against it, so a
 *           contour wraps over the near face of a ridge and stops at its edge.
 *
 * Draping has to be one pass, not one per algorithm: occlusion is decided in
 * depth order, so the terrain rows and every draped line must be interleaved in
 * the same walk from the front of the field to the back. That is the whole
 * reason this lives here rather than inside the loop it replaces.
 *
 * This module is pure, and takes a height field rather than fetching one, so the
 * combination logic can be tested without a tile server. The rendering worker is
 * then only tiles in, SVG out.
 */
import { renderRidgelineScene } from './scene';
import { renderTerrain, getAlgorithm } from './algorithms/index';
import { seaPenOptions } from './algorithms/sea';
import { buildLayers } from './layers';
import { sheetRows, cutSea } from './heightField';
import { heightAt } from './variables';
import { LINE_STYLES } from './dash';
import { regionCellSizes, regionFromBbox } from '../dem/tileMath';
import { blurField } from './smooth';
import { cacheKey, memoOrCompute } from './renderCache';
import { optionsForLayer } from './layerOptions';
import { DEFAULT_PEN, layersFromLegacy, layerRecord } from './layerRecords';
import { maskCriteria, maskBitmap, maskedField } from './mask';

// Field-sized results (cuts, blurs) are kept few per owner; algorithm lines are not.
const BULKY = { bulky: true };
// A masked layer's copy of the surface: field-sized too, but one per masked layer (see createRenderCache).
const MASKED = { mask: true };

/** Lines cut to where a mask bitmap (one byte per field sample) is set. */
function clipToBitmap(polylines, bitmap, width, height) {
  if (!bitmap) return polylines;
  const out = [];
  for (const line of polylines) {
    let run = [];
    for (let i = 0; i < line.length; i += 2) {
      const x = Math.min(width - 1, Math.max(0, Math.round(line[i])));
      const y = Math.min(height - 1, Math.max(0, Math.round(line[i + 1])));
      if (bitmap[y * width + x]) {
        run.push(line[i], line[i + 1]);
      } else {
        if (run.length >= 4) out.push(run);
        run = [];
      }
    }
    if (run.length >= 4) out.push(run);
  }
  return out;
}

/** Options the app supplies in millimetres, with the default each falls back to. */
export const MILLIMETRE_OPTIONS = {
  heightScale: 26,
  separation: 4,
  spacing: 0.9,
  smoothSteps: 0.9,
  minStroke: 0.8,
  maxStroke: 3.5,
  gap: 1.2,
  // Shading: line spacing in the deepest and the faintest shadow, and dots.
  maxSpacing: 3.5,
  dotSpacing: 0.85,
  dotLength: 0.2,
  // Banded hachures: the gap between strokes along a band.
  hachureSpacing: 1.1,
  // Curvature streamlines: how far the ground is blurred before its bending is measured.
  // 3 mm, not less: measured on Serra da Estrela (A3), 1.5 mm gave strokes of
  // 4 mm median, a texture; 3 mm gave 6 mm strokes that follow the form.
  curvatureScale: 3,
  // Cast shadow: the gap between hatch lines in the shadow.
  shadowSpacing: 0.8,
  // Engraving cross-hatch: the gap between strokes of one direction.
  crossSpacing: 1,
  // Rock and scree: the grid strokes and dots are placed on, and a stroke's length.
  rockSpacing: 0.8,
  rockLength: 1.2,
  // Ridge and valley lines: the size of the forms found, and the shortest line kept.
  featureScale: 1.5,
  featureMinLength: 4,
  // Coastline: how much the coast is softened, and the smallest island outlined.
  coastSmoothing: 0.6,
  coastMinSize: 10,
  // Sea: the gap between wave lines when they are not joined to the ridge
  // rows, and how far they keep from the coast. The wave and motif sizes are
  // not here: they are used on paper, after placement, so they stay millimetres.
  seaSpacing: 3,
  seaCoastGap: 1,
  // Tanaka: how much arc the shade is averaged over, and the shortest stretch
  // allowed to change weight.
  tanakaWindow: 1.5,
  tanakaMinRun: 4,
};

/**
 * How far the terrain is low-passed before anything takes a slope of it, as a
 * Gaussian sigma in millimetres of paper.
 *
 * Millimetres rather than samples for the reason the table above exists: in
 * samples, raising the detail would shrink the filter and bring the grain back.
 * Half a millimetre is about one sample at the default detail on an A3, which
 * is enough to take out the DEM's pixel aliasing and well under anything a
 * 0.3mm pen can draw.
 */
const DEFAULT_SMOOTHING_MM = 0.5;


/**
 * The options each algorithm's lines depend on, for its cache key.
 *
 * The settings arrive as one bag shared by every algorithm, so keying on the
 * whole bag would re-run all of them when one slider moved. Each list is what
 * that algorithm (and the helpers it calls) reads, taken from the code, and
 * `compositeCache.test.js` sets every *other* algorithm's option to something
 * else and checks the lines do not move. Leaving a key out that is read gives
 * stale lines, so when an algorithm learns to read a new option, add it here;
 * an id missing from the table is keyed on everything. `groundCellSize` is left
 * out of every list on purpose: it is a function of the field the result is
 * cached under, not an independent setting.
 */
const CONTOUR_KEYS = ['count', 'interval', 'base', 'levels', 'chainTolerance', 'lineSmoothing', 'oceanLevel'];
const STREAMLINE_KEYS = ['separation', 'testFactor', 'stepSize', 'maxSteps', 'mode', 'minLength', 'minMagnitude', 'maxLines', 'recordSpacing'];
const LIGHT_KEYS = ['azimuth', 'altitude', 'zFactor', 'toneGamma'];
export const ALGORITHM_OPTION_KEYS = {
  ridgeline: ['rowCount', 'heightScale', 'oceanLevel', 'smoothSteps', 'occlude'],
  contours: CONTOUR_KEYS,
  'contours-by-level': [...CONTOUR_KEYS, 'indexEvery'],
  tanaka: [...CONTOUR_KEYS, ...LIGHT_KEYS, 'classes', 'useHillshade', 'tanakaWindow', 'tanakaMinRun'],
  streamlines: STREAMLINE_KEYS,
  'streamlines-contour': STREAMLINE_KEYS,
  curvature: [...STREAMLINE_KEYS, 'curvatureScale', 'curvatureThreshold', 'curvatureDirection'],
  hachures: [...STREAMLINE_KEYS, 'minStroke', 'maxStroke', 'gap', 'minSlope', 'maxSlope'],
  'hachures-lehmann': [...LIGHT_KEYS, 'hachureSpacing', 'bandInterval', 'minSlopeDeg', 'minRing', 'maxLength', 'gapFraction', 'shadowAt'],
  'cast-shadow': ['azimuth', 'zFactor', 'shadowAltitude', 'shadowFill', 'shadowSpacing', 'shadowAngle', 'shadowLine'],
  'cross-hatch': [...LIGHT_KEYS, 'crossDirections', 'crossSpacing', 'crossStrokes', 'crossAngle'],
  'rock-scree': ['cliffSlope', 'screeSlope', 'rockSpacing', 'rockLength', 'screeDensity', 'dotLength', 'rockSeed'],
  'ridges-valleys': ['featureShow', 'featureScale', 'featureThreshold', 'featureMinLength'],
  coastline: ['coastSmoothing', 'coastMinSize', 'coastEdges'],
  sea: [
    'oceanLevel', 'seaJoin', 'seaJoinEvery', 'seaRidgeRows', 'seaSpacing', 'seaCoastGap',
    'seaWaveStyle', 'seaWaveSize', 'seaSeed',
    'seaBoats', 'seaBoatSize', 'seaBoatSeeds', 'seaPeriscopes', 'seaPeriscopeSize', 'seaMonsters', 'seaMonsterSize', 'seaMonsterSeeds', 'seaMonsterSurround',
    'seaSharks', 'seaWhirlpools', 'seaWhales', 'seaSharkSize', 'seaWhirlpoolSize', 'seaWhaleSize',
    'seaWhirlTurns', 'seaWhirlArms', 'seaWhirlOpenness',
  ],
  drainage: ['riverCatchment', 'majorFactor', 'lakes', 'minLakeShare', 'flatTolerance', 'minRiverLength', 'smoothing'],
  'hillshade-hatching': [
    ...LIGHT_KEYS, 'stepSize', 'toneStyle', 'hatchDirection', 'angle', 'spacing', 'maxSpacing',
    'dotSpacing', 'dotLength', 'toneLevels', 'toneThreshold',
  ],
};

/**
 * The cache key of one algorithm's run, or null when an option it reads is not
 * plain data (a typed array, a function) and so cannot be compared by value.
 */
export function algorithmCacheKey(algorithmId, options) {
  const keys = ALGORITHM_OPTION_KEYS[algorithmId];
  const picked = {};
  if (keys) {
    for (const key of keys) if (options[key] !== undefined) picked[key] = options[key];
  } else {
    for (const key of Object.keys(options)) if (key !== 'groundCellSize') picked[key] = options[key];
  }
  const key = cacheKey(picked);
  return key === null ? null : `terrain:${algorithmId}:${key}`;
}

/**
 * @param {object}   args
 * @param {object}   args.field          - the height field to draw
 * @param {object}   args.mapper         - page mapper, which also fixes the mm scale
 * @param {Array}    [args.layers]       - the layers to draw, enabled only, in plotting
 *   order: {id, technique, options, pens}. `options` is the sheet's options with the
 *   layer's own on top, in request form (millimetres).
 * @param {object}   [args.sheetOptions] - what belongs to the sheet and not to one layer
 *   (ocean level, smoothing), and the defaults for the ridge lines a drape needs when
 *   no layer draws them
 * @param {string[]} [args.algorithmIds] - the old input, used when `layers` is absent
 * @param {object}   [args.algorithmOptions] - the old input: one shared bag
 * @param {object}   [args.pens]         - {terrain, tracks[], algorithmPens{}}
 * @param {Array}    [args.tracks]       - parsed GPX tracks
 * @param {boolean}  [args.drape]        - hang the planar algorithms on the relief
 * @param {object}   [args.cache]        - a `createRenderCache()`: the cut, the smoothing
 *   and each algorithm's lines are kept per field, so a change to one setting re-runs
 *   only what it touches. Without one nothing is kept.
 * @param {Array<{lat, lon}>} [args.points] - places to locate on the finished sheet
 * @param {Function} [args.onPoints]     - given, for each point, {x, y, visible,
 *   elevation} in page millimetres, or null off the field
 * @returns {Array} plot-ready layers, in page millimetres
 */
export function buildTerrainLayers({
  field: suppliedField,
  mapper,
  layers: suppliedLayers = null,
  sheetOptions: suppliedSheetOptions = null,
  algorithmIds,
  algorithmOptions = {},
  pens = {},
  tracks = [],
  trackMode = 'dotted',
  dotPitch = 0.9,
  dotLength = 0.3,
  drape = false,
  weightMode = 'passes',
  weightPasses = 3,
  points = [],
  onPoints = null,
  cache = null,
}) {
  const sheetOptions = suppliedLayers ? (suppliedSheetOptions || {}) : algorithmOptions;
  const layerList = suppliedLayers
    ? suppliedLayers.map((layer) => layerRecord(layer, pens))
    : layersFromLegacy(algorithmIds, algorithmOptions, pens);
  // The relief the drapes, the tracks and the located points are drawn on comes
  // from the first layer that is not planar. With none, the sheet's own options
  // and the ridge lines' defaults stand in.
  const reliefLayer = layerList.find((layer) => !getAlgorithm(layer.technique).planar);

  // The ocean is cut once, here, for the same reason sizes are converted here:
  // it is a property of the ground, and every algorithm has to read it the same
  // way. Left as an option each one honours for itself, only the ridge lines
  // did — the hachures, streamlines and hillshade hatching all reach the field
  // through `computeGradient`, which knows about nodata and nothing else, so
  // they drew five kilometres of Atlantic seabed while the ridges stopped at
  // the coast. Cutting the samples to nodata is what makes one setting mean the
  // same thing to all eight, and it needs no change inside any of them.
  //
  // It also fixes the contour interval: `chooseLevels` divides the range by the
  // contour count, and a range holding the ocean floor is two and a half times
  // the range of the land, so the sheet got half the contours it was set to.
  //
  // The dimensions are untouched, so the page mapper the caller built from the
  // original field still fits this one exactly.
  //
  // Kept per field, like everything below: cutting is a pass over every sample,
  // and its result is the owner the smoothing and the algorithms are kept under.
  const field = Number.isFinite(sheetOptions.oceanLevel)
    ? memoOrCompute(cache, suppliedField, `cutSea:${sheetOptions.oceanLevel}`, () =>
        cutSea(suppliedField, sheetOptions.oceanLevel), BULKY)
    : suppliedField;

  // Every setting with a size arrives in millimetres and is converted here.
  //
  // The algorithms work in field samples, which is right for them, but a sample
  // is not a fixed size: raising the detail makes samples smaller, so a relief
  // of "60 samples" silently shrank from 74mm of paper to 14mm as detail went
  // from 300 to 1600. Detail should decide how much the data resolves, and
  // nothing else. Converting at this boundary is what makes that true.
  const samplesPerMm = 1 / mapper.scale;
  const mm = (value, fallback) =>
    (Number.isFinite(value) ? value : fallback) * samplesPerMm;

  // Line count is a count, not a size, and it is asked of the *sheet*. The
  // field can be taller than the sheet, because the bottom edge is over-plotted
  // so that a peak sitting on it does not leave the paper beneath it blank.
  // Spreading the requested number of lines over the taller field would thin
  // them out on the page — the same silent failure the millimetre table above
  // exists to prevent, arriving from the other direction. Ask for enough lines
  // to cover the whole field at the pitch the sheet was promised.
  const overplotRatio = field.height / sheetRows(field);

  // The other size that is not a size in samples: the ground a sample covers.
  //
  // A slope is a rise over a run, and anything that lights the surface needs both
  // in the same units. The algorithms measure the run in samples, which is right
  // for drawing but wrong for shading, because a sample is hundreds of metres on
  // a zoomed-out sheet and tens on a zoomed-in one. Measured in samples the
  // gradient saturates, the surface normal lies down flat, and the hillshade
  // stops carrying any slope at all — so a mountain and a swell shade alike.
  //
  // Converting here, next to `samplesPerMm`, is the same move for the same reason:
  // the boundary is where the physical world is turned into samples, and the
  // algorithms should never have to know which sheet they are on.
  const region = field.region || (field.bbox ? regionFromBbox(field.bbox) : null);
  const groundCellSize = regionCellSizes(region, field.width, field.height);

  // One smoothed surface for everything: the planar algorithms, the ridge
  // lines, the relief the drapes are lifted onto and the tracks ride. It used to
  // be two — the planar algorithms read a blurred copy while the relief read the
  // raw field and smoothed each ridge line along its own row — so a draped
  // contour was computed on one surface and hung on another, and the two
  // disagreed by as much as the blur. See smooth.js for what the filter is for.
  const smoothingSigma = mm(sheetOptions.smoothing, DEFAULT_SMOOTHING_MM);
  const surface = smoothingSigma > 0
    ? memoOrCompute(cache, field, cacheKey(['blur', smoothingSigma]), () => blurField(field, smoothingSigma), BULKY)
    : field;

  /**
   * One algorithm's groups, from the cache when its own settings are unchanged.
   *
   * The groups are in field samples, before pens and before millimetres, and are
   * shared with every later render: nothing below may modify them. `toMm` builds
   * new arrays, and the drape walk (`projectFieldPolyline`) only reads them and
   * builds projected points.
   */
  const terrainGroups = (algorithmId, options, from = surface) =>
    memoOrCompute(cache, from, algorithmCacheKey(algorithmId, options), () =>
      renderTerrain(from, algorithmId, options));

  /**
   * The surface a layer draws on: the shared one, or for a masked layer a copy
   * with the masked samples cut to nodata. The copy is kept under the surface by
   * the mask's key, and is the owner its lines are kept under, so a changed mask
   * is a different owner and never finds the old lines. A mask that cannot be
   * keyed (not plain data) is rebuilt each time and keeps nothing.
   */
  const surfaces = new Map();
  const surfaceOf = (layer) => {
    if (!maskCriteria(layer.mask)) return surface;
    if (!surfaces.has(layer)) {
      const key = cacheKey(layer.mask);
      surfaces.set(layer, memoOrCompute(cache, surface, key === null ? null : `mask:${key}`, () =>
        maskedField(surface, maskBitmap(field, surface, layer.mask, groundCellSize, region)), MASKED));
    }
    return surfaces.get(layer);
  };

  /**
   * A layer's groups. A masked layer is normally drawn on a surface with the
   * masked samples cut to nodata; but the sea draws *on* nodata, so for it that
   * would turn every masked-out hill into water. It is drawn on the whole
   * surface instead, and its lines are cut to the mask afterwards, as the camera
   * view does for every technique.
   */
  function layerGroups(layer, options) {
    const { drawsOnNodata } = getAlgorithm(layer.technique);
    if (!drawsOnNodata || !maskCriteria(layer.mask)) {
      return terrainGroups(layer.technique, options, surfaceOf(layer));
    }
    const bitmap = maskBitmap(field, surface, layer.mask, groundCellSize, region);
    return terrainGroups(layer.technique, options, surface).map((group) => ({
      ...group,
      polylines: clipToBitmap(group.polylines, bitmap, field.width, field.height),
    }));
  }

  const trackDots = { dotPitch: mm(dotPitch, 0.9), dotLength: mm(dotLength, 0.3) };

  // Line styles are millimetres on paper, like every other size here, so they
  // convert against the same scale. Passing them through in millimetres would
  // make every dash shrink as the detail rose — the same silent failure the
  // table above exists to prevent.
  const styledTracks = tracks.map((track) => {
    const pattern = LINE_STYLES[track.lineStyle] || null;
    return pattern
      ? { ...track, pattern: pattern.map((mmValue) => mmValue * samplesPerMm) }
      : track;
  });

  /** One technique's settings from an option bag, with its own defaults underneath. */
  function optionsFromBag(technique, bag) {
    const { defaults } = getAlgorithm(technique);

    const sized = {};
    for (const [key, fallback] of Object.entries(MILLIMETRE_OPTIONS)) {
      if (bag[key] !== undefined) sized[key] = mm(bag[key], fallback);
    }

    const options = { ...defaults, ...bag, ...sized, groundCellSize };
    if (overplotRatio > 1 && Number.isFinite(options.rowCount)) {
      options.rowCount = Math.round(options.rowCount * overplotRatio);
    }
    // Integration step follows the separation, so it never needs its own setting.
    // An eighth keeps hachure cutting stable: a coarser step overshoots the gap
    // logic and triples the number of strokes.
    if (sized.separation) options.stepSize = Math.max(0.25, sized.separation / 8);
    if (sized.smoothSteps !== undefined) {
      options.smoothSteps = Math.max(0, Math.round(sized.smoothSteps));
    }
    return options;
  }

  const optionsFor = (layer) => {
    const options = optionsFromBag(layer.technique, layer.options);
    // The sea joins its lines to the relief's ridge rows, so it needs their count
    // (already stretched over any over-plot, as the relief draws them).
    if (layer.technique === 'sea' && reliefLayer) {
      options.seaRidgeRows = optionsFromBag(reliefLayer.technique, reliefLayer.options).rowCount;
    }
    // And the sheet on paper, to keep its boats off the over-plot below it, and
    // its pens' widths, which its motifs are drawn and cleared for.
    if (layer.technique === 'sea') {
      Object.assign(options, seaPenOptions(layer));
      options.seaBounds = {
        x0: mapper.offsetX, y0: mapper.offsetY,
        x1: mapper.offsetX + field.width * mapper.scale,
        y1: mapper.offsetY + sheetRows(field) * mapper.scale,
      };
    }
    return options;
  };

  // The relief's settings, which the drapes, the tracks and the located points
  // all share: the relief layer's own, or the sheet's under the ridge lines'
  // defaults when no layer draws one.
  const reliefOptions = () =>
    reliefLayer ? optionsFor(reliefLayer) : optionsFromBag('ridgeline', optionsForLayer(sheetOptions, null));

  /**
   * Algorithms that vary line weight return several groups. There are two ways
   * to honour that on a plotter, and they are not equivalent:
   *
   *   passes  draw the heavier groups more than once, so one pen renders the
   *           whole sheet. Costs plotting time.
   *   pen     give each group its own width, which needs the pens actually
   *           swapped between layers. Free, if you are willing to do that.
   *
   * Passes is the default, because a sheet plotted with one pen and no
   * intervention is the case that has to work.
   */
  function layersFromGroups(layer, groups, polylinesOf) {
    const pen = layer.pen;

    // A technique with several pens names each group's slot and gives it no
    // weight: every group is its own pen, at its own width, drawn once.
    if (groups.some((group) => group.slot)) {
      return groups
        .map((group) => {
          const own = layer.penFor(group.slot);
          return {
            id: layer.outId(group.name),
            label: layer.outId(group.name),
            penColor: own.color,
            penWidth: Number(own.width),
            penRef: layer.penRefFor(group.slot),
            polylines: polylinesOf(group),
            ...(group.dots ? { dots: true } : {}),
            ...(group.shapeOf ? { shapeOf: group.shapeOf } : {}),
          };
        })
        .filter((out) => out.polylines.length > 0);
    }

    if (groups.length === 1) {
      const polylines = polylinesOf(groups[0]);
      if (!polylines.length) return [];
      return [
        {
          id: layer.outId(layer.technique),
          label: layer.outId(layer.technique),
          penColor: pen.color,
          penWidth: Number(pen.width),
          penRef: layer.penRef,
          polylines,
          // Stipple is meant to be short; the short-stroke filter skips it.
          ...(groups[0].dots ? { dots: true } : {}),
        },
      ];
    }

    const byPasses = (weightMode || 'passes') === 'passes';
    const maxPasses = Math.max(1, Math.round(weightPasses || 3));

    return groups
      .map((group) => ({
        id: layer.outId(group.name),
        label: layer.outId(group.name),
        penColor: pen.color,
        penWidth: byPasses
          ? Number(pen.width)
          : Number((0.15 + group.weight * 0.35).toFixed(2)),
        passes: byPasses ? Math.max(1, Math.round(group.weight * maxPasses)) : 1,
        penRef: layer.penRef,
        ...(byPasses ? {} : { widthFromWeight: true }),
        polylines: polylinesOf(group),
      }))
      .filter((out) => out.polylines.length > 0);
  }

  // Reads the (possibly cached) lines and returns new arrays: it must stay that way.
  const toMm = (polylines) => polylines.map((line) => mapper.polylineToMm(line));

  /**
   * A layer's output layers. A technique with a `finish` (the sea) shapes its
   * lines on paper: it is handed them placed and in millimetres, and its own
   * groups are what get drawn.
   */
  function finishedLayers(layer, groups, mmOf) {
    const { finish } = getAlgorithm(layer.technique);
    if (!finish) return layersFromGroups(layer, groups, mmOf);
    const placed = groups.map((group) => ({ ...group, polylines: mmOf(group) }));
    return layersFromGroups(layer, finish(placed, optionsFor(layer)), (group) => group.polylines);
  }

  if (onPoints) onPoints(locate());

  return drape ? draped() : flat();

  /**
   * Where each point lands: on the relief where one is drawn or draped over,
   * flat where the sheet is. The height reported is the ground's own, before the
   * smoothing and the sea cut that shape the drawing.
   */
  function locate() {
    if (!points.length) return [];
    const place = (x, y) => (region ? region.sampleFromLngLat(field.width, field.height, x, y) : null);
    let onRelief = null;
    if (reliefLayer || drape) {
      onRelief = renderRidgelineScene(surface, {
        ...reliefOptions(),
        points,
        pointTolerance: mm(0.5, 0.5),
      }).points;
    }
    return points.map((point, i) => {
      const flatAt = place(point.lon, point.lat);
      if (!flatAt || !(flatAt.x >= 0 && flatAt.y >= 0 && flatAt.x <= field.width - 1 && flatAt.y <= field.height - 1)) {
        return null;
      }
      const drawn = onRelief ? onRelief[i] : { ...flatAt, visible: true };
      if (!drawn) return null;
      const [x, y] = mapper.toMm(drawn.x, drawn.y);
      return { x, y, visible: drawn.visible, elevation: heightAt(suppliedField, flatAt.x, flatAt.y) };
    });
  }

  /** Plan view: each algorithm drawn in turn, overlapping as ink does. */
  function flat() {
    const layers = [];
    let tracksDrawn = false;

    for (const layer of layerList) {
      const options = optionsFor(layer);

      // Only the relief layer carries the tracks: a second ridge-line layer
      // would draw every route again, over the first.
      if (layer === reliefLayer && tracks.length > 0) {
        // The ridgeline family needs terrain and tracks rendered together,
        // because a track is only hidden by terrain nearer than it.
        const scene = renderRidgelineScene(surface, {
          ...options,
          tracks: styledTracks,
          trackMode,
          ...trackDots,
        });
        // A masked relief layer keeps the tracks, which are hidden by the whole
        // terrain, and takes its own lines from the masked surface.
        const drawn = maskCriteria(layer.mask)
          ? { ...scene, terrain: renderRidgelineScene(surfaceOf(layer), options).terrain }
          : scene;
        layers.push(
          ...buildLayers(drawn, mapper, {
            terrainPen: layer.pen,
            trackPens: pens.tracks || [],
            terrainId: layer.outId(layer.technique),
            terrainPenRef: layer.penRef,
          })
        );
        tracksDrawn = true;
        continue;
      }

      const groups = layerGroups(layer, options);
      layers.push(
        ...finishedLayers(layer, groups, (group) => toMm(group.polylines))
      );
    }

    // Planar algorithms have no depth, so a track is simply drawn over the top.
    if (!tracksDrawn && tracks.length > 0) {
      layers.push(...flatTracks());
    }

    return layers;
  }

  /** Relief view: everything planar hung on the surface, and cut where it is hidden. */
  function draped() {
    // Whichever non-planar layer comes first supplies the relief. When none
    // is, the relief is still built — it just is not drawn, so the drapes are
    // occluded by ground that never reaches the paper.
    const planarLayers = layerList.filter((layer) => getAlgorithm(layer.technique).planar);

    // Group names are what the weighted algorithms layer by, so a drape keeps
    // its group's identity and each one can still take its own pen and passes.
    // The key carries the layer, because two layers of one technique make groups
    // with the same names and the scene hands drapes back by key.
    const drapeKey = (layer, groups, group) =>
      groups.length === 1 ? layer.id : `${layer.id}/${group.name}`;
    const drapes = [];
    const groupsByLayer = new Map();

    for (const layer of planarLayers) {
      const groups = layerGroups(layer, optionsFor(layer));
      groupsByLayer.set(layer, groups);
      for (const group of groups) {
        drapes.push({
          id: drapeKey(layer, groups, group),
          polylines: group.polylines,
          ...(group.seaLevel ? { seaLevel: true } : {}),
        });
      }
    }

    const scene = renderRidgelineScene(surface, {
      ...reliefOptions(),
      tracks: styledTracks,
      trackMode,
      ...trackDots,
      drapes,
      emitTerrain: Boolean(reliefLayer),
    });

    const occluded = new Map(scene.drapes.map((d) => [d.id, d.polylines]));

    // With no relief layer nothing of the terrain is emitted, so its pen and id
    // are never seen; they fall back as they always did.
    const layers = buildLayers(scene, mapper, {
      terrainPen: reliefLayer ? reliefLayer.pen : (pens.algorithmPens && pens.algorithmPens.ridgeline) || pens.terrain || DEFAULT_PEN,
      trackPens: pens.tracks || [],
      terrainId: reliefLayer ? reliefLayer.outId(reliefLayer.technique) : 'terrain',
      terrainPenRef: reliefLayer ? reliefLayer.penRef : 'algorithm:ridgeline',
    });

    for (const layer of planarLayers) {
      const groups = groupsByLayer.get(layer);
      layers.push(
        ...finishedLayers(layer, groups, (group) =>
          toMm(occluded.get(drapeKey(layer, groups, group)) || [])
        )
      );
    }

    // A second layer of ridge lines (the only non-planar technique) is not the
    // relief the drapes hang on; it is drawn as it is on a flat sheet, from its
    // own options, with no tracks. The old input cannot reach this: it has one.
    for (const layer of layerList) {
      if (layer === reliefLayer || getAlgorithm(layer.technique).planar) continue;
      layers.push(
        ...layersFromGroups(layer, terrainGroups(layer.technique, optionsFor(layer), surfaceOf(layer)), (group) =>
          toMm(group.polylines)
        )
      );
    }

    return layers;
  }

  /** Tracks with no relief to hide them: laid flat over whatever was drawn. */
  function flatTracks() {
    const scene = renderRidgelineScene(surface, {
      ...optionsFor(layerList[0]),
      heightScale: 0,
      rowCount: 1,
      occlude: false,
      tracks: styledTracks,
      trackMode: 'visible',
    });
    return buildLayers({ terrain: [], tracks: scene.tracks }, mapper, {
      trackPens: pens.tracks || [],
    });
  }
}
