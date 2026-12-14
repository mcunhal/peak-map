import { describe, it, expect } from 'vitest';
import defaultState from './appState';
import { newLayer } from './layers';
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

describe('the request\'s layers', () => {
  function sheet(...specs) {
    const state = freshState({ layers: [], nextLayerId: 1 });
    for (const [technique, extra] of specs) state.layers.push(newLayer(state, technique, extra));
    return state;
  }
  const layersOf = (state) => buildRenderRequest(state, VIEW).layers;

  it('are the enabled layers, in order, with the sheet options merged under their own', () => {
    const state = sheet(['contours', { options: { interval: '100' } }], ['drainage', { enabled: false }], ['ridgeline', { options: { rowCount: 40 } }]);
    const req = buildRenderRequest(state, VIEW);
    expect(req.layers.map((l) => `${l.id}:${l.technique}`)).toEqual(['L1:contours', 'L3:ridgeline']);
    expect(req.layers[0].options).toMatchObject({ interval: 100, count: 25, heightScale: 26, spacing: 0.6 });
    expect(req.layers[1].options).toMatchObject({ rowCount: 40, ridgeSpacing: null, heightScale: 26 });
    expect(req.sheetOptions).toMatchObject({ heightScale: 26, smoothing: 0.5, spacing: 0.6, dotSpacing: 0.6, dotLength: 0.05 });
    expect(req).not.toHaveProperty('algorithms');
    expect(req).not.toHaveProperty('algorithmOptions');
    expect(req.pens).not.toHaveProperty('algorithmPens');
    expect(req.pens.skyline).toEqual(state.skylinePen);
  });

  it('turn a blank into null and a layer\'s own pen default over the sheet\'s', () => {
    const state = sheet(['contours'], ['hillshade-hatching', { options: { spacing: 1.5 } }]);
    const [contours, shading] = layersOf(state);
    expect(contours.options.interval).toBeNull();
    expect(shading.options.spacing).toBe(1.5);
    state.hatchSpacing = 0.9;
    expect(layersOf(state)[1].options.spacing).toBe(1.5);
    expect(layersOf(state)[0].options.spacing).toBe(0.9);
  });

  it('work out ridge rows from the distance, per layer, as ridgeRowCount did', () => {
    const [a, b] = layersOf(sheet(['ridgeline', { options: { rowCount: 30 } }], ['ridgeline', { options: { rowCount: 90, ridgeSpacing: '2' } }]));
    expect(a.options.rowCount).toBe(30);
    expect(a.options.ridgeSpacing).toBeNull();
    expect(b.options.ridgeSpacing).toBe(2);
    expect(b.options.rowCount).toBe(Math.floor(267 / 2) + 1 /* A3 landscape, 15 mm margins */);
  });

  it('give other techniques the first ridge-line layer\'s depth rows, else 60 and none', () => {
    const withRidge = layersOf(sheet(['hillshade-hatching'], ['ridgeline', { options: { rowCount: 80 } }], ['ridgeline', { options: { rowCount: 20 } }]));
    expect(withRidge[0].options).toMatchObject({ rowCount: 80, ridgeSpacing: null });
    expect(withRidge[2].options.rowCount).toBe(20);
    expect(layersOf(sheet(['contours']))[0].options).toMatchObject({ rowCount: 60, ridgeSpacing: null });
  });

  it('carry a mask only when it limits something', () => {
    const state = sheet(['contours'], ['contours', { mask: { mode: 'exclude', elevation: ['500', ''], slope: null, polygons: [] } }], ['contours', { mask: { mode: 'include', elevation: null, slope: null, polygons: [] } }]);
    const [plain, masked, empty] = layersOf(state);
    expect('mask' in plain).toBe(false);
    expect('mask' in empty).toBe(false);
    expect(masked.mask).toEqual({ mode: 'exclude', elevation: [500, null], slope: null, polygons: [] });
    expect(Object.keys(plain)).toEqual(['id', 'technique', 'options', 'pens']);
  });
});
