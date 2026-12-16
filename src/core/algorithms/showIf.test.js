import { describe, it, expect } from 'vitest';
import { ALGORITHMS, optionVisible } from './index';
import { defaultLayerOptions } from '../layerOptions';
import { optionLabel } from '../../layers';

/** The option keys of a technique that are shown for `overrides` laid over its defaults. */
function shown(technique, overrides, context) {
  const options = { ...defaultLayerOptions(technique), ...overrides };
  return ALGORITHMS[technique].options.filter((o) => optionVisible(o, options, context)).map((o) => o.key);
}

describe('showIf: options that do not apply are hidden', () => {
  it('shows every option of a technique without conditions', () => {
    for (const id of Object.keys(ALGORITHMS)) {
      if (ALGORITHMS[id].options.some((o) => o.showIf)) continue;
      expect(shown(id, {}, { horizon: false })).toEqual(ALGORITHMS[id].options.map((o) => o.key));
    }
  });

  it('hatching from above, along contours: no angle, no levels, no dots', () => {
    expect(shown('hillshade-hatching', {}, { horizon: false })).toEqual(
      ['spacing', 'toneStyle', 'hatchDirection', 'toneThreshold']);
  });

  it('fixed-angle hatching from above adds the angle and the tonal levels', () => {
    expect(shown('hillshade-hatching', { hatchDirection: 'angle' }, { horizon: false })).toEqual(
      ['angle', 'spacing', 'toneLevels', 'toneStyle', 'hatchDirection', 'toneThreshold']);
  });

  it('the camera view has no direction or angle, but always has tonal levels', () => {
    expect(shown('hillshade-hatching', { hatchDirection: 'angle' }, { horizon: true })).toEqual(
      ['spacing', 'toneLevels', 'toneStyle', 'toneThreshold']);
  });

  it('dots hide every hatch option and show the dot ones', () => {
    for (const horizon of [false, true]) {
      expect(shown('hillshade-hatching', { toneStyle: 'dots' }, { horizon })).toEqual(
        ['toneStyle', 'dotSpacing', 'dotLength', 'toneThreshold']);
    }
  });

  it('cast shadow: the angle only for a fixed-angle fill from above, the spacing only with a fill', () => {
    expect(shown('cast-shadow', {}, { horizon: false })).toEqual(
      ['shadowAltitude', 'shadowFill', 'shadowSpacing', 'shadowLine']);
    expect(shown('cast-shadow', { shadowFill: 'angle' }, { horizon: false })).toEqual(
      ['shadowAltitude', 'shadowFill', 'shadowSpacing', 'shadowAngle', 'shadowLine']);
    expect(shown('cast-shadow', { shadowFill: 'angle' }, { horizon: true })).toEqual(
      ['shadowAltitude', 'shadowFill', 'shadowSpacing', 'shadowLine']);
    expect(shown('cast-shadow', { shadowFill: 'none' }, { horizon: false })).toEqual(
      ['shadowAltitude', 'shadowFill', 'shadowLine']);
  });

  it('cross-hatch: stroke kind and angle only from above, the angle only for rules', () => {
    expect(shown('cross-hatch', {}, { horizon: false })).toEqual(['crossDirections', 'crossSpacing', 'crossStrokes']);
    expect(shown('cross-hatch', { crossStrokes: 'ruled' }, { horizon: false })).toEqual(
      ['crossDirections', 'crossSpacing', 'crossStrokes', 'crossAngle']);
    expect(shown('cross-hatch', { crossStrokes: 'ruled' }, { horizon: true })).toEqual(['crossDirections', 'crossSpacing']);
  });

  it('treats a missing context or option bag as the defaults', () => {
    const angle = ALGORITHMS['hillshade-hatching'].options.find((o) => o.key === 'angle');
    expect(optionVisible(angle, {}, undefined)).toBe(false);
    expect(optionVisible(angle, { hatchDirection: 'angle' })).toBe(true);
  });
});

describe('optionLabel', () => {
  it('joins the label and its unit with a space', () => {
    const interval = ALGORITHMS.contours.options.find((o) => o.key === 'interval');
    expect(optionLabel(interval)).toBe('Interval (m)');
    const count = ALGORITHMS.contours.options.find((o) => o.key === 'count');
    expect(optionLabel(count)).not.toMatch(/\(/);
  });
});
