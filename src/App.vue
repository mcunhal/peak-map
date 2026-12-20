<template>
  <div class='app-container' :class='{docked: settingsDocked}'>
    <div id='map' ref='map'></div>
    <canvas class='absolute height-map' ref='heightMap'></canvas>
    <frame-view v-if="viewMode === 'frame'"></frame-view>
    <frame-view v-else-if='shouldDraw && overlayDraft' :overlay='true'></frame-view>
    <div class='mode-bar' v-if='shouldDraw && !(settingsOpen && !settingsDocked)' :class='{docked: settingsDocked}'>
      <div class='mode-switch' role='group' aria-label='View'>
        <button type='button' data-mode='frame' :class='{active: viewMode === "frame"}'
                title='Frame the sheet by hand on a 3D draft: drag to turn and tilt, scroll or pinch to zoom'
                @click='openFrame()'>Frame</button>
        <button type='button' data-mode='map' :class='{active: viewMode === "map"}'
                title='The real drawing of the sheet'
                @click='showTruePreview()'>True preview</button>
      </div>
      <label class='mode-overlay' v-if='viewMode === "map"' title='Show the Frame draft over the True preview, at half strength'>
        <input type='checkbox' v-model='overlayDraft'> Overlay draft
      </label>
    </div>
    <map-search v-if="viewMode !== 'frame' && !(settingsOpen && shouldDraw && !settingsDocked)" :docked='settingsDocked'></map-search>
    <div v-if='shouldDraw && previewDraft' class='draft-badge'>draft</div>
    <div id='progress' :style="{opacity: renderProgress ? 1 : 0}">
      {{renderProgress && renderProgress.message}}
    </div>
    <div id="app" class='absolute'> 
      <div class='row control-panel'>
        <a v-if='shouldDraw'
           href="#"
           :class='{draw: true, settings: true, open: settingsOpen}'
           @click.prevent='settingsOpen = !settingsOpen'
           title='Change appearance, export to SVG'>
           {{settingsOpen ? 'Close settings' : 'Customize...'}}
        </a>
        <a href="#" class='draw peaks' :title='mainActionTitle' @click.prevent='onMainActionClick'>{{mainActionText}}</a>
      </div>
      <!-- Outside the settings panel: a link opens with the panel closed, and a notice nobody sees is no notice. -->
      <div class='link-notices' ref='linkNotices' v-if='linkNotices.length' role='status'>
        <div class='link-notice' v-for='(notice, i) in linkNotices' :key='i + notice'>
          <span>{{notice}}</span>
          <a href='#' class='dismiss' aria-label='Dismiss' @click.prevent='dismissNotice(i)'>&times;</a>
        </div>
      </div>
      <div class='settings-panel' v-if='settingsOpen && shouldDraw' v-show='!panelHiddenForDrawing'>
      <settings-search></settings-search>
      <div class='settings-shell'>
      <nav class='stage-rail' role='tablist' aria-label='Settings stages'>
        <a v-for='s in panelStages' :key='s.id' href='#' role='tab'
           :class='{active: panelStage === s.id}'
           :aria-selected='panelStage === s.id ? "true" : "false"'
           :data-stage-tab='s.id'
           @click.prevent='panelStage = s.id'>{{s.label}}</a>
      </nav>
      <div class='settings-form'>
        <div class='stage-pane' data-stage='area' v-show="panelStage === 'area'"><area-stage></area-stage></div>
        <div class='stage-pane' data-stage='terrain' v-show="panelStage === 'terrain'"><terrain-stage></terrain-stage></div>
        <div class='stage-pane' data-stage='layers' v-show="panelStage === 'layers'"><layers-stage></layers-stage></div>
        <div class='stage-pane' data-stage='overlays' v-show="panelStage === 'overlays'"><overlays-stage></overlays-stage></div>
        <div class='stage-pane' data-stage='sheet' v-show="panelStage === 'sheet'"><sheet-stage></sheet-stage></div>
        <div class='stage-pane' data-stage='output' v-show="panelStage === 'output'"><output-stage></output-stage></div>
        <div class='close-link' :class="{'map-visible': shouldDraw}">
          <a href="#" @click.prevent='showLess = !showLess'>{{showLess ? 'show more' : 'show less'}}</a>
          <a href="#" @click.prevent='settingsOpen = false'>close</a>
        </div>

        <div class='info-panel' v-if='infoEntry'>
          <div class='info-head'>
            <strong>{{infoEntry.label}}</strong>
            <span class='info-units'>{{infoEntry.units}}</span>
            <a href='#' class='info-close' @click.prevent='infoKey = null' aria-label='Close'>&times;</a>
          </div>
          <p>{{infoEntry.what}}</p>
          <div class='info-related' v-if='infoEntry.related && infoEntry.related.length'>
            Related:
            <a href='#' v-for='r in infoEntry.related' :key='r' @click.prevent='openInfo(r)'>{{labelOf(r)}}</a>
          </div>
        </div>
      </div>
      </div>
      </div>

    </div>

    <div class='drawing-bar' v-if='drawingMaskFor'>
      <span>Drawing an area: click for each corner, double-click or click the first corner to close.</span>
      <button type='button' @click='finishPolygon()'>Done</button>
      <button type='button' @click='cancelPolygon()'>Cancel</button>
    </div>

    <div class='about-line'>
      <a href='#' @click.prevent='aboutVisible = true'>about website</a>
    </div>

    <about v-if='aboutVisible' @close='aboutVisible = false'></about>

    <editable-label v-if='shouldDraw && bounds && !renderProgress' v-model='mapName' class='map-name' :printable='true' :style='{color: lineColorHex}'></editable-label>
    <div v-if='shouldDraw && bounds && !renderProgress' class='license printable' :style='{color: lineColorHex}'>data <a href='https://www.openstreetmap.org/about/' target="_blank" :style='{color: lineColorHex}'>© OpenStreetMap</a> <a href='https://www.mapbox.com/about/maps/' target="_blank" :style='{color: lineColorHex}'>© Mapbox</a></div>
  </div>
