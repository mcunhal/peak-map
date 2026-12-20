import { describe, it, expect } from 'vitest';
import { CURRENT_SCHEMA, MIGRATIONS, migrate } from './migrations';
import { LinkError } from './codec';
import appState from '../appState';
import { restoreSettings } from '../persist';

const steps = [(s) => ({ ...s, b: s.a }), (s) => ({ ...s, c: 1 })];

describe('migrate', () => {
  it('is at schema 1 with no steps yet', () => {
    expect(CURRENT_SCHEMA).toBe(1);
    expect(MIGRATIONS).toEqual([]);
  });

  it('applies every step in order from version 1', () => {
    expect(migrate({ a: 5 }, 1, steps)).toEqual({ a: 5, b: 5, c: 1 });
  });

  it('applies only the later steps from version 2', () => {
    expect(migrate({ a: 5 }, 2, steps)).toEqual({ a: 5, c: 1 });
  });

  it('leaves settings alone when already current', () => {
    const s = { a: 1 };
    expect(migrate(s, 3, steps)).toBe(s);
  });

  it('refuses a version newer than the app', () => {
    expect(() => migrate({}, 4, steps)).toThrow(LinkError);
  });

  it('refuses a version below 1', () => {
    expect(() => migrate({}, 0, steps)).toThrow(LinkError);
  });
});

describe('restoreSettings versions', () => {
  it('ignores a newer version and leaves the state untouched', () => {
    const state = structuredClone(appState);
    const before = JSON.stringify(state);
    expect(restoreSettings(state, { version: 2, settings: { showLess: !state.showLess } })).toBe(false);
    expect(JSON.stringify(state)).toBe(before);
  });
});
