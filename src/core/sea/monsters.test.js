import { describe, it, expect } from 'vitest';
import { monsterStrokes, RECIPES, TELLING } from './monsters';
import { SPREAD, SURROUNDS } from './surround';
import { motifStrokes } from './motifs';
import { blots } from './blob';

const PENS = [0.3, 0.5, 0.8, 1];
const minY = (strokes) => Math.min(...strokes.flatMap((s) => s.filter((_, i) => i % 2)));

describe('generated sea monsters', () => {
  it('deterministic', () => {
    expect(monsterStrokes(7, 20, 0.5)).toEqual(monsterStrokes(7, 20, 0.5));
  });

  it('every recipe and part turns up', () => {
    const recipes = new Set(), names = new Set();
    for (let seed = 1; seed <= 400; ++seed) {
      const m = monsterStrokes(seed, 25, 0.3);
      recipes.add(m.recipe);
      for (const n of m.drawn) names.add(n);
    }
    for (const r of RECIPES) expect(recipes.has(r), r).toBe(true);
    for (const n of ['head', 'narwhal', 'horns', 'spikes', 'hair', 'mane', 'fan', 'frill', 'fluke', 'flipper', 'tentacle', 'coil', 'hump']) {
      expect(names.has(n), n).toBe(true);
    }
  });

  it('never a blot', () => {
    for (const pen of PENS) {
      for (const size of [6, 10, 16, 25, 40]) {
        for (let seed = 1; seed <= 100; ++seed) {
          expect(blots(monsterStrokes(seed, size, pen).strokes, pen), `seed ${seed}, ${size} mm, pen ${pen}`).toEqual([]);
        }
      }
    }
  });

  it('recognisable small', () => {
    for (let seed = 1; seed <= 200; ++seed) {
      const m = monsterStrokes(seed, 6, 1);
      expect(m.strokes.length, `seed ${seed}`).toBeGreaterThan(0);
      // Standing up out of the water, by a good share of its body's width.
      expect(minY(m.strokes), `seed ${seed} (${m.recipe})`).toBeLessThan(-0.3 * (6 / SPREAD[m.surround]));
      expect(m.drawn.has(TELLING[m.recipe]), `seed ${seed} (${m.recipe}) has its ${TELLING[m.recipe]}`).toBe(true);
    }
  });

  it('tiny monsters do not break', () => {
    for (const size of [3, 4, 5]) {
      for (let seed = 1; seed <= 50; ++seed) {
        const m = monsterStrokes(seed, size, 1);
        expect(blots(m.strokes, 1)).toEqual([]);
      }
    }
  });

  it('more detail when bigger', () => {
    let big = 0;
    for (let seed = 1; seed <= 100; ++seed) {
      if ([...monsterStrokes(seed, 25, 0.3).rungs.values()].some((r) => r >= 2)) ++big;
      expect([...monsterStrokes(seed, 6, 0.3).rungs.values()].some((r) => r >= 2), `seed ${seed} at 6 mm`).toBe(false);
    }
    expect(big / 100).toBeGreaterThanOrEqual(0.7);
  });

  it('detail never falls as it grows', () => {
    // The parts that make it a monster, its head and body, never lose a rung
    // as it grows. An ornament may give way to a neighbour that now fits (a
    // coil that appears takes the room a lock of hair had), so for the whole
    // monster it is enough that the biggest has more than the smallest.
    const BODY = ['head', 'neck', 'hump', 'coil', 'tentacle'];
    const total = (m) => [...m.rungs.values()].reduce((n, r) => n + r + 1, 0);
    for (let seed = 1; seed <= 60; ++seed) {
      let last = new Map();
      for (const size of [8, 12, 16, 25, 40]) {
        const m = monsterStrokes(seed, size, 0.3);
        for (const name of BODY) {
          if (!last.has(name) || m.hidden.has(name)) continue;
          expect(m.rungs.get(name) ?? -1, `seed ${seed}: ${name} at ${size} mm`).toBeGreaterThanOrEqual(last.get(name));
        }
        last = m.rungs;
      }
      expect(total(monsterStrokes(seed, 40, 0.3)), `seed ${seed}`).toBeGreaterThan(total(monsterStrokes(seed, 8, 0.3)));
    }
  });

  it('a thicker pen only removes', () => {
    for (let seed = 1; seed <= 100; ++seed) {
      const thin = monsterStrokes(seed, 16, 0.3), thick = monsterStrokes(seed, 16, 1);
      expect(thick.recipe).toBe(thin.recipe);
      // A part may be wholly behind a fog only the thinner pen can draw.
      for (const n of thick.drawn) expect(thin.drawn.has(n) || thin.hidden.has(n), `seed ${seed}: ${n} at 1.0 but not at 0.3`).toBe(true);
    }
  });

  it('the ladder holds', () => {
    for (let seed = 1; seed <= 100; ++seed) {
      const m = monsterStrokes(seed, 25, 0.3);
      for (const [name, rung] of m.rungs) if (rung >= 1) expect(m.drawn.has(name), `seed ${seed}: ${name}`).toBe(true);
      for (const name of m.drawn) expect(m.rungs.has(name), `seed ${seed}: ${name}`).toBe(true);
    }
  });

  it('facing right keeps closed solids', () => {
    let right = 0;
    for (let seed = 1; seed <= 100; ++seed) {
      const m = monsterStrokes(seed, 20, 0.3);
      if (m.facesRight) ++right;
      for (const s of m.solids) {
        expect(s[0]).toBeCloseTo(s[s.length - 2], 9);
        expect(s[1]).toBeCloseTo(s[s.length - 1], 9);
      }
    }
    expect(right).toBeGreaterThan(20);
  });

  it('shade on the side away from the light', () => {
    // The light comes from the upper left of the sheet, whichever way a monster faces.
    let left = 0, right = 0;
    for (let seed = 1; seed <= 200; ++seed) {
      const m = monsterStrokes(seed, 30, 0.3);
      if (!m.hatchCentre) continue;
      const [dx, dy] = m.hatchCentre;
      if (m.facesRight) ++right; else ++left;
      expect(dx + dy, `seed ${seed}, facing ${m.facesRight ? 'right' : 'left'}`).toBeGreaterThan(0);
    }
    expect(left).toBeGreaterThan(5);
    expect(right).toBeGreaterThan(5);
  });

  it('fast enough', () => {
    const t0 = performance.now();
    for (let seed = 1; seed <= 50; ++seed) monsterStrokes(seed, 40, 0.3);
    expect((performance.now() - t0) / 50).toBeLessThan(30);
  });

  it('is what the sea layer draws for a monster', () => {
    expect(motifStrokes('monster', 15, { seed: 4, pen: 0.5 })).toEqual(monsterStrokes(4, 15, 0.5).strokes);
  });
});

