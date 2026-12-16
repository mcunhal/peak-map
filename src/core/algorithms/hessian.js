/**
 * The Hessian of the ground: how it bends, rather than how it slopes.
 *
 * Second differences amplify noise, so the surface is blurred first, by a
 * sigma in samples that doubles as the scale of the forms found: small finds
 * every spur, large only the range. The blur keeps a plane a plane up to the
 * edge of the data (`blurLinear`), and a cell next to a hole has no Hessian, so
 * the edge of the data is never read as a fold.
 *
 * The eigen-decomposition follows erzberg (https://github.com/sorny/erzberg,
 * MIT, `src/utils/builders/lines.js`, `buildCurvature` and `buildRidgeLines`,
 * read at 7c4c035): eigenvalues (tr ± √(tr² − 4 det)) / 2, and the
 * eigenvector from the better-conditioned row of the matrix.
 */
import { isNoData } from '../heightField';

/**
 * A Gaussian blur that leaves any plane exactly as it was, holes and edges
 * included.
 *
 * The shared blur (`blurGrid`) renormalises its weights where the window runs
 * off the data. That keeps it an average, but a lopsided one: on a plain slope
 * the blurred surface bends at the sheet's edge and round every hole, and to a
 * second difference that bend is as strong as a real crest, so every sheet
 * would be framed by false ridges. Here each pass reflects a run of data
 * through its end sample, f(a − k) = 2 f(a) − f(a + k), which continues a
 * straight line straight. Being separable, a plane passes through both passes
 * unchanged. Nodata stays nodata.
 */
export function blurLinear(data, width, height, sigma) {
  if (!(sigma > 0)) return data;
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float64Array(radius * 2 + 1);
  let total = 0;
  for (let k = -radius; k <= radius; ++k) {
    kernel[k + radius] = Math.exp(-(k * k) / (2 * sigma * sigma));
    total += kernel[k + radius];
  }
  const line = new Float64Array(Math.max(width, height));
  const out1 = new Float32Array(width * height);
  const out2 = new Float32Array(width * height);

  // One line of `count` samples starting at `start`, `stride` apart.
  const pass = (source, target, start, stride, count) => {
    for (let k = 0; k < count; ++k) line[k] = source[start + k * stride];
    let a = 0;
    while (a < count) {
      if (isNoData(line[a])) {
        target[start + a * stride] = line[a];
        a += 1;
        continue;
      }
      let b = a;
      while (b + 1 < count && !isNoData(line[b + 1])) b += 1;
      for (let i = a; i <= b; ++i) {
        let sum = 0;
        for (let k = -radius; k <= radius; ++k) {
          const j = i + k;
          let v;
          if (j < a) v = 2 * line[a] - line[Math.min(b, 2 * a - j)];
          else if (j > b) v = 2 * line[b] - line[Math.max(a, 2 * b - j)];
          else v = line[j];
          sum += v * kernel[k + radius];
        }
        target[start + i * stride] = sum / total;
      }
      a = b + 1;
    }
  };
  for (let y = 0; y < height; ++y) pass(data, out1, y * width, 1, width);
  for (let x = 0; x < width; ++x) pass(out1, out2, x, width, height);
  return out2;
}

/**
 * @param {object} field - a height field
 * @param {number} sigma - blur before differencing, in samples (0 for none)
 * @returns {{width, height, hxx, hxy, hyy, valid, smoothed}} per sample, in
 *   metres per sample squared; `valid` is 0 where any of the 3 x 3 is nodata
 */
export function hessianField(field, sigma) {
  const { width, height } = field;
  const smoothed = sigma > 0 ? blurLinear(field.data, width, height, sigma) : field.data;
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

