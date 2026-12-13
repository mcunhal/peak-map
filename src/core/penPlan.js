/**
 * The plot as a sequence of pens.
 *
 * A pen plotter that holds one pen (a Cricut, an AxiDraw without a changer)
 * plots a multi-pen sheet as a series of passes with a manual swap between
 * them. Three things make that go well, and this module owns them:
 *
 *   Order.  Light before dark and fine before broad: a broad marker drawn early
 *           smears under the fine work that follows, and a slip in a light layer
 *           is hidden by the dark ones over it. Layers with the same pen are kept
 *           together, so the pen is swapped once.
 *   A plan. Which pen goes in at each step, what it draws, and how long it
 *           takes, so the swaps can be planned and the time trusted.
 *   Short strokes. Ink pools at every pen-down; a stroke under a millimetre
 *           prints as a blot. More than a few percent of them is worth a warning
 *           before an hour of plotting, not after.
 */
import { measurePlot, compareMetrics } from './optimize';

/** Share of strokes under the minimum that is worth warning about. */
export const SHORT_STROKE_WARNING = 0.05;

/** Width at which a pen counts as broad (a marker or gel pen) and goes last. */
const BROAD_MM = 0.8;

function parseColor(color) {
  const c = String(color || '#000000').trim();
  let m = /^#([0-9a-f]{3})$/i.exec(c);
  if (m) return m[1].split('').map((h) => parseInt(h + h, 16));
  m = /^#([0-9a-f]{6})/i.exec(c);
  if (m) return [0, 2, 4].map((k) => parseInt(m[1].slice(k, k + 2), 16));
  m = /^rgba?\(([^)]+)\)/i.exec(c);
  if (m) return m[1].split(',').slice(0, 3).map((v) => Number.parseFloat(v));
  return [0, 0, 0];
}

