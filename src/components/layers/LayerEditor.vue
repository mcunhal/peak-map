<template>
  <div class='layer-editor'>
    <div class='hint'>{{algorithm.description}}</div>
    <div class='row' v-for='option in options' :key='option.key' :data-option='option.key'>
      <div class='col'>{{fullLabel(option)}}<param-info :k='option.stateKey' v-if='hasInfo(option)'></param-info></div>
      <div class='col c-2'>
        <select v-if="option.kind === 'choice'" :value='layer.options[option.key]'
                @change='setOption(option, $event.target.value)'>
          <option v-for='c in option.choices' :value='c' :key='c'>{{choiceLabel(c)}}</option>
        </select>
        <input v-else-if="option.kind === 'text'" type='text' class='option-text'
               :value='layer.options[option.key]' :aria-label='labelOf(option)'
               placeholder='empty: a new one each'
               @change='setOption(option, parseText(option, $event.target.value))'>
        <label v-else-if="option.kind === 'bool'">
          <input type='checkbox' :checked='!!layer.options[option.key]' @change='setOption(option, $event.target.checked)'>
        </label>
        <template v-else-if='isPenDefault(option)'>
          <input type='number' step='any' min='0'
                 :value='ownValue(option)'
                 :placeholder='sheetValue(option)'
                 title='Empty uses the sheet value'
                 @input='setOverride(option, $event.target.value)'>
          <span class='hint' v-if='!hasOwn(option)'>sheet value</span>
        </template>
        <template v-else-if='rangeOf(option)'>
          <input type='range' class='option-slider'
                 :min='rangeOf(option)[0]' :max='rangeOf(option)[1]' :step='rangeOf(option)[2]'
                 :value='sliderValue(option)' :aria-label='labelOf(option) + " slider"'
                 @input='preview(option, $event.target.value)'
                 @change='commit(option, $event.target.value)'>
          <input type='number' class='option-number' step='any' :aria-label='labelOf(option)'
                 :value='shownValue(option)'
                 @input='onNumber(option, $event.target.value)'>
        </template>
        <input v-else type='number' step='any'
               :value='layer.options[option.key]'
               :placeholder="option.kind === 'blankable' ? 'auto' : ''"
               @input='onNumber(option, $event.target.value)'>
      </div>
    </div>
    <div class='row mask-head' data-option='maskMode'>
      <div class='col'>
        <a href='#' class='mask-toggle' :aria-expanded='maskOpen ? "true" : "false"'
           @click.prevent='maskOpen = !maskOpen'>{{maskOpen ? '\u25be' : '\u25b8'}} Mask</a>
        <param-info k='maskMode'></param-info>
      </div>
      <div class='col c-2 hint' v-if='!maskOpen'>{{maskMode}}</div>
    </div>
    <template v-if='maskOpen'>
      <div class='row'>
        <div class='col'>Mode</div>
        <div class='col c-2'>
          <select :value='maskMode' @change='setMaskMode($event.target.value)'>
            <option value='none'>None</option>
            <option value='include'>Include</option>
            <option value='exclude'>Exclude</option>
          </select>
        </div>
      </div>
      <template v-if="maskMode !== 'none'">
        <div class='row' data-option='maskElevation'>
          <div class='col'>Elevation (m)<param-info k='maskElevation'></param-info></div>
          <div class='col c-2'>
            <input type='number' step='any' placeholder='min' :value='maskBound("elevation", 0)'
                   @input='setMaskBound("elevation", 0, $event.target.value)'>
            <input type='number' step='any' placeholder='max' :value='maskBound("elevation", 1)'
                   @input='setMaskBound("elevation", 1, $event.target.value)'>
          </div>
        </div>
        <div class='row' data-option='maskSlope'>
          <div class='col'>Slope (&deg;)<param-info k='maskSlope'></param-info></div>
          <div class='col c-2'>
            <input type='number' step='any' min='0' max='90' placeholder='min' :value='maskBound("slope", 0)'
                   @input='setMaskBound("slope", 0, $event.target.value)'>
            <input type='number' step='any' min='0' max='90' placeholder='max' :value='maskBound("slope", 1)'
                   @input='setMaskBound("slope", 1, $event.target.value)'>
          </div>
        </div>
        <div class='row' data-option='maskAreas'>
          <div class='col'>Areas<param-info k='maskAreas'></param-info></div>
          <div class='col c-2'>
            <button type='button' class='draw-area' @click='toggleDrawArea'>{{drawing ? 'Cancel drawing' : 'Draw area'}}</button>
            <span class='hint' v-if='drawing'>click the map; double-click to close</span>
          </div>
        </div>
        <div class='row area-row' v-for='(ring, index) in areas' :key='index'>
          <div class='col'>Area {{index + 1}} &middot; {{ring.length}} points</div>
          <div class='col c-2'>
            <a href='#' class='layer-action' title='Delete this area' :aria-label='"Delete area " + (index + 1)'
               @click.prevent='deleteArea(index)'>&times;</a>
          </div>
        </div>
      </template>
    </template>
    <div class='row' v-for='pen in pens' :key='pen.slot'>
      <div class='col'>{{pen.label}} pen</div>
      <div class='col c-2'>
        <input type='color' v-model='layer.pens[pen.slot].color'>
        <input type='number' step='0.05' min='0.1' max='2' v-model.number='layer.pens[pen.slot].width'>
        <span class='unit'>mm</span>
      </div>
    </div>
  </div>
