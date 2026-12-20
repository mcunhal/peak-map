import { describe, it, expect } from 'vitest';
import { normalizeLegacyHash, readHash, writeHash, withoutLinkParams, pitchFromHash } from './hash';
import { mapParamOf } from './hash';

describe('normalizeLegacyHash', () => {
  it('names a bare five-part MapLibre hash', () => {
    expect(normalizeLegacyHash('#12/40.33/-7.6/0/45')).toBe('#map=12/40.33/-7.6/0/45');
  });
  it('names a bare three-part hash', () => {
    expect(normalizeLegacyHash('#10/40/-7')).toBe('#map=10/40/-7');
  });
  it('leaves key=value hashes and empty hashes alone', () => {
    expect(normalizeLegacyHash('#map=12/40/-7/0/45')).toBe('#map=12/40/-7/0/45');
    expect(normalizeLegacyHash('#map=1/2/3&v=1')).toBe('#map=1/2/3&v=1');
    expect(normalizeLegacyHash('')).toBe('');
    expect(normalizeLegacyHash('#')).toBe('#');
  });
});

describe('readHash', () => {
  it('reads every field', () => {
    expect(readHash('#map=12/40/-7/0/45&v=1&b=abc1234&s=xyz&t=1')).toEqual({
      map: '12/40/-7/0/45', v: 1, b: 'abc1234', s: 'xyz', t: true,
    });
  });
  it('defaults missing fields', () => {
    expect(readHash('')).toEqual({ map: null, v: null, b: null, s: null, t: false });
    expect(readHash('#map=1/2/3')).toEqual({ map: '1/2/3', v: null, b: null, s: null, t: false });
  });
  it('keeps base64url characters and plus signs intact', () => {
    expect(readHash('#map=1/2/3&s=a-b_c').s).toBe('a-b_c');
    expect(readHash('#map=1/2/3&s=a+b').s).toBe('a+b');
  });
  it('ignores a non-numeric version', () => {
    expect(readHash('#map=1/2/3&v=x').v).toBeNull();
  });
});

describe('writeHash', () => {
  it('omits null fields and writes t=1 only when true', () => {
    expect(writeHash({ map: '1/2/3', v: 1, b: 'abc', s: 'xyz', t: true })).toBe('#map=1/2/3&v=1&b=abc&s=xyz&t=1');
    expect(writeHash({ map: '1/2/3', v: null, b: null, s: null, t: false })).toBe('#map=1/2/3');
  });
  it('round-trips through readHash', () => {
    const h = { map: '12/40/-7/0/45', v: 1, b: 'abc1234', s: 'a-b_c', t: true };
    expect(readHash(writeHash(h))).toEqual(h);
  });
});

describe('withoutLinkParams', () => {
  it('keeps map= only', () => {
    expect(withoutLinkParams('#map=1/2/3&v=1&b=x&s=y&t=1')).toBe('#map=1/2/3');
  });
  it('gives an empty hash when there is no map', () => {
    expect(withoutLinkParams('#v=1')).toBe('');
  });
});

describe('pitchFromHash', () => {
  it('reads the fifth field of map=', () => {
    expect(pitchFromHash('#map=12/40/-7/10/45')).toBe(45);
    expect(pitchFromHash('#map=12/40/-7/10/45.5&v=1')).toBe(45.5);
  });
  it('is 0 when absent or unnamed', () => {
    expect(pitchFromHash('#12/40/-7/10/45')).toBe(0);
    expect(pitchFromHash('#map=12/40/-7')).toBe(0);
    expect(pitchFromHash('')).toBe(0);
  });
});

describe('mapParamOf, as MapLibre writes the map= value', () => {
  it('rounds the zoom to hundredths and the centre to what the zoom can show', () => {
    expect(mapParamOf({ zoom: 11.304, lat: 40.321734, lng: -7.613598 })).toBe('11.3/40.3217/-7.6136');
  });
  it('adds the bearing when tilted or turned, and the pitch only when tilted', () => {
    expect(mapParamOf({ zoom: 9, lat: 40, lng: -7, bearing: 12.34 })).toBe('9/40/-7/12.3');
    expect(mapParamOf({ zoom: 9, lat: 40, lng: -7, bearing: 0, pitch: 39.6 })).toBe('9/40/-7/0/40');
  });
});
