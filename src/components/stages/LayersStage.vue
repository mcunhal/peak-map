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
    <div class='row'>
      <div class='col'>Algorithms<param-info k='layerTechniques'></param-info></div>
      <div class='col c-2 algorithm-list'>
        <div class='algorithm' v-for='a in algorithms' :key='a.id'>
          <label class='algorithm-name'>
            <input type='checkbox' :checked='techniques.includes(a.id)' @change='toggleTechnique(a.id, $event.target.checked)'>
            {{a.name}}
          </label>
          <div class='algorithm-pen' v-if='techniques.includes(a.id)'>
            <input type='color' v-model='techniquePen(a.id).color'>
            <input type='number' step='0.05' min='0.1' max='2'
                   v-model.number='techniquePen(a.id).width'>
            <span class='unit'>mm</span>
          </div>
        </div>
      </div>
    </div>
    <div class='row' v-if="algorithmDescription"><div class='col'></div><div class='col c-2 hint'>{{algorithmDescription}}</div></div>

    <div class='row' v-if='showsLineCount'>
      <div class='col'>Line count<param-info k='lineDensity'></param-info></div>
      <div class='col c-2'>
        <input type='range' min='10' max='200' step='1' v-model='lineDensity'>
        <input type='number' step='1' v-model='lineDensity' min='10' max='200'>
      </div>
    </div>
    <div class='row' v-if='showsLineCount'>
      <div class='col'>Line distance (mm)<param-info k='ridgeSpacing'></param-info></div>
      <div class='col c-2'>
        <input type='number' step='0.1' min='0.2' v-model='ridgeSpacing' placeholder='use the count'>
        <span class='hint' v-if='ridgeSpacingLines'>&nbsp;about {{ridgeSpacingLines}} lines</span>
      </div>
    </div>
    <template v-if='isContourFamily'>
      <div class='row'>
        <div class='col'>Interval (m)<param-info k='contourInterval'></param-info></div>
        <div class='col c-2'>
          <input type='number' step='10' v-model='contourInterval' placeholder='auto' min='1'>
        </div>
      </div>
      <div class='row'>
        <div class='col'>Contours, if auto<param-info k='contourCount'></param-info></div>
        <div class='col c-2'>
          <input type='range' min='5' max='80' step='1' v-model='contourCount'>
          <input type='number' step='1' v-model='contourCount' min='5' max='80'>
        </div>
      </div>
    </template>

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
    <div class='row' v-if="techniques.includes('tanaka')">
      <div class='col'>Weight classes<param-info k='tanakaClasses'></param-info></div>
      <div class='col c-2'>
        <input type='range' min='1' max='6' step='1' v-model='tanakaClasses'>
        <input type='number' step='1' v-model='tanakaClasses' min='1' max='6'>
      </div>
    </div>

    <div class='row' v-if='isFlowFamily'>
      <div class='col'>Line spacing (mm)<param-info k='separation'></param-info></div>
      <div class='col c-2'>
        <input type='range' min='0.8' max='15' step='0.1' v-model='separation'>
        <input type='number' step='0.1' v-model='separation' min='0.8' max='15'>
      </div>
    </div>
    <template v-if="techniques.includes('hachures')">
      <div class='row'>
        <div class='col'>Stroke length (mm)<param-info k='hachureMinStroke'></param-info></div>
        <div class='col c-2'>
          <input type='number' step='0.1' min='0.2' max='10' v-model='hachureMinStroke'>
          <input type='number' step='0.1' min='0.4' max='20' v-model='hachureMaxStroke'>
        </div>
      </div>
      <div class='row'>
        <div class='col'>Stroke gap (mm)<param-info k='hachureGap'></param-info></div>
        <div class='col c-2'>
          <input type='range' min='0.2' max='8' step='0.1' v-model='hachureGap'>
          <input type='number' step='0.1' min='0.2' max='8' v-model='hachureGap'>
        </div>
      </div>
      </template>

    <template v-if="techniques.includes('hachures-lehmann')">
      <div class='row'>
        <div class='col'>Hachure spacing (mm)<param-info k='hachureSpacing'></param-info></div>
        <div class='col c-2'>
          <input type='range' min='0.5' max='4' step='0.1' v-model='hachureSpacing'>
          <input type='number' step='0.1' min='0.5' max='4' v-model='hachureSpacing'>
        </div>
      </div>
      <div class='row'>
        <div class='col'>Band interval (m)<param-info k='bandInterval'></param-info></div>
        <div class='col c-2'>
          <input type='number' step='5' min='5' v-model='bandInterval' placeholder='auto'>
        </div>
      </div>
    </template>

    <template v-if="techniques.includes('drainage')">
      <div class='row'>
        <div class='col'>Rivers from (% of sheet)<param-info k='riverCatchment'></param-info></div>
        <div class='col c-2'>
          <input type='range' min='0.01' max='2' step='0.01' v-model='riverCatchment'>
          <input type='number' class='wide-number' step='0.01' min='0.005' max='5' v-model='riverCatchment'>
        </div>
      </div>
      <div class='row'>
        <div class='col'>Lakes<param-info k='showLakes'></param-info></div>
        <div class='col c-2'><label><input type='checkbox' v-model='showLakes'> outline level water</label></div>
      </div>
    </template>

    <template v-if="techniques.includes('hillshade-hatching')">
      <div class='row'>
        <div class='col'>Style<param-info k='toneStyle'></param-info></div>
        <div class='col c-2'>
          <select v-model='toneStyle'>
            <option value='hatch'>Hatching</option>
            <option value='dots'>Dots</option>
          </select>
        </div>
      </div>
      <template v-if="toneStyle === 'hatch'">
        <div class='row' v-if='!isHorizon'>
          <div class='col'>Direction<param-info k='hatchDirection'></param-info></div>
          <div class='col c-2'>
            <select v-model='hatchDirection'>
              <option value='contour'>Along contours</option>
              <option value='fall'>Down the slope</option>
              <option value='angle'>Fixed angle</option>
            </select>
          </div>
        </div>
        <div class='row' v-if="hatchDirection === 'angle' && !isHorizon">
          <div class='col'>Hatch angle<param-info k='hatchAngle'></param-info></div>
          <div class='col c-2'>
            <input type='range' min='0' max='179' step='1' v-model='hatchAngle'>
            <input type='number' step='1' v-model='hatchAngle' min='0' max='179'>
          </div>
        </div>
        <div class='row'>
          <div class='col'>Hatch spacing (mm)<param-info k='hatchSpacing'></param-info></div>
          <div class='col c-2'>
            <input type='range' min='0.2' max='4' step='0.1' v-model='hatchSpacing'>
            <input type='number' step='0.1' v-model='hatchSpacing' min='0.2' max='4'>
          </div>
        </div>
      </template>
      <template v-else>
        <div class='row'>
          <div class='col'>Dot spacing (mm)<param-info k='dotSpacing'></param-info></div>
          <div class='col c-2'>
            <input type='range' min='0.3' max='4' step='0.05' v-model='dotSpacing'>
            <input type='number' step='0.05' v-model='dotSpacing' min='0.3' max='4'>
          </div>
        </div>
        <div class='row'>
          <div class='col'>Dot length (mm)<param-info k='dotLength'></param-info></div>
          <div class='col c-2'>
            <input type='range' min='0.05' max='1' step='0.05' v-model='dotLength'>
            <input type='number' step='0.05' v-model='dotLength' min='0.05' max='1'>
          </div>
        </div>
      </template>
      <div class='row' v-if='usesTonalLevels'>
        <div class='col'>Tonal levels<param-info k='hatchLevels'></param-info></div>
        <div class='col c-2'>
          <input type='range' min='1' max='8' step='1' v-model='hatchLevels'>
          <input type='number' step='1' v-model='hatchLevels' min='1' max='8'>
        </div>
      </div>
      <div class='row'>
        <div class='col'>Threshold<param-info k='toneThreshold'></param-info></div>
        <div class='col c-2'>
          <input type='range' min='0' max='0.5' step='0.01' v-model='toneThreshold'>
          <input type='number' step='0.01' v-model='toneThreshold' min='0' max='0.5'>
        </div>
      </div>
    </template>
  </div>
