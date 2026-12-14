/**
 * Frame mode's geometry as plain typed arrays (no three): the terrain grids as
 * triangle meshes and the draft lines draped on them. Everything is in local
 * metres around an origin (x east, y north, z = the raw elevation, absolute);
 * `frameCamera`'s `origin` must be the one passed in, since it carries the
 * `scaleLat` the worker's region scales by.
 *
 * A grid is `{ bbox, width, height }` and its heights are row-major, row 0
 * north, one per sample CENTRE. Where a sample lies on the Earth is the
 * region's own `sampleToLngLat` (the mapping `buildHeightField` filled the
 * heights from), so the latitude is interpolated in Web-Mercator space, not
 * linearly.
 */
import { regionFromBbox } from '../dem/tileMath';
import { isNoData } from '../core/heightField';
import { lngLatToLocal, localToLngLat } from './frameCamera';

const regions = new WeakMap();
function regionOf(grid) {
  let region = regions.get(grid.bbox);
  if (!region) {
    region = regionFromBbox(grid.bbox);
    regions.set(grid.bbox, region);
  }
  return region;
}

/** Local metres [x, y] of field sample (sx, sy), fractional allowed, at pixel centres. */
export function sampleToLocal(grid, sx, sy, origin) {
  const { lng, lat } = regionOf(grid).sampleToLngLat(grid.width, grid.height, sx, sy);
  return lngLatToLocal(lng, lat, origin);
}

function sampleIndices(count, step) {
  const out = [];
  for (let i = 0; i < count; i += step) out.push(i);
  if (out[out.length - 1] !== count - 1) out.push(count - 1);
  return out;
}

/**
 * @returns {{positions: Float32Array, indices: Uint32Array}} a vertex every
 * `step` samples (last row and column included), two triangles per cell,
 * none that uses a nodata vertex. Nodata vertices sit at z = 0 and are unused.
 * `drop(positions, a, b, c)`, when given (by `farRing`), returns true to omit a triangle.
 */
function buildMesh(grid, heights, origin, step, drop) {
  const cols = sampleIndices(grid.width, step);
  const rows = sampleIndices(grid.height, step);
  const nc = cols.length;
  const nr = rows.length;
  const positions = new Float32Array(nc * nr * 3);
  const valid = new Uint8Array(nc * nr);
  for (let r = 0; r < nr; r++) {
    for (let c = 0; c < nc; c++) {
      const v = r * nc + c;
      const z = heights[rows[r] * grid.width + cols[c]];
      const [x, y] = sampleToLocal(grid, cols[c], rows[r], origin);
      positions[v * 3] = x;
      positions[v * 3 + 1] = y;
      if (!isNoData(z)) {
        positions[v * 3 + 2] = z;
        valid[v] = 1;
      }
    }
  }
  const tris = [];
  const push = (a, b, c) => {
    if (!(valid[a] && valid[b] && valid[c])) return;
    if (drop && drop(positions, a, b, c)) return;
    tris.push(a, b, c);
  };
  for (let r = 0; r < nr - 1; r++) {
    for (let c = 0; c < nc - 1; c++) {
      const a = r * nc + c;
      const b = a + 1;
      const d = a + nc;
      const e = d + 1;
      push(a, d, b);
      push(b, d, e);
    }
  }
  return { positions, indices: Uint32Array.from(tris) };
}

export function gridMesh({ grid, heights, origin, step = 1 }) {
  return buildMesh(grid, heights, origin, Math.max(1, Math.floor(step)), null);
}

/**
 * The far grid's mesh without the triangles wholly inside `near`'s bbox, so the
 * near and far meshes do not overlap and z-fight. The far vertices stay exact
 * (no shift down); a triangle straddling the near edge is kept, so the far mesh
 * runs a little under the near one at the seam.
 * `far` and `near` are frame-job grids `{bbox, width, height, heights}`; a vertex
 * is inside when it maps into the near field's [0,width]x[0,height] extent.
 */
