/**
 * Cast shadow: where the sun reaches the ground, and where it does not.
 *
 * After erzberg's Shadow Line and Shadow Hatch (https://github.com/sorny/erzberg,
 * MIT, `docs/Draw-Modes.md` §33, §34 and §36, and `src/utils/sunHours.js`
 * `accumulateSample` and `litField`, read at 7c4c035).
 *
 * The other lit techniques shade by the angle between the ground and the light
 * alone (`computeDarkness`), so a valley floor behind a high ridge is as bright
 * as open plain. This adds what stands between the ground and the sun. A sample
 * is lit when nothing blocks the sun and it faces the sun at all, so the dark
 * region holds both cast shadow and the faces turned away.
 *
 * **The sweep.** Walk the field from the sun's side, carrying one number per
 * sample: the height the shadow has reached there,
 *
 *     S = max(e, S_upstream − d · tan(altitude))
 *
 * where `d` is the ground distance of one step toward the sun. A sample is in
 * shadow when the incoming shadow is above it. One pass, O(samples).
 *
 * erzberg's sweep assumes square cells of one size. Here a sample is not square
 * and its size changes by row (a tilted sheet, and far more so the camera
 * view's rows of depth), so each step is worked out in ground metres from that
 * row's cell size. The walk still follows whichever field axis the sun leans
 * on hardest in samples, so the upstream point lies between two neighbours of
 * the row or column already done.
 *
 * Heights are exaggerated by the same factor as every lit algorithm's
 * (`HILLSHADE_Z_FACTOR`), so the shadow and the shading agree about the relief.
 */
import { NODATA, isNoData, createHeightField } from '../heightField';
import { computeGradient } from '../derived';
import { blurGrid, chaikin } from '../smooth';
import { marchSquares } from './contours';
import { mergePolylines } from '../optimize';
import { toneHatching, ruledHatching } from './tone';

/** A per-row reader for one axis of a cell size: a number, or one value per row. */
function cellReader(cellSize, axis, height) {
  const value = cellSize && typeof cellSize === 'object' && !ArrayBuffer.isView(cellSize) && !Array.isArray(cellSize)
    ? cellSize[axis]
    : cellSize;
  if ((Array.isArray(value) || ArrayBuffer.isView(value)) && value.length === height) {
    return (y) => (value[y] > 0 ? value[y] : 1);
  }
  return Number.isFinite(value) && value > 0 ? () => value : () => 1;
}

function median(read, height) {
  const values = [];
  for (let y = 0; y < height; ++y) values.push(read(y));
  values.sort((a, b) => a - b);
  return values[values.length >> 1] || 1;
}

/**
 * 1 where the ground is in direct sun, 0 where it is not, NODATA without ground.
 *
 * @param {object} field
 * @param {object} options
 * @param {number} options.azimuth  - degrees clockwise from the top of the field
 * @param {number} options.altitude - degrees above the horizon; at or below 0 nothing is lit
 * @param {number} [options.zFactor] - vertical exaggeration
 * @param {number|object} [options.cellSize] - ground metres per sample, as `computeGradient` takes it
 * @returns {{width, height, data: Float32Array}}
 */
