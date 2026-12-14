<template>
  <div class='stage stage-sheet'>
    <h3>Paper</h3>
    <div class='row'>
      <div class='col'>Size<param-info k='paper'></param-info></div>
      <div class='col c-2'>
        <select v-model='paper'>
          <option v-for='p in papers' :value='p' :key='p'>{{p}}</option>
        </select>
        <select v-model='orientation'>
          <option value='landscape'>landscape</option>
          <option value='portrait'>portrait</option>
        </select>
      </div>
    </div>
    <div class='row'>
      <div class='col'>Margin (mm)<param-info k='margin'></param-info></div>
      <div class='col c-2'>
        <input type='range' min='0' max='60' step='1' v-model='margin'>
        <input type='number' step='1' v-model='margin' min='0' max='60'>
      </div>
    </div>
    <div class='row'>
      <div class='col'>Sheet background<param-info k='includeBackground'></param-info></div>
      <div class='col c-2'>
        <input type='checkbox' v-model='includeBackground'>
        <input type='color' v-model='paperColor' :disabled='!includeBackground'>
        <span class='hint'>keep on to view the file; turn off for a bare plot</span>
      </div>
    </div>
    <div class='row'>
      <div class='col'>Paper opacity<param-info k='paperOpacity'></param-info></div>
      <div class='col c-2'>
        <input type='range' min='0' max='100' step='1' v-model='paperOpacity'>
        <input type='number' step='1' min='0' max='100' v-model='paperOpacity'>
      </div>
    </div>

    <h3>Pen and paper</h3>
    <div class='row'>
      <div class='col'>Test sheet</div>
      <div class='col c-2'>
        <a href='#' @click.prevent='doExportTestSheet'>download A4 test sheet (.svg)</a>
      </div>
    </div>
    <div class='row'><div class='col'></div><div class='col c-2 hint'>Plot it with the pen and paper you mean to use. Read off the finest spacings and shortest stroke that come out clean, set them below, and time its three blocks.</div></div>
    <div class='row'>
      <div class='col'>Measured (s)</div>
      <div class='col c-2'>
        <input type='number' step='0.1' min='0' v-model='timingT1' placeholder='T1' title='T1, drawing'>
        <input type='number' step='0.1' min='0' v-model='timingT2' placeholder='T2' title='T2, travel'>
        <input type='number' step='0.1' min='0' v-model='timingT3' placeholder='T3' title='T3, lifts'>
        <a href='#' @click.prevent='fitTiming'>fit</a>
      </div>
    </div>
    <div class='row' v-if='timingFit'>
      <div class='col'></div>
      <div class='col c-2 hint'>
        <template v-if='timingFit.error'>{{timingFit.error}}</template>
        <template v-else>
          draws {{timingFit.drawSpeed.toFixed(1)}} mm/s, travels {{timingFit.travelSpeed.toFixed(1)}} mm/s, {{timingFit.penLiftTime.toFixed(2)}} s a lift.
          <a href='#' @click.prevent='useTiming'>use these</a>
        </template>
      </div>
    </div>
    <div class='row'>
      <div class='col'>Draw speed (mm/s)<param-info k='drawSpeed'></param-info></div>
      <div class='col c-2'><input type='number' step='1' min='1' v-model='drawSpeed'></div>
    </div>
    <div class='row'>
      <div class='col'>Travel speed (mm/s)<param-info k='travelSpeed'></param-info></div>
      <div class='col c-2'><input type='number' step='1' min='1' v-model='travelSpeed'></div>
    </div>
    <div class='row'>
      <div class='col'>Pen lift time (s)<param-info k='penLiftTime'></param-info></div>
      <div class='col c-2'><input type='number' step='0.01' min='0' v-model='penLiftTime'></div>
    </div>
    <div class='row'>
      <div class='col'>Profiles<param-info k='penProfile'></param-info></div>
      <div class='col c-2'>
        <input type='text' class='profile-name' v-model='penProfileName' placeholder='e.g. 0.4 fineliner, cartridge'>
        <a href='#' @click.prevent='saveProfile'>save</a>
      </div>
    </div>
    <div class='row' v-for='p in allProfiles' :key='p.name'>
      <div class='col track-name'>{{p.name}}</div>
      <div class='col c-2'>
        <a href='#' @click.prevent='applyProfile(p)'>apply</a>&nbsp;&nbsp;
        <a href='#' v-if='!p.builtin' @click.prevent='deleteProfile(p)'>delete</a>
        <span class='hint' v-if='p.builtin'>built in&nbsp;</span>
        <span class='hint'>&nbsp;<template v-if='p.values.penWidth'>pen {{p.values.penWidth}} mm, </template>lines {{p.values.hatchSpacing}}, dots {{p.values.dotSpacing}}, loops {{p.values.minLoopDiameter}}, strokes {{p.values.minStrokeLength}}</span>
      </div>
    </div>
  </div>
</template>

<script>
import ParamInfo from '../ParamInfo.vue';
import panelMixin, { download } from './panelMixin';
import appState from '../../appState';
import { storeProfiles, captureProfile, applyProfile, currentPenWidth, BUILTIN_PROFILES } from '../../penProfiles';

/** The paper and the pen: size, margins, colours, and the pen and paper profiles. */
export default {
  name: 'SheetStage',
  mixins: [panelMixin],
  components: { ParamInfo },

  computed: {
    /** The profiles that ship with the app, then the ones saved in this browser. */
    allProfiles() {
      return [...BUILTIN_PROFILES.filter((b) => !this.penProfiles.some((p) => p.name === b.name)), ...this.penProfiles];
    },
  },

  methods: {
    async doExportTestSheet() {
      const { svg } = await appState.testSheetSvg({ color: this.lineColorHex, penWidth: currentPenWidth(this) });
      download(new Blob([svg], { type: 'image/svg+xml' }), 'peak-map-pen-test-a4.svg');
    },
    async fitTiming() {
      const sheet = await appState.testSheetSvg();
      this.timingFit = sheet.fit([this.timingT1, this.timingT2, this.timingT3].map(Number));
    },
    useTiming() {
      const fit = this.timingFit;
      if (!fit || fit.error) return;
      this.drawSpeed = Math.round(fit.drawSpeed * 10) / 10;
      this.travelSpeed = Math.round(fit.travelSpeed * 10) / 10;
      this.penLiftTime = Math.round(fit.penLiftTime * 100) / 100;
    },
    saveProfile() {
      const name = (this.penProfileName || '').trim();
      if (!name) {
        this.error = 'Give the profile a name first.';
        return;
      }
      const list = this.penProfiles.filter((p) => p.name !== name);
      list.push({ name, values: captureProfile(this) });
      list.sort((a, b) => a.name.localeCompare(b.name));
      this.penProfiles = list;
      if (!storeProfiles(list)) this.error = 'This browser would not store the profile; it lasts until the page closes.';
    },
    applyProfile(profile) {
      applyProfile(this, profile.values);
      this.penProfileName = profile.name;
    },
    deleteProfile(profile) {
      this.penProfiles = this.penProfiles.filter((p) => p.name !== profile.name);
      storeProfiles(this.penProfiles);
    },
  },
};
</script>
