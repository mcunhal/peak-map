import { describe, it, expect } from 'vitest';
import { PARTS } from './monsterParts';
import { drawer, blots } from './blob';
import { rng } from './draw';

const PENS = [0.3, 0.5, 0.8, 1];
const NAMES = [
  'head.serpent', 'head.dolphin', 'head.beast',
  'horns.curved', 'horns.narwhal',
  'crest.spikes', 'crest.hair', 'crest.mane',
  'fin.fan', 'fin.frill', 'fin.fluke',
  'limb.flipper', 'tentacle',
  'body.hump', 'body.coil', 'body.neck',
];
const LEFT_LIGHT = [-1, -1];
// Bodies, tentacles and flippers rise from the water or rest on it; heads,
// horns, crests and fins are carried in the air.
const FROM_WATER = new Set(['body.hump', 'body.coil', 'body.neck', 'tentacle', 'limb.flipper']);
const place = (name, scale) => ({ at: [0, FROM_WATER.has(name) ? 0 : -2 * scale], dir: 0, scale, light: LEFT_LIGHT });
const build = (name, seed, scale, pen) => PARTS[name](rng(seed * 31 + 7), place(name, scale), pen);

describe('monster parts', () => {
  it('has every part the design names', () => {
    for (const name of NAMES) expect(typeof PARTS[name], name).toBe('function');
  });

  it('every part draws its silhouette', () => {
    for (const name of NAMES) {
      for (let seed = 1; seed <= 30; ++seed) {
        const part = build(name, seed, 20, 0.3);
        expect(part.rungs[0].length, `${name} seed ${seed}`).toBeGreaterThan(0);
      }
    }
  });

  it('every part carries its detail when big', () => {
    for (const name of NAMES) {
      if (name === 'body.hump' || name === 'fin.frill') continue;
      let detailed = 0;
      for (let seed = 1; seed <= 30; ++seed) if (build(name, seed, 30, 0.3).rungs[1].length) ++detailed;
      expect(detailed / 30, name).toBeGreaterThanOrEqual(0.8);
    }
  });

  it('parts do not blot on their own', () => {
    for (const name of NAMES) {
      for (const pen of PENS) {
        for (const scale of [6, 12, 25]) {
          for (let seed = 1; seed <= 20; ++seed) {
            const part = build(name, seed, scale, pen);
            const d = drawer(pen);
            for (const rung of part.rungs) for (const group of rung) d.add(...group);
            expect(blots(d.strokes, pen), `${name} seed ${seed} at ${scale} mm, pen ${pen}`).toEqual([]);
          }
        }
      }
    }
  });

  it('deterministic', () => {
    for (const name of NAMES) expect(build(name, 5, 18, 0.5)).toEqual(build(name, 5, 18, 0.5));
  });

  it('narwhal horn is long and straight', () => {
    for (let seed = 1; seed <= 20; ++seed) {
      const scale = 20;
      const pts = build('horns.narwhal', seed, scale, 0.3).rungs[0].flat(2);
      const xy = [];
      for (let i = 0; i < pts.length; i += 2) xy.push([pts[i], pts[i + 1]]);
      // From its root to its tip, the point furthest from the root.
      const a = place('horns.narwhal', scale).at;
      let b = a, span = 0;
      for (const p of xy) {
        const d = Math.hypot(p[0] - a[0], p[1] - a[1]);
        if (d > span) { span = d; b = p; }
      }
      expect(span).toBeGreaterThanOrEqual(0.8 * scale);
      // Every point of its outline near that line: straight, give or take half its width.
      const ux = (b[0] - a[0]) / span, uy = (b[1] - a[1]) / span;
      for (const p of xy) expect(Math.abs((p[0] - a[0]) * uy - (p[1] - a[1]) * ux)).toBeLessThan(0.05 * scale);
    }
  });
});
