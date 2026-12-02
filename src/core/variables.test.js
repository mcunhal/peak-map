import { describe, it, expect } from 'vitest';
import { fillVariables, mapViewValues, cameraViewValues, VARIABLES } from './variables';
import { createHeightField, computeRange } from './heightField';
import { createPage, createPageMapper } from './page';
import { createRegion } from '../dem/tileMath';
import { cameraForTarget, createHorizonRegion, autoAltitude } from '../dem/horizonRegion';

const values = {
  lat: 40.32167, lon: -7.61278, altitude: 20710.6, lookdown: 20, heading: -90, lens: 45.0001,
  distance: 60553, width: 50123, scale: 180943.4, elevation: 1992.6, min: 312.2, max: 1993.4,
  date: '2026-11-27', title: 'Serra',
};

describe('fillVariables', () => {
  it('fills each variable in the units the label says', () => {
    expect(fillVariables('{title} {date}', values)).toBe('Serra 2026-11-27');
    expect(fillVariables('{lat} {lon}', values)).toBe('40.3217° N 7.6128° W');
    expect(fillVariables('{altitude} m at {lookdown}°', values)).toBe('20711 m at 20°');
    expect(fillVariables('{heading} {lens}', values)).toBe('270 45');
    expect(fillVariables('{distance} km, {width} km', values)).toBe('60.6 km, 50.1 km');
    expect(fillVariables('{scale}', values)).toBe('1:180 943');
    expect(fillVariables('{elevation} {min} {max} {ele}', { ...values, ele: 87.5 })).toBe('1993 312 1993 88');
  });

  it('takes the dms format on coordinates', () => {
    expect(fillVariables('{lat:dms}', values)).toBe(`40°19'18" N`);
  });

  it('ignores case', () => {
    expect(fillVariables('{LAT:DMS} {Title}', values)).toBe(`40°19'18" N Serra`);
  });

  it('writes a dash for what this view does not have', () => {
    expect(fillVariables('{altitude} m', { altitude: null })).toBe('- m');
  });

  it('leaves what it does not know exactly as typed', () => {
    expect(fillVariables('{nope} {} { lat } {constructor}', values)).toBe('{nope} {} { lat } {constructor}');
    expect(fillVariables(undefined, values)).toBe('');
  });

  it('lists every variable it fills, for the panel', () => {
    for (const { name } of VARIABLES) expect(fillVariables(`{${name}}`, values), name).not.toBe(`{${name}}`);
  });
});

const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });

function ramp(W, H, region) {
  const data = new Float32Array(W * H);
  for (let y = 0; y < H; ++y) for (let x = 0; x < W; ++x) data[y * W + x] = 100 + x;
  return createHeightField({ width: W, height: H, data, region });
}

describe('mapViewValues', () => {
  // 0.2° of longitude by 0.1° of latitude, north up.
  const region = createRegion({
    nw: { lng: -7.7, lat: 40.4 }, ne: { lng: -7.5, lat: 40.4 },
    sw: { lng: -7.7, lat: 40.3 }, se: { lng: -7.5, lat: 40.3 },
  });
  const field = ramp(201, 100, region);
  const v = mapViewValues({ region, field, page, mapper: createPageMapper(page, field), heading: 12, range: computeRange(field) });

  it('describes the centre of the sheet', () => {
    expect(v.lat).toBeCloseTo(40.35, 2);
    expect(v.lon).toBeCloseTo(-7.6, 3);
    expect(v.elevation).toBeCloseTo(200, 0);
    expect([v.min, v.max]).toEqual([100, 300]);
  });

  it('measures the ground across the sheet, and the scale on paper', () => {
    const width = 0.2 * 111320 * Math.cos((40.35 * Math.PI) / 180);
    expect(v.width / width).toBeCloseTo(1, 2);
    const drawnMm = createPageMapper(page, field).scale * field.width;
    expect(v.scale / ((width * 1000) / drawnMm)).toBeCloseTo(1, 2);
  });

  it('is straight down, with no camera', () => {
    expect(v).toMatchObject({ lookdown: 90, heading: 12, altitude: null, lens: null, distance: null });
  });
});

describe('cameraViewValues', () => {
  const frameWidth = 40000;
  const camera = cameraForTarget({
    lng: -7.6, lat: 40.35, heading: 30, lookDown: 40, altitude: autoAltitude(frameWidth, 40), frameWidth,
  });
  const region = createHorizonRegion({ ...camera, aspect: 1.46, maxDistance: 120000 });
  const field = ramp(120, 180, region);
  const v = cameraViewValues({ camera: { ...camera, frameWidth }, region, field, page, range: computeRange(field) });

  it('describes the camera and the point it aims at', () => {
    expect(v.lat).toBeCloseTo(40.35, 6);
    expect(v.lon).toBeCloseTo(-7.6, 6);
    expect(v.lookdown).toBe(40);
    expect(v.heading).toBe(30);
    expect(v.lens).toBeCloseTo(45, 4);
    expect(v.altitude).toBeCloseTo(camera.altitude, 6);
    expect(v.distance).toBeCloseTo(camera.distance, 6);
    expect(v.width).toBe(frameWidth);
    expect(v.scale).toBeCloseTo((frameWidth * 1000) / page.drawable.width, 3);
    // The middle column of the ramp.
    expect(v.elevation).toBeCloseTo(160, -1);
  });
});
