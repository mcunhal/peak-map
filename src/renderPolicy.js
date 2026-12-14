/**
 * When is a running render worth giving up on?
 *
 * Only when something newer is waiting (the caller checks that) and the running
 * job has taken far longer than renders usually do: three times the median of
 * the recent ones, and never before two seconds, so an ordinary render is always
 * allowed to finish.
 */

export const ABANDON_FLOOR_MS = 2000;
export const ABANDON_FACTOR = 3;

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * The detail to render at while a slider is held: a quarter of the chosen one,
 * never below 150, so a drag shows the shape of the change quickly.
 */
export function draftDetail(detail) {
  return Math.max(150, Math.round(detail / 4));
}

/**
 * @param {number} elapsedMs - how long the running render has been going
 * @param {number[]} recentMs - durations of recently finished renders
 */
export function shouldAbandon(elapsedMs, recentMs) {
  return elapsedMs > Math.max(ABANDON_FLOOR_MS, ABANDON_FACTOR * median(recentMs));
}

/**
 * Must a full render happen before an export? Yes while a debounced render is
 * still waiting on its timer (the service is idle then, so the export would go
 * straight to the worker's last result) or while the preview is a draft.
 */
export function needsFullRenderBeforeExport({ timerPending, previewDraft }) {
  return !!(timerPending || previewDraft);
}

/** The last guard: a draft render is never written out as the plot. */
export function assertExportable(render) {
  if (render && render.draft) {
    throw new Error('The last render was a draft; render in full before exporting.');
  }
}

/**
 * May a true render (the worker's full drawing of the sheet) start now? Not
 * while Frame mode is framing: its gestures write `lookDown` live, and every
 * such write would otherwise start a render nobody sees. Leaving Frame mode
 * runs one.
 */
export function shouldTrueRender(state) {
  return !(state && state.viewMode === 'frame');
}
