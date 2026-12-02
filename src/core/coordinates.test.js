import { describe, it, expect } from 'vitest';
import { parseCoordinates, formatCoordinate } from './coordinates';

const at = (text) => {
  const p = parseCoordinates(text);
  return p && [Number(p.lat.toFixed(4)), Number(p.lng.toFixed(4))];
};

describe('parseCoordinates', () => {
  it('reads decimal pairs, latitude first, however they are separated', () => {
    for (const text of ['40.3217, -7.6128', '40.3217 -7.6128', ' 40.3217;-7.6128 ', '40.3217,-7.6128']) {
      expect(at(text), text).toEqual([40.3217, -7.6128]);
    }
  });

  it('reads hemisphere letters, before or after, in either order', () => {
    expect(at('40.3217° N, 7.6128° W')).toEqual([40.3217, -7.6128]);
    expect(at('N 40.3217 W 7.6128')).toEqual([40.3217, -7.6128]);
    expect(at('7.6128W 40.3217N')).toEqual([40.3217, -7.6128]);
    expect(at('33.9° S 18.4° E')).toEqual([-33.9, 18.4]);
  });

  it('reads degrees, minutes and seconds', () => {
    expect(at(`40°19'18"N 7°36'46"W`)).toEqual([40.3217, -7.6128]);
    expect(at(`40° 19′ 18″ N, 7° 36′ 46″ W`)).toEqual([40.3217, -7.6128]);
    expect(at(`40°19.3'N 7°36.768'W`)).toEqual([40.3217, -7.6128]);
  });

  it('refuses what it cannot read rather than guessing', () => {
    for (const text of ['', 'Torre', '40.3', '91, 0', '0, 181', '40.3, -7.6, 12', '40N 41N', `40°70'N 7°W`, null]) {
      expect(parseCoordinates(text), String(text)).toBe(null);
    }
  });
});

describe('formatCoordinate', () => {
  it('writes decimal degrees with the hemisphere', () => {
    expect(formatCoordinate(40.32167, 'lat')).toBe('40.3217° N');
    expect(formatCoordinate(-7.61278, 'lon')).toBe('7.6128° W');
    expect(formatCoordinate(-33.9, 'lat')).toBe('33.9000° S');
    expect(formatCoordinate(18.4, 'lon')).toBe('18.4000° E');
  });

  it('writes degrees, minutes and seconds, carrying a rounded-up second', () => {
    expect(formatCoordinate(40.321667, 'lat', 'dms')).toBe(`40°19'18" N`);
    expect(formatCoordinate(-7.9999999, 'lon', 'dms')).toBe(`8°00'00" W`);
  });
});
