import { describe, it, expect } from 'vitest';
import defaultState from './appState';
import { buildRenderRequest, pageSettings, optimizeRequest, placedMarkers } from './renderRequest';

/** The settings as plain data; the defaults hold functions, which a request never reads. */
function freshState(overrides = {}) {
  return { ...JSON.parse(JSON.stringify(defaultState)), ...overrides };
}

const VIEW = {
  camera: {
    targetLng: 6.86, targetLat: 45.83, lng: 6.86, lat: 45.7, heading: 0, altitude: 8000,
    fov: 45, pitch: 40, targetAhead: 9500, frameWidth: 12000, maxDistance: 60000,
    exaggeration: 1, distantDetail: 1, curvature: 0, skyline: true, depthBands: 1, fovClamped: false,
  },
  bearing: 30,
  horizon: true,
  corners: [[6.7, 45.7], [7.0, 45.7], [7.0, 46.0], [6.7, 46.0]],
  overplot: 0.1,
};

describe('buildRenderRequest', () => {
  it('survives a JSON round trip unchanged', () => {
    const req = buildRenderRequest(freshState(), VIEW);
    expect(JSON.parse(JSON.stringify(req))).toEqual(req);
  });

  it('is a draft only when asked, and only if the draft differs', () => {
    const state = freshState();
    expect(buildRenderRequest(state, VIEW).draft).toBe(false);
    expect(buildRenderRequest(state, VIEW, { draft: true }).draft).toBe(true);
  });

  it('is not a draft when detail is empty (NaN) and no draft is asked for', () => {
    const req = buildRenderRequest(freshState({ detail: '' }), VIEW);
    expect(req.draft).toBe(false);
  });

  it('takes the view from the view argument', () => {
    const req = buildRenderRequest(freshState(), VIEW);
    expect(req.view).toBe('horizon');
    expect(req.camera).toBe(VIEW.camera);
    expect(req.compass.bearing).toBe(30);
    expect(req.regionCorners).toBe(VIEW.corners);
    expect(req.overplot).toBe(0.1);
    expect(buildRenderRequest(freshState(), { ...VIEW, horizon: false }).view).toBe('map');
  });

  it('exposes the helpers main.js still needs', () => {
    const state = freshState();
    expect(pageSettings(state).paper).toBe(state.paper);
    expect(optimizeRequest(state).allowReverse).toBe(true);
    expect(placedMarkers(state)).toEqual([]);
  });
});