</template>

<script>
import ParamInfo from '../ParamInfo.vue';
import panelMixin from './panelMixin';
import appState from '../../appState';
import { getAlgorithm } from '../../core/algorithms/index';
import { createPage } from '../../core/page';
import { PRESETS, getPreset, applyPreset } from '../../presets';
import { newLayer } from '../../layers';

/** The techniques drawn on the sheet, their pens and settings, and the presets that build them. */
export default {
  name: 'LayersStage',
  mixins: [panelMixin],
  components: { ParamInfo },

  computed: {
    /**
     * Tonal levels quantise hatch spacing into steps. From above that only
     * applies to fixed-angle hatching; the camera view always hatches by level.
     */
    usesTonalLevels() {
      return this.toneStyle === 'hatch' && (this.isHorizon || this.hatchDirection === 'angle');
    },
    algorithmDescription() {
      const distinct = [...new Set(this.techniques)];
      if (distinct.length === 0) return '';
      if (distinct.length > 1) return 'Multiple algorithms selected. Results may overlap.';
      const found = this.algorithms.find((a) => a.id === distinct[0]);
      return found ? found.description : '';
    },
    /**
     * The camera view hatches with lines between the depth lines, so their
     * count sets the shading too, whether or not the ridge lines are drawn.
     */
    /** What a line distance comes to on this sheet, in the map view; the camera view's depends on the ground. */
    ridgeSpacingLines() {
      const spacing = Number(this.ridgeSpacing);
      if (!(spacing > 0) || this.isHorizon) return null;
      const page = createPage({ paper: this.paper, orientation: this.orientation, margin: Number(this.margin) });
      return Math.floor(page.drawable.height / spacing) + 1;
    },
    showsLineCount() {
      return this.drawsRows || (this.isHorizon && this.toneStyle === 'hatch' &&
        this.techniques.includes('hillshade-hatching'));
    },
    isContourFamily() {
      return this.techniques.some(a => a.indexOf('contours') === 0 || a === 'tanaka');
    },
    variesWeight() {
      return this.techniques.some(a => ['tanaka', 'contours-by-level', 'hachures-lehmann', 'drainage'].includes(a));
    },
    presets() {
      return PRESETS;
    },
    currentPreset() {
      return getPreset(this.presetId);
    },
    isFlowFamily() {
      return this.techniques.some(a => a.indexOf('streamlines') === 0 || a === 'hachures');
    },
  },

  methods: {
    /** An algorithm's checkbox: checked when an enabled layer of it exists. */
    toggleTechnique(id, on) {
      if (on) {
        const off = this.layers.find((layer) => layer.technique === id && !layer.enabled);
        if (off) off.enabled = true;
        else if (!this.techniques.includes(id)) this.layers.push(newLayer(appState, id));
      } else {
        this.layers = this.layers.filter((layer) => layer.technique !== id);
      }
    },

    /** The pen the panel shows for a technique: its first layer's, first slot. */
    techniquePen(id) {
      const layer = this.layers.find((l) => l.technique === id && l.enabled);
      return layer ? layer.pens[getAlgorithm(id).pens[0].slot] : { color: '#161616', width: 0.25 };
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
