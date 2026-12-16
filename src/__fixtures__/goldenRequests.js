/**
 * The requests the golden tests compare: the default settings and each preset,
 * built against one fixed view. Shared by renderRequest.snapshot.test.js and
 * presetSvg.test.js so both describe exactly the same sheets.
 *
 * Not a test file (no `.test.`), so vitest does not run it.
 */
import defaultState from '../appState';
import { PRESETS, applyPreset } from '../presets';
import { buildRenderRequest } from '../renderRequest';
import { cameraForTarget, autoAltitude, MAX_PITCH } from '../dem/horizonRegion';

const CENTRE = { lng: -7.6136, lat: 40.3217 }; // Serra da Estrela
const FRAME_WIDTH = 30000;
const OVERPLOT = 0.1;

function plainState() {
  return JSON.parse(JSON.stringify(defaultState));
}

/** Round, so the fixture does not carry the last bits of a float. */
const r5 = (v) => Math.round(v * 1e5) / 1e5;

/** A sheet 30 km wide, 3:2, north up, centred on the Serra: four fixed corners. */
function fixedCorners() {
  const halfW = FRAME_WIDTH / 2;
  const halfH = halfW / 1.5;
  const dLng = halfW / (111320 * Math.cos((CENTRE.lat * Math.PI) / 180));
  const dLat = halfH / 110574;
  const at = (sx, sy) => ({ lng: r5(CENTRE.lng + sx * dLng), lat: r5(CENTRE.lat + sy * dLat) });
  return { nw: at(-1, 1), ne: at(1, 1), sw: at(-1, -1), se: at(1, -1) };
}

/** `cameraSettings()` of main.js, with the map centre and bearing fixed. */
function cameraSettings(state) {
  const lookDown = Number(state.lookDown);
  const cam = cameraForTarget({
    lng: CENTRE.lng,
    lat: CENTRE.lat,
    heading: 0,
    lookDown,
    altitude: state.cameraAuto ? autoAltitude(FRAME_WIDTH, lookDown) : Number(state.cameraAltitude),
    frameWidth: FRAME_WIDTH,
  });
  return {
    targetLng: cam.targetLng,
    targetLat: cam.targetLat,
    lng: cam.lng,
    lat: cam.lat,
    heading: cam.heading,
    altitude: cam.altitude,
    fov: cam.fov,
    pitch: cam.pitch,
    targetAhead: cam.targetAhead,
    frameWidth: FRAME_WIDTH,
    maxDistance: Math.max(Number(state.cameraMaxDistanceKm) * 1000, cam.targetAhead * 1.6 + FRAME_WIDTH),
    exaggeration: Number(state.cameraExaggeration),
    distantDetail: Number(state.distantDetail),
    curvature: Math.min(1, Math.max(0, Number(state.cameraCurvature) / 100)),
    skyline: !!state.showSkyline,
    depthBands: Number(state.depthBands),
    fovClamped: cam.fovClamped,
    distance: cam.distance,
  };
}

/** The view the map would hand over, as main.js builds it. */
export function viewFor(state) {
  // Same test as isHorizon() in main.js.
  const horizon = Number(state.lookDown) < MAX_PITCH + 0.25;
  return {
    camera: cameraSettings(state),
    bearing: 0,
    horizon,
    // The camera view has no region corners and no over-plot (horizonSheet()).
    corners: horizon ? null : fixedCorners(),
    overplot: horizon ? 0 : OVERPLOT,
  };
}

/** Every case: the default settings, then each preset applied to a fresh copy. */
export function goldenCases() {
  const cases = [{ name: 'default', state: plainState() }];
  for (const preset of PRESETS) {
    const state = plainState();
    applyPreset(state, preset, { frameWidth: FRAME_WIDTH });
    cases.push({ name: preset.id, state });
  }
  return cases.map(({ name, state }) => ({ name, state, request: requestFor(state) }));
}

export function requestFor(state) {
  const request = buildRenderRequest(state, viewFor(state), { draft: false });
  delete request.date; // today's date: the one thing that changes between runs
  return request;
}
