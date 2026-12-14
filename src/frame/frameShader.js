/**
 * GLSL (ES 3.00, for three's RawShaderMaterial) for the Frame view, and the
 * JS that fills its uniforms. Pure strings and numbers: no `three` import.
 *
 * Conventions are `frameCamera`'s: local metres, x east, y north, z the ABSOLUTE
 * elevation. The vertex transform is `frameHeight` on the GPU: the formula is
 * ONE template constant, `HEIGHT_EXPR`, spliced into the GLSL and evaluated by
 * the tests against `frameHeight`, so the two cannot drift apart.
 *
 * The lift is an NDC y offset applied after the divide (so `* clip.w` here),
 * computed from the RAW z, as `frameCamera.liftNdc`.
 *
 * Lines (`LINE_*`): the scene should set `polygonOffset` on the line material
 * for the slight depth bias that keeps draped lines above the terrain; no
 * bias is done in the shader.
 */

/** `frameHeight`'s formula in GLSL names: `z` and `d2` are locals of the vertex shader. */
export const HEIGHT_EXPR = 'uGround + (z - uGround) * uExaggeration - d2 * uDrop';
/** `frameCamera.liftNdc`'s formula, same idea. */
export const LIFT_EXPR = '2.0 * uLift * (z - uLiftBase) / uPageHeightMm';

export const MAX_STRIPES = 4;

/**
 * Stripes fade with their spacing on screen (spacing / fwidth of the distance,
 * in pixels): full at STRIPE_FADE_FULL_PX or more, gone at STRIPE_FADE_ZERO_PX or
 * less, a smoothstep between. Dense far ground turns into an even tone instead
 * of dropouts or moire.
 */
export const STRIPE_FADE_FULL_PX = 4.0;
export const STRIPE_FADE_ZERO_PX = 1.5;

const VERTEX_UNIFORMS = `uniform mat4 uView;
uniform mat4 uProjection;
uniform float uGround;
uniform float uExaggeration;
uniform float uDrop;
uniform vec2 uFoot;
uniform float uLift;
uniform float uLiftBase;
uniform float uPageHeightMm;`;

/** The shared vertex transform. `vWorld` is x, y and the DRAWN height (exaggerated, dropped). */
const VERTEX_BODY = `in vec3 position;
out vec3 vWorld;

void main() {
  float z = position.z;
  vec2 rel = position.xy - uFoot;
  float d2 = dot(rel, rel);
  float h = ${HEIGHT_EXPR};
  vWorld = vec3(position.xy, h);
  vec4 clip = uProjection * uView * vec4(position.xy, h, 1.0);
  clip.y += (${LIFT_EXPR}) * clip.w;
  gl_Position = clip;
}`;

export const VERTEX_SHADER = `#version 300 es
precision highp float;
precision highp int;
${VERTEX_UNIFORMS}
${VERTEX_BODY}
`;

export const TERRAIN_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;
uniform vec3 uLightDir;
uniform float uStripeWidthPx;
uniform int uStripeCount;
uniform float uStripeSpacing[${MAX_STRIPES}];
uniform vec3 uStripeColor[${MAX_STRIPES}];
uniform vec2 uStripeDir;
uniform vec2 uFoot;
in vec3 vWorld;
out vec4 outColor;

void main() {
  // Flat normal from the screen-space derivatives of the drawn position.
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  if (n.z < 0.0) n = -n;
  float lambert = clamp(dot(n, normalize(uLightDir)), 0.0, 1.0);
  vec3 colour = vec3(0.80 + 0.17 * lambert);
  for (int i = 0; i < ${MAX_STRIPES}; i++) {
    if (i >= uStripeCount) break;
    // Lines of constant distance ahead of the foot, along the heading.
    float t = dot(vWorld.xy - uFoot, uStripeDir) / uStripeSpacing[i];
    float w = max(fwidth(t), 1e-6); // spacings per pixel
    float spacingPx = 1.0 / w;
    float fade = smoothstep(${STRIPE_FADE_ZERO_PX.toFixed(1)}, ${STRIPE_FADE_FULL_PX.toFixed(1)}, spacingPx);
    float dist = abs(fract(t + 0.5) - 0.5);
    float line = (1.0 - smoothstep(0.0, max(w * uStripeWidthPx * 0.5, 1e-5), dist)) * fade;
    // What the faded stripes would cover, as an even tone. Capped light: the
    // true render never packs lines this close (Distant detail keeps far ridge
    // lines apart), so at 0.6 the far slopes read as dark slabs it never draws.
    float tone = min(0.25, uStripeWidthPx * w) * (1.0 - fade);
    colour = mix(colour, uStripeColor[i], clamp(line + tone, 0.0, 1.0));
  }
  outColor = vec4(colour, 1.0);
}
`;

export const LINE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;
uniform vec3 uColor;
uniform float uOpacity;
in vec3 vWorld;
out vec4 outColor;

void main() {
  outColor = vec4(uColor, uOpacity);
}
`;

