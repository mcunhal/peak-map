import { describe, it, expect } from 'vitest';
import { applyGesture } from './frameGestures';
import { MIN_LOOK_DOWN } from '../dem/horizonRegion';

const frame = (over = {}) => ({ target: { lng: -7.6, lat: 40.3 }, heading: 10, lookDown: 45, frameWidth: 9000, altitude: 3000, cameraAuto: false, ...over });

describe('drag', () => {
  it('turns 0.3 degrees per px, the world following the pointer, and wraps', () => {
    expect(applyGesture(frame(), { type: 'drag', dx: 10, dy: 0 }).heading).toBeCloseTo(7);
    expect(applyGesture(frame(), { type: 'drag', dx: -100, dy: 0 }).heading).toBeCloseTo(40);
    expect(applyGesture(frame({ heading: 1 }), { type: 'drag', dx: 10, dy: 0 }).heading).toBeCloseTo(358);
    expect(applyGesture(frame({ heading: 359 }), { type: 'drag', dx: -10, dy: 0 }).heading).toBeCloseTo(2);
  });
  it('drag down looks further down, clamped to [MIN_LOOK_DOWN, 90]', () => {
    expect(applyGesture(frame(), { type: 'drag', dx: 0, dy: 30 }).lookDown).toBeCloseTo(54);
    expect(applyGesture(frame(), { type: 'drag', dx: 0, dy: -30 }).lookDown).toBeCloseTo(36);
    expect(applyGesture(frame(), { type: 'drag', dx: 0, dy: 1000 }).lookDown).toBe(90);
    expect(applyGesture(frame(), { type: 'drag', dx: 0, dy: -1000 }).lookDown).toBe(MIN_LOOK_DOWN);
  });
  it('leaves the other fields and does not mutate', () => {
    const f = frame();
    const out = applyGesture(f, { type: 'drag', dx: 5, dy: 5 });
    expect(f).toEqual(frame());
    expect(out.frameWidth).toBe(9000);
    expect(out.target).toEqual(f.target);
  });
});

describe('wheel', () => {
  it('scales the width by 2^(deltaY/500)', () => {
    expect(applyGesture(frame(), { type: 'wheel', deltaY: 500 }).frameWidth).toBeCloseTo(18000);
    expect(applyGesture(frame(), { type: 'wheel', deltaY: -500 }).frameWidth).toBeCloseTo(4500);
  });
  it('clamps to 200 m .. 400 km', () => {
    expect(applyGesture(frame(), { type: 'wheel', deltaY: -100000 }).frameWidth).toBe(200);
    expect(applyGesture(frame(), { type: 'wheel', deltaY: 100000 }).frameWidth).toBe(400000);
  });
});

describe('altitude (modifier drag)', () => {
  it('scales the altitude by 2^(-dy/200) with the auto camera off', () => {
    expect(applyGesture(frame(), { type: 'altitude', dy: -200 }).altitude).toBeCloseTo(6000);
    expect(applyGesture(frame(), { type: 'altitude', dy: 200 }).altitude).toBeCloseTo(1500);
  });
  it('is at least 10 m', () => {
    expect(applyGesture(frame(), { type: 'altitude', dy: 100000 }).altitude).toBe(10);
  });
  it('does nothing with the auto camera on', () => {
    const f = frame({ cameraAuto: true });
    expect(applyGesture(f, { type: 'altitude', dy: -200 })).toBe(f);
  });
});

describe('two fingers and pinch', () => {
  it('a two-finger drag tilts like a vertical drag and leaves the heading', () => {
    const out = applyGesture(frame(), { type: 'tilt', dy: 30 });
    expect(out.lookDown).toBeCloseTo(54);
    expect(out.heading).toBe(10);
    expect(applyGesture(frame(), { type: 'tilt', dy: -1000 }).lookDown).toBe(MIN_LOOK_DOWN);
  });
  it('a pinch divides the width by the scale, clamped', () => {
    expect(applyGesture(frame(), { type: 'pinch', scale: 2 }).frameWidth).toBeCloseTo(4500);
    expect(applyGesture(frame(), { type: 'pinch', scale: 0.5 }).frameWidth).toBeCloseTo(18000);
    expect(applyGesture(frame(), { type: 'pinch', scale: 1e6 }).frameWidth).toBe(200);
    expect(applyGesture(frame(), { type: 'pinch', scale: 0 }).frameWidth).toBe(9000);
  });
  it('an unknown gesture changes nothing', () => {
    const f = frame();
    expect(applyGesture(f, { type: 'nope' })).toBe(f);
  });
});
