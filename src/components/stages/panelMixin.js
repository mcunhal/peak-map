import appState from '../../appState';
import { ALGORITHMS, getAlgorithm } from '../../core/algorithms/index';
import { PEN_DEFAULT_KEYS } from '../../core/layerOptions';
import { MAX_PITCH } from '../../dem/horizonRegion';

/**
 * The technique settings the panel edits, by their state names (`contourInterval`,
 * `hatchAngle`, ...): the schema options that are not pen defaults (those stay
 * sheet settings). Each becomes a computed property reading and writing the
 * layers; see `layerSetting` and `setLayerSetting`.
 */
const TECHNIQUE_SETTINGS = [...new Set(
  Object.values(ALGORITHMS).flatMap((a) => a.options.filter((o) => !PEN_DEFAULT_KEYS.includes(o.key)).map((o) => o.stateKey))
)];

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
 */
export default {
  data() {
    return appState;
  },

  computed: {
    // One control, many layers: each technique setting reads from the first layer
    // that has it and writes to every layer that has it, so a control still drives
    // every technique that shares the setting (the contour interval, say).
    ...Object.fromEntries(TECHNIQUE_SETTINGS.map((stateKey) => [stateKey, {
      get() { return this.layerSetting(stateKey); },
      set(value) { this.setLayerSetting(stateKey, value); },
    }])),
    /** Drawn by the camera rather than as a map; see isHorizon in main.js. */
    isHorizon() {
      return Number(this.lookDown) < MAX_PITCH + 0.25;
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

  methods: {
    /** The schema option of `technique` that the panel calls `stateKey`, or undefined. */
    layerOption(technique, stateKey) {
      return getAlgorithm(technique).options.find((o) => o.stateKey === stateKey);
    },

    /**
     * A technique setting's value: the first layer whose technique has it, else the
     * schema's default (the control may be on screen for no layer at all).
     */
    layerSetting(stateKey) {
      for (const layer of this.layers) {
        const option = this.layerOption(layer.technique, stateKey);
        if (option && option.key in layer.options) return layer.options[option.key];
      }
      for (const algorithm of this.algorithms) {
        const option = algorithm.options.find((o) => o.stateKey === stateKey);
        if (option) return option.default;
      }
      return undefined;
    },

    /** Write a technique setting to every layer whose technique has it. */
    setLayerSetting(stateKey, value) {
      for (const layer of this.layers) {
        const option = this.layerOption(layer.technique, stateKey);
        if (option) this.$set(layer.options, option.key, value);
      }
    },
  },
};