/** Names of the uniforms a GLSL source declares. */
export function declaredUniforms(...sources) {
  const names = new Set();
  for (const src of sources) {
    for (const m of src.matchAll(/uniform\s+(?:highp\s+|mediump\s+|lowp\s+)?\w+\s+(\w+)\s*(?:\[\d+\])?\s*;/g)) names.add(m[1]);
  }
  return [...names];
}

/** Unit vector toward the light in the local frame. Azimuth clockwise from north. */
export function lightDirection(azimuthDeg, altitudeDeg = 45) {
  const az = (azimuthDeg * Math.PI) / 180;
  const alt = (altitudeDeg * Math.PI) / 180;
  return [Math.sin(az) * Math.cos(alt), Math.cos(az) * Math.cos(alt), Math.sin(alt)];
}

/** '#rrggbb' or '#rgb' to [r, g, b] in 0..1. Unparseable gives black. */
export function hexToRgb(hex) {
  let s = String(hex ?? '').trim().replace(/^#/, '');
  if (s.length === 3) s = [...s].map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(s)) return [0, 0, 0];
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
}

const penColour = (pens, ref) => {
  const pen = pens?.[ref];
  return typeof pen === 'string' ? pen : pen?.color ?? pen?.colour;
};

/**
 * Ridge-line layers `{ spacingMm, penRef }` (frameCompose's `stripes` layers,
 * with `spacingMm` lifted from `layer.stripes.spacingMm` if nested) to stripe
 * sets in metres. `mmPerMetreAtTarget` is the drawable width in mm over the
 * frame width in metres. Pens map penRef to a hex string or `{ color }`.
 * At most MAX_STRIPES; layers without stripes are ignored.
 */
export function stripeUniforms(layers, pens, mmPerMetreAtTarget) {
  const out = [];
  for (const layer of layers || []) {
    const spacingMm = layer?.stripes?.spacingMm ?? layer?.spacingMm;
    if (!(spacingMm > 0) || !(mmPerMetreAtTarget > 0)) continue;
    out.push({ spacingM: spacingMm / mmPerMetreAtTarget, color: hexToRgb(penColour(pens, layer.penRef)) });
    if (out.length === MAX_STRIPES) break;
  }
  return out;
}

/** Uniforms every material shares (the vertex transform). */
function transformUniforms(fc) {
  // frameCamera exposes liftNdc(z) = 2 * lift * (z - liftBase) / pageHeightMm.
  // Recover the two numbers from it so there is one source of truth.
  const pageHeightMm = fc.pageSpan[1];
  const slope = fc.liftNdc(1) - fc.liftNdc(0); // 2 * lift / pageHeightMm
  const lift = (slope * pageHeightMm) / 2;
  const liftBase = slope ? -fc.liftNdc(0) / slope : 0;
  return {
    uView: Float32Array.from(fc.view),
    uProjection: Float32Array.from(fc.projection),
    uGround: fc.ground,
    uExaggeration: fc.exaggeration,
    uDrop: fc.drop,
    uFoot: [fc.foot[0], fc.foot[1]],
    uLift: lift,
    uLiftBase: liftBase,
    uPageHeightMm: pageHeightMm,
  };
}

/**
 * Uniform values for the terrain material, covering every uniform its GLSL
 * declares.
 * @param {object} fc - a `frameCamera`
 * @param {object} o
 * @param {Array<{spacingM, color}>} [o.stripes] - `stripeUniforms`'s output
 * @param {{azimuth, altitude?}|number[]} [o.light] - azimuth/altitude in degrees, or a direction
 * @param {number} [o.heading] - degrees; default 0 (stripes run along it)
 * @param {number} [o.stripeWidthPx]
 */
export function uniformsFor(fc, { stripes = [], light = { azimuth: 315 }, heading = 0, stripeWidthPx = 1.25 } = {}) {
  const spacing = new Float32Array(MAX_STRIPES).fill(1);
  const colour = new Float32Array(MAX_STRIPES * 3);
  const sets = stripes.slice(0, MAX_STRIPES);
  sets.forEach((s, i) => {
    spacing[i] = s.spacingM;
    colour.set(s.color, i * 3);
  });
  const h = (heading * Math.PI) / 180;
  return {
    ...transformUniforms(fc),
    uLightDir: Array.isArray(light) ? [...light] : lightDirection(light.azimuth, light.altitude ?? 45),
    uStripeWidthPx: stripeWidthPx,
    uStripeCount: sets.length,
    uStripeSpacing: spacing,
    uStripeColor: colour,
    uStripeDir: [Math.sin(h), Math.cos(h)],
  };
}

/** Uniform values for the line material. */
export function lineUniformsFor(fc, { color = '#000000', opacity = 1 } = {}) {
  return {
    ...transformUniforms(fc),
    uColor: Array.isArray(color) ? [...color] : hexToRgb(color),
    uOpacity: opacity,
  };
}