export function litField(field, { azimuth = 315, altitude = 30, zFactor = 1, cellSize = 1 } = {}) {
  const { width, height } = field;
  const n = width * height;
  const lit = new Float32Array(n);
  for (let i = 0; i < n; ++i) lit[i] = isNoData(field.data[i]) ? NODATA : 0;
  if (!(altitude > 0)) return { width, height, data: lit };

  const cellX = cellReader(cellSize, 'x', height);
  const cellY = cellReader(cellSize, 'y', height);
  const a = (azimuth * Math.PI) / 180;
  const alt = (altitude * Math.PI) / 180;
  // Toward the sun, in ground units: +x is to the right, and the top of the
  // field (-y) is azimuth 0, as in `computeHillshade`.
  const gx = Math.sin(a);
  const gy = -Math.cos(a);
  const tanAlt = Math.tan(Math.min(alt, Math.PI / 2 - 1e-6));
  const lx = Math.cos(alt) * gx;
  const ly = Math.cos(alt) * gy;
  const lz = Math.sin(alt);

  const gradient = computeGradient(field, { cellSize });
  const data = field.data;
  const S = new Float64Array(n);

  // The sun's lean in samples decides the walk: along rows of the field when it
  // leans more on y, along columns when more on x.
  const byRows = Math.abs(gy) / median(cellY, height) >= Math.abs(gx) / median(cellX, height);

  const visit = (i, incoming) => {
    const e = data[i];
    if (isNoData(e)) {
      // A hole neither casts nor receives: the shadow passes straight through.
      S[i] = incoming;
      return;
    }
    const z = e * zFactor;
    S[i] = z > incoming ? z : incoming;
    // Something nearer the sun is in the way. A millimetre of slack, or ground
    // exactly at the tip of a shadow is lost to rounding (tan 45° is not 1).
    if (z < incoming - 1e-3) return;
    if (!gradient.valid[i]) return;
    // And the ground has to face the sun at all.
    const facing = -gradient.dzdx[i] * zFactor * lx - gradient.dzdy[i] * zFactor * ly + lz;
    if (facing > 0) lit[i] = 1;
  };

  const between = (s0, s1, t) => {
    if (s0 === -Infinity || s1 === -Infinity) return s0 > s1 ? s0 : s1;
    return s0 + (s1 - s0) * t;
  };

  if (byRows) {
    const step = gy >= 0 ? 1 : -1;
    const ay = Math.max(1e-9, Math.abs(gy));
    const first = step > 0 ? height - 1 : 0;
    for (let y = first; y >= 0 && y < height; y -= step) {
      const up = y + step;
      const inside = up >= 0 && up < height;
      // One row toward the sun: this much ground in y, and so this much in x.
      const groundY = cellY(y);
      const offset = (groundY * gx) / ay / cellX(y);
      const drop = (groundY / ay) * tanAlt;
      for (let x = 0; x < width; ++x) {
        let incoming = -Infinity;
        if (inside) {
          const fx = x + offset;
          const x0 = Math.floor(fx);
          const t = fx - x0;
          const s0 = x0 >= 0 && x0 < width ? S[up * width + x0] : -Infinity;
          const s1 = x0 + 1 >= 0 && x0 + 1 < width ? S[up * width + x0 + 1] : -Infinity;
          incoming = between(s0, s1, t) - drop;
        }
        visit(y * width + x, incoming);
      }
    }
  } else {
    const step = gx >= 0 ? 1 : -1;
    const ax = Math.max(1e-9, Math.abs(gx));
    const first = step > 0 ? width - 1 : 0;
    for (let x = first; x >= 0 && x < width; x -= step) {
      const up = x + step;
      const inside = up >= 0 && up < width;
      for (let y = 0; y < height; ++y) {
        let incoming = -Infinity;
        if (inside) {
          const groundX = cellX(y);
          const fy = y + (groundX * gy) / ax / cellY(y);
          const y0 = Math.floor(fy);
          const t = fy - y0;
          const s0 = y0 >= 0 && y0 < height ? S[y0 * width + up] : -Infinity;
          const s1 = y0 + 1 >= 0 && y0 + 1 < height ? S[(y0 + 1) * width + up] : -Infinity;
          incoming = between(s0, s1, t) - (groundX / ax) * tanAlt;
        }
        visit(y * width + x, incoming);
      }
    }
  }

  return { width, height, data: lit };
}

/**
 * The shadow as lines: its edge, and hatching inside it.
 *
 * The lit field is a step, so it is blurred by a sample before anything is
 * traced through it; otherwise the edge is a staircase of the samples. The
 * line is its half level, and the hatching fills where the blurred shadow is
 * past half, so the two meet.
 *
 * @param {object} field - the smoothed surface
 * @param {object} options - sizes in samples
 * @param {number} options.shadowSpacing - between hatch lines
 * @param {'contour'|'angle'|'none'} [options.shadowFill]
 * @param {number} [options.shadowAngle] - degrees, for a fixed-angle fill
 * @param {boolean} [options.shadowLine]
 * @param {boolean} [options.cameraView] - a fixed angle is not on the ground there; fill along the contours
 * @returns {{hatch: Array, line: Array}}
 */
export function castShadow(field, options = {}) {
  const {
    azimuth = 315,
    shadowAltitude = 30,
    zFactor = 1,
    groundCellSize = null,
    shadowSpacing = 3,
    shadowFill = 'contour',
    shadowAngle = 45,
    shadowLine = true,
  } = options;
  const lit = litField(field, { azimuth, altitude: shadowAltitude, zFactor, cellSize: groundCellSize || 1 });
  const soft = { width: lit.width, height: lit.height, data: blurGrid(lit.data, lit.width, lit.height, 1) };

  const line = shadowLine
    ? mergePolylines(marchSquares(soft, 0.5), 0.01).map((l) => chaikin(l, 2))
    : [];

  let hatch = [];
  const fill = shadowFill === 'angle' && options.cameraView ? 'contour' : shadowFill;
  if (fill !== 'none' && shadowSpacing > 0) {
    const shade = new Float32Array(soft.data.length);
    for (let i = 0; i < shade.length; ++i) shade[i] = isNoData(soft.data[i]) ? NODATA : 1 - soft.data[i];
    const tone = { width: soft.width, height: soft.height, data: shade };
    hatch = fill === 'angle'
      ? ruledHatching(tone, { angle: shadowAngle, spacing: shadowSpacing, levels: 1, threshold: 0.5, minRun: shadowSpacing })
      // Along the contours of the ground blurred by one gap, as erzberg's form
      // strokes are: a shadow falls across valley floors, where the raw slope
      // turns at every sample.
      : toneHatching(computeGradient(createHeightField({ width: field.width, height: field.height, data: blurGrid(field.data, field.width, field.height, shadowSpacing) })), tone, {
          minSpacing: shadowSpacing,
          maxSpacing: shadowSpacing,
          threshold: 0.5,
          direction: 'contour',
          minLength: shadowSpacing * 2,
        });
  }
  return { hatch, line };
}