</template>


<script>
import appState from './appState';
import About from './components/About.vue';
import EditableLabel from './components/EditableLabel.vue';
import Loading from './components/Loading.vue';
import FrameView from './components/FrameView.vue';
import SettingsSearch from './components/SettingsSearch.vue';
import MapSearch from './components/MapSearch.vue';
import AreaStage from './components/stages/AreaStage.vue';
import TerrainStage from './components/stages/TerrainStage.vue';
import LayersStage from './components/stages/LayersStage.vue';
import OverlaysStage from './components/stages/OverlaysStage.vue';
import SheetStage from './components/stages/SheetStage.vue';
import OutputStage from './components/stages/OutputStage.vue';
import panelMixin from './components/stages/panelMixin';
import { PARAM_INFO } from './paramInfo';
import { loadProfiles } from './penProfiles';
import { snapshotSettings, autosave } from './persist';
import { linkSettingsKey } from './shareLink/index';
import { drapeAfterSelection } from './lighting';
import { GEOMETRY_INPUTS, DEEP_INPUTS, MIXED_INPUTS, STYLE_INPUTS, PREVIEW_INPUTS } from './renderInputs';
import { layerGeometryKey } from './core/layerKey';
import { PANEL_STAGES, stageOfControl } from './panelStages';

/** Below this the panel stays an overlay: there is no room for a column and a useful map. */
const DOCK_MIN_WIDTH = 1000;

/**
 * The page shell, and the one owner of everything that decides when to render:
 * the watchers below, the debounce and the slider drafts. The settings
 * themselves are in the stage components under `components/stages/`, which share
 * `appState` through `panelMixin`.
 */
