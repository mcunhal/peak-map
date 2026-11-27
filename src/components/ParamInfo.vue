<template>
  <a href='#'
     class='param-info'
     :class='{open: isOpen}'
     :data-info='k'
     :title='title'
     :aria-label='title'
     :aria-expanded='isOpen ? "true" : "false"'
     @click.prevent='toggle'>i</a>
</template>

<script>
import appState from '../appState';
import { PARAM_INFO } from '../paramInfo';

/**
 * The (i) beside a setting. One explanation is open at a time, shown in the
 * panel at the foot of the settings; the text lives in `paramInfo.js`, keyed by
 * the setting's name, so there is one place to keep it true.
 */
export default {
  name: 'ParamInfo',
  props: { k: { type: String, required: true } },
  data() {
    return { state: appState };
  },
  computed: {
    isOpen() {
      return this.state.infoKey === this.k;
    },
    title() {
      const entry = PARAM_INFO[this.k];
      return entry ? `What does "${entry.label}" do?` : 'About this setting';
    },
  },
  methods: {
    toggle() {
      this.state.infoKey = this.isOpen ? null : this.k;
    },
  },
};
</script>

<style lang='stylus'>
.param-info
  display inline-flex
  align-items center
  justify-content center
  flex none
  width 15px
  height 15px
  margin-left 5px
  border-radius 50%
  border 1px solid currentColor
  font-size 10px
  font-style italic
  font-weight bold
  font-family Georgia, serif
  line-height 1
  text-decoration none
  opacity 0.55
  cursor pointer
  &:hover, &.open
    opacity 1
  &.open
    background #333
    border-color #333
    color #fff
</style>
