import { describe, it, expect } from 'vitest';
import {
  HEIGHT_EXPR, LIFT_EXPR, VERTEX_SHADER, TERRAIN_FRAGMENT_SHADER, LINE_FRAGMENT_SHADER,
  declaredUniforms, STRIPE_FADE_FULL_PX, STRIPE_FADE_ZERO_PX, uniformsFor, lineUniformsFor, stripeUniforms, lightDirection, hexToRgb,
} from './frameShader';
import { frameCamera, frameHeight } from './frameCamera';

const drawable = { x: 15, y: 15, width: 267, height: 180 };
const camera = { lng: -7.6, lat: 40.2, targetLng: -7.6, targetLat: 40.33, altitude: 3000, pitch: 40, heading: 20, fov: 40, maxDistance: 30000 };
const make = (extra = {}) => frameCamera({ camera, ground: 1200, drawable, curvature: 1, exaggeration: 1.7, ...extra });

function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The GLSL uniform names ARE valid JS identifiers, and the expression is plain
// arithmetic, so `new Function` evaluates the very string that is spliced into
// the shader. The test needs no GLSL runtime and cannot test a copy.
const evalExpr = (expr) => new Function('uGround', 'uExaggeration', 'uDrop', 'uLift', 'uLiftBase', 'uPageHeightMm', 'z', 'd2', `return ${expr};`);

describe('height formula', () => {
  it('HEIGHT_EXPR evaluates to frameHeight', () => {
    const f = evalExpr(HEIGHT_EXPR);
    const r = rng(7);
    for (let i = 0; i < 50; i++) {
      const ground = r() * 3000, exaggeration = 0.5 + r() * 3, drop = r() * 1e-6;
      const z = r() * 4000, d2 = r() * 1e9;
      expect(f(ground, exaggeration, drop, 0, 0, 1, z, d2)).toBeCloseTo(frameHeight(z, d2, { ground, exaggeration, drop }), 6);
    }
  });

  it('LIFT_EXPR evaluates to frameCamera.liftNdc', () => {
    const f = evalExpr(LIFT_EXPR);
    const fc = make({ lift: 0.004, liftBase: 900 });
    const u = uniformsFor(fc);
    for (const z of [0, 900, 1500, 3100]) {
      expect(f(0, 1, 0, u.uLift, u.uLiftBase, u.uPageHeightMm, z, 0)).toBeCloseTo(fc.liftNdc(z), 9);
    }
  });

  it('the vertex shader contains both expressions verbatim', () => {
    expect(VERTEX_SHADER).toContain(HEIGHT_EXPR);
    expect(VERTEX_SHADER).toContain(LIFT_EXPR);
  });
});

describe('uniforms', () => {
  const stripes = stripeUniforms([{ spacingMm: 2, penRef: 'p' }], { p: '#ff8000' }, 0.01);
  const terrain = declaredUniforms(VERTEX_SHADER, TERRAIN_FRAGMENT_SHADER);
  const line = declaredUniforms(VERTEX_SHADER, LINE_FRAGMENT_SHADER);

  it('terrain: declared and supplied sets are equal', () => {
    expect(terrain.length).toBeGreaterThan(10);
    expect(Object.keys(uniformsFor(make(), { stripes })).sort()).toEqual([...terrain].sort());
    expect(Object.keys(uniformsFor(make())).sort()).toEqual([...terrain].sort());
  });

  it('line: declared and supplied sets are equal', () => {
    expect(Object.keys(lineUniformsFor(make())).sort()).toEqual([...line].sort());
  });

  it('values come from the camera', () => {
    const fc = make({ lift: 0.004, liftBase: 900 });
    const u = uniformsFor(fc);
    expect(u.uView).toBeInstanceOf(Float32Array);
    expect(u.uView).toHaveLength(16);
    expect(u.uGround).toBe(1200);
    expect(u.uExaggeration).toBe(1.7);
    expect(u.uDrop).toBe(fc.drop);
    expect(u.uFoot).toEqual(fc.foot);
    expect(u.uLift).toBeCloseTo(0.004, 12);
    expect(u.uLiftBase).toBeCloseTo(900, 6);
    const none = uniformsFor(make());
    expect(none.uLift).toBe(0);
    expect(none.uLiftBase).toBe(0);
  });

  it('stripes: none without ridge layers, arrays have fixed length', () => {
    const u = uniformsFor(make(), { stripes: stripeUniforms([{ id: 'x', polylines: [] }], {}, 0.01) });
    expect(u.uStripeCount).toBe(0);
    expect(u.uStripeSpacing).toHaveLength(4);
    expect(u.uStripeColor).toHaveLength(12);
    const w = uniformsFor(make(), { stripes, heading: 90 });
    expect(w.uStripeCount).toBe(1);
    expect(w.uStripeSpacing[0]).toBeCloseTo(200);
    expect(w.uStripeDir[0]).toBeCloseTo(1);
    expect(w.uStripeDir[1]).toBeCloseTo(0);
  });
});

