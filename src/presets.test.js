import { describe, it, expect } from 'vitest';
import { PRESETS, applyPreset, altitudeForLens, getPreset } from './presets';
import { ALGORITHMS } from './core/algorithms/index';
import defaultState from './appState';
import { newLayer } from './layers';
import { cameraForTarget } from './dem/horizonRegion';

function freshState() {
  // Starts with a ridge-line layer, so a preset that replaces the layers shows it.
  const state = { layers: [], nextLayerId: 1, skylinePen: { color: '#161616', width: 0.5 }, lookDown: 90, cameraAltitude: 8000 };
  state.layers.push(newLayer(state, 'ridgeline'));
  return state;
}

/** The pens a preset names: every layer's slot pens, and the skyline's. */
function presetPens(preset) {
  return [
    ...preset.layers.flatMap((l) => Object.values(l.pens || {})),
    ...(preset.skylinePen ? [preset.skylinePen] : []),
  ];
}

describe('pen presets', () => {
  it('are the four from the review', () => {
    expect(PRESETS.map((p) => p.id)).toEqual(['engraving-3d', 'topographic-3d', 'swiss', 'stipple-accent']);
  });

  for (const preset of PRESETS) {
    it(`${preset.name} names only real algorithms and gives each a pen`, () => {
      for (const spec of preset.layers) {
        const algorithm = ALGORITHMS[spec.technique];
        expect(algorithm, spec.technique).toBeTruthy();
        for (const { slot } of algorithm.pens) expect(spec.pens[slot], `${spec.technique}/${slot}`).toBeTruthy();
        // Only real options of that technique, so a typo cannot be silently ignored.
        for (const key of Object.keys(spec.options || {})) {
          expect(algorithm.options.map((o) => o.key), `${spec.technique}.${key}`).toContain(key);
        }
      }
    });

    it(`${preset.name} keeps technique settings out of the sheet settings`, () => {
      const defaults = Object.keys(defaultState);
      for (const key of Object.keys(preset.settings)) expect(defaults, key).toContain(key);
    });
  }

  it('sets the layers, pens and settings', () => {
    const state = freshState();
    applyPreset(state, getPreset('swiss'));
    expect(state.layers.map((l) => l.technique)).toEqual(['hillshade-hatching', 'rock-scree', 'drainage', 'contours']);
    expect(state.layers.find((l) => l.technique === 'drainage').pens.drainage).toEqual({ color: '#1f5fa8', width: 0.4 });
    expect(state.lookDown).toBe(90);
    expect(state.presetId).toBe('swiss');
  });

  it('replaces the layers with new ids, and keeps the counter going', () => {
    const state = freshState();
    applyPreset(state, getPreset('swiss'));
    expect(state.layers.map((l) => l.id)).toEqual(['L2', 'L3', 'L4', 'L5']);
    applyPreset(state, getPreset('swiss'));
    expect(state.layers.map((l) => l.id)).toEqual(['L6', 'L7', 'L8', 'L9']);
  });

  it('puts technique settings in the layer that reads them', () => {
    const state = freshState();
    applyPreset(state, getPreset('engraving-3d'));
    expect(state.layers.find((l) => l.technique === 'ridgeline').options.rowCount).toBe(80);
    applyPreset(state, getPreset('topographic-3d'));
    expect(state.layers.find((l) => l.technique === 'contours-by-level').options.interval).toBe(100);
    applyPreset(state, getPreset('stipple-accent'));
    expect(state.layers.find((l) => l.technique === 'hillshade-hatching').options.toneStyle).toBe('dots');
    expect(state.layers.find((l) => l.technique === 'contours').options.interval).toBe('');
  });

  it('tilts the camera and picks the altitude that gives its lens', () => {
    const state = freshState();
    applyPreset(state, getPreset('engraving-3d'), { frameWidth: 50000 });
    expect(state.lookDown).toBe(20);
    const cam = cameraForTarget({ lng: 0, lat: 45, lookDown: 20, altitude: state.cameraAltitude, frameWidth: 50000 });
    expect(cam.fov).toBeCloseTo(45, 0);
    expect(cam.fovClamped).toBe(false);
    expect(state.skylinePen.width).toBe(1.0);
  });

  it('never leaves strokes too short to plot', () => {
    for (const preset of PRESETS) {
      expect(preset.settings.minStrokeLength, preset.id).toBeGreaterThanOrEqual(1);
      expect(['join-or-drop', 'drop'], preset.id).toContain(preset.settings.shortStrokeAction);
    }
  });

  it('draws the compass with a pen each preset already uses, tilted ones too', () => {
    for (const preset of PRESETS) {
      const pens = presetPens(preset).map((p) => `${p.color} ${p.width}`);
      expect(pens, preset.id).toContain(`${preset.settings.compassColor} ${preset.settings.compassPenWidth}`);
    }
  });

  it('keeps the altitude within what the control offers', () => {
    expect(altitudeForLens(1e7, 10, 89)).toBe(100000);
    expect(altitudeForLens(10, 90, 5)).toBe(100);
  });
});

describe('camera presets and the lens', () => {
  it('leaves the altitude following the zoom, since they want the standard lens', () => {
    const state = { ...freshState(), cameraAuto: false };
    applyPreset(state, getPreset('engraving-3d'), { frameWidth: 50000 });
    expect(state.cameraAuto).toBe(true);
  });
});
