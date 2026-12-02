import { describe, it, expect } from 'vitest';
import { PRESETS, applyPreset, altitudeForLens, getPreset } from './presets';
import { ALGORITHMS } from './core/algorithms/index';
import { cameraForTarget } from './dem/horizonRegion';

function freshState() {
  const algorithmPens = { skyline: { color: '#161616', width: 0.5 } };
  for (const id of Object.keys(ALGORITHMS)) algorithmPens[id] = { color: '#161616', width: 0.25 };
  return { selectedAlgorithms: ['ridgeline'], algorithmPens, lookDown: 90, cameraAltitude: 8000 };
}

describe('pen presets', () => {
  it('are the four from the review', () => {
    expect(PRESETS.map((p) => p.id)).toEqual(['engraving-3d', 'topographic-3d', 'swiss', 'stipple-accent']);
  });

  for (const preset of PRESETS) {
    it(`${preset.name} names only real algorithms and gives each a pen`, () => {
      for (const id of preset.algorithms) {
        expect(ALGORITHMS[id], id).toBeTruthy();
        expect(preset.pens[id], id).toBeTruthy();
      }
    });
  }

  it('sets the algorithms, pens and settings', () => {
    const state = freshState();
    applyPreset(state, getPreset('swiss'));
    expect(state.selectedAlgorithms).toEqual(['hillshade-hatching', 'drainage', 'contours']);
    expect(state.algorithmPens.drainage).toEqual({ color: '#1f5fa8', width: 0.4 });
    expect(state.lookDown).toBe(90);
    expect(state.presetId).toBe('swiss');
    // Pens the preset does not name are left alone.
    expect(state.algorithmPens.ridgeline).toEqual({ color: '#161616', width: 0.25 });
  });

  it('tilts the camera and picks the altitude that gives its lens', () => {
    const state = freshState();
    applyPreset(state, getPreset('engraving-3d'), { frameWidth: 50000 });
    expect(state.lookDown).toBe(20);
    const cam = cameraForTarget({ lng: 0, lat: 45, lookDown: 20, altitude: state.cameraAltitude, frameWidth: 50000 });
    expect(cam.fov).toBeCloseTo(45, 0);
    expect(cam.fovClamped).toBe(false);
    expect(state.algorithmPens.skyline.width).toBe(1.0);
  });

  it('never leaves strokes too short to plot', () => {
    for (const preset of PRESETS) {
      expect(preset.settings.minStrokeLength, preset.id).toBeGreaterThanOrEqual(1);
      expect(['join-or-drop', 'drop'], preset.id).toContain(preset.settings.shortStrokeAction);
    }
  });

  it('draws the compass with a pen each preset already uses, tilted ones too', () => {
    for (const preset of PRESETS) {
      const pens = Object.values(preset.pens).map((p) => `${p.color} ${p.width}`);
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
