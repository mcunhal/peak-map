import { describe, it, expect } from 'vitest';
import { BUILTIN_PROFILES, applyProfile, currentPenWidth, PROFILE_FIELDS } from './penProfiles';
import appState from './appState';

describe('built-in profiles', () => {
  const hp = BUILTIN_PROFILES.find((p) => p.name === 'A3 HP paper');

  it('carries what the test sheet showed for A3 HP paper', () => {
    expect(hp.values).toEqual({
      hatchSpacing: 0.6,
      dotSpacing: 0.6,
      dotLength: 0.05,
      minStrokeLength: 0.4,
      minLoopDiameter: 1,
      weightPasses: 3,
      passOffset: 0.1,
    });
    for (const key of Object.keys(hp.values)) expect(PROFILE_FIELDS).toContain(key);
  });

  it('is what the app starts with', () => {
    for (const [key, value] of Object.entries(hp.values)) expect(appState[key], key).toBe(value);
    expect(appState.penProfileName).toBe('A3 HP paper');
  });

  it('applies to settings and turns a "leave short strokes" setting into join-or-drop', () => {
    const state = { layers: [], skylinePen: { color: '#161616', width: 0.5 }, shortStrokeAction: 'keep' };
    applyProfile(state, hp.values);
    expect(state.hatchSpacing).toBe(0.6);
    expect(state.minLoopDiameter).toBe(1);
    expect(state.shortStrokeAction).toBe('join-or-drop');
  });

  it('sets the pen width on every pen of every layer, and the skyline twice as heavy', () => {
    const state = {
      layers: [
        { enabled: true, pens: { contours: { color: '#111111', width: 0.25 } } },
        { enabled: false, pens: { drainage: { color: '#222222', width: 0.25 } } },
      ],
      skylinePen: { color: '#161616', width: 0.5 },
      compassPenWidth: 0.35,
      shortStrokeAction: 'keep',
    };
    applyProfile(state, { penWidth: 0.4 });
    expect(state.layers.map((l) => Object.values(l.pens)[0].width)).toEqual([0.4, 0.4]);
    expect(state.skylinePen.width).toBe(0.8);
    expect(state.compassPenWidth).toBe(0.56);
    expect(currentPenWidth(state)).toBe(0.4);
  });
});
