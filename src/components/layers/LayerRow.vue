<template>
  <div class='layer-row' :class='{off: !layer.enabled, open: expanded, dragging: dragging}' :data-layer='layer.id'>
    <div class='layer-head' @click="$emit('toggle')">
      <span class='drag-handle' title='Drag to reorder' aria-label='Drag to reorder'
            @pointerdown.stop.prevent="$emit('handle-down', $event)" @click.stop>&#8942;&#8942;</span>
      <input type='checkbox' v-model='layer.enabled' title='Draw this layer' @click.stop>
      <span class='layer-name' @click.stop><editable-label v-model='layer.name'></editable-label></span>
      <span class='swatches'>
        <span class='swatch' v-for='pen in pens' :key='pen.slot' :title='pen.label'
              :style='{background: layer.pens[pen.slot].color}'></span>
      </span>
      <a href='#' class='layer-action' title='Duplicate' aria-label='Duplicate layer'
         @click.prevent.stop="$emit('duplicate')">&#10697;</a>
      <a href='#' class='layer-action' title='Delete' aria-label='Delete layer'
         @click.prevent.stop="$emit('delete')">&times;</a>
    </div>
    <div class='layer-summary' @click="$emit('toggle')">{{summary}}</div>
    <layer-editor v-if='expanded' :layer='layer'></layer-editor>
  </div>
</template>

<script>
import EditableLabel from '../EditableLabel.vue';
import LayerEditor from './LayerEditor.vue';
import appState from '../../appState';
import { getAlgorithm } from '../../core/algorithms/index';
import { layerSummary } from '../../layerSummary';

/**
 * One row of the layer stack: switch, name, a swatch per pen, one-line summary,
 * handle, duplicate and delete. Clicking the row expands it to a `LayerEditor`.
 * The row only reports what was asked (`toggle`, `duplicate`, `delete`,
 * `handle-down`); the stack owns order and the list.
 */
export default {
  name: 'LayerRow',
  components: { EditableLabel, LayerEditor },
  props: {
    layer: { type: Object, required: true },
    expanded: { type: Boolean, default: false },
    dragging: { type: Boolean, default: false },
  },
  computed: {
    pens() {
      return getAlgorithm(this.layer.technique).pens.filter((p) => this.layer.pens[p.slot]);
    },
    summary() {
      return layerSummary(this.layer, appState);
    },
  },
};
</script>

<style lang='stylus'>
.layer-row
  border 1px solid #d8d8d8
  border-radius 3px
  margin 4px 0
  background #fff
  &.off
    opacity 0.55
  &.open
    border-color #999
  &.dragging
    box-shadow 0 2px 8px rgba(0, 0, 0, 0.25)
    background #fafafa
  .layer-head
    display flex
    align-items center
    gap 6px
    padding 0 6px
    cursor pointer
  .drag-handle
    flex none
    cursor grab
    touch-action none
    user-select none
    letter-spacing -3px
    padding 8px 6px 8px 2px
    opacity 0.5
  .layer-name
    flex 1
    min-width 0
    // A technique with several pens has several swatches: the name gives way.
    overflow hidden
    white-space nowrap
    text-overflow ellipsis
  .swatches
    display flex
    flex-shrink 0
    gap 3px
  .swatch
    width 14px
    height 14px
    border-radius 50%
    border 1px solid rgba(0, 0, 0, 0.35)
  .layer-action
    text-decoration none
    padding 0 4px
    font-size 16px
    opacity 0.6
    &:hover
      opacity 1
  .layer-summary
    padding 0 10px 6px 34px
    font-size 12px
    opacity 0.7
    cursor pointer
  .layer-editor
    padding 4px 10px 8px 10px
    border-top 1px solid #eee
</style>
