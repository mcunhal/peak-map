/**
 * The whirlpool drawing, shared by the whirlpool motif (motifs.js) and the
 * whirlpool round a sea monster (surround.js). Pure.
 */

/**
 * A generated whirlpool in box units, centred at (5, 5.5).
 *
 * @param {object} options
 * @param {number} options.turns - how many times each arm winds round
 * @param {number} options.arms - interleaved spiral arms, 1 to 3
 * @param {number} options.openness - 1 even spacing; higher, a tight eye and wide rim
 * @param {number} options.seed
 */
export function whirlpoolBox({ turns = 3, arms = 1, openness = 1.4, seed = 1 } = {}) {
  let state = (Math.abs(Math.round(seed)) * 9301 + 49297) % 233280;
  const random = () => (state = (state * 9301 + 49297) % 233280) / 233280;
  const strokes = [];
  const armCount = Math.max(1, Math.min(3, Math.round(arms)));
  const wobble = 0.02 + 0.04 * random();
  for (let a = 0; a < armCount; ++a) {
    const phase = (a / armCount) * 2 * Math.PI + random() * 0.6;
    const pts = [];
    const n = Math.max(24, Math.round(90 * turns));
    for (let i = 0; i <= n; ++i) {
      const t = i / n;
      const angle = phase + t * turns * 2 * Math.PI;
      const r = 0.25 + 4.4 * Math.pow(t, Math.max(0.3, openness)) * (1 + wobble * Math.sin(angle * 3 + a));
      pts.push(5 + r * Math.cos(angle), 5.5 + 0.5 * r * Math.sin(angle));
    }
    strokes.push(pts);
  }
  return strokes;
}