</template>

<script>
import ParamInfo from '../ParamInfo.vue';
import appState from '../../appState';
import { getAlgorithm, optionVisible } from '../../core/algorithms/index';
import { MAX_PITCH } from '../../dem/horizonRegion';
import { PEN_DEFAULT_KEYS } from '../../core/layerOptions';
import { PARAM_INFO } from '../../paramInfo';
import { parseOptionInput, optionLabel } from '../../layers';
import { rangeFor } from '../../core/optionRanges';

const CHOICE_LABELS = {
  hatch: 'Hatching',
  random: 'Left to the seed',
  fog: 'Fog',
  whirlpool: 'A whirlpool',
  ripples: 'Ripples',
  splash: 'A splash',
  dots: 'Dots',
  contour: 'Along contours',
  fall: 'Down the slope',
  angle: 'Fixed angle',
  across: 'Across the form',
  along: 'Along the form',
  none: 'None',
  form: 'Following the ground',
  ruled: 'Straight rules',
  both: 'Ridges and valleys',
  ridges: 'Ridges only',
  valleys: 'Valleys only',
  sides: 'Coast and sheet sides',
  coast: 'Coast only',
  frame: 'Coast and every sheet edge',
};

/**
 * One layer's settings, built from its technique's option schema: a number
 * input for numbers (blank allowed for blankable ones), a select for choices, a
 * checkbox for flags, each with its (i). The pen defaults (spacing, dot
 * spacing, dot length) are optional overrides: empty means "use the sheet's
 * value", typing writes `layer.options[key]` and clearing removes it. Every edit
 * goes through `$set` / `$delete` so the layers watcher sees it.
 */
