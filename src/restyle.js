/**
 * Changing pens or paper without rendering again.
 *
 * A render is geometry plus pens. When only the pens (or the paper) change, the
 * geometry the worker made is still right, so the main thread re-colours the
 * layers it already holds. `presentResult` is the one place that does it, and
 * every landed render goes through it with the style current at that moment:
 * a pen changed while a render was in flight must show on the result that
 * arrives, even though that result was built with the old pens.
 */
import { applyPens } from './core/pens';
import { orderForPlotting, describePlot } from './core/penPlan';

/** The pens the style settings currently hold, in the shape `applyPens` takes. */
export function stylePens(appState) {
  return {
    terrain: { color: appState.terrainPenColor, width: Number(appState.terrainPenWidth) },
    algorithmPens: appState.algorithmPens,
    layers: appState.layers || [],
    skyline: appState.skylinePen,
    compass: { color: appState.compassColor, width: Number(appState.compassPenWidth) },
  };
}

/** Pens and sheet colour: everything a restyle or an export applies to a render. */
export function styleOf(appState) {
  return {
    pens: stylePens(appState),
    background: appState.includeBackground ? appState.paperColor : null,
  };
}

/**
 * A render result wearing the given style: pens applied, layers back in
 * plotting order (a pen that became broad goes last), and the figures and pen
 * plan worked out again for the new pens.
 *
 * @param {object} result
 * @param {{pens: object, background: string|null}} style
 * @param {{machine: object, optimize: object, title: string}} plan
 */
export function presentResult(result, style, { machine, optimize, title }) {
  const layers = orderForPlotting(applyPens(result.layers, style.pens));
  const { metrics, penPlan } = describePlot(layers, machine, optimize || {}, title);
  return { ...result, layers, metrics, penPlan };
}
