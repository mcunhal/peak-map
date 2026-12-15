import { describe, it, expect } from 'vitest';
import { applyFlyGesture } from './flyGestures';
import { MAX_PITCH } from '../dem/horizonRegion';
import { focalToFov } from './flyCamera';

const cam = (over = {}) => ({ lng: -7.6, lat: 40.3, altitude: 1500, heading: 10, lookDown: 30, focalMm: 35, ...over });
const flat = (g) => () => g;
const M_LAT = 111320;
const M_LNG = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);

describe('look', () => {
  it('turns 0.3 degrees per px as applyGesture does, and wraps', () => {
    expect(applyFlyGesture(cam(), { type: 'look', dx: 10, dy: 0 }).camera.heading).toBeCloseTo(7);
    expect(applyFlyGesture(cam({ heading: 1 }), { type: 'look', dx: 10, dy: 0 }).camera.heading).toBeCloseTo(358);
    expect(applyFlyGesture(cam({ heading: 359 }), { type: 'look', dx: -10, dy: 0 }).camera.heading).toBeCloseTo(2);
  });
  it('looks down 0.3 degrees per px, held to [0, MAX_PITCH], without moving', () => {
    const c = cam();
    expect(applyFlyGesture(c, { type: 'look', dx: 0, dy: 30 }).camera.lookDown).toBeCloseTo(39);
    expect(applyFlyGesture(c, { type: 'look', dx: 0, dy: 5000 }).camera.lookDown).toBe(MAX_PITCH);
    expect(applyFlyGesture(c, { type: 'look', dx: 0, dy: -5000 }).camera.lookDown).toBe(0);
    const r = applyFlyGesture(c, { type: 'look', dx: 5, dy: 5 }).camera;
    expect([r.lng, r.lat, r.altitude, r.focalMm]).toEqual([c.lng, c.lat, c.altitude, c.focalMm]);
  });
});

describe('move', () => {
  it('grabs the ground: drag right moves the camera left (heading 0: west)', () => {
    const r = applyFlyGesture(cam({ heading: 0 }), { type: 'move', dx: 10, dy: 0, metresPerPx: 5 }).camera;
    expect((r.lng - -7.6) * M_LNG(40.3)).toBeCloseTo(-50, 3);
    expect(r.lat).toBeCloseTo(40.3, 9);
  });
  it('drag down moves the camera forward along the heading', () => {
    const r = applyFlyGesture(cam({ heading: 90 }), { type: 'move', dx: 0, dy: 10, metresPerPx: 5 }).camera;
    expect((r.lng - -7.6) * M_LNG(40.3)).toBeCloseTo(50, 3);
    expect((r.lat - 40.3) * M_LAT).toBeCloseTo(0, 3);
  });
  it('keeps the altitude on open ground', () => {
    expect(applyFlyGesture(cam(), { type: 'move', dx: 30, dy: -20, metresPerPx: 7 }, { groundAt: flat(100) }).camera.altitude).toBe(1500);
  });
});

describe('fly', () => {
  it('goes forward a quarter of the height above the ground per 100 of wheel up', () => {
    const c = cam({ heading: 0, altitude: 1100 });
    const r = applyFlyGesture(c, { type: 'fly', deltaY: -100 }, { groundAt: flat(100) }).camera;
    expect((r.lat - c.lat) * M_LAT).toBeCloseTo(250, 3);
    expect(r.altitude).toBe(1100);
  });
  it('goes back with wheel down, and is slower nearer the ground, down to 50 m a notch', () => {
    const at = (altitude) => applyFlyGesture(cam({ heading: 0, altitude }), { type: 'fly', deltaY: 100 }, { groundAt: flat(100) }).camera;
    expect((at(1100).lat - 40.3) * M_LAT).toBeCloseTo(-250, 3);
    expect((at(500).lat - 40.3) * M_LAT).toBeCloseTo(-100, 3);
    // 25 m by the share of the height, but never under the 50 m floor.
    expect((at(200).lat - 40.3) * M_LAT).toBeCloseTo(-50, 3);
  });
});

