import { describe, it, expect } from 'vitest';
import { BUILTIN_PROFILES, applyProfile, PROFILE_FIELDS } from './penProfiles';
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
    const state = { algorithmPens: {}, shortStrokeAction: 'keep' };
    applyProfile(state, hp.values);
    expect(state.hatchSpacing).toBe(0.6);
    expect(state.minLoopDiameter).toBe(1);
    expect(state.shortStrokeAction).toBe('join-or-drop');
  });
});
