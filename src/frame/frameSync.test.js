import { describe, it, expect } from 'vitest';
import {
  zoomForFrameWidth, mapFromFrame, frameFromMap, fitZoom, normaliseBearing,
  trueRenderKey, exportReady, exportAction,
} from './frameSync';

describe('zoomForFrameWidth', () => {
  it('zooms in by one for half the width', () => {
    expect(zoomForFrameWidth(10, 8000, 4000)).toBeCloseTo(11, 12);
    expect(zoomForFrameWidth(10, 4000, 8000)).toBeCloseTo(9, 12);
    expect(zoomForFrameWidth(10, 5000, 5000)).toBe(10);
  });
});

describe('mapFromFrame and frameFromMap', () => {
  const frame = { target: { lng: -7.6, lat: 40.3 }, heading: 40, lookDown: 45, frameWidth: 12345 };

  it('round-trips target, heading, lookDown and frame width', () => {
    const m = mapFromFrame(frame);
    expect(m.pitch).toBe(45);
    const back = frameFromMap({ ...m, lookDown: frame.lookDown, frameWidth: frame.frameWidth });
    expect(back).toEqual(frame);
  });

  it('puts the heading in the map range and back, modulo 360', () => {
    for (const heading of [0, 90, 180, 181, 270, 359.5, 360, 725, -30]) {
      const m = mapFromFrame({ ...frame, heading });
      expect(m.bearing).toBeGreaterThan(-180);
      expect(m.bearing).toBeLessThanOrEqual(180);
      const diff = (((frameFromMap({ ...m, lookDown: 45, frameWidth: 1 }).heading - heading) % 360) + 360) % 360;
      expect(Math.min(diff, 360 - diff)).toBeCloseTo(0, 9);
    }
    expect(normaliseBearing(180)).toBe(180);
    expect(normaliseBearing(-180)).toBe(180);
    expect(normaliseBearing(270)).toBe(-90);
  });

  it('clamps the pitch to what the map can lean, and leaves lookDown to the caller', () => {
    expect(mapFromFrame({ ...frame, lookDown: 2 }).pitch).toBe(85);
    expect(mapFromFrame({ ...frame, lookDown: 90 }).pitch).toBe(0);
    // A frame read back from a map at 85 keeps the lookDown it is given.
    expect(frameFromMap({ center: frame.target, bearing: 0, lookDown: 2, frameWidth: 1 }).lookDown).toBe(2);
  });
});

describe('fitZoom', () => {
  // Width in metres across the sheet, nonlinear in zoom: not a pure power of two.
  const measure = (z) => 40000 * 2 ** (-z) * (1 + 0.03 * Math.sin(z));

  it('lands within tolerance of the wanted width', () => {
    for (const wanted of [3000, 9000, 25000]) {
      const r = fitZoom(measure, 11.3, wanted);
      expect(Math.abs(r.width / wanted - 1)).toBeLessThan(0.005);
      expect(r.iterations).toBeLessThanOrEqual(4);
    }
  });

  it('does nothing when already right, and one step when the law is exact', () => {
    expect(fitZoom((z) => 1000 * 2 ** (11 - z), 11, 1000).iterations).toBe(0);
    expect(fitZoom((z) => 1000 * 2 ** (11 - z), 12, 1000).iterations).toBe(1);
  });

  it('gives up after maxIterations', () => {
    const r = fitZoom(() => 5000, 10, 1000, { maxIterations: 3 });
    expect(r.iterations).toBe(3);
  });
});

describe('trueRenderKey', () => {
  const request = () => ({
    draft: false,
    view: 'horizon',
    camera: { targetLng: -7.6136, targetLat: 40.3217, heading: 40.000000000001, frameWidth: 12000.0000000001, fov: 45 },
    regionCorners: null,
    overplot: 0,
    sourceId: 'x',
    detail: 600,
    sheetOptions: { heightScale: 20 },
    layers: [{ id: 'a', technique: 'contours', enabled: true, name: 'Contours', options: { interval: 50 }, pens: { main: '#000' }, mask: null }],
    pens: { terrain: { color: '#000', width: 0.3 } },
    compass: { show: true, radius: 10, corner: 'tl', color: '#000', width: 0.3, bearing: 40 },
    background: '#fff',
    title: 'x',
    date: '2026-12-14',
  });

  it('is the same under float noise, a new date, pens, names and the paper colour', () => {
    const a = request();
    const b = request();
    b.camera.heading = 40.000000000002;
    b.camera.frameWidth = 12000.0000000002;
    b.date = '2026-12-15';
    b.draft = true;
    b.background = null;
    b.layers[0].pens = { main: '#f00' };
    b.layers[0].name = 'Renamed';
    b.pens.terrain.color = '#f00';
    b.compass.color = '#f00';
    expect(trueRenderKey(b)).toBe(trueRenderKey(a));
  });

  it('differs when a layer option or the camera changes', () => {
    const a = request();
    const b = request();
    b.layers[0].options.interval = 100;
    expect(trueRenderKey(b)).not.toBe(trueRenderKey(a));
    const c = request();
    c.camera.heading = 41;
    expect(trueRenderKey(c)).not.toBe(trueRenderKey(a));
    const d = request();
    d.camera.frameWidth = 12100;
    expect(trueRenderKey(d)).not.toBe(trueRenderKey(a));
  });
});

describe('export gating', () => {
  it('is ready only for equal, non-empty keys', () => {
    expect(exportReady('k', 'k')).toBe(true);
    expect(exportReady('k', 'j')).toBe(false);
    expect(exportReady(null, 'k')).toBe(false);
    expect(exportReady('', '')).toBe(false);
  });

  it('decides what the button does first', () => {
    expect(exportAction({ viewMode: 'map', lastTrueKey: 'k', currentKey: 'k' })).toBe('export');
    expect(exportAction({ viewMode: 'map', lastTrueKey: 'k', currentKey: 'j' })).toBe('render');
    expect(exportAction({ viewMode: 'map', lastTrueKey: null, currentKey: 'j' })).toBe('render');
    expect(exportAction({ viewMode: 'frame', lastTrueKey: 'k', currentKey: 'k' })).toBe('leave-frame');
  });
});
