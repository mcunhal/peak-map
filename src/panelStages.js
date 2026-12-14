/**
 * The panel's stages, in rail order. `id` is what `appState.panelStage` holds
 * and what a stage pane's `data-stage` attribute says.
 */
export const PANEL_STAGES = [
  { id: 'area', label: 'Area' },
  { id: 'terrain', label: 'Terrain' },
  { id: 'layers', label: 'Layers' },
  { id: 'overlays', label: 'Overlays' },
  { id: 'sheet', label: 'Sheet' },
  { id: 'output', label: 'Output' },
];

/**
 * Which stage to switch to so that the control `selector` names is on screen:
 * null when the current stage already has it (or no stage does), else the first
 * stage that contains it. `root` is any element with the stage panes inside.
 */
export function stageOfControl(root, selector, current) {
  const has = (id) => !!root.querySelector(`[data-stage="${id}"] ${selector}`);
  if (has(current)) return null;
  const found = PANEL_STAGES.find((s) => has(s.id));
  return found ? found.id : null;
}
