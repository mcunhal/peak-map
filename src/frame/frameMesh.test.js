import { describe, it, expect } from 'vitest';
import { gridMesh, farRing, drapeLines, segmentsFor, sampleToLocal } from './frameMesh';
import { NODATA } from '../core/heightField';
import { regionFromBbox } from '../dem/tileMath';
import { lngLatToLocal } from './frameCamera';

const bbox = { west: 10, south: 46, east: 10.2, north: 46.2 };
const origin = { lng: 10.1, lat: 46.1, scaleLat: 46.1 };
const grid = (w, h, b = bbox) => ({ bbox: b, width: w, height: h });
const ramp = (w, h) => Float32Array.from({ length: w * h }, (_, i) => (i % w) * 10 + Math.floor(i / w));
const vertex = (m, i) => [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]];

describe('gridMesh', () => {
  it('places the corner samples where the region maps them', () => {
    const g = grid(5, 4);
    const m = gridMesh({ grid: g, heights: ramp(5, 4), origin });
    expect(m.positions.length).toBe(5 * 4 * 3);
    const region = regionFromBbox(bbox);
    const check = (v, sx, sy) => {
      const { lng, lat } = region.sampleToLngLat(5, 4, sx, sy);
      const [ex, ey] = lngLatToLocal(lng, lat, origin);
      const [x, y] = vertex(m, v);
      expect(Math.abs(x - ex)).toBeLessThan(1e-3 * Math.abs(ex) + 1e-3);
      expect(Math.abs(y - ey)).toBeLessThan(1e-3 * Math.abs(ey) + 1e-3);
    };
    check(0, 0, 0);
    check(4, 4, 0);
    check(15, 0, 3);
    check(19, 4, 3);
    // north-west corner is west and north of the south-east one
    expect(vertex(m, 0)[0]).toBeLessThan(vertex(m, 19)[0]);
    expect(vertex(m, 0)[1]).toBeGreaterThan(vertex(m, 19)[1]);
    expect(vertex(m, 6)[2]).toBe(10 + 1);
    expect(m.indices.length).toBe(4 * 3 * 2 * 3);
  });

  it('step 2 gives about a quarter of the triangles and keeps the last row and column', () => {
    const w = 33;
    const full = gridMesh({ grid: grid(w, w), heights: ramp(w, w), origin });
    const half = gridMesh({ grid: grid(w, w), heights: ramp(w, w), origin, step: 2 });
    expect(half.indices.length / full.indices.length).toBeCloseTo(0.25, 2);
    const last = vertex(half, half.positions.length / 3 - 1);
    expect(last[2]).toBe(32 * 10 + 32);
    // odd count: the last sample is still included
    const odd = gridMesh({ grid: grid(6, 6), heights: ramp(6, 6), origin, step: 2 });
    expect(vertex(odd, odd.positions.length / 3 - 1)[2]).toBe(5 * 10 + 5);
  });

  it('a nodata sample removes exactly the triangles touching it', () => {
    const h = ramp(5, 5);
    h[2 * 5 + 2] = NODATA; // interior: touches 6 triangles
    const m = gridMesh({ grid: grid(5, 5), heights: h, origin });
    expect(m.indices.length / 3).toBe(32 - 6);
    for (const i of m.indices) expect(i).not.toBe(12);
    const c = ramp(5, 5);
    c[0] = NODATA; // corner: touches 1 or 2 triangles of the cell
    const mc = gridMesh({ grid: grid(5, 5), heights: c, origin });
    expect(mc.indices.length / 3).toBeLessThan(32);
    for (const i of mc.indices) expect(i).not.toBe(0);
  });
});

