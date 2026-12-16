/**
 * Engraving cross-hatch: shadow built up in layers of hatching, one direction
 * on top of another as the shadow deepens.
 *
 * After erzberg's Engraving mode (https://github.com/sorny/erzberg, MIT,
 * `docs/Draw-Modes.md` §12 and `src/utils/builders/light.js` `buildEngraving`
 * and `engravingByForm`, read at 7c4c035). Up to four directions; direction k
 * of L is drawn where the darkness is at least (k + 1) / (L + 1), so the
 * faintest shadow takes one layer and the deepest all of them. Each direction
 * has its own pen, as a copperplate engraver might cut each pass with a
 * different burin.
 *
 * Two kinds of stroke:
 *
 *   form   evenly spaced streamlines (Jobard–Lefer) that bend with the ground:
 *          the first along the contours, the second down the fall line, the
 *          third and fourth across the fall line at 45° either way. The
 *          directions come from the ground blurred by one gap, so a stroke
 *          follows a region of shade rather than every grain of it.
 *   ruled  straight rules at the angle, then 90°, 45° and 135° from it, as on
 *          an etched plate. Only in the map view: in the camera view a straight
 *          line in the field is not straight on the ground, so it uses form.
 *
 * The darkness is peak-map's own (`computeDarkness`): zero on level ground and
 * on faces turned to the light, from the one sun every lit technique shares. It
 * replaces erzberg's `1 − n·l`, which inks a plain mid-grey (AGENTS, "Shade
 * means darkness against level ground").
 */
import { createHeightField, isNoData } from '../heightField';
import { computeGradient, sampleGrid, sampleGradientInto } from '../derived';
import { blurGrid } from '../smooth';
import { evenlySpacedStreamlines } from './streamlines';
import { ruledHatching } from './tone';

/** Turns from downhill for the form strokes: along the contour, down, and ±45°. */
const FORM_TURNS = [Math.PI / 2, 0, Math.PI / 4, -Math.PI / 4];
/** A cap on the strokes of one direction, so a dense setting cannot hang. */
const MAX_LINES = 20000;
/** Offsets from the set angle for the ruled strokes, in degrees. */
const RULED_OFFSETS = [0, 90, 45, 135];

/** The darkness each direction starts at: (k + 1) / (L + 1). */
export function crossThresholds(count) {
  const n = Math.max(1, Math.min(4, Math.round(count)));
  return Array.from({ length: n }, (_, k) => (k + 1) / (n + 1));
}

/**
 * @param {object} field - the smoothed surface
 * @param {object} tone  - darkness grid in 0..1 (from the one light)
 * @param {object} options - sizes in samples
 * @param {number} options.crossSpacing - between strokes of one direction
 * @param {number} [options.crossDirections] - 1 to 4
 * @param {'form'|'ruled'} [options.crossStrokes]
 * @param {number} [options.crossAngle] - degrees, for ruled strokes
 * @param {boolean} [options.cameraView]
 * @returns {Array<Array>} one list of polylines per direction, lightest first
 */
export function crossHatching(field, tone, options = {}) {
  const {
    crossSpacing = 3,
    crossDirections = 3,
    crossStrokes = 'form',
    crossAngle = 45,
  } = options;
  if (!(crossSpacing > 0)) throw new Error('Cross-hatch spacing must be positive');
  const thresholds = crossThresholds(crossDirections);
  const ruled = crossStrokes === 'ruled' && !options.cameraView;

  if (ruled) {
    return thresholds.map((threshold, k) =>
      ruledHatching(tone, {
        angle: crossAngle + RULED_OFFSETS[k],
        spacing: crossSpacing,
        levels: 1,
        threshold,
        minRun: crossSpacing,
      }));
  }

  const blurred = createHeightField({
    width: field.width,
    height: field.height,
    data: blurGrid(field.data, field.width, field.height, crossSpacing),
  });
  const gradient = computeGradient(blurred);
  const scratch = { dx: 0, dy: 0 };

  return thresholds.map((threshold, k) => {
    const cos = Math.cos(FORM_TURNS[k]);
    const sin = Math.sin(FORM_TURNS[k]);
    // Downhill turned by the direction's angle, and only where the shadow is deep
    // enough for this direction: the stroke stops where the ground lightens.
    const direction = (x, y, out) => {
      const t = sampleGrid(tone, x, y);
      if (isNoData(t) || t < threshold) return false;
      if (!sampleGradientInto(gradient, x, y, scratch)) return false;
      const m = Math.hypot(scratch.dx, scratch.dy);
      if (!(m > 1e-9)) return false;
      const ux = -scratch.dx / m;
      const uy = -scratch.dy / m;
      out.x = ux * cos - uy * sin;
      out.y = ux * sin + uy * cos;
      out.magnitude = t;
      return true;
    };
    return evenlySpacedStreamlines(gradient, {
      separation: crossSpacing,
      stepSize: Math.max(0.25, crossSpacing / 8),
      minLength: crossSpacing * 2,
      // Fixed here rather than read from the options bag, which every
      // technique shares: its cache key would have to carry it.
      maxLines: MAX_LINES,
      direction,
    });
  });
}