export default {
  name: 'App',
  mixins: [panelMixin],
  components: { Loading, FrameView, About, EditableLabel, SettingsSearch, MapSearch, AreaStage, TerrainStage, LayersStage, OverlaysStage, SheetStage, OutputStage },

  mounted() {
    this.syncNoticeHeight();
    this.onResize = () => { appState.windowWidth = window.innerWidth; appState.sizeDirty = true; if (appState.settingsDocked) appState.updateSizes(); };
    window.addEventListener('resize', this.onResize, true);
    this.onDragEnd = () => this.endDrag();
    this.onDragStart = (event) => this.onRangePointerDown(event);
    window.addEventListener('pointerdown', this.onDragStart, true);
    window.addEventListener('pointerup', this.onDragEnd, true);
    window.addEventListener('pointercancel', this.onDragEnd, true);
    window.addEventListener('blur', this.onDragEnd);
    // Keyboard arrows fire change per step without a pointer; harmless when not dragging.
    window.addEventListener('change', this.onDragEnd, true);
    // The stages' export reaches the debounce timer through these.
    appState.renderPending = () => !!this.renderTimer;
    appState.cancelPendingRender = () => {
      clearTimeout(this.renderTimer);
      this.renderTimer = null;
    };
    // A panel restored open and wide is docked from the start; the wantsDock watcher only sees changes.
    this.settingsDocked = this.wantsDock;
    appState.init();
    appState.penProfiles = loadProfiles();
    // Settings are saved shortly after the last change; see persist.js.
    this.$watch(() => snapshotSettings(appState), autosave(appState), { deep: true });

    // Re-render on any setting that changes the geometry. Doing this by list
    // rather than a deep watcher on everything keeps typing in a number field
    // from firing a render per keystroke on unrelated state. Objects edited in
    // place (track files, selections, text, markers) are watched deeply.
    const rerender = () => { if (this.shouldDraw) this.scheduleRender(); };
    this.unwatch = GEOMETRY_INPUTS.filter((key) => key !== 'markers').map((key) =>
      this.$watch(key, rerender, { deep: DEEP_INPUTS.includes(key) })
    );
    this.unwatch.push(
      this.$watch('markers', () => {
        if (appState.updateMarkerDots) appState.updateMarkerDots();
        rerender();
      }, { deep: true })
    );
    // A QR code on the sheet holds the link, so while it is on, anything the
    // link carries redraws it, a pen colour included (a restyle would leave the
    // code opening the old colours).
    this.unwatch.push(
      this.$watch(() => (appState.showQr ? linkSettingsKey(snapshotSettings(appState).settings) : null), (now, before) => {
        if (now && before) rerender();
      })
    );
    // Pens and paper only re-colour the last render; the geometry is unchanged.
    // `skylinePen` is an object edited in place, so it is watched deeply.
    STYLE_INPUTS.forEach((key) => {
      this.unwatch.push(
        this.$watch(key, () => { if (this.shouldDraw && appState.restyle) appState.restyle(); }, { deep: key === 'skylinePen' })
      );
    });
    // The layers are both: a pen or a name only re-colours the last render, any
    // other change (technique, options, order, ...) needs the worker. A deep watch
    // cannot tell which it was, so compare the geometry key with the last one seen.
    // With lettering on the sheet a pen's width is geometry as well (renderInputs.js).
    const geometryKey = () => {
      const lettering = appState.markers.length > 0
        || appState.textItems.some((t) => t.clear !== false && String(t.text || '').trim());
      return layerGeometryKey(this.layers, { penWidths: lettering });
    };
    this.layerGeometry = geometryKey();
    MIXED_INPUTS.forEach((key) => {
      this.unwatch.push(
        this.$watch(key, () => {
          const geometry = geometryKey();
          if (geometry === this.layerGeometry) {
            if (this.shouldDraw && appState.restyle) appState.restyle();
          } else {
            this.layerGeometry = geometry;
            rerender();
          }
        }, { deep: true })
      );
    });
    // Display-only, so repaint from the last render rather than making a new one.
    // The sheet outline on the map follows the camera settings immediately; it
    // is cheap, so it is not debounced like a render.
    ['lookDown', 'cameraMode', 'flyCamera', 'cameraAuto', 'cameraAltitude', 'cameraMaxDistanceKm', 'cameraExaggeration',
     'paper', 'orientation', 'margin'].forEach((key) => {
      this.unwatch.push(this.$watch(key, () => appState.updateFootprint && appState.updateFootprint()));
    });
    // The map leans to preview the look-down angle.
    this.unwatch.push(
      this.$watch('lookDown', () => appState.syncPitchToLookDown && appState.syncPitchToLookDown())
    );
    // A fly camera keeps the map in plan view; the aimed one leans it again.
    this.unwatch.push(
      this.$watch('cameraMode', () => appState.syncPitchToLookDown && appState.syncPitchToLookDown())
    );
    // A fly camera edited in the panel carries the map with it.
    this.unwatch.push(
      this.$watch('flyCamera', () => appState.followFlyCamera && appState.followFlyCamera())
    );
    PREVIEW_INPUTS.forEach((key) => {
      this.unwatch.push(this.$watch(key, () => appState.redrawPreview && appState.redrawPreview()));
    });
  },

  beforeDestroy() {
    window.removeEventListener('resize', this.onResize, true);
    window.removeEventListener('pointerdown', this.onDragStart, true);
    window.removeEventListener('pointerup', this.onDragEnd, true);
    window.removeEventListener('pointercancel', this.onDragEnd, true);
    window.removeEventListener('blur', this.onDragEnd);
    window.removeEventListener('change', this.onDragEnd, true);
    (this.unwatch || []).forEach((stop) => stop());
    clearTimeout(this.renderTimer);
  },

  updated() {
    this.syncNoticeHeight();
  },

  computed: {
    panelStages() {
      return PANEL_STAGES;
    },
    wantsDock() {
      return this.settingsOpen && this.shouldDraw && this.windowWidth >= DOCK_MIN_WIDTH;
    },
    /**
     * Drawing an area needs the map in view: where the panel covers it (anywhere
     * it is not docked beside the map, so on a phone) it steps aside meanwhile.
     * Hidden, not removed, so the editor that is waiting for the ring stays.
     */
    panelHiddenForDrawing() {
      return !!this.drawingMaskFor && !this.settingsDocked;
    },
    infoEntry() {
      return (this.infoKey && PARAM_INFO[this.infoKey]) || null;
    },
    mainActionText() {
      return this.shouldDraw ? 'Show the map' : 'Draw this region';
    },
    mainActionTitle() {
      return this.shouldDraw ? 'Show the original map' : 'Turn this region into lines';
    },
  },

  watch: {
    /** Wide window and panel open: the panel takes its own column and the map gives way. */
    wantsDock(docked) {
      this.settingsDocked = docked;
      this.$nextTick(() => {
        appState.updateSizes();
        if (this.shouldDraw) appState.updateMap();
      });
    },
    techniques(after, before) {
      // Ridge lines with a planar layer and no drape cannot line up; see lighting.js.
      const planar = (id) => this.algorithms.some((a) => a.id === id && a.planar);
      this.drape = drapeAfterSelection(before || [], after, this.drape, planar);
    },
    angle(newValue) {
      if (window.map) window.map.setBearing(Number.parseFloat(newValue));
    },
    shouldDraw() {
      this.error = null;
      // Drawing off while framing: bring the map to the frame first (it draws nothing now).
      if (!this.shouldDraw && this.viewMode === 'frame') appState.leaveFrame();
      else this.updateMap();
    },
  },


  methods: {
    dismissNotice(i) {
      this.linkNotices.splice(i, 1);
    },
    /**
     * The place search floats over the map at a fixed top; the notices are in the
     * column's flow and would sit under it. Publish their height so the search
     * can step down by it (see `.map-search`).
     */
    syncNoticeHeight() {
      const el = this.$refs.linkNotices;
      document.documentElement.style.setProperty('--notice-h', el ? `${el.offsetHeight}px` : '0px');
    },
    /** The drawing bar's buttons: the map keeps the session, this only asks it to end. */
    onMainActionClick() {
      this.shouldDraw = !this.shouldDraw;
    },


    /** Coalesce a burst of slider movements into one render. */
    scheduleRender() {
      appState.exportStale = true;
      clearTimeout(this.renderTimer);
      this.renderTimer = null;
      if (appState.dragging) {
        // A slider is held: ask for a draft now. The render service finishes the
        // running job and keeps only the newest request, so this is paced by it.
        this.draftsRequested = true;
        appState.updateMap({ draft: true });
        return;
      }
      this.renderTimer = setTimeout(() => {
        this.renderTimer = null;
        this.updateMap();
      }, 250);
    },

    onRangePointerDown(event) {
      const t = event.target;
      if (t && t.tagName === 'INPUT' && t.type === 'range') appState.dragging = true;
    },

    /** Let go of a slider (or lose the pointer, or the window): one full render. */
    endDrag() {
      if (!appState.dragging) return;
      appState.dragging = false;
      // Only when a draft went out: a click that moved nothing needs no render.
      if (this.draftsRequested && this.shouldDraw) this.scheduleRender();
      this.draftsRequested = false;
    },

    // --- explanations -----------------------------------------------------
    labelOf(key) {
      return (PARAM_INFO[key] && PARAM_INFO[key].label) || key;
    },
    /**
     * Open an explanation and scroll to its control, first switching to the stage
     * that owns the control when the current one does not show it.
     */
    openInfo(key) {
      this.infoKey = key;
      this.scrollToControl(`[data-info="${key}"]`);
    },
    /** Show the control `selector` names (switching stage if needed) and scroll it into view. */
    scrollToControl(selector) {
      const owner = stageOfControl(this.$el, selector, this.panelStage);
      if (owner) this.panelStage = owner;
      this.$nextTick(() => {
        const el = this.$el.querySelector(`[data-stage="${this.panelStage}"] ${selector}`) || this.$el.querySelector(selector);
        if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
    },

  },
};
</script>

<style lang='stylus'>
.hint
  font-size 12px
  opacity 0.75
.text-item .text-spot
  opacity 0.7

.text-item .coordinates, .text-item .marker-label
  flex 1
  min-width 0
.text-item .warning
  font-size 12px
/* As wide as the box, not as wide as its longest explanation. */
.text-item select.variables
  width 100%
  min-width 0
.passes
  flex-wrap wrap
  row-gap 2px
  min-width 0
.passes label
  margin-right 10px
  white-space nowrap
.track-name
  overflow hidden
  text-overflow ellipsis
  white-space nowrap
.recipe
  font-size 11px
  white-space pre-wrap
  overflow-x auto

@import('./variables.styl');

.app-container {
  font-family: 'Avenir', Helvetica, Arial, sans-serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

#app {
  width: app-width;
  background: white;
  z-index: 4;
  box-shadow: 0 2px 4px rgba(0,0,0,.2);
}
h3 {
  font-weight: normal;
  margin: 12px 0;
}
.hide-print-message {
  position: absolute;
  right: 8px;
}
.options-container {
  border-top: 1px solid border-color;
  border-bottom: 1px solid border-color;
  background: secondary-background;
  margin: 0 -16px;
  padding: 8px 16px;
}
.options-container-toggle {
  position: absolute;
  height: 24px;
  right: 8px;
  display: block;
  padding: 5px;
  border: 1px solid transparent;
}
.options-container-toggle.is-open {
  background: secondary-background;
  border: 1px solid border-color;
  border-bottom: 0;
}
.mode-bar {
  position: absolute;
  z-index: 5;
  top: 8px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 10px;
  white-space: nowrap;
}
.mode-bar.docked {
  /* Centred in what the docked panel leaves. */
  left: calc(50% + (app-width / 2));
}
.mode-switch {
  display: flex;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
  border-radius: 4px;
  overflow: hidden;
  button {
    border: none;
    margin: 0;
    padding: 6px 12px;
    font: inherit;
    font-size: 13px;
    background: white;
    color: primary-text;
    cursor: pointer;
    &.active {
      background: primary-action-color;
      color: white;
    }
  }
}
.mode-overlay {
  padding: 5px 8px;
  font-size: 12px;
  background: rgba(255, 255, 255, 0.9);
  border-radius: 4px;
  cursor: pointer;
  input {
    vertical-align: middle;
    margin: 0 4px 0 0;
  }
}
@media (max-width: small-screen) {
  /* The control bar takes the top 42px of a phone's width. */
  .mode-bar,
  .mode-bar.docked {
    top: 50px;
    left: 50%;
  }
}

.draft-badge {
  position: absolute;
  z-index: 4;
  top: 8px;
  left: 8px;
  padding: 1px 6px;
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  border-radius: 3px;
  pointer-events: none;
}
.height-map {
  position: absolute;
  z-index: 3;
  pointer-events: none;
  opacity: 0;
  transition: opacity 100ms ease-in-out;
  /* No background. Upstream painted a checkerboard here to show where the
     overlay sat, which is opaque and sits between the sheet and the map: with
     the paper turned transparent you saw the checkers rather than the terrain
     the lines were drawn from. */
}
.link-notices {
  padding: 4px 4px 0;
}

.link-notice {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 4px;
  padding: 6px 10px;
  font-size: 12px;
  background: #fff8dc;
  border: 1px solid #d8c36a;
  border-radius: 4px;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.2);
}

.link-notice .dismiss {
  margin-left: auto;
  text-decoration: none;
  font-size: 16px;
  line-height: 1;
}

.close-link {
  margin-top: 8px;
  font-size: 10px;
  display: flex;
  justify-content: space-between;
}

.close-link.map-visible {
  display: flex;
  justify-content: space-between;
}

.col {
  align-items: center;
  display: flex;
  flex: 1;
  select {
    margin-right: 8px;
    min-width: 120px;
  }

  input[type="range"] {
    flex: 1;
  }
}
.col.c-2 {
  flex: 2
  margin-left: 4px;
}
// The QR code's notes run the width of the panel, a warning in it stands out.
.qr-hint {
  display: block;
  margin: 2px 0 6px;
}
.qr-warn {
  color: #b3261e;
}
// The algorithm picker is a stack, not a row: `.col` is a flex row, which would
// otherwise lay every algorithm out side by side and clip all of their names.
.col.algorithm-list {
  flex-direction: column;
  align-items: stretch;
}
.algorithm {
  margin-bottom: 6px;
}
.algorithm-name {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  input {
    margin: 0;
  }
}
.algorithm-pen {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 2px 0 0 22px;
  input[type='color'] {
    width: 34px;
    height: 22px;
    padding: 0;
    min-width: 0;
  }
  input[type='number'] {
    width: 64px;
    min-width: 0;
  }
  .unit {
    opacity: 0.7;
  }
}
.col.export {
  margin-right: 4px;
  align-items: stretch;
}

.row {
  margin-top: 4px;
  display: flex;
  flex-direction: row;
  min-height: 32px;
}

.colors {
    display: flex;
    flex-direction: row;

  .color-container {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 64px;
  }
  .color-label {
    font-size: 12px;
  }
}

.control-panel {
  height: 42px;
  margin: 0;
  justify-items: stretch;
  a {
    border-top: 2px solid transparent;
    display: flex;
    align-items: center;
    border-bottom: 1px solid border-color;
  }
  
  a.settings {
    border-right: 1px solid border-color;
    padding: 0 16px;
    &:hover {
      color: primary-action-color;
    }
  }
  a.settings.open {
    box-shadow: 0 -3px 4px rgba(0,0,0,0.2);
    border-top: 2px solid highlight-color;
    border-bottom: none;
  }
  .draw {
    flex: 1;
    justify-content: center;
  }
}

.settings-shell {
  display: flex;
  flex-direction: row;
  align-items: stretch;
}
.stage-rail {
  flex: none;
  display: flex;
  flex-direction: column;
  width: 68px;
  padding-top: 16px;
  border-right: 1px solid border-color;
  a {
    padding: 10px 6px;
    font-size: 12px;
    text-align: center;
    text-decoration: none;
    color: primary-text;
    border-left: 3px solid transparent;
    opacity: 0.7;
    &:hover {
      opacity: 1;
    }
    &.active {
      opacity: 1;
      font-weight: bold;
      border-left-color: highlight-color;
      background: secondary-background;
    }
  }
}
.settings-form {
  position: relative;
  flex: 1;
  min-width: 0;
  padding: 24px 16px 8px 16px;
  overflow-y: auto;
  border-right: 1px solid border-color;
  max-height: calc(100vh - 134px);
  h3 {
    margin: 8px 0 0 0;
    text-align: right;
  }

  input[type='number'] {
    max-width: 42px;
  }
}

.mapboxgl-ctrl-top-right .mapboxgl-ctrl {
  margin: 0;
}
.app-container .mapboxgl-ctrl-geocoder{
  box-shadow: 0 2px 4px rgba(0,0,0,.2)
}

.mapboxgl-ctrl-geocoder input[type='text'] {
  font-family: 'Avenir', Helvetica, Arial, sans-serif;
  height: 42px;
}

.preview-actions {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  font-size: 14px;
  align-items: center;
  display: flex;
  background-color: secondary-background;
  border: 1px solid border-color;
  margin: 8px -16px;

  .popup-help {
    text-align: center;
  }
}

.padded {
  padding: 12px;
}

.block {
  margin-top: 12px;
  padding-top: 10px;
  display: flex;
  flex-direction: column;
}
a {
  color: primary-action-color;
  text-decoration: none;
}
.error pre {
  overflow-x: auto;
}

.loading-container {
  display: flex;
  align-items: center;
  justify-content: left;
  font-size: 14px;
  margin: 4px 0;
  svg {
    margin-right: 12px;
    margin-left: 12px;
  }
}
/* Over the map while an area is drawn: what to do, and a way to end it without a keyboard. */
.drawing-bar {
  position: fixed;
  top: 8px;
  // Centred without a translate, which shrank it to half the window's width on a phone.
  left: 8px;
  right: 8px;
  width: fit-content;
  margin: 0 auto;
  z-index: 6;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  font-size: 14px;
  background: rgba(255, 255, 255, 0.92);
  border: 1px solid border-color;
  border-radius: 4px;
}

.about-line {
  position: fixed

  bottom: 8px;
  left: 50%;
  transform: translateX(-50%);
  font-size: 14px;
  a {
    background: rgba(255, 255, 255, 0.58)
    padding: 0 4px;
  }
}
.title {
  font-size: 18px;
}
.row {
  display: flex;
  flex-direction: row;
}
.center {
  justify-content: center;
}
.col {
  flex: 1;
}

#progress {
  transition: opacity .2s ease-in-out;
  animation: blink 4.5s ease-in-out infinite alternate;
  position: absolute;
  top: 41px;
  left: 0;
  width: app-width - 1px;
  z-index: 20;
  font-size: 12px;
  color: white;
  opacity: 0;
  text-align: center;
  background: rgb(255, 64, 129, 0.08);
  box-shadow: -1px 1px 4px rgba(134, 132, 132, 0.8)
  user-select: none;
}