/** Relative luminance, 0 black to 1 white (WCAG). */
export function lightness(color) {
  const [r, g, b] = parseColor(color).map((v) => {
    const s = Math.min(255, Math.max(0, v)) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The pen a layer is drawn with: what has to be in the holder. */
export function penKey(layer) {
  return `${String(layer.penColor || '#000000').toLowerCase()}|${Number(layer.penWidth ?? 0.3)}`;
}

/**
 * Layers in the order to plot them: light to dark, fine to broad, broad pens
 * last whatever their colour, layers sharing a pen together. Stable otherwise,
 * so the order the algorithms were chosen in still breaks ties.
 */
export function orderForPlotting(layers) {
  const keyed = layers.map((layer, index) => ({ layer, index, key: penKey(layer) }));
  // A pen's place is decided by its first layer, so its layers stay together.
  const firstIndex = new Map();
  for (const { key, index } of keyed) if (!firstIndex.has(key)) firstIndex.set(key, index);
  const rank = (layer) => {
    const width = Number(layer.penWidth ?? 0.3);
    return [
      width >= BROAD_MM ? 1 : 0,
      // Coarse steps, so two near-blacks do not reorder on a rounding error.
      -Math.round(lightness(layer.penColor) * 20),
      width,
    ];
  };
  return keyed
    .sort((a, b) => {
      const ra = rank(a.layer);
      const rb = rank(b.layer);
      for (let k = 0; k < ra.length; ++k) if (ra[k] !== rb[k]) return ra[k] - rb[k];
      if (a.key !== b.key) return firstIndex.get(a.key) - firstIndex.get(b.key);
      return a.index - b.index;
    })
    .map(({ layer }) => layer);
}

/**
 * One step per pen, in plotting order.
 *
 * @param {Array} layers - optimised layers, already in plotting order
 * @param {object} machine - drawSpeed, travelSpeed, penLiftTime, minStrokeLength
 * @returns {{steps: Array, totalSeconds: number, penChanges: number}}
 */
export function penPlan(layers, machine = {}) {
  const steps = [];
  for (const layer of layers) {
    if (!layer.polylines || !layer.polylines.length) continue;
    const key = penKey(layer);
    let step = steps[steps.length - 1];
    if (!step || step.key !== key) {
      step = { key, color: layer.penColor, width: Number(layer.penWidth ?? 0.3), layers: [] };
      steps.push(step);
    }
    step.layers.push(layer);
  }
  let totalSeconds = 0;
  const out = steps.map((step, i) => {
    const m = measurePlot(step.layers, machine);
    totalSeconds += m.seconds;
    return {
      step: i + 1,
      color: step.color,
      width: step.width,
      layers: step.layers.map((l) => ({ id: l.id, label: l.label || l.id, passes: l.passes || 1 })),
      strokes: m.paths,
      penDownMm: m.penDownMm,
      seconds: m.seconds,
    };
  });
  return { steps: out, totalSeconds, penChanges: Math.max(0, out.length - 1) };
}

/**
 * The share of strokes under the minimum length, deliberate dots aside, and
 * whether it is worth a warning.
 */
export function shortStrokeShare(metrics) {
  if (!metrics) return { share: 0, warn: false };
  const strokes = (metrics.paths || 0) - (metrics.dots || 0);
  const share = strokes > 0 ? (metrics.shortStrokes || 0) / strokes : 0;
  return { share, warn: share > SHORT_STROKE_WARNING };
}

function formatSeconds(s) {
  const minutes = s / 60;
  if (minutes < 1) return `${Math.round(s)} s`;
  if (minutes < 60) return `${minutes.toFixed(1)} min`;
  return `${Math.floor(minutes / 60)} h ${Math.round(minutes % 60)} min`;
}

/** A colour's name for a person loading pens, as near as a few words get. */
export function colourName(color) {
  const [r, g, b] = parseColor(color).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;
  if (chroma < 0.1) return max < 0.15 ? 'black' : max > 0.9 ? 'white' : 'grey';
  let hue;
  if (max === r) hue = ((g - b) / chroma + 6) % 6;
  else if (max === g) hue = (b - r) / chroma + 2;
  else hue = (r - g) / chroma + 4;
  hue *= 60;
  if (hue < 15 || hue >= 330) return max < 0.6 ? 'brown' : 'red';
  if (hue < 45) return max < 0.75 ? 'brown' : 'orange';
  if (hue < 70) return max < 0.6 ? 'olive' : 'yellow';
  if (hue < 165) return 'green';
  if (hue < 260) return 'blue';
  return 'purple';
}

/**
 * The plan as text, for printing beside the plotter or keeping in the SVG.
 *
 * @param {object} plan  - from penPlan
 * @param {object} [extra] - {title, shortStrokes: {share, minStrokeLength}}
 */
export function planText(plan, { title = null, shortStrokes = null } = {}) {
  const lines = [];
  if (title) lines.push(title, '');
  lines.push(
    `${plan.steps.length} pen${plan.steps.length === 1 ? '' : 's'}, ` +
      `${plan.penChanges} change${plan.penChanges === 1 ? '' : 's'}, about ${formatSeconds(plan.totalSeconds)} of plotting.`
  );
  lines.push('Plot the steps in order. Keep the paper where it is between them: lift the pen, swap it, carry on.', '');
  for (const step of plan.steps) {
    lines.push(
      `${step.step}. ${colourName(step.color)} ${step.width} mm (${step.color}) ` +
        `- ${step.strokes.toLocaleString('en')} strokes, ${(step.penDownMm / 1000).toFixed(1)} m of line, about ${formatSeconds(step.seconds)}`
    );
    for (const layer of step.layers) {
      lines.push(`     layer "${layer.label}"${layer.passes > 1 ? `, drawn ${layer.passes} times` : ''}`);
    }
  }
  if (shortStrokes && shortStrokes.warn) {
    lines.push(
      '',
      `Warning: ${(shortStrokes.share * 100).toFixed(0)}% of strokes are shorter than ${shortStrokes.minStrokeLength} mm. ` +
        'On a plotter that pools ink at every pen-down they print as dots. ' +
        'Set Short strokes to join or drop them, or widen the spacing.'
    );
  }
  return lines.join('\n');
}

/**
 * The pen plan for a finished plot: one step per pen in plotting order, with
 * its time, and the short-stroke share, for the panel and the SVG's <desc>.
 */
export function planFor(layers, measure, after, title) {
  const plan = penPlan(layers, measure);
  const shortStrokes = { ...shortStrokeShare(after), minStrokeLength: after.minStrokeLength };
  return { plan, shortStrokes, text: planText(plan, { title, shortStrokes }) };
}

/** The plot's numbers as drawn, before any optimiser has touched it. */
export function describePlot(layers, machine, optimizeSettings, title) {
  const measure = { ...machine, minStrokeLength: optimizeSettings.minStrokeLength || machine.minStrokeLength };
  const raw = measurePlot(layers, measure);
  return { metrics: compareMetrics(raw, raw), penPlan: planFor(layers, measure, raw, title) };
}