export function farRing(far, near, origin, step = 1) {
  const nearRegion = regionOf(near);
  const insideNear = (x, y) => {
    const { lng, lat } = localToLngLat(x, y, origin);
    const p = nearRegion.fromLngLat(near.width, near.height, lng, lat);
    return p.x >= 0 && p.x <= near.width && p.y >= 0 && p.y <= near.height;
  };
  const drop = (pos, a, b, c) =>
    insideNear(pos[a * 3], pos[a * 3 + 1]) &&
    insideNear(pos[b * 3], pos[b * 3 + 1]) &&
    insideNear(pos[c * 3], pos[c * 3 + 1]);
  return buildMesh(far, far.heights, origin, Math.max(1, Math.floor(step)), drop);
}

const clampIdx = (v, max) => Math.min(max, Math.max(0, v));

/**
 * Field-coordinate polylines (flat [x0, y0, x1, y1, ...] in samples) as local
 * metre line strips, each a Float32Array of x,y,z. z is the bilinear height at
 * the fractional sample position. A point whose bilinear neighbours include
 * nodata is dropped and splits the line; strips under two points are dropped.
 */
export function drapeLines(polylines, grid, heights, origin) {
  const { width, height } = grid;
  const strips = [];
  const heightAt = (sx, sy) => {
    const x = clampIdx(sx, width - 1);
    const y = clampIdx(sy, height - 1);
    const x0 = Math.min(Math.floor(x), width - 2 >= 0 ? width - 2 : 0);
    const y0 = Math.min(Math.floor(y), height - 2 >= 0 ? height - 2 : 0);
    const x1 = Math.min(x0 + 1, width - 1);
    const y1 = Math.min(y0 + 1, height - 1);
    const fx = x - x0;
    const fy = y - y0;
    const h00 = heights[y0 * width + x0];
    const h10 = heights[y0 * width + x1];
    const h01 = heights[y1 * width + x0];
    const h11 = heights[y1 * width + x1];
    // A neighbour only matters when it carries weight, so a point exactly on a
    // valid sample next to a hole still drapes.
    if ((isNoData(h00) && (1 - fx) * (1 - fy) > 0) || (isNoData(h10) && fx * (1 - fy) > 0) ||
        (isNoData(h01) && (1 - fx) * fy > 0) || (isNoData(h11) && fx * fy > 0)) return null;
    const w00 = (1 - fx) * (1 - fy);
    const w10 = fx * (1 - fy);
    const w01 = (1 - fx) * fy;
    const w11 = fx * fy;
    return (w00 ? h00 * w00 : 0) + (w10 ? h10 * w10 : 0) + (w01 ? h01 * w01 : 0) + (w11 ? h11 * w11 : 0);
  };
  const flush = (run) => {
    if (run.length >= 6) strips.push(Float32Array.from(run));
  };
  for (const line of polylines) {
    let run = [];
    for (let i = 0; i + 1 < line.length; i += 2) {
      const z = heightAt(line[i], line[i + 1]);
      if (z === null) {
        flush(run);
        run = [];
        continue;
      }
      const [x, y] = sampleToLocal(grid, line[i], line[i + 1], origin);
      run.push(x, y, z);
    }
    flush(run);
  }
  return strips;
}

/** Line strips as one Float32Array of segment pairs (a0 b0 a1 b1...), for LineSegments. */
export function segmentsFor(strips) {
  let count = 0;
  for (const s of strips) count += Math.max(0, s.length / 3 - 1);
  const out = new Float32Array(count * 6);
  let o = 0;
  for (const s of strips) {
    for (let i = 0; i + 5 < s.length; i += 3) {
      out.set(s.subarray(i, i + 6), o);
      o += 6;
    }
  }
  return out;
}

/** Most triangles in the near mesh before it is decimated. */
export const MAX_NEAR_TRIANGLES = 1_000_000;

/** Smallest step that keeps a width x height grid within the triangle budget (2 per cell). */
export function meshStepFor(width, height, maxTriangles = MAX_NEAR_TRIANGLES) {
  return Math.max(1, Math.ceil(Math.sqrt((2 * width * height) / maxTriangles)));
}