describe('stripeUniforms', () => {
  it('converts spacing mm to metres at the target and pens to rgb', () => {
    const out = stripeUniforms(
      [{ spacingMm: 3, penRef: 'a', stripes: { spacingMm: 3 } }, { stripes: { spacingMm: 1.5 }, penRef: 'b' }],
      { a: '#ff0000', b: { color: '#00ff80' } },
      267 / 8000, // mm per metre
    );
    expect(out).toHaveLength(2);
    expect(out[0].spacingM).toBeCloseTo(3 / (267 / 8000), 9);
    expect(out[0].color).toEqual([1, 0, 0]);
    expect(out[1].spacingM).toBeCloseTo(1.5 / (267 / 8000), 9);
    expect(out[1].color[1]).toBe(1);
    expect(out[1].color[2]).toBeCloseTo(128 / 255);
  });
  it('caps at 4 and ignores non-ridge layers', () => {
    const layers = Array.from({ length: 6 }, (_, i) => ({ penRef: 'p', stripes: { spacingMm: i + 1 } }));
    expect(stripeUniforms(layers, { p: '#000' }, 1)).toHaveLength(4);
    expect(stripeUniforms([{ polylines: [] }], {}, 1)).toEqual([]);
    expect(stripeUniforms(undefined, {}, 1)).toEqual([]);
  });
  it('hexToRgb handles short and bad input', () => {
    expect(hexToRgb('#fff')).toEqual([1, 1, 1]);
    expect(hexToRgb('nope')).toEqual([0, 0, 0]);
  });
});

describe('lightDirection', () => {
  it('is a unit vector; azimuth 0 is north, 90 east', () => {
    for (const az of [0, 45, 90, 200, 315]) {
      const d = lightDirection(az, 30);
      expect(Math.hypot(...d)).toBeCloseTo(1, 12);
    }
    const n = lightDirection(0);
    expect(n[0]).toBeCloseTo(0);
    expect(n[1]).toBeGreaterThan(0);
    expect(n[2]).toBeCloseTo(Math.SQRT1_2);
    const e = lightDirection(90, 0);
    expect(e[0]).toBeCloseTo(1);
    expect(e[1]).toBeCloseTo(0);
    expect(e[2]).toBeCloseTo(0);
  });
});

describe('GLSL sanity', () => {
  const sources = { VERTEX_SHADER, TERRAIN_FRAGMENT_SHADER, LINE_FRAGMENT_SHADER };
  const io = (src, kw) => Object.fromEntries([...src.matchAll(new RegExp(`^${kw}\\s+(\\w+)\\s+(\\w+);`, 'gm'))].map((m) => [m[2], m[1]]));

  for (const [name, src] of Object.entries(sources)) {
    it(`${name}: version first, braces and parens balanced, has main`, () => {
      expect(src.split('\n')[0]).toBe('#version 300 es');
      expect([...src].filter((c) => c === '{').length).toBe([...src].filter((c) => c === '}').length);
      expect([...src].filter((c) => c === '(').length).toBe([...src].filter((c) => c === ')').length);
      expect(src).toMatch(/void main\(\)/);
    });
  }

  it('vertex outs are matched by name and type in both fragment shaders', () => {
    const outs = io(VERTEX_SHADER, 'out');
    expect(outs).toEqual({ vWorld: 'vec3' });
    for (const frag of [TERRAIN_FRAGMENT_SHADER, LINE_FRAGMENT_SHADER]) expect(io(frag, 'in')).toEqual(outs);
  });
});

describe('stripe fade', () => {
  it('fades smoothly between the constants instead of skipping', () => {
    expect(STRIPE_FADE_FULL_PX).toBe(4);
    expect(STRIPE_FADE_ZERO_PX).toBe(1.5);
    expect(TERRAIN_FRAGMENT_SHADER).toContain('smoothstep(1.5, 4.0, spacingPx)');
    expect(TERRAIN_FRAGMENT_SHADER).not.toContain('continue');
    expect(TERRAIN_FRAGMENT_SHADER).not.toMatch(/w\s*>\s*0\.5/);
  });
});
