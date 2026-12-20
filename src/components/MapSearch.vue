<template>
  <div class='map-search' :class='{docked}' v-click-outside='close'>
    <form class='box' @submit.prevent='submit'>
      <input type='text' v-model='query' placeholder='Search for a place' aria-label='Search for a place'
             autocomplete='off' @keydown='onKeyDown' @focus='open = true'>
      <button type='submit' title='Search' :disabled='!query.trim()'>Go</button>
    </form>
    <div class='list' v-if='open && (loading || error || searched)'>
      <div v-if='loading' class='message'><loading-icon></loading-icon> Searching</div>
      <div v-else-if='error' class='message error'>Could not reach the place search. Try again in a moment.</div>
      <div v-else-if='!results.length' class='message'>No places found</div>
      <ul v-else>
        <li v-for='(place, index) in results' :key='place.place_id || index'
            :class='{active: index === active}' @mousemove='active = index' @click='pick(place)'>
          <span class='name' :title='place.display_name'>{{place.display_name}}</span>
          <small>{{place.type}}</small>
        </li>
      </ul>
    </div>
  </div>
</template>

<script>
import Loading from './Loading.vue';
import request from '../lib/request';
import appState from '../appState';
import ClickOutside from './clickOutside.js';

/** Nominatim's usage policy: at most one request a second, and only on submit. */
const MIN_GAP_MS = 1000;

export default {
  name: 'MapSearch',
  components: { 'loading-icon': Loading },
  directives: { ClickOutside },
  props: { docked: Boolean },
  data() {
    return { query: '', results: [], searched: false, loading: false, error: false, open: false, active: -1 };
  },
  beforeDestroy() {
    clearTimeout(this.timer);
  },
  methods: {
    submit() {
      // Enter on an arrowed-to result picks it, else it searches.
      if (this.open && this.active >= 0 && this.results[this.active] && !this.loading) {
        this.pick(this.results[this.active]);
        return;
      }
      const q = this.query.trim();
      if (!q) return;
      const token = (this.token = {});
      this.open = true;
      this.loading = true;
      this.error = false;
      this.active = -1;
      clearTimeout(this.timer);
      const wait = Math.max(0, (this.lastSent || 0) + MIN_GAP_MS - Date.now());
      this.timer = setTimeout(() => {
        this.lastSent = Date.now();
        const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=' + encodeURIComponent(q);
        request(url, { responseType: 'json' }).then((found) => {
          if (token !== this.token) return;
          this.results = Array.isArray(found) ? found : [];
          this.searched = true;
          this.loading = false;
          if (this.results.length) this.active = 0;
        }, () => {
          if (token !== this.token) return;
          this.results = [];
          this.searched = true;
          this.loading = false;
          this.error = true;
        });
      }, wait);
    },
    pick(place) {
      this.open = false;
      if (appState.goToPlace) appState.goToPlace(place);
    },
    close() {
      this.open = false;
    },
    onKeyDown(e) {
      if (e.key === 'Escape') {
        this.close();
        e.target.blur();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!this.results.length) return;
        e.preventDefault();
        this.open = true;
        const n = this.results.length;
        this.active = (this.active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      }
    },
  },
};
</script>

<style lang='stylus'>
@import('../variables.styl');

/* Below the "Customize..." bar and the progress strip under it; docked, the bar is the panel's and this sits at the map's own top-left, under the mode bar. */
.map-search {
  position: absolute;
  z-index: 5;
  /* Steps down by the share-link notices, which push the column's content down. */
  top: calc(62px + var(--notice-h, 0px));
  left: 8px;
  width: 240px;
  max-width: calc(100% - 16px);
  font-size: 13px;
  &.docked {
    top: 44px;
    left: app-width + 8px;
  }
  .box {
    display: flex;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
    border-radius: 4px;
    overflow: hidden;
    background: white;
  }
  input {
    flex: 1;
    min-width: 0;
    border: none;
    padding: 6px 8px;
    font: inherit;
    outline: none;
  }
  button {
    border: none;
    border-left: 1px solid border-color;
    background: white;
    color: primary-text;
    font: inherit;
    padding: 0 10px;
    cursor: pointer;
    &:disabled {
      color: #aaa;
      cursor: default;
    }
  }
  .list {
    margin-top: 4px;
    background: white;
    border-radius: 4px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
    overflow: hidden;
  }
  .message {
    padding: 8px;
    color: primary-text;
    &.error {
      color: #b00020;
    }
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    padding: 6px 8px;
    cursor: pointer;
    &.active {
      background: secondary-background;
    }
    .name {
      display: block;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    small {
      color: #777;
      font-size: 11px;
    }
  }
}
@media (max-width: small-screen) {
  /* Under the mode bar, which sits below the control bar on a phone. */
  .map-search,
  .map-search.docked {
    top: calc(90px + var(--notice-h, 0px));
    left: 8px;
  }
}
</style>