@keyframes blink {
    0% { background: rgba(255, 64, 129, 0.88);  }
    33% { background: rgba(255, 64, 247, 0.88);  }
    66% { background: rgba(64, 191, 255, 0.88);  }
    100% { background: rgba(255, 64, 129, 0.88); }
}
.peaks {
  border-right: 1px solid border-color;
}

.map-name {
  position: fixed;
  right: 32px;
  bottom: 54px;
  font-size: 24px;
  color: #434343;
  z-index: 3;
  min-height: 46px;
  input {
    font-size: 24px;
    outline: none;
  }
}
.license {
  z-index: 3;
  text-align: right;
  position: fixed;
  font-family: labels-font;
  right: 32px;
  bottom: 32px;
  font-size: 12px;
  padding-right: 8px;
  a {
    text-decoration: none;
    display: inline-block;
    color: primary-text;
  }
}


/* Docked: the settings are their own column and the map takes what is left. */
.docked #app {
  height: 100%;
  display: flex;
  flex-direction: column;
  box-shadow: none;
  border-right: 1px solid border-color;
}
.docked .settings-panel {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.docked .settings-shell {
  flex: 1;
  min-height: 0;
}
.docked .settings-form {
  min-height: 0;
  max-height: none;
}
.docked #progress {
  left: app-width;
  width: calc(100% - app-width);
  top: 0;
}

