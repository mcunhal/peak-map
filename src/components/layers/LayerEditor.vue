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
        <input v-else type='number' step='any'
               :value='layer.options[option.key]'
               :placeholder="option.kind === 'blankable' ? 'auto' : ''"
               @input='onNumber(option, $event.target.value)'>
      </div>
    </div>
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

const CHOICE_LABELS = {
  hatch: 'Hatching',
  dots: 'Dots',
  contour: 'Along contours',
  fall: 'Down the slope',
  angle: 'Fixed angle',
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
    return { state: appState };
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
      return Number(this.state.lookDown) < MAX_PITCH + 0.25;
    },
    pens() {
      return this.algorithm.pens.filter((p) => this.layer.pens[p.slot]);
    },
  },

  methods: {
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
    onNumber(option, raw) {
      const value = parseOptionInput(option, raw);
      if (value !== undefined) this.setOption(option, value);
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
</style>
