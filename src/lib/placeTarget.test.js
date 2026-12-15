import { describe, it, expect } from 'vitest';
import { placeTarget, POINT_ZOOM } from './placeTarget';

describe('placeTarget', () => {
  it('turns a boundingbox of strings, [south, north, west, east], into bounds', () => {
    const place = { lat: '45.83', lon: '6.86', boundingbox: ['45.8', '45.9', '6.8', '6.9'] };
    expect(placeTarget(place)).toEqual({ bounds: [[6.8, 45.8], [6.9, 45.9]] });
  });

  it('falls back to the point at a fixed zoom without a box', () => {
    expect(placeTarget({ lat: '45.83', lon: '6.86' })).toEqual({ center: [6.86, 45.83], zoom: POINT_ZOOM });
  });

  it('falls back to the point when the box is malformed', () => {
    expect(placeTarget({ lat: '1', lon: '2', boundingbox: ['x', '1', '2', '3'] }))
      .toEqual({ center: [2, 1], zoom: POINT_ZOOM });
    expect(placeTarget({ lat: '1', lon: '2', boundingbox: ['1', '2'] }))
      .toEqual({ center: [2, 1], zoom: POINT_ZOOM });
  });

  it('is null for nothing usable', () => {
    expect(placeTarget(null)).toBeNull();
    expect(placeTarget({})).toBeNull();
    expect(placeTarget({ lat: 'a', lon: 'b' })).toBeNull();
  });
});
