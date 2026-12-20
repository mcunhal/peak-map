import { describe, it, expect } from 'vitest';
import { spine, cutAtWater, waterSolid } from './spine';
import { motifStrokes } from './motifs';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function nearestOnPolyline(p, poly) {
  let best = Infinity;
  for (let i = 0; i + 3 < poly.length; i += 2) {
    const ax = poly[i], ay = poly[i + 1], dx = poly[i + 2] - ax, dy = poly[i + 3] - ay;
    const L = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / L));
    best = Math.min(best, Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy));
  }
  return best;
}

function crosses(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

function selfCrosses(poly) {
  const pts = [];
  for (let i = 0; i < poly.length; i += 2) pts.push([poly[i], poly[i + 1]]);
  for (let i = 0; i + 1 < pts.length; ++i) {
    for (let j = i + 2; j + 1 < pts.length; ++j) {
      if (crosses(pts[i], pts[i + 1], pts[j], pts[j + 1])) return true;
    }
  }
  return false;
}

describe('spine', () => {
  it('the outline is as wide as the width says', () => {
    const width = (t) => 4 - 3 * t;
    const sp = spine([0, 0, 20, 0], width);
    for (const t of [0.1, 0.5, 0.9]) {
      expect(Math.abs(dist(sp.at(t, 1), sp.at(t, -1)) - width(t))).toBeLessThan(0.01 * width(t));
    }
  });

  it('at(t, 1) and at(t, -1) lie on the drawn edges, so texture can start on them', () => {
    // A steep taper on a tight curve. Texture that starts on an edge has to
    // touch it, or the drawer sees a near miss: interpolating the centre and
    // the normal apart only slides the point along the edge, since a normal
    // turns rather than stretches, so the point stays on it.
    const bend = [];
    for (let i = 0; i <= 60; ++i) bend.push(3 * Math.cos(i / 20), -3 * Math.sin(i / 20));
    const sp = spine(bend, (t) => 5.5 - 5.4 * t);
    for (const t of [0.13, 0.5, 0.77]) {
      expect(nearestOnPolyline(sp.at(t, 1), sp.left)).toBeLessThan(1e-9);
      expect(nearestOnPolyline(sp.at(t, -1), sp.right)).toBeLessThan(1e-9);
    }
  });

  it('at(t, 0) is on the centre curve', () => {
    const quarter = [];
    for (let i = 0; i <= 32; ++i) {
      const a = (i / 32) * Math.PI / 2;
      quarter.push(10 * Math.cos(a), -10 * Math.sin(a));
    }
    const sp = spine(quarter, () => 2);
    for (const t of [0, 0.2, 0.5, 0.8, 1]) expect(nearestOnPolyline(sp.at(t, 0), quarter)).toBeLessThan(0.01);
  });

  it('a tight bend does not fold the inner edge', () => {
    const bend = [];
    for (let i = 0; i <= 40; ++i) {
      const a = (i / 40) * Math.PI;
      bend.push(2 * Math.cos(a), -2 * Math.sin(a));
    }
    // At width 3 the half-width is inside the radius; at 5 it is past it, and
    // only the clamp keeps the inner edge from folding.
    for (const w of [3, 5]) {
      const sp = spine(bend, () => w);
      const inner = nearestOnPolyline([0, 0], sp.left) < nearestOnPolyline([0, 0], sp.right) ? sp.left : sp.right;
      expect(selfCrosses(inner), `width ${w}`).toBe(false);
    }
  });

  it('the waterline cut keeps only what is above the water', () => {
    const ring = [-4, 3, -4, -5, 4, -5, 4, 3, -4, 3];
    const pieces = cutAtWater(ring);
    expect(pieces.length).toBeGreaterThan(0);
    for (const p of pieces) {
      for (let i = 1; i < p.length; i += 2) expect(p[i]).toBeLessThanOrEqual(1e-9);
      for (let i = 1; i + 2 < p.length; i += 2) expect(Math.abs(p[i]) < 1e-9 && Math.abs(p[i + 2]) < 1e-9).toBe(false);
    }
  });

  it('the water solid is closed', () => {
    const ring = [-4, 3, -4, -5, 4, -5, 4, 3, -4, 3];
    const solid = waterSolid(ring);
    const n = solid.length;
    expect(solid[0]).toBeCloseTo(solid[n - 2], 9);
    expect(solid[1]).toBeCloseTo(solid[n - 1], 9);
    for (let i = 1; i < n; i += 2) expect(solid[i]).toBeLessThanOrEqual(1e-9);
    expect(waterSolid([-1, 1, 1, 1, 1, 2, -1, 1])).toBe(null);
  });

  it('the whirlpool still draws from motifs.js', () => {
    // Recorded before whirlpoolBox moved out of motifs.js.
    const s = motifStrokes('whirlpool', 10, { seed: 3 });
    const flat = s.flat();
    expect(s.length).toBe(1);
    expect(flat.length).toBe(542);
    expect(flat.reduce((a, v) => a + v, 0)).toBeCloseTo(13.781136694, 6);
    expect(flat.reduce((a, v, i) => a + v * (i % 7 + 1), 0)).toBeCloseTo(51.883374767, 6);
  });
});
