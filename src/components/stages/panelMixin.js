import appState from '../../appState';
import { MAX_PITCH } from '../../dem/horizonRegion';

export function download(blob, name) {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  window.URL.revokeObjectURL(url);
}

/**
 * What every panel component shares: the one reactive `appState`, and the
 * computed values and helpers that read it and more than one stage uses. Only
 * reads and plain setters live here. The watchers that drive renders are in
 * `App.vue`, and must stay there, once.
 *
 * A stage must not declare its own `data()`: Vue merges it with this one into a
 * new object holding copies of appState's fields, and the stage's writes stop
 * reaching appState. Panel state goes in appState (see `stages.test.js`).
 */
export default {
  data() {
    return appState;
  },

  computed: {
    /** Drawn by the camera rather than as a map; see isHorizon in main.js. */
    isHorizon() {
      return this.flies || Number(this.lookDown) < MAX_PITCH + 0.25;
    },
    /** The camera is the fly camera (placed in the world, not aimed at the map centre). */
    flies() {
      return this.cameraMode === 'fly' && !!this.flyCamera;
    },
    /** The look-down the sheet is drawn at: the fly camera's, or the aimed camera's. */
    sheetLookDown() {
      return this.flies ? Number(this.flyCamera.lookDown) : Number(this.lookDown);
    },
    /**
     * The techniques of the enabled layers, in plot order (one entry per layer).
     * It changes only when layers are added, removed, toggled or reordered, not
     * when a setting or a pen is edited.
     */
    techniques() {
      return this.layers.filter((layer) => layer.enabled).map((layer) => layer.technique);
    },
    /** Whether anything on the sheet is drawn as displaced scanlines. */
    drawsRows() {
      return this.techniques.includes('ridgeline');
    },
    /** The line pen's colour, for the preview and the test sheet. */
    lineColorHex() {
      const layer = this.layers.find((l) => l.enabled);
      const pen = layer ? Object.values(layer.pens)[0] : null;
      return pen ? pen.color : '#161616';
    },
  },
};
