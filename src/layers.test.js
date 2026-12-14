import { describe, it, expect } from 'vitest';
import { newLayer, duplicateLayer, moveLayer, duplicateLayerAt, deleteLayerAt, parseOptionInput } from './layers';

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
