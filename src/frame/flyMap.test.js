import { describe, it, expect } from 'vitest';
import {
  headingFromBearing, groundOffset, panCamera, followMapMove, centreAfterEdit, clearGround, tickEnd,
} from './flyMap';

const cam = { lng: -7.6, lat: 40.3, altitude: 2500, heading: 30, lookDown: 60, focalMm: 50 };
const at = (lng, lat, zoom = 10, bearing = 0) => ({ lng, lat, zoom, bearing });

describe('flyMap', () => {
  it('wraps a bearing into a heading', () => {
    expect(headingFromBearing(-90)).toBe(270);
    expect(headingFromBearing(370)).toBe(10);
    expect(headingFromBearing(0)).toBe(0);
  });

  it('moves the camera by the ground offset the centre moved by, heading and height unchanged', () => {
    const moved = panCamera(cam, { lng: -7.6, lat: 40.3 }, { lng: -7.5, lat: 40.35 });
    const a = groundOffset(cam, moved);
    const b = groundOffset({ lng: -7.6, lat: 40.3 }, { lng: -7.5, lat: 40.35 });
    // The offsets are measured at slightly different latitudes: within 0.1%.
    expect(Math.abs(a.east / b.east - 1)).toBeLessThan(0.001);
    expect(Math.abs(a.north / b.north - 1)).toBeLessThan(0.001);
    expect(moved.heading).toBe(30);
    expect(moved.altitude).toBe(2500);
  });

  it('returns the same camera when nothing moved', () => {
    expect(panCamera(cam, { lng: 1, lat: 2 }, { lng: 1, lat: 2 })).toBe(cam);
    expect(followMapMove(cam, at(-7.6, 40.3), at(-7.6, 40.3))).toBe(cam);
  });

  it('turns the heading with the bearing', () => {
    const next = followMapMove(cam, at(-7.6, 40.3, 10, 0), at(-7.6, 40.3, 10, -45));
    expect(next.heading).toBe(315);
    expect(next.lng).toBe(cam.lng);
  });

  it('leaves the camera alone when the zoom changed, even if the centre slid', () => {
    expect(followMapMove(cam, at(-7.6, 40.3, 10), at(-7.58, 40.31, 11))).toBe(cam);
  });

  it('pans and turns in one move', () => {
    const next = followMapMove(cam, at(-7.6, 40.3, 10, 0), at(-7.5, 40.3, 10, 90));
    expect(next.heading).toBe(90);
    expect(next.lng).toBeGreaterThan(cam.lng);
  });

  it('shifts the map centre by a camera edit', () => {
    const moved = { ...cam, lat: cam.lat + 0.01 };
    const c = centreAfterEdit({ lng: -7.5, lat: 40.2 }, cam, moved);
    expect(c.lat).toBeCloseTo(40.21, 6);
    expect(c.lng).toBeCloseTo(-7.5, 6);
  });

  it('raises the eye to ground + 10 and keeps a clear one', () => {
    expect(clearGround({ ...cam, altitude: 100 }, 1500).altitude).toBe(1510);
    expect(clearGround(cam, 1500)).toBe(cam);
    expect(clearGround({ ...cam, altitude: 100 }, null).altitude).toBe(100);
    expect(clearGround({ ...cam, altitude: 100 }, 1500.04).altitude).toBe(1510.1);
  });

  it('draws the tick up the screen when the map is turned to the heading', () => {
    const end = tickEnd({ x: 100, y: 100 }, 30, 30, 20);
    expect(end.x).toBeCloseTo(100, 6);
    expect(end.y).toBeCloseTo(80, 6);
    const east = tickEnd({ x: 0, y: 0 }, 90, 0, 10);
    expect(east.x).toBeCloseTo(10, 6);
    expect(east.y).toBeCloseTo(0, 6);
  });
});