describe('what surrounds a sea monster', () => {
  it('every surround turns up', () => {
    const resolved = new Set(), drawn = new Set();
    for (let seed = 1; seed <= 400; ++seed) {
      const m = monsterStrokes(seed, 25, 0.3);
      resolved.add(m.surround);
      for (const n of m.drawn) drawn.add(n);
    }
    for (const kind of SURROUNDS.filter((k) => k !== 'random')) expect(resolved.has(kind), kind).toBe(true);
    for (const kind of SURROUNDS.filter((k) => k !== 'random' && k !== 'none')) expect(drawn.has(kind), kind).toBe(true);
  });

  it('a chosen surround wins', () => {
    for (let seed = 1; seed <= 50; ++seed) expect(monsterStrokes(seed, 20, 0.3, { surround: 'fog' }).surround).toBe('fog');
  });

  it('the body makes room for its surround', () => {
    const m = monsterStrokes(3, 20, 0.3, { surround: 'fog' });
    expect(m.drawn.has('fog')).toBe(true);
    expect(m.bodyWidth).toBeLessThanOrEqual(20 / 1.6 + 0.5);
    const xs = m.strokes.flatMap((s) => s.filter((_, i) => i % 2 === 0));
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(20.05);
  });

  it('the scale follows the choice, not the pen', () => {
    const thin = monsterStrokes(3, 8, 0.3, { surround: 'fog' }), thick = monsterStrokes(3, 8, 1, { surround: 'fog' });
    expect(thick.surround).toBe('fog');
    expect(Math.abs(thick.bodyWidth - thin.bodyWidth)).toBeLessThan(0.01 * 8 + 0.5);
  });

  it('surrounds never blot', () => {
    for (const surround of SURROUNDS) {
      for (const pen of PENS) {
        for (const size of [8, 16, 30]) {
          for (let seed = 1; seed <= 30; ++seed) {
            expect(blots(monsterStrokes(seed, size, pen, { surround }).strokes, pen), `${surround}, seed ${seed}, ${size} mm, pen ${pen}`).toEqual([]);
          }
        }
      }
    }
  });
});
