<template>
  <div class='stage stage-output'>
    <h3>Plot optimization</h3>
    <div class='row'>
      <div class='col'>Passes<param-info k='optimizePasses'></param-info></div>
      <div class='col c-2 passes'>
        <label><input type='checkbox' v-model='optimizeDedup'> dedup</label>
        <label><input type='checkbox' v-model='optimizeMerge'> merge</label>
        <label><input type='checkbox' v-model='optimizeSort'> sort</label>
        <label><input type='checkbox' v-model='optimizeReloop'> reloop</label>
        <label><input type='checkbox' v-model='optimizeSimplify'> simplify</label>
      </div>
    </div>
    <div class='row'>
      <div class='col'>Tolerances (mm)<param-info k='tolerances'></param-info></div>
      <div class='col c-2'>
        <input type='number' step='0.01' v-model='dedupTolerance' min='0' title='deduplicate'>
        <input type='number' step='0.01' v-model='mergeTolerance' min='0' title='merge'>
        <input type='number' step='0.01' v-model='simplifyTolerance' min='0' title='simplify'>
      </div>
    </div>
    <div class='row'>
      <div class='col'>Short strokes<param-info k='minStrokeLength'></param-info></div>
      <div class='col c-2'>
        <input type='number' step='0.1' min='0' v-model='minStrokeLength' title='minimum length, mm (0 = off)'>
        <span class='unit'>mm min</span>
        <select v-model='shortStrokeAction' :disabled='!(Number(minStrokeLength) > 0)'>
          <option v-for='a in shortStrokeActions' :value='a.value' :key='a.value'>{{a.name}}</option>
        </select>
      </div>
    </div>
    <div class='row'>
      <div class='col'>Smallest loop (mm)<param-info k='minLoopDiameter'></param-info></div>
      <div class='col c-2'>
        <input type='number' step='0.1' min='0' v-model='minLoopDiameter' title='smallest closed loop, mm (0 = off)'>
      </div>
    </div>
    <div class='row' v-if="Number(minStrokeLength) > 0 && (shortStrokeAction === 'join' || shortStrokeAction === 'join-or-drop')">
      <div class='col'>Join distance (mm)<param-info k='shortJoinDistance'></param-info></div>
      <div class='col c-2'>
        <input type='number' step='0.1' min='0' v-model='shortJoinDistance' placeholder='same'>
      </div>
    </div>

    <div v-if='metrics'>
      <h3>This plot</h3>
      <div class='row'><div class='col'>Estimated time<param-info k='drawSpeed'></param-info></div><div class='col c-2'>{{metrics.time}}</div></div>
      <div class='row'><div class='col'>Pen down</div><div class='col c-2'>{{metrics.penDown}}</div></div>
      <div class='row'><div class='col'>Pen up</div><div class='col c-2'>{{metrics.penUp}}</div></div>
      <div class='row'><div class='col'>Pen lifts</div><div class='col c-2'>{{metrics.lifts}} over {{metrics.paths}} paths</div></div>
      <div class='row' v-if='metrics.shortStrokes'>
        <div class='col'>Short strokes</div>
        <div class='col c-2'>
          {{metrics.shortStrokes}}
          <template v-if='penPlan && penPlan.shortStrokes'>({{(penPlan.shortStrokes.share * 100).toFixed(1)}}%)</template>
        </div>
      </div>
      <div class='row' v-if='penPlan && penPlan.shortStrokes && penPlan.shortStrokes.warn'>
        <div class='col'></div>
        <div class='col c-2 warning'>More than 5% of strokes are under {{penPlan.shortStrokes.minStrokeLength}} mm, and will print as blots on a plotter that pools ink at each pen-down. Set Short strokes to join or drop them, or widen the spacing.</div>
      </div>
      <div class='row' v-if='metrics.dots'><div class='col'>Dots</div><div class='col c-2'>{{metrics.dots}}</div></div>
      <div class='row' v-if='metrics.saved'><div class='col'>Optimizer</div><div class='col c-2'>{{metrics.saved}}</div></div>
      <div class='row' v-if='!metricsOptimized'><div class='col'></div><div class='col c-2 hint'>As drawn, before the optimizer. Exporting the SVG sorts, merges and simplifies the paths, which cuts the pen travel; these figures update then.</div></div>
      <template v-if='penPlan && penPlan.plan.steps.length'>
        <div class='row'>
          <div class='col'>Pens, in order<param-info k='penPlan'></param-info></div>
          <div class='col c-2'>{{penPlan.plan.steps.length}} pen{{penPlan.plan.steps.length === 1 ? '' : 's'}}, {{penPlan.plan.penChanges}} change{{penPlan.plan.penChanges === 1 ? '' : 's'}}&nbsp;<a href='#' @click.prevent='doExportPenPlan'>plan (.txt)</a></div>
        </div>
        <div class='row pen-step' v-for='step in penPlan.plan.steps' :key='step.step'>
          <div class='col'><span class='pen-swatch' :style="{background: step.color, height: Math.max(2, Math.min(8, step.width * 6)) + 'px'}"></span>{{step.step}}. {{step.width}} mm</div>
          <div class='col c-2'>{{step.layers.map(l => l.label + (l.passes > 1 ? ' x' + l.passes : '')).join(', ')}} &middot; {{formatSeconds(step.seconds)}}</div>
        </div>
      </template>
      <div class='row' v-if='renderInfo'>
        <div class='col'>Source</div>
        <div class='col c-2'>zoom {{renderInfo.zoom}}, {{renderInfo.tiles}} tiles, {{renderInfo.field}} samples, {{renderInfo.minElevation}} to {{renderInfo.maxElevation}} m</div>
      </div>
    </div>

    <div v-if='!showLess'>
      <h3>Export</h3>

      <div class='error padded' v-if='error'>
        <h5>Error occurred:</h5>
        <pre>{{error}}</pre>
      </div>

      <div class='row'>
        <a href='#' @click.prevent='doExportToSVG' class='col export'>{{exporting ? 'Optimizing plot path...' : 'Plot-ready SVG'}}</a>
        <span class='col c-2'>Layered, in millimetres, light pens first; the pen plan is in its description.<span v-if='exportStale' class='hint export-hint'> Runs a True preview first.</span></span>
      </div>
      <div class='row'>
        <a href='#' @click.prevent='doExportToPNG' class='col export'>Preview image (.png)</a>
        <span class='col c-2'>The preview as a raster image.</span>
      </div>
      <div class='row'>
        <a href='#' @click.prevent='copyDebugInfo' class='col export'>{{debugCopied ? 'Copied!' : 'Copy debug info'}}</a>
        <span class='col c-2'>Your settings, view and what was drawn, as text to paste into a bug report.</span>
      </div>
      <div class='row'>
        <a href='#' @click.prevent='copyLink' class='col export'>{{linkCopied ? 'Copied!' : linkNotReady ? 'Map not ready' : 'Copy link'}}</a>
        <span class='col c-2'>Opens this map: place, view, layers and settings. Holds the map's name and lettering; not your GPX tracks.</span>
      </div>
      <div class='row'>
        <a href='#' @click.prevent='resetToDefaults' class='col export'>Reset to defaults</a>
        <span class='col c-2'>Forget the settings saved in this browser and start again from the defaults.</span>
      </div>
      <div class='row' v-if='vpypeRecipe'>
        <div class='col'>vpype</div>
        <div class='col c-2'><pre class='recipe'>{{vpypeRecipe}}</pre></div>
      </div>

      <h3>About</h3>
      <div>
        <p>
        Topographic line maps built for pen plotting: layered SVG in millimetres,
        GPX routes on their own pens, and several ways of turning terrain into lines.
        </p>
        <p>
        A fork of <a href='https://github.com/anvaka/peak-map' target='_blank'>peak-map</a>
        by <a href='https://twitter.com/anvaka' target='_blank'>@anvaka</a>, whose hidden-line
        ridgeline renderer is still at the heart of it. Elevation comes from
        <a href='https://registry.opendata.aws/terrain-tiles/' target='_blank'>AWS Terrain Tiles</a>,
        so no API key is needed.
        </p>
      </div>
    </div>
  </div>