export default {
  name: 'LayerEditor',
  components: { ParamInfo },
  props: { layer: { type: Object, required: true } },

  data() {
    // The mask section starts open on a layer that already has a mask.
    // `live` holds a slider's value while it is being dragged: shown at once,
    // drawn only on release, so a drag is one render and not one per step.
    return { state: appState, maskOpen: !!this.layer.mask, live: {} };
  },

  computed: {
    algorithm() {
      return getAlgorithm(this.layer.technique);
    },
    /** The schema entries that apply to this layer's current options and view; hidden ones keep their values. */
    options() {
      const context = { horizon: this.isHorizon };
      return this.algorithm.options.filter((o) => optionVisible(o, this.layer.options, context));
    },
    /** The camera view is on (see isHorizon in panelMixin). */
    isHorizon() {
      return this.state.cameraMode === 'fly' || Number(this.state.lookDown) < MAX_PITCH + 0.25;
    },
    /** 'none' when the layer has no mask. */
    maskMode() {
      return this.layer.mask ? this.layer.mask.mode : 'none';
    },
    /** The mask's polygons, each a ring of [lng, lat]. */
    areas() {
      return (this.layer.mask && this.layer.mask.polygons) || [];
    },
    /** This layer's area is being drawn on the map. */
    drawing() {
      return this.state.drawingMaskFor === this.layer.id;
    },
    pens() {
      return this.algorithm.pens.filter((p) => this.layer.pens[p.slot]);
    },
  },

  watch: {
    // The areas follow the mask, so an add, a delete or a mode change shows at once.
    'layer.mask': { handler() { this.showAreas(); }, deep: true },
  },

  mounted() {
    this.showAreas();
  },

  beforeDestroy() {
    // Closing the editor stops a drawing for it and takes its areas off the map.
    if (this.drawing) appState.cancelPolygon();
    if (appState.hideMaskAreas) appState.hideMaskAreas(this.layer.id);
  },

  methods: {
    /** Put this layer's areas on the map, where its editor is open. */
    showAreas() {
      if (appState.showMaskAreas) appState.showMaskAreas(this.layer.id, this.areas);
    },
    /** Start drawing an area on the map, or stop if one is being drawn. */
    toggleDrawArea() {
      if (this.drawing) {
        appState.cancelPolygon();
        return;
      }
      if (!appState.drawPolygon) return;
      const layer = this.layer;
      appState.drawPolygon((ring) => {
        // A new mask object, so the layers watcher sees the geometry change. A
        // layer with no mask gets an include mask, which the area then limits.
        const own = layer.mask || { mode: 'include', elevation: null, slope: null, polygons: [] };
        this.$set(layer, 'mask', { ...own, polygons: [...(own.polygons || []), ring] });
      });
      // drawPolygon starts by cancelling any drawing before it, which clears this.
      appState.drawingMaskFor = layer.id;
    },
    deleteArea(index) {
      this.updateMask({ polygons: this.areas.filter((_, i) => i !== index) });
    },
    labelOf(option) {
      const entry = PARAM_INFO[option.stateKey];
      return entry ? entry.label : option.key;
    },
    /** The label and its unit as one string: a separate unit span lost its space in the flex row. */
    fullLabel(option) {
      return optionLabel(option);
    },
    hasInfo(option) {
      return !!PARAM_INFO[option.stateKey];
    },
    choiceLabel(value) {
      return CHOICE_LABELS[value] || value;
    },
    isPenDefault(option) {
      return PEN_DEFAULT_KEYS.includes(option.key);
    },
    hasOwn(option) {
      return option.key in this.layer.options;
    },
    ownValue(option) {
      return this.hasOwn(option) ? this.layer.options[option.key] : '';
    },
    /** The sheet's value, shown as the placeholder of an override. */
    sheetValue(option) {
      return String(appState[option.stateKey]);
    },
    setOption(option, value) {
      this.$set(this.layer.options, option.key, value);
    },
    rangeOf(option) {
      return rangeFor(option);
    },
    /** The value on show: the slider's while it is dragged, else the layer's. */
    shownValue(option) {
      return option.key in this.live ? this.live[option.key] : this.layer.options[option.key];
    },
    /** The slider's position: the value on show, held inside the slider's ends. */
    sliderValue(option) {
      const [min, max] = this.rangeOf(option);
      const value = Number(this.shownValue(option));
      return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
    },
    preview(option, raw) {
      this.$set(this.live, option.key, Number(raw));
    },
    commit(option, raw) {
      this.$delete(this.live, option.key);
      this.setOption(option, Number(raw));
    },
    parseText(option, raw) {
      return parseOptionInput(option, raw);
    },
    onNumber(option, raw) {
      const value = parseOptionInput(option, raw);
      if (value !== undefined) this.setOption(option, value);
    },
    /** One end of the mask's elevation or slope range, for the input: '' when open. */
    maskBound(kind, end) {
      const range = this.layer.mask && this.layer.mask[kind];
      return range && range[end] !== null && range[end] !== undefined ? range[end] : '';
    },
    /** The mask with `patch` laid over it; the whole mask is replaced so the layers watcher sees it. */
    updateMask(patch) {
      const own = this.layer.mask || { mode: 'include', elevation: null, slope: null, polygons: [] };
      this.$set(this.layer, 'mask', { ...own, ...patch });
    },
    /** Mode 'none' removes the mask; the first other mode makes an empty one, which limits nothing yet. */
    setMaskMode(mode) {
      if (mode === 'none') this.$set(this.layer, 'mask', null);
      else this.updateMask({ mode });
    },
    /** A blank input is an open end; a range with both ends open is no range. */
    setMaskBound(kind, end, raw) {
      const text = String(raw).trim();
      const value = text === '' ? null : Number(text);
      if (value !== null && !Number.isFinite(value)) return;
      const range = [...((this.layer.mask && this.layer.mask[kind]) || [null, null])];
      range[end] = value;
      this.updateMask({ [kind]: range[0] === null && range[1] === null ? null : range });
    },
    setOverride(option, raw) {
      const value = parseOptionInput({ kind: 'blankable' }, raw);
      if (value === '') this.$delete(this.layer.options, option.key);
      else if (value !== undefined) this.setOption(option, value);
    },
  },
};
</script>

<style lang='stylus'>
.layer-editor .unit
  margin-left 4px
  opacity 0.7
.layer-editor .mask-toggle
  text-decoration none
  color inherit
.layer-editor .mask-head
  margin-top 6px
.layer-editor .area-row .layer-action
  text-decoration none
  color inherit
.layer-editor [data-option^=mask] input[type=number]
  width 5em
.layer-editor .option-slider
  flex 1
  min-width 0
  margin-right 6px
.layer-editor .option-number
  width 4.5em
.layer-editor .option-text
  width 100%
  box-sizing border-box
</style>
