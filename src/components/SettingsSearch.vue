<template>
  <div class='settings-search'>
    <input type='search' placeholder='Search settings' aria-label='Search settings' autocomplete='off'
           role='combobox' aria-autocomplete='list' :aria-expanded='results.length ? "true" : "false"'
           v-model='query' @keydown='onKey' @blur='onBlur'>
    <ul class='search-results' role='listbox' v-if='results.length'>
      <li v-for='(r, i) in results' :key='r.layerId + ":" + r.key' role='option'
          :class='{selected: i === selected}' :aria-selected='i === selected ? "true" : "false"'
          @mousedown.prevent='pick(r)' @mousemove='selected = i'>
        <span class='result-label'>{{r.label}}</span>
        <span class='result-where'>{{where(r)}}</span>
      </li>
    </ul>
    <div class='search-empty' v-else-if='query.trim()'>No settings match.</div>
  </div>
</template>

<script>
import appState from '../appState';
import { PANEL_STAGES } from '../panelStages';
import { settingsIndex, searchSettings, controlSelector } from '../settingsIndex';

/** How long the picked control stays highlighted, in ms. */
const HIGHLIGHT_MS = 1500;

/**
 * The search field at the top of the settings panel. Picking a result opens its
 * stage (and, for a layer option, the layer), then scrolls to the control and
 * flashes it. `appState` is shared, so the stage and the expanded layer are set
 * directly. The index is rebuilt on every query change: it is cheap.
 */
export default {
  data() {
    return { query: '', selected: 0, closed: false };
  },

  computed: {
    results() {
      if (this.closed) return [];
      return searchSettings(settingsIndex(appState), this.query);
    },
  },

  watch: {
    query() {
      this.selected = 0;
      this.closed = false;
    },
  },

  beforeDestroy() {
    clearTimeout(this.flashTimer);
  },

  methods: {
    where(result) {
      const stage = PANEL_STAGES.find((s) => s.id === result.stage);
      const name = stage ? stage.label : result.stage;
      return result.layerName ? `${name} / ${result.layerName}` : name;
    },

    onKey(event) {
      const n = this.results.length;
      if (event.key === 'ArrowDown' && n) {
        event.preventDefault();
        this.selected = (this.selected + 1) % n;
      } else if (event.key === 'ArrowUp' && n) {
        event.preventDefault();
        this.selected = (this.selected + n - 1) % n;
      } else if (event.key === 'Enter' && n) {
        event.preventDefault();
        this.pick(this.results[this.selected]);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        this.query = '';
        this.closed = true;
      }
    },

    onBlur() {
      this.closed = true;
    },

    /** Open the result's stage and layer, then scroll to its control and flash it. */
    pick(result) {
      appState.panelStage = result.stage;
      if (result.layerId) appState.expandedLayerId = result.layerId;
      this.query = '';
      this.closed = true;
      this.$nextTick(() => this.reveal(controlSelector(result)));
    },

    reveal(selector) {
      const root = this.$root.$el;
      const el = root && root.querySelector(`[data-stage="${appState.panelStage}"] ${selector}`);
      if (!el) return;
      if (el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      // A sheet setting's (i) sits inside its row; flash the row.
      const target = el.closest('.row') || el;
      clearTimeout(this.flashTimer);
      if (this.flashed && this.flashed !== target) this.flashed.classList.remove('search-flash');
      target.classList.remove('search-flash');
      void target.offsetWidth; // restart the animation when the same row is picked twice
      target.classList.add('search-flash');
      this.flashed = target;
      this.flashTimer = setTimeout(() => target.classList.remove('search-flash'), HIGHLIGHT_MS);
    },
  },
};
</script>

<style lang='stylus'>
@import('../variables.styl');

.settings-search {
  position: relative;
  padding: 10px 12px 0;
  input {
    width: 100%;
    box-sizing: border-box;
  }
}
.search-results {
  position: absolute;
  left: 12px;
  right: 12px;
  z-index: 10;
  margin: 2px 0 0;
  padding: 0;
  list-style: none;
  max-height: 60vh;
  overflow-y: auto;
  background: #fff;
  border: 1px solid border-color;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.15);
  li {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    font-size: 13px;
    cursor: pointer;
    &.selected {
      background: secondary-background;
    }
  }
  .result-where {
    flex: none;
    font-size: 11px;
    opacity: 0.6;
  }
}
.search-empty {
  padding: 6px 2px 0;
  font-size: 12px;
  opacity: 0.6;
}
.search-flash {
  animation: search-flash 1.5s ease-out;
}
@keyframes search-flash {
  0%, 40% { background: rgba(255, 64, 129, 0.18); }
  100% { background: transparent; }
}
</style>