describe('climb', () => {
  it('scales the height above the ground by 2^(-deltaY/500)', () => {
    const c = cam({ altitude: 1100 });
    expect(applyFlyGesture(c, { type: 'climb', deltaY: -500 }, { groundAt: flat(100) }).camera.altitude).toBeCloseTo(2100);
    expect(applyFlyGesture(c, { type: 'climb', deltaY: 500 }, { groundAt: flat(100) }).camera.altitude).toBeCloseTo(600);
  });
  it('lowering stops at ground + 10', () => {
    const r = applyFlyGesture(cam({ altitude: 130 }), { type: 'climb', deltaY: 100000 }, { groundAt: flat(100) });
    expect(r.camera.altitude).toBe(110);
  });
  it('works on the altitude itself with no ground known', () => {
    expect(applyFlyGesture(cam({ altitude: 1000 }), { type: 'climb', deltaY: -500 }).camera.altitude).toBeCloseTo(2000);
  });
});

describe('height', () => {
  it('puts the eye that far above the ground at the foot, never closer than 10 m', () => {
    expect(applyFlyGesture(cam(), { type: 'height', metres: 400 }, { groundAt: flat(100) }).camera.altitude).toBe(500);
    expect(applyFlyGesture(cam(), { type: 'height', metres: 2 }, { groundAt: flat(100) }).camera.altitude).toBe(110);
    expect(applyFlyGesture(cam(), { type: 'height', metres: 400 }).camera.altitude).toBe(400);
  });
});

describe('lens', () => {
  it('sets the focal length, held to the lens range', () => {
    expect(applyFlyGesture(cam(), { type: 'lens', focalMm: 135 }).camera.focalMm).toBe(135);
    const wide = applyFlyGesture(cam(), { type: 'lens', focalMm: 1 }).camera.focalMm;
    const tele = applyFlyGesture(cam(), { type: 'lens', focalMm: 90000 }).camera.focalMm;
    expect(focalToFov(wide)).toBeCloseTo(120);
    expect(focalToFov(tele)).toBeCloseTo(1.5);
  });
  it('changes only the lens', () => {
    const c = cam();
    expect(applyFlyGesture(c, { type: 'lens', focalMm: 85 }).camera).toEqual({ ...c, focalMm: 85 });
  });
});

describe('never under the ground', () => {
  // Ground rises 1 m per 0.00001 degree of latitude north of 40.3: a hill to the north.
  const hill = (lng, lat) => 100 + Math.max(0, (lat - 40.3) * 100000);

  it('moving onto a hill lifts the camera, and says so', () => {
    const r = applyFlyGesture(cam({ heading: 0, altitude: 150 }), { type: 'move', dx: 0, dy: 100, metresPerPx: 10 }, { groundAt: hill });
    expect(r.lifted).toBe(true);
    expect(r.camera.altitude).toBeCloseTo(hill(0, r.camera.lat) + 10);
    expect(r.camera.altitude).toBeGreaterThan(150);
  });
  it('moving back off it keeps the lifted altitude', () => {
    const up = applyFlyGesture(cam({ heading: 0, altitude: 150 }), { type: 'move', dx: 0, dy: 100, metresPerPx: 10 }, { groundAt: hill }).camera;
    const back = applyFlyGesture(up, { type: 'move', dx: 0, dy: -100, metresPerPx: 10 }, { groundAt: hill });
    expect(back.lifted).toBe(false);
    expect(back.camera.altitude).toBe(up.altitude);
  });
  it('a null groundAt leaves the altitude alone, however low', () => {
    const r = applyFlyGesture(cam({ altitude: 5 }), { type: 'move', dx: 3, dy: 3, metresPerPx: 2 }, { groundAt: () => null });
    expect(r.camera.altitude).toBe(5);
    expect(r.lifted).toBe(false);
    expect(applyFlyGesture(cam({ altitude: 5 }), { type: 'look', dx: 1, dy: 1 }).camera.altitude).toBe(5);
  });
  it('lifts a low camera on any gesture', () => {
    const r = applyFlyGesture(cam({ altitude: 50 }), { type: 'look', dx: 1, dy: 1 }, { groundAt: flat(100) });
    expect(r.camera.altitude).toBe(110);
    expect(r.lifted).toBe(true);
  });
  it('does not mutate, and ignores unknown gestures', () => {
    const c = cam();
    const copy = { ...c };
    applyFlyGesture(c, { type: 'look', dx: 9, dy: 9 });
    expect(c).toEqual(copy);
    expect(applyFlyGesture(c, { type: 'nope' })).toEqual({ camera: c, lifted: false });
  });
});