</template>

<script>
import ParamInfo from '../ParamInfo.vue';
import panelMixin, { download } from './panelMixin';
import appState from '../../appState';
import { clearSaved, snapshotSettings } from '../../persist';
import { linkFor } from '../../shareLink/index';
import { readHash } from '../../shareLink/hash';
import { BUILD_ID } from '../../buildId';

/** What comes out: the optimizer, this plot's figures, the pen plan and the exports. */
export default {
  name: 'OutputStage',
  mixins: [panelMixin],
  components: { ParamInfo },

  methods: {
    formatSeconds(s) {
      const m = s / 60;
      return m < 1 ? `${Math.round(s)} s` : m < 60 ? `${m.toFixed(1)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`;
    },
    doExportPenPlan() {
      if (!this.penPlan) return;
      download(new Blob([this.penPlan.text], { type: 'text/plain' }), (this.mapName || 'peak-map') + '-pens.txt');
    },

    resetToDefaults() {
      if (!window.confirm('Reset every setting to its default? Your settings and map position saved in this browser are lost.')) return;
      clearSaved();
      // Without the hash, or the reload would keep the place.
      window.location.href = window.location.pathname + window.location.search;
    },

    async copyLink() {
      // The map writes its view into the address as it loads. Without it a link
      // would open the right settings at the wrong place, so copy nothing and say so.
      const mapParam = readHash(location.hash).map;
      this.linkNotReady = !mapParam;
      if (!mapParam) {
        setTimeout(() => { this.linkNotReady = false; }, 2000);
        return;
      }
      const text = linkFor({
        origin: location.origin,
        mapParam,
        settings: snapshotSettings(appState).settings,
        buildId: BUILD_ID,
      });
      if (!(await this.copyText(text))) return;
      this.linkCopied = true;
      setTimeout(() => { this.linkCopied = false; }, 2000);
    },

    async copyDebugInfo() {
      const text = JSON.stringify(appState.debugInfo(), null, 2);
      if (!(await this.copyText(text, 2000))) return;
      this.debugCopied = true;
      setTimeout(() => { this.debugCopied = false; }, 2000);
    },

    /** Puts `text` on the clipboard, falling back to a selection and then a prompt; whether it was copied. */
    async copyText(text, limit = 0) {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // No clipboard permission (an insecure origin, say): select it in a box instead.
        const box = document.createElement('textarea');
        box.value = text;
        document.body.appendChild(box);
        box.select();
        const ok = document.execCommand && document.execCommand('copy');
        document.body.removeChild(box);
        if (!ok) {
          // Cut for the debug text, which is long; a link is never cut, or it would be a broken one.
          window.prompt('Copy this (Ctrl+C):', limit ? text.slice(0, limit) : text);
          return false;
        }
      }
      return true;
    },

    async doExportToSVG() {
      this.exporting = true;
      try {
        // Leaves Frame, or renders in full, unless the last true render is what
        // is on screen. The service then holds the export until it has landed.
        await appState.prepareExport();
        const svg = await appState.exportToSVG();
        if (!svg) {
          this.error = 'Nothing has been rendered yet.';
          return;
        }
        download(new Blob([svg], { type: 'image/svg+xml' }), (this.mapName || 'peak-map') + '.svg');
      } catch (error) {
        this.error = error.message;
      } finally {
        this.exporting = false;
      }
    },

    doExportToPNG() {
      const canvas = document.querySelector('canvas.height-map');
      if (!canvas) return;
      canvas.toBlob((blob) => {
        download(blob, (this.mapName || 'peak-map') + '.png');
      }, 'image/png');
    },
  },
};
</script>
