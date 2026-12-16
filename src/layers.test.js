import { describe, it, expect } from 'vitest';
import { newLayer, duplicateLayer, moveLayer, duplicateLayerAt, deleteLayerAt, parseOptionInput, addLayerOnTop, techniqueFamilies, DEFAULT_LAYER_PEN } from './layers';

const stateWith = (...techniques) => {
  const state = { nextLayerId: 1, layers: [] };
  for (const t of techniques) state.layers.push(newLayer(state, t));
  return state;
};
const ids = (state) => state.layers.map((l) => l.id);

describe('moveLayer', () => {
  it('moves a layer down and up, keeping the others in order', () => {
    const state = stateWith('contours', 'ridgeline', 'drainage');
    moveLayer(state, 0, 2);
    expect(ids(state)).toEqual(['L2', 'L3', 'L1']);
    moveLayer(state, 2, 0);
    expect(ids(state)).toEqual(['L1', 'L2', 'L3']);
  });
  it('clamps the target and ignores a bad source', () => {
    const state = stateWith('contours', 'ridgeline');
    moveLayer(state, 0, 9);
    expect(ids(state)).toEqual(['L2', 'L1']);
    moveLayer(state, 5, 0);
    moveLayer(state, -1, 0);
    expect(ids(state)).toEqual(['L2', 'L1']);
  });
});

describe('duplicateLayerAt / deleteLayerAt', () => {
  it('puts the copy right after the original with a fresh id and a copy name', () => {
    const state = stateWith('contours', 'ridgeline');
    const copy = duplicateLayerAt(state, 0);
    expect(ids(state)).toEqual(['L1', 'L3', 'L2']);
    expect(copy.name).toBe('Contour lines copy');
    copy.options.count = 99;
    expect(state.layers[0].options.count).not.toBe(99);
  });
  it('deletes by index without reusing the id', () => {
    const state = stateWith('contours', 'ridgeline');
    deleteLayerAt(state, 0);
    expect(ids(state)).toEqual(['L2']);
    expect(newLayer(state, 'contours').id).toBe('L3');
    deleteLayerAt(state, 7);
    expect(ids(state)).toEqual(['L2']);
  });
  it('duplicateLayer is unchanged', () => {
    const state = stateWith('contours');
    expect(duplicateLayer(state, state.layers[0]).id).toBe('L2');
  });
});

describe('parseOptionInput', () => {
  it('reads numbers; blank is a value only for blankable options', () => {
    expect(parseOptionInput({ kind: 'number' }, '12.5')).toBe(12.5);
    expect(parseOptionInput({ kind: 'number' }, '')).toBeUndefined();
    expect(parseOptionInput({ kind: 'blankable' }, '')).toBe('');
    expect(parseOptionInput({ kind: 'blankable' }, ' 10 ')).toBe(10);
    expect(parseOptionInput({ kind: 'blankable' }, 'abc')).toBeUndefined();
  });
});

describe('addLayerOnTop', () => {
  it('puts the new layer first, with default options and the default pen on an empty stack', () => {
    const state = stateWith('contours');
    const layer = addLayerOnTop(state, 'drainage');
    expect(ids(state)).toEqual([layer.id, 'L1']);
    expect(layer.id).toBe('L2');
    expect(layer.options).toEqual(newLayer({ nextLayerId: 9 }, 'drainage').options);
    const empty = { nextLayerId: 1, layers: [] };
    expect(addLayerOnTop(empty, 'contours').pens.contours).toEqual(DEFAULT_LAYER_PEN);
  });

  it("copies the current first layer's first pen, not shared with it", () => {
    const state = stateWith('contours', 'ridgeline');
    state.layers[0].pens.contours = { color: '#8b5a2b', width: 0.3 };
    state.layers[1].pens.ridgeline = { color: '#000000', width: 0.7 };
    const layer = addLayerOnTop(state, 'hachures');
    expect(layer.pens.hachures).toEqual({ color: '#8b5a2b', width: 0.3 });
    layer.pens.hachures.width = 1;
    expect(state.layers[1].pens.contours.width).toBe(0.3);
  });
});

describe('techniqueFamilies', () => {
  it('groups every technique once, in family order, and hides empty families', () => {
    const families = techniqueFamilies();
    expect(families.map((f) => f.id)).toEqual(['lines', 'shading', 'water', 'rock']);
    expect(families[3].techniques.map((t) => t.id)).toEqual(['rock-scree']);
    const all = families.flatMap((f) => f.techniques.map((t) => t.id));
    expect(new Set(all).size).toBe(all.length);
    expect(all).toContain('ridgeline');
    expect(families[1].techniques.map((t) => t.id)).toContain('hillshade-hatching');
    for (const f of families) for (const t of f.techniques) expect(t.description).toBeTruthy();
  });
});
