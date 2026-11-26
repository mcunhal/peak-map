/**
 * Low-pass filters for the field, and corner cutting for lines.
 *
 * The field is point-sampled from a DEM whose pixels are about the size of a
 * sample — 0.44 to 0.86 of one on the sheets measured in the 2026-11 review — so
 * every sample picks up whichever source pixel it happens to land on. Ridge
 * lines smooth their own rows and never show it. Everything that takes a
 * derivative does: slope, aspect, a hillshade and the gradient flow all amplify
 * that pixel noise, and it came out as the grain in the hachures, the flicker
 * in Tanaka and the stripes in the hatching. Filtering once, at the boundary,
 * fixes all of them together.
 */
import { createHeightField, isNoData, NODATA } from './heightField';

/**
 * Separable Gaussian blur, aware of nodata.
 *
 * A hole is skipped and the remaining weights renormalised, so the coast and the
 * edge of a failed tile keep their position rather than bleeding inwards, and a
 * nodata sample stays nodata.
 *
 * @param {object} field - a height field
 * @param {number} sigma - standard deviation in samples; zero or less returns the field
 * @returns {object} a new height field with the same geometry
 */
export function blurField(field, sigma) {
  if (!(sigma > 0)) return field;
  return createHeightField({
    width: field.width,
    height: field.height,
    data: blurGrid(field.data, field.width, field.height, sigma),
    bbox: field.bbox,
    region: field.region,
    sheetHeight: field.sheetHeight,
  });
}

/** The same blur over a bare row-major grid. */
export function blurGrid(data, width, height, sigma) {
  if (!(sigma > 0)) return data;
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float64Array(radius * 2 + 1);
  for (let i = -radius; i <= radius; ++i) {
    kernel[i + radius] = Math.exp(-(i * i) / (2 * sigma * sigma));
  }

  const pass = (source, horizontal) => {
    const out = new Float32Array(width * height);
    for (let y = 0; y < height; ++y) {
      for (let x = 0; x < width; ++x) {
        const centre = source[y * width + x];
        if (isNoData(centre)) {
          out[y * width + x] = NODATA;
          continue;
        }
        let sum = 0;
        let weight = 0;
        for (let i = -radius; i <= radius; ++i) {
          const xx = horizontal ? x + i : x;
          const yy = horizontal ? y : y + i;
          if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
          const value = source[yy * width + xx];
          if (isNoData(value)) continue;
          sum += value * kernel[i + radius];
          weight += kernel[i + radius];
        }
        out[y * width + x] = sum / weight;
      }
    }
    return out;
  };

  return pass(pass(data, true), false);
}

/**
 * Chaikin corner cutting on a flat [x0, y0, x1, y1, ...] polyline.
 *
 * Marching squares and grid-stepped flow both produce lines that turn at every
 * cell. Two rounds of cutting take the staircase out without moving the line
 * more than a quarter of a cell. Open lines keep their end points, so a
 * contour still meets the sheet edge where it did; closed ones stay closed.
 */
export function chaikin(line, iterations = 2) {
  let points = line;
  for (let k = 0; k < iterations; ++k) {
    if (points.length < 6) return points;
    const n = points.length;
    const closed = points[0] === points[n - 2] && points[1] === points[n - 1];
    const next = closed ? [] : [points[0], points[1]];
    for (let i = 0; i + 2 < n; i += 2) {
      next.push(
        0.75 * points[i] + 0.25 * points[i + 2],
        0.75 * points[i + 1] + 0.25 * points[i + 3],
        0.25 * points[i] + 0.75 * points[i + 2],
        0.25 * points[i + 1] + 0.75 * points[i + 3]
      );
    }
    if (closed) next.push(next[0], next[1]);
    else next.push(points[n - 2], points[n - 1]);
    points = next;
  }
  return points;
}

/** Arc length of a flat polyline. */
export function arcLength(line) {
  let total = 0;
  for (let i = 2; i < line.length; i += 2) {
    total += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
  }
  return total;
}
