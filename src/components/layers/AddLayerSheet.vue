<template>
  <div class='add-sheet' ref='sheet' tabindex='-1' role='dialog' aria-label='Add layer'>
    <div class='add-head'>
      <strong>Add layer</strong>
      <a href='#' class='add-close' title='Close (Esc)' aria-label='Close' @click.prevent="$emit('close')">&times;</a>
    </div>
    <section class='add-family' v-for='family in families' :key='family.id' :data-family='family.id'>
      <h4>{{family.label}}</h4>
      <div class='tiles'>
        <button type='button' class='tile' v-for='t in family.techniques' :key='t.id'
                :data-technique='t.id' @click="$emit('pick', t.id)">
          <svg class='glyph' :width='width' :height='height' :viewBox='`0 0 ${width} ${height}`'
               fill='none' stroke='currentColor' stroke-width='1.2' stroke-linecap='round' stroke-linejoin='round'
               aria-hidden='true' v-html='glyph(t.id)'></svg>
          <span class='tile-name'>{{t.name}}</span>
          <span class='tile-desc'>{{t.description}}</span>
        </button>
      </div>
    </section>
  </div>
</template>

<script>
import { techniqueFamilies } from '../../layers';
import { TECHNIQUE_GLYPHS, GLYPH_WIDTH, GLYPH_HEIGHT } from './techniqueGlyphs';

/**
 * The sheet of technique tiles opened by "Add layer": grouped by family, each
 * tile with its name, description and a small glyph of its mark. Reports
 * `pick` (a technique id) and `close`; Escape closes it from anywhere.
 */
export default {
  name: 'AddLayerSheet',
  data() {
    return { families: techniqueFamilies(), width: GLYPH_WIDTH, height: GLYPH_HEIGHT };
  },
  mounted() {
    this.onKey = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        this.$emit('close');
      }
    };
    document.addEventListener('keydown', this.onKey, true);
    this.$refs.sheet.focus();
  },
  beforeDestroy() {
    document.removeEventListener('keydown', this.onKey, true);
  },
  methods: {
    glyph(id) {
      return TECHNIQUE_GLYPHS[id] || '';
    },
  },
};
</script>

<style lang='stylus'>
.add-sheet
  margin 6px 0 10px
  padding 8px
  border 1px solid rgba(0, 0, 0, 0.25)
  border-radius 4px
  background rgba(255, 255, 255, 0.6)
  outline none
  .add-head
    display flex
    justify-content space-between
    align-items center
  .add-close
    font-size 20px
    line-height 1
    text-decoration none
    color inherit
    padding 0 4px
  h4
    margin 10px 0 4px
    font-size 12px
    text-transform uppercase
    letter-spacing 0.05em
    opacity 0.7
  .tiles
    display grid
    grid-template-columns repeat(auto-fill, minmax(150px, 1fr))
    gap 6px
  .tile
    display grid
    grid-template-columns 40px 1fr
    grid-template-rows auto 1fr
    column-gap 8px
    align-items start
    text-align left
    padding 6px
    border 1px solid rgba(0, 0, 0, 0.2)
    border-radius 4px
    background #fff
    color inherit
    font inherit
    cursor pointer
    &:hover, &:focus
      border-color #333
    .glyph
      grid-row 1 / span 2
      color #333
    .tile-name
      font-weight bold
      font-size 13px
    .tile-desc
      grid-column 2
      font-size 11px
      opacity 0.75
      overflow hidden
      display -webkit-box
      -webkit-line-clamp 3
      -webkit-box-orient vertical
@media (max-width 700px)
  .add-sheet .tiles
    grid-template-columns 1fr
</style>
