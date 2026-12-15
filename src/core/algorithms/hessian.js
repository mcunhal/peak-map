/**
 * The Hessian of the ground: how it bends, rather than how it slopes.
 *
 * Second differences amplify noise, so the surface is blurred first, by a
 * sigma in samples that doubles as the scale of the forms found: small finds
 * every spur, large only the range. The blur is the nodata-aware Gaussian every
 * algorithm already shares (`blurGrid`), and a cell next to a hole has no
 * Hessian, so the edge of the data is never read as a fold.
 *
 * The eigen-decomposition follows erzberg (https://github.com/sorny/erzberg,
 * MIT, `src/utils/builders/lines.js`, `buildCurvature` and `buildRidgeLines`,
 * read at 7c4c035): eigenvalues (tr ± √(tr² − 4 det)) / 2, and the
 * eigenvector from the better-conditioned row of the matrix.
 */
import { isNoData } from '../heightField';
import { blurGrid } from '../smooth';

/**
 * @param {object} field - a height field
 * @param {number} sigma - blur before differencing, in samples (0 for none)
 * @returns {{width, height, hxx, hxy, hyy, valid, smoothed}} per sample, in
 *   metres per sample squared; `valid` is 0 where any of the 3 x 3 is nodata
 */
export function hessianField(field, sigma) {
  const { width, height } = field;
  const smoothed = sigma > 0 ? blurGrid(field.data, width, height, sigma) : field.data;
  const n = width * height;
  const hxx = new Float32Array(n);
  const hxy = new Float32Array(n);
  const hyy = new Float32Array(n);
  const valid = new Uint8Array(n);

  for (let y = 1; y < height - 1; ++y) {
    for (let x = 1; x < width - 1; ++x) {
      const i = y * width + x;
      const c = smoothed[i];
      const l = smoothed[i - 1];
      const r = smoothed[i + 1];
      const u = smoothed[i - width];
      const d = smoothed[i + width];
      const ul = smoothed[i - width - 1];
      const ur = smoothed[i - width + 1];
      const dl = smoothed[i + width - 1];
      const dr = smoothed[i + width + 1];
      if (isNoData(c) || isNoData(l) || isNoData(r) || isNoData(u) || isNoData(d)
        || isNoData(ul) || isNoData(ur) || isNoData(dl) || isNoData(dr)) continue;
      hxx[i] = l + r - 2 * c;
      hyy[i] = u + d - 2 * c;
      hxy[i] = (dr - dl - ur + ul) / 4;
      valid[i] = 1;
    }
  }
  return { width, height, hxx, hxy, hyy, valid, smoothed };
}

/**
 * Eigenvalues and one eigenvector of [[a, b], [b, c]], written into `out`.
 *
 * `out.lo` and `out.hi` are the eigenvalues, lo ≤ hi. `which` picks the vector:
 * 'lo' or 'hi' by value, 'strong' or 'weak' by magnitude (the same on a crest
 * and in a basin). The vector is unit length with no particular sign.
 */
export function eigenInto(a, b, c, which, out) {
  const tr = a + c;
  const det = a * c - b * b;
  const disc = Math.sqrt(Math.max(0, tr * tr - 4 * det));
  const lo = (tr - disc) / 2;
  const hi = (tr + disc) / 2;
  let lam;
  if (which === 'lo') lam = lo;
  else if (which === 'hi') lam = hi;
  else if (which === 'strong') lam = Math.abs(hi) >= Math.abs(lo) ? hi : lo;
  else lam = Math.abs(hi) < Math.abs(lo) ? hi : lo;

  let vx;
  let vy;
  if (Math.abs(b) > 1e-12) {
    if (Math.abs(lam - a) >= Math.abs(lam - c)) {
      vx = b;
      vy = lam - a;
    } else {
      vx = lam - c;
      vy = b;
    }
  } else {
    // Already diagonal: the axes are the principal directions.
    const alongX = Math.abs(a - lam) < Math.abs(c - lam);
    vx = alongX ? 1 : 0;
    vy = alongX ? 0 : 1;
  }
  const m = Math.hypot(vx, vy);
  out.lo = lo;
  out.hi = hi;
  out.x = m > 0 ? vx / m : 0;
  out.y = m > 0 ? vy / m : 0;
  return out;
}

/** A value at quantile `q` (0..1) of `values` where `valid`, or 0 when there are none. */
export function quantile(values, valid, q) {
  const kept = [];
  for (let i = 0; i < values.length; ++i) if (valid[i]) kept.push(values[i]);
  if (!kept.length) return 0;
  const sorted = Float32Array.from(kept).sort();
  return sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))];
}

