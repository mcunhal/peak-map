import { describe, it, expect, vi } from 'vitest';
import appState from '../appState';
import { frameRequestParts } from './frameState';
import { frameGeometryKey, needsFrameJob, readsLight } from './frameKey';
import { frameArea } from './frameArea';
import { frameCamera } from './frameCamera';
import { sheetFootprint } from '../dem/horizonRegion';

const layer = (id, technique, extra = {}) => ({ id, technique, name: id, enabled: true, options: {}, pens: {}, mask: null, ...extra });
const frame = (over = {}) => ({ target: { lng: -7.6136, lat: 40.3217 }, heading: 0, lookDown: 30, frameWidth: 9000, ...over });
const state = (layers, over = {}) => ({ ...appState, layers, sunFollowsView: true, ...over });
const key = (s, f) => frameRequestParts(s, f).geometryKey;

describe('readsLight', () => {
  it('knows the lit techniques', () => {
    for (const id of ['tanaka', 'hachures-lehmann', 'hillshade-hatching']) expect(readsLight(id)).toBe(true);
    for (const id of ['contours', 'ridgeline', 'contours-by-level', 'hachures']) expect(readsLight(id)).toBe(false);
  });
});

describe('frame geometry key', () => {
  const unlit = [layer('a', 'contours'), layer('b', 'ridgeline')];
  const lit = [layer('a', 'contours'), layer('t', 'tanaka')];

  it('ignores pens and layer names', () => {
    const base = key(state(unlit), frame());
    const restyled = unlit.map((l) => ({ ...l, name: 'other', pens: { main: { color: '#f00', width: 0.9 } } }));
    expect(key(state(restyled), frame())).toBe(base);
  });

  it('changes with options, enabled and order', () => {
    const base = key(state(unlit), frame());
    expect(key(state([layer('a', 'contours', { options: { interval: 50 } }), unlit[1]]), frame())).not.toBe(base);
    expect(key(state([unlit[0], { ...unlit[1], enabled: false }]), frame())).not.toBe(base);
    expect(key(state([unlit[1], unlit[0]]), frame())).not.toBe(base);
  });

  it('turning the camera with only unlit layers does not change the key, sun follows view or not', () => {
    for (const follows of [true, false]) {
      const s = state(unlit, { sunFollowsView: follows });
      const base = key(s, frame());
      for (const change of [{ heading: 77 }, { lookDown: 80 }, { heading: 200, lookDown: 15 }, { frameWidth: 20000 }]) {
        expect(key(s, frame(change))).toBe(base);
      }
    }
  });

  it('with a lit layer, turning or tilting changes the key when the sun follows the view', () => {
    const s = state(lit);
    const base = key(s, frame());
    expect(key(s, frame({ heading: 77 }))).not.toBe(base);
    expect(key(s, frame({ lookDown: 80 }))).not.toBe(base);
    expect(key(s, frame({ frameWidth: 20000 }))).toBe(base);
  });

  it('a fixed sun is a world azimuth: lit layers do not depend on the heading', () => {
    const s = state(lit, { sunFollowsView: false, sunAzimuth: 315 });
    expect(key(s, frame({ heading: 0 }))).toBe(key(s, frame({ heading: 90 })));
  });

  it('works on a plain request too', () => {
    const a = frameGeometryKey({ sourceId: 's', layers: [layer('a', 'contours', { options: { azimuth: 1 } })], sheetOptions: { azimuth: 1 } });
    const b = frameGeometryKey({ sourceId: 's', layers: [layer('a', 'contours', { options: { azimuth: 2 } })], sheetOptions: { azimuth: 2 } });
    expect(a).toBe(b);
  });
});

describe('needsFrameJob', () => {
  const parts = frameRequestParts(state([layer('a', 'contours')]), frame());
  const drawable = { width: 267, height: 180 };
  const footprintOf = (f) => sheetFootprint({ ...frameRequestParts(state([layer('a', 'contours')]), f).camera, aspect: drawable.width / drawable.height });
  const fp = footprintOf(frame());
  const area = frameArea({ camera: parts.camera, footprint: fp, maxDistance: parts.camera.maxDistance, sourceMaxZoom: 14 });

  it('asks with no area, a new key, or a footprint outside the area', () => {
    expect(needsFrameJob('', parts.geometryKey, null, fp)).toBe(true);
    expect(needsFrameJob(parts.geometryKey, 'other', area, fp)).toBe(true);
    const away = footprintOf(frame({ target: { lng: -6.0, lat: 40.3217 } }));
    expect(needsFrameJob(parts.geometryKey, parts.geometryKey, area, away)).toBe(true);
  });

  it('does not ask for a small turn or tilt', () => {
    for (const change of [{ heading: 10 }, { lookDown: 33 }]) {
      expect(needsFrameJob(parts.geometryKey, key(state([layer('a', 'contours')]), frame(change)), area, footprintOf(frame(change)))).toBe(false);
    }
  });
});

describe('pens', () => {
  it('a pen change never asks for a frame job (spy)', () => {
    const requestFrame = vi.fn();
    const layers = [layer('a', 'contours'), layer('b', 'ridgeline')];
    const parts = frameRequestParts(state(layers), frame());
    const fp = sheetFootprint({ ...parts.camera, aspect: 267 / 180 });
    const area = frameArea({ camera: parts.camera, footprint: fp, maxDistance: parts.camera.maxDistance, sourceMaxZoom: 14 });
    let prev = parts.geometryKey;
    for (const color of ['#f00', '#0a0', '#00f']) {
      for (const width of [0.2, 0.6]) {
        const recoloured = layers.map((l) => ({ ...l, pens: { main: { color, width } } }));
        const next = frameRequestParts(state(recoloured), frame());
        if (needsFrameJob(prev, next.geometryKey, area, fp)) requestFrame();
        prev = next.geometryKey;
      }
    }
    expect(requestFrame).not.toHaveBeenCalled();
  });
});
