import { describe, it, expect } from 'vitest';
import { sampleDims, farDims, frameFieldKeys, buildFrameResponse } from './frameJob';

const range = (zoom, x0, y0, x1, y1) => ({
  zoom, x0, y0, x1, y1, bbox: { west: 1, east: 2, south: 3, north: 4 },
});

describe('sampleDims', () => {
  it('is 256 per tile with no downsample when small', () => {
    expect(sampleDims(range(10, 5, 5, 8, 7))).toEqual({ width: 1024, height: 768, factor: 1 });
  });
  it('downsamples by an integer factor to fit the longer side', () => {
    const d = sampleDims(range(10, 0, 0, 11, 5)); // 3072 x 1536
    expect(d.factor).toBe(2);
    expect(d).toEqual({ width: 1536, height: 768, factor: 2 });
    const e = sampleDims(range(10, 0, 0, 7, 7)); // 2048 square
    expect(e.factor).toBe(2);
    expect(e.width).toBe(1024);
  });
  it('honours a custom cap', () => {
    expect(sampleDims(range(3, 0, 0, 0, 0), 100).factor).toBe(3);
  });
});

describe('farDims', () => {
  it('is 256 across, height by the tile aspect', () => {
    expect(farDims(range(7, 0, 0, 3, 1))).toEqual({ width: 256, height: 128 });
    expect(farDims(range(7, 0, 0, 1, 3))).toEqual({ width: 256, height: 512 });
  });
});

describe('frameFieldKeys', () => {
  it('differ by source, kind and range, and not by key order', () => {
    const area = { near: range(10, 1, 1, 2, 2), far: range(7, 0, 0, 1, 1) };
    const a = frameFieldKeys('s', area);
    expect(a.near).not.toEqual(a.far);
    expect(frameFieldKeys('t', area).near).not.toEqual(a.near);
    expect(frameFieldKeys('s', { ...area, near: range(10, 1, 1, 3, 2) }).near).not.toEqual(a.near);
    expect(frameFieldKeys('s', area)).toEqual(a);
  });
});

describe('buildFrameResponse', () => {
  const field = (data) => ({ width: 2, height: 2, bbox: { west: 0 }, data: Float32Array.from(data) });
  it('copies the heights so the memoised fields are never detached', () => {
    const n = field([1, 2, 3, 4]);
    const f = field([5, 6, 7, 8]);
    const { result, transfer } = buildFrameResponse({
      near: n, far: f, layers: [{ id: 'a' }], range: { minHeight: 1, maxHeight: 8 }, key: 'k', factor: 2,
    });
    expect(result.near.heights).not.toBe(n.data);
    expect(result.near.heights.buffer).not.toBe(n.data.buffer);
    expect([...result.near.heights]).toEqual([1, 2, 3, 4]);
    expect([...result.far.heights]).toEqual([5, 6, 7, 8]);
    expect(transfer).toEqual([result.near.heights.buffer, result.far.heights.buffer]);
    expect(result).toMatchObject({
      key: 'k', layers: [{ id: 'a' }], range: { min: 1, max: 8 },
      near: { width: 2, height: 2, bbox: { west: 0 }, downsample: 2 },
      far: { width: 2, height: 2 },
    });
    expect([...n.data]).toEqual([1, 2, 3, 4]);
  });
});
