import { describe, it, expect } from 'vitest';
import { viewLightAzimuth, sheetAzimuth, drapeAfterSelection } from './lighting';

const planar = (id) => id !== 'ridgeline';

describe('light that follows the view', () => {
  it('comes from the top left straight down, as on a printed map', () => {
    expect(viewLightAzimuth(90)).toBeCloseTo(315, 6);
  });

  it('comes from behind the left shoulder once the view is tilted', () => {
    expect(viewLightAzimuth(30)).toBeCloseTo(225, 6);
    expect(viewLightAzimuth(5)).toBeCloseTo(225, 6);
  });

  it('turns smoothly, so the two pipelines agree at the switch', () => {
    expect(Math.abs(viewLightAzimuth(89.75) - viewLightAzimuth(90))).toBeLessThan(0.5);
    expect(viewLightAzimuth(60)).toBeCloseTo(270, 6);
  });
});

describe('the angle on the sheet', () => {
  it('follows the view whatever the map bearing', () => {
    expect(sheetAzimuth({ followsView: true, bearing: 10, lookDown: 90, mapBearing: 120 })).toBeCloseTo(315, 6);
  });

  it('takes a fixed light as a compass bearing, so it stays on the ground when the map turns', () => {
    // East-up map: a sun in the east is at the top of the sheet.
    expect(sheetAzimuth({ followsView: false, bearing: 90, lookDown: 90, mapBearing: 90 })).toBeCloseTo(0, 6);
    expect(sheetAzimuth({ followsView: false, bearing: 315, lookDown: 90, mapBearing: 0 })).toBeCloseTo(315, 6);
    expect(sheetAzimuth({ followsView: false, bearing: 10, lookDown: 40, mapBearing: 30 })).toBeCloseTo(340, 6);
  });
});

describe('drape when ridge lines join another layer', () => {
  it('turns on when the combination forms', () => {
    expect(drapeAfterSelection(['ridgeline'], ['ridgeline', 'contours'], false, planar)).toBe(true);
    expect(drapeAfterSelection(['contours'], ['contours', 'ridgeline'], false, planar)).toBe(true);
  });

  it('leaves your choice alone once it has formed', () => {
    // Already combined, drape unticked by hand: adding a third layer keeps it off.
    expect(drapeAfterSelection(['ridgeline', 'contours'], ['ridgeline', 'contours', 'drainage'], false, planar)).toBe(false);
  });

  it('does not turn on for ridge lines alone or planar layers alone', () => {
    expect(drapeAfterSelection([], ['ridgeline'], false, planar)).toBe(false);
    expect(drapeAfterSelection(['contours'], ['contours', 'drainage'], false, planar)).toBe(false);
  });

  it('never turns drape off', () => {
    expect(drapeAfterSelection(['ridgeline', 'contours'], ['contours'], true, planar)).toBe(true);
  });
});
