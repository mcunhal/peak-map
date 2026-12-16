/**
 * Curvature streamlines: even strokes that wrap the form.
 *
 * After erzberg's Curvature mode (https://github.com/sorny/erzberg, MIT,
 * `docs/Draw-Modes.md` §14 and `src/utils/builders/lines.js` `buildCurvature`,
 * read at 7c4c035). The strokes follow a principal direction of the ground's
 * Hessian rather than its slope:
 *
 *   across  the direction of strongest bending, so lines hoop round a ridge
 *           and across a valley, like the burin lines of an engraving.
 *   along   the direction of weakest bending, so strokes comb out along
 *           ridges and valleys.
 *
 * Both are chosen by magnitude, so a mode means the same on a crest and in a
 * basin. The strength is always the stronger curvature, as in erzberg: on a
 * ridge the weaker one is zero, so a threshold on it would erase "along" exactly
 * where it means most.
 *
 * Two things differ from erzberg. The spacing is peak-map's Jobard–Lefer
 * (`evenlySpacedStreamlines`), seeded from each accepted line, so the strokes
 * keep the same even separation the other streamlines have. And the direction
 * is interpolated as a tensor: the three Hessian terms are sampled bilinearly
 * and decomposed at the point, so there is no eigenvector sign to flip between
 * neighbouring samples. The line keeps its own heading.
 *
 * Ground that barely bends is left white: below `threshold` times the 98th
 * percentile of the strength, taken from the data so the setting means the same
 * on any sheet (AGENTS, "Fixed slope ranges for hachures").
 */
import { evenlySpacedStreamlines } from './streamlines';
import { hessianField, eigenInto, quantile } from './hessian';

/**
 * A direction function over a Hessian field, for `evenlySpacedStreamlines`.
 *
 * @param {object} hessian - from `hessianField`
 * @param {'across'|'along'} direction
 */
export function curvatureDirection(hessian, direction = 'across') {
  const { width, height, hxx, hxy, hyy, valid } = hessian;
  const which = direction === 'along' ? 'weak' : 'strong';
  const eig = { lo: 0, hi: 0, x: 0, y: 0 };
  return (x, y, out) => {
    if (!(x >= 0 && y >= 0 && x <= width - 1 && y <= height - 1)) return false;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = x0 + 1 < width ? x0 + 1 : width - 1;
    const y1 = y0 + 1 < height ? y0 + 1 : height - 1;
    const i00 = y0 * width + x0;
    const i10 = y0 * width + x1;
    const i01 = y1 * width + x0;
    const i11 = y1 * width + x1;
    if (!valid[i00] || !valid[i10] || !valid[i01] || !valid[i11]) return false;
    const tx = x - x0;
    const ty = y - y0;
    const w00 = (1 - tx) * (1 - ty);
    const w10 = tx * (1 - ty);
    const w01 = (1 - tx) * ty;
    const w11 = tx * ty;
    const a = hxx[i00] * w00 + hxx[i10] * w10 + hxx[i01] * w01 + hxx[i11] * w11;
    const b = hxy[i00] * w00 + hxy[i10] * w10 + hxy[i01] * w01 + hxy[i11] * w11;
    const c = hyy[i00] * w00 + hyy[i10] * w10 + hyy[i01] * w01 + hyy[i11] * w11;
    eigenInto(a, b, c, which, eig);
    const strength = Math.max(Math.abs(eig.lo), Math.abs(eig.hi));
    if (!(strength > 1e-12)) return false;
    out.x = eig.x;
    out.y = eig.y;
    out.magnitude = strength;
    return true;
  };
}

/** The strongest curvature per sample, for the threshold. */
function strengthOf(hessian) {
  const { hxx, hxy, hyy, valid } = hessian;
  const eig = { lo: 0, hi: 0, x: 0, y: 0 };
  const out = new Float32Array(hxx.length);
  for (let i = 0; i < out.length; ++i) {
    if (!valid[i]) continue;
    eigenInto(hxx[i], hxy[i], hyy[i], 'strong', eig);
    out[i] = Math.max(Math.abs(eig.lo), Math.abs(eig.hi));
  }
  return out;
}

/**
 * @param {object} field - the (already smoothed) surface
 * @param {object} options - sizes in samples
 * @param {number} options.separation - between strokes
 * @param {number} [options.curvatureScale] - Gaussian sigma before differencing
 * @param {number} [options.curvatureThreshold] - share of the 98th percentile of strength
 * @param {'across'|'along'} [options.curvatureDirection]
 * @returns {Array} polylines in field samples
 */
export function curvatureStreamlines(field, options = {}) {
  const {
    curvatureScale = 2,
    curvatureThreshold = 0.15,
    curvatureDirection: direction = 'across',
  } = options;
  const hessian = hessianField(field, curvatureScale);
  const reference = quantile(strengthOf(hessian), hessian.valid, 0.98);
  if (!(reference > 0)) return [];

  // The streamlines take their size from this and nothing else.
  const shape = { width: field.width, height: field.height };
  return evenlySpacedStreamlines(shape, {
    ...options,
    direction: curvatureDirection(hessian, direction),
    minMagnitude: Math.max(0, curvatureThreshold) * reference,
  });
}
