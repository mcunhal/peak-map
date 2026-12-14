<template>
  <div class='stage stage-layers'>
    <h3>Preset</h3>
    <div class='row'>
      <div class='col'>Start from<param-info k='presetId'></param-info></div>
      <div class='col c-2'>
        <select :value='presetId' @change='onPresetChosen($event.target.value)'>
          <option value=''>(your own settings)</option>
          <option v-for='p in presets' :value='p.id' :key='p.id'>{{p.name}}</option>
        </select>
      </div>
    </div>
    <div class='row' v-if='currentPreset'>
      <div class='col'></div>
      <div class='col c-2 hint'>{{currentPreset.description}} {{currentPreset.estimate}}. Change anything after; the plot always goes light pens first.</div>
    </div>

    <h3>Layers</h3>
    <div class='layer-list' ref='list'
         @pointermove='onDragMove' @pointerup='onDragEnd' @pointercancel='onDragEnd'>
      <layer-row v-for='(layer, index) in layers' :key='layer.id'
                 :layer='layer'
                 :expanded='expandedLayerId === layer.id'
                 :dragging='!!layerDrag && layerDrag.id === layer.id'
                 @toggle='toggleRow(layer.id)'
                 @duplicate='duplicate(index)'
                 @delete='remove(index)'
                 @handle-down='onHandleDown($event, layer)'></layer-row>
      <div class='hint' v-if='layers.length === 0'>No layers: nothing will be drawn. Add one below.</div>
    </div>
    <div class='row'>
      <div class='col'>Add layer<param-info k='layerTechniques'></param-info></div>
      <div class='col c-2'>
        <button type='button' class='add-layer-button' :aria-expanded='addOpen ? "true" : "false"'
                @click='addOpen = !addOpen'>{{addOpen ? 'Close' : 'Add layer'}}</button>
      </div>
    </div>
    <add-layer-sheet v-if='addOpen' @pick='addLayer' @close='addOpen = false'></add-layer-sheet>

    <div class='row' v-if='variesWeight'>
      <div class='col'>Heavier lines by<param-info k='weightMode'></param-info></div>
      <div class='col c-2'>
        <select v-model='weightMode'>
          <option value='passes'>drawing them again (one pen)</option>
          <option value='pen'>a wider pen (swap pens per layer)</option>
        </select>
        <input v-if="weightMode === 'passes'" type='number' step='1' min='1' max='6' v-model='weightPasses'>
        <input v-if="weightMode === 'passes'" type='number' step='0.05' min='0' v-model='passOffset' title='how far apart the passes are drawn, mm (0 = on top of each other)'>
      </div>
    </div>

    <h3>Pen defaults</h3>
    <div class='row'>
      <div class='col'>Hatch spacing (mm)</div>
      <div class='col c-2'>
        <input type='number' step='0.1' v-model='hatchSpacing' min='0.2' max='4'>
        <span class='hint'>a layer can override it</span>
      </div>
    </div>
    <div class='row'>
      <div class='col'>Dot spacing (mm)</div>
      <div class='col c-2'><input type='number' step='0.05' v-model='dotSpacing' min='0.3' max='4'></div>
    </div>
    <div class='row'>
      <div class='col'>Dot length (mm)</div>
      <div class='col c-2'><input type='number' step='0.05' v-model='dotLength' min='0.05' max='1'></div>
    </div>
  </div>
</template>

<script>
import ParamInfo from '../ParamInfo.vue';
import LayerRow from '../layers/LayerRow.vue';
import AddLayerSheet from '../layers/AddLayerSheet.vue';
import panelMixin from './panelMixin';
import appState from '../../appState';
import { PRESETS, getPreset, applyPreset } from '../../presets';
import { addLayerOnTop, moveLayer, duplicateLayerAt, deleteLayerAt } from '../../layers';

/** The layer stack, the presets that build it, and the sheet settings about weight and pen defaults. */
export default {
  name: 'LayersStage',
  mixins: [panelMixin],
  components: { ParamInfo, LayerRow, AddLayerSheet },

  data() {
    // Whether the Add layer sheet is open: panel state, local to this stage.
    return { addOpen: false };
  },

  computed: {
    variesWeight() {
      return this.techniques.some(a => ['tanaka', 'contours-by-level', 'hachures-lehmann', 'drainage'].includes(a));
    },
    presets() {
      return PRESETS;
    },
    currentPreset() {
      return getPreset(this.presetId);
    },
  },

  methods: {
    toggleRow(id) {
      this.expandedLayerId = this.expandedLayerId === id ? null : id;
    },

    /** A technique picked in the Add layer sheet: a new layer on top of the stack, opened. */
    addLayer(technique) {
      const layer = addLayerOnTop(appState, technique);
      this.expandedLayerId = layer.id;
      this.addOpen = false;
    },

    duplicate(index) {
      const copy = duplicateLayerAt(appState, index);
      if (copy) this.expandedLayerId = copy.id;
    },

    remove(index) {
      const layer = this.layers[index];
      deleteLayerAt(appState, index);
      if (layer && this.expandedLayerId === layer.id) this.expandedLayerId = null;
    },

    // --- drag to reorder ------------------------------------------------------
    // Pointer events on the handle, captured by the list (a stable element: a
    // row's own node is moved in the DOM as the order changes, which would drop
    // a capture held on it). Works for mouse, pen and touch alike.
    onHandleDown(event, layer) {
      const list = this.$refs.list;
      if (list.setPointerCapture) {
        try { list.setPointerCapture(event.pointerId); } catch (e) { /* the pointer is already gone */ }
      }
      this.layerDrag = { id: layer.id, pointerId: event.pointerId };
    },
    onDragMove(event) {
      if (!this.layerDrag || event.pointerId !== this.layerDrag.pointerId) return;
      const rows = Array.from(this.$refs.list.querySelectorAll('.layer-row'));
      let target = rows.findIndex((row) => event.clientY < row.getBoundingClientRect().bottom);
      if (target < 0) target = rows.length - 1;
      const from = this.layers.findIndex((l) => l.id === this.layerDrag.id);
      if (from >= 0 && target !== from) moveLayer(appState, from, target);
    },
    onDragEnd(event) {
      if (!this.layerDrag || (event && event.pointerId !== this.layerDrag.pointerId)) return;
      const list = this.$refs.list;
      if (list.releasePointerCapture && event) {
        try { list.releasePointerCapture(event.pointerId); } catch (e) { /* already released */ }
      }
      this.layerDrag = null;
    },

    onPresetChosen(id) {
      const preset = getPreset(id);
      if (!preset) {
        this.presetId = '';
        return;
      }
      const frameWidth = appState.frameWidthMetres ? appState.frameWidthMetres() : null;
      applyPreset(this, preset, { frameWidth });
    },
  },
};
</script>

<style lang='stylus'>
.layer-list
  margin 6px 0
  touch-action pan-y
</style>
