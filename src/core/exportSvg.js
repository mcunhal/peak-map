/**
 * Optimise a rendered sheet and write its SVG: the export, minus the worker's
 * bookkeeping. Shared by the worker and the preset SVG goldens.
 */
import { writeSvg } from './svgWriter';
import { optimizeLayers, measurePlot, compareMetrics, vpypeRecipe } from './optimize';
import { orderForPlotting, planFor } from './penPlan';
import { applyPens } from './pens';

/**
 * @param {object} parts - `{layers, page, title, attribution, machine, background}`, what a render keeps
 * @param {object} optimizeSettings
 * @param {object|null} style - `{pens, background}` as they are now, if they changed after the render
 */
export function exportSvg(parts, optimizeSettings = {}, style = null) {
  const { page, title, attribution, machine } = parts;
  // The page sends the pens and paper as they are now, which may differ from the
  // render's: a pen changed afterwards restyles the page without rendering.
  const layers = style
    ? orderForPlotting(applyPens(parts.layers, style.pens))
    : parts.layers;
  const background = style ? style.background : parts.background;
  const measure = { ...machine, minStrokeLength: optimizeSettings.minStrokeLength || machine.minStrokeLength };
  const before = measurePlot(layers, measure);
  const optimized = optimizeLayers(layers, optimizeSettings);
  const after = measurePlot(optimized, measure);
  const penSteps = planFor(optimized, measure, after, title);
  const svg = writeSvg({
    page,
    layers: optimized,
    title,
    // Without this the sheet is transparent, and viewers that do not paint a
    // background of their own show black strokes on black.
    background,
    // CC-BY-4.0 requires the credit to travel with the work, and the SVG is
    // what actually leaves: it gets plotted, shared and filed long after this
    // page is closed.
    attribution,
    description: penSteps.text,
  });
  return {
    svg,
    metrics: compareMetrics(before, after),
    penPlan: penSteps,
    vpype: vpypeRecipe(optimizeSettings),
  };
}