@media (max-width: small-screen) {
  #app {
    width: 100%;
  }
  /* The rail becomes a row of tabs across the top of the panel. */
  .settings-shell {
    flex-direction: column;
  }
  .stage-rail {
    flex-direction: row;
    width: auto;
    padding-top: 0;
    border-right: none;
    border-bottom: 1px solid border-color;
    overflow-x: auto;
    a {
      flex: 1 0 auto;
      padding: 10px 12px;
      border-left: none;
      border-bottom: 3px solid transparent;
      &.active {
        border-left-color: transparent;
        border-bottom-color: highlight-color;
      }
    }
  }
  .settings-form {
    flex: 0 1 auto;
  }
  #progress {
    width: 100%;
  }

  .mapboxgl-ctrl-geocoder {
    display: none;
  }

  .title {
    font-size: 16px;
  }
  .map-name  {
    right: 8px;
    bottom: 24px;
  }
  .license  {
    right: 8px;
    bottom: 8px;
  }
}

.settings-form .row.section { opacity: 0.9; }
.settings-form .section-name { padding-left: 1.5em; font-size: 0.9em; }
.settings-form .disclosure { text-decoration: none; margin-right: 0.4em; }

/* Lettering: one block per item, the text above its controls. */
.settings-form .text-item {
  margin: 6px 0 10px 0;
  padding: 6px 0 6px 8px;
  border-left: 2px solid rgba(0, 0, 0, 0.15);
}
.settings-form .text-item textarea {
  width: 100%;
  box-sizing: border-box;
  font: inherit;
  resize: vertical;
}
.settings-form .text-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  margin-top: 4px;
  font-size: 12px;
}
.settings-form .text-controls input[type='color'] { width: 28px; height: 20px; padding: 0; }
.settings-form .profile-name { width: 150px; }
.settings-form .warning { color: #a4471b; font-size: 12px; }
.settings-form .pen-step { font-size: 12px; }
.settings-form .pen-swatch {
  display: inline-block;
  width: 18px;
  margin-right: 6px;
  vertical-align: middle;
  border-radius: 1px;
}
.settings-form input[type='number'].wide-number { max-width: 64px; }
/* The fly camera's position: both numbers in full, one under the other if the column is narrow. */
.settings-form .fly-position input[type='number'] { width: 84px; max-width: 84px; }
.settings-form .camera-mode label { display: block; }

/* The open explanation stays in view at the foot of the panel while it scrolls. */
.settings-form .info-panel {
  position: sticky;
  bottom: -8px;
  margin: 8px 0 0 0;
  padding: 10px 4px 12px 4px;
  background: #fff;
  border-top: 1px solid rgba(0, 0, 0, 0.2);
  box-shadow: 0 -4px 10px rgba(0, 0, 0, 0.08);
  font-size: 13px;
  line-height: 1.45;
  max-height: 45vh;
  overflow-y: auto;
}
.settings-form .info-panel p { margin: 6px 0; }
.settings-form .info-head { display: flex; align-items: baseline; gap: 8px; }
.settings-form .info-units { flex: 1; opacity: 0.6; font-size: 12px; }
.settings-form .info-close { text-decoration: none; font-size: 18px; line-height: 1; }
.settings-form .info-related { font-size: 12px; }
.settings-form .info-related a { margin-left: 8px; }
</style>
