/**
 * The symbols that can be placed at a coordinate, as pen strokes. Pure, and kept
 * apart from `markers.js` so the panel can list them without the stroke fonts.
 *
 * Each is drawn around its point, in millimetres with y down the page, `size`
 * across its longest side. The flag and the pin stand *on* their point; the
 * rest are centred on it.
 */

export const SYMBOLS = [
  { id: 'cross', name: 'Cross' },
  { id: 'circle', name: 'Circle' },
  { id: 'dot', name: 'Dot' },
  { id: 'triangle', name: 'Summit triangle' },
  { id: 'square', name: 'Square' },
  { id: 'star', name: 'Star' },
  { id: 'flag', name: 'Flag' },
  { id: 'pin', name: 'Pin' },
];

/** Spacing of the rings that fill a dot: closer than a 0.3 mm pen is wide. */
const FILL_STEP = 0.25;

function arc(cx, cy, r, from = 0, to = Math.PI * 2, steps = 36) {
  const out = [];
  for (let i = 0; i <= steps; ++i) {
    const a = from + ((to - from) * i) / steps;
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return out;
}

const DRAW = {
  cross: (s) => [[-s / 2, 0, s / 2, 0], [0, -s / 2, 0, s / 2]],
  circle: (s) => [arc(0, 0, s / 2)],
  dot: (s) => {
    const rings = [];
    // Smaller than the others for the same size: solid ink reads heavier.
    for (let r = s * 0.3; r > FILL_STEP / 2; r -= FILL_STEP) rings.push(arc(0, 0, r, 0, Math.PI * 2, 24));
    rings.push(arc(0, 0, Math.min(0.1, s * 0.3), 0, Math.PI * 2, 8));
    return rings;
  },
  triangle: (s) => {
    // Centred on its centre of mass, which is where the eye puts a summit.
    const top = (-2 * s) / 3;
    const base = s / 3;
    return [[0, top, s / 2, base, -s / 2, base, 0, top]];
  },
  square: (s) => {
    const h = s / 2;
    return [[-h, -h, h, -h, h, h, -h, h, -h, -h]];
  },
  star: (s) => {
    const out = [];
    for (let i = 0; i <= 10; ++i) {
      const r = (s / 2) * (i % 2 ? 0.382 : 1);
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      out.push(r * Math.cos(a), r * Math.sin(a));
    }
    return [out];
  },
  flag: (s) => [[0, 0, 0, -s], [0, -s, 0.6 * s, -0.8 * s, 0, -0.6 * s]],
  pin: (s) => {
    const r = 0.35 * s;
    const cy = r - s;
    // Where the two straight sides leave the head: tangents from the point.
    const lean = Math.asin(r / -cy);
    const head = arc(0, cy, r, Math.PI - lean, Math.PI * 2 + lean);
    return [[0, 0, ...head, 0, 0], arc(0, cy, 0.12 * s, 0, Math.PI * 2, 16)];
  },
};

/** @returns {number[][]} polylines around (0, 0), millimetres */
export function symbolStrokes(id, size) {
  const draw = DRAW[id];
  if (!draw) throw new Error(`Unknown symbol "${id}"`);
  return draw(size);
}