describe('farRing', () => {
  const far = { ...grid(20, 20, { west: 9.9, south: 45.9, east: 10.3, north: 46.3 }), heights: ramp(20, 20) };
  const near = grid(10, 10, { west: 10.0, south: 46.0, east: 10.2, north: 46.2 });
  it('drops far triangles inside near and keeps the rest', () => {
    const all = gridMesh({ grid: far, heights: far.heights, origin });
    const ring = farRing(far, near, origin);
    expect(ring.indices.length).toBeLessThan(all.indices.length);
    expect(ring.indices.length).toBeGreaterThan(0);
    // far cells are 0.02 deg: near covers cells 5..14 of 19, about 10x10 cells = 200 triangles
    const dropped = (all.indices.length - ring.indices.length) / 3;
    expect(dropped).toBeGreaterThan(150);
    expect(dropped).toBeLessThanOrEqual(200);
    // no kept triangle lies wholly inside near
    const region = regionFromBbox(near.bbox);
    for (let t = 0; t < ring.indices.length; t += 3) {
      let inside = 0;
      for (let k = 0; k < 3; k++) {
        const [x, y] = vertex(ring, ring.indices[t + k]);
        const lng = origin.lng + x / (111320 * Math.cos((origin.scaleLat * Math.PI) / 180));
        const lat = origin.lat + y / 110574;
        const p = region.fromLngLat(10, 10, lng, lat);
        if (p.x >= 0 && p.x <= 10 && p.y >= 0 && p.y <= 10) inside++;
      }
      expect(inside).toBeLessThan(3);
    }
  });
  it('keeps everything when near is elsewhere', () => {
    const away = grid(10, 10, { west: 20, south: 40, east: 20.2, north: 40.2 });
    const all = gridMesh({ grid: far, heights: far.heights, origin });
    expect(farRing(far, away, origin).indices.length).toBe(all.indices.length);
  });
});

describe('drapeLines', () => {
  const g = grid(6, 6);
  const h = ramp(6, 6); // z = 10*x + y
  it('takes z at integer samples and interpolates between', () => {
    const [s] = drapeLines([[1, 2, 2, 2, 2.5, 3.5]], g, h, origin);
    expect(s.length).toBe(9);
    expect(s[2]).toBeCloseTo(12);
    expect(s[5]).toBeCloseTo(22);
    expect(s[8]).toBeCloseTo(10 * 2.5 + 3.5);
    const [x, y] = sampleToLocal(g, 1, 2, origin);
    expect(s[0]).toBeCloseTo(x, 3);
    expect(s[1]).toBeCloseTo(y, 3);
  });
  it('splits at nodata and drops short strips', () => {
    const hh = ramp(6, 6);
    hh[2 * 6 + 3] = NODATA; // sample (3, 2)
    const line = [0, 2, 1, 2, 2, 2, 3, 2, 4, 2, 5, 2];
    // points x=2 (weights on x=2 only? exact integer: no weight on (3,2)), x=3 and x=4 touches? x=4 exact: no
    const strips = drapeLines([line], g, hh, origin);
    expect(strips.map((s) => s.length / 3)).toEqual([3, 2]);
    // a point at x=2.5 touches the hole: split there
    const split = drapeLines([[0, 2, 1, 2, 2.5, 2, 4, 2, 5, 2]], g, hh, origin);
    expect(split.map((s) => s.length / 3)).toEqual([2, 2]);
    expect(drapeLines([[0, 2, 2.5, 2, 5, 2]], g, hh, origin)).toEqual([]);
  });
});

describe('segmentsFor', () => {
  it('pairs consecutive points of each strip', () => {
    const a = Float32Array.from([0, 0, 0, 1, 1, 1, 2, 2, 2]);
    const b = Float32Array.from([5, 5, 5, 6, 6, 6]);
    const seg = segmentsFor([a, b]);
    expect(seg.length).toBe(3 * 6);
    expect(Array.from(seg.subarray(0, 6))).toEqual([0, 0, 0, 1, 1, 1]);
    expect(Array.from(seg.subarray(6, 12))).toEqual([1, 1, 1, 2, 2, 2]);
    expect(Array.from(seg.subarray(12))).toEqual([5, 5, 5, 6, 6, 6]);
    expect(segmentsFor([]).length).toBe(0);
  });
});
