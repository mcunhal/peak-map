<template>
  <div class='stage stage-overlays'>
    <h3>Compass</h3>
    <div class='row'>
      <div class='col'>Compass<param-info k='showCompass'></param-info></div>
      <div class='col c-2'>
        <input type='checkbox' v-model='showCompass'>
        <select v-model='compassCorner' :disabled='!showCompass'>
          <option v-for='c in compassCorners' :value='c' :key='c'>{{c}}</option>
        </select>
        <input type='number' step='1' min='4' max='40' v-model='compassRadius' :disabled='!showCompass'>
      </div>
    </div>

    <h3>QR code</h3>
    <div class='row'>
      <div class='col'>QR code linking to this map<param-info k='showQr'></param-info></div>
      <div class='col c-2'>
        <input type='checkbox' v-model='showQr'>
        <select v-model='qrCorner' :disabled='!showQr'>
          <option v-for='c in compassCorners' :value='c' :key='c' :disabled='showCompass && c === compassCorner'>{{c}}</option>
        </select>
        <input type='number' step='1' min='10' v-model.number='qrSize' :disabled='!showQr' title='Side in mm, quiet zone included'> mm
      </div>
    </div>
    <div class='row'>
      <div class='col'>Pen and caption</div>
      <div class='col c-2'>
        <input type='color' v-model='qrColor' :disabled='!showQr'>
        <input type='number' step='0.05' min='0.05' v-model.number='qrPenWidth' :disabled='!showQr'> mm
        <label><input type='checkbox' v-model='qrCaption' :disabled='!showQr'> "scan to open"</label>
      </div>
    </div>
    <div class='row qr-note' v-if='showQr && qrInfo'>
      <div class='hint qr-hint'>
        <template v-if='qrInfo.tooBig'>
          <span class='qr-warn'>Not drawn: the link needs a version {{qrInfo.version}} code, above the 15 a plotter can draw reliably.</span>
        </template>
        <template v-else>
          Version {{qrInfo.version}}, {{qrInfo.modules}}×{{qrInfo.modules}} modules of {{qrInfo.module.toFixed(2)}} mm.
          <span class='qr-warn' v-if='qrInfo.module < qrPenWidth'>The pen is wider than a module, so the code will not scan: make it bigger or use a finer pen.</span>
          <span class='qr-warn' v-else-if='qrInfo.version > 11'>A dense code: a bigger one scans more easily.</span>
        </template>
        <span v-if='qrInfo.room.length'>Taking the room: {{qrRoom}}.</span>
      </div>
    </div>
    <div class='row qr-note'>
      <div class='hint qr-hint'>The link holds the map's name, lettering and settings, not your GPX tracks.</div>
    </div>

    <h3>GPX routes</h3>
    <div class='row'>
      <div class='col'>Add files<param-info k='trackFiles'></param-info></div>
      <div class='col c-2'><input type='file' accept='.gpx' multiple @change='onGpxChosen'></div>
    </div>
    <template v-for='file in trackFiles'>
      <div class='row' :key='file.id'>
        <div class='col track-name'>
          <a href='#' class='disclosure' @click.prevent='toggleFile(file.id)'>{{expanded[file.id] ? '▾' : '▸'}}</a>
          {{file.name}}
        </div>
        <div class='col c-2'>
          <input type='color' v-model='file.style.color'>
          <input type='number' step='0.05' v-model.number='file.style.width' min='0.05' max='2'>
          <select v-model='file.style.lineStyle'>
            <option v-for='s in lineStyles' :value='s' :key='s'>{{s}}</option>
          </select>
          <a href='#' @click.prevent='removeFile(file.id)'>remove</a>
        </div>
      </div>

      <div class='row section' v-for='section in (expanded[file.id] ? file.sections : [])' :key='section.id'>
        <div class='col track-name section-name'>{{section.name}}</div>
        <div class='col c-2'>
          <input type='color'
                 :value='styleOf(file, section).color'
                 @input='override(section, "color", $event.target.value)'>
          <input type='number' step='0.05' min='0.05' max='2'
                 :value='styleOf(file, section).width'
                 @input='override(section, "width", Number($event.target.value))'>
          <select :value='styleOf(file, section).lineStyle'
                  @change='override(section, "lineStyle", $event.target.value)'>
            <option v-for='s in lineStyles' :value='s' :key='s'>{{s}}</option>
          </select>
          <a href='#' v-if='hasOverride(section)' @click.prevent='resetSection(section)'>reset</a>
        </div>
      </div>
    </template>

    <div class='row' v-if='trackFiles.length'>
      <div class='col'>Behind a ridge<param-info k='trackMode'></param-info></div>
      <div class='col c-2'>
        <select v-model='trackMode'>
          <option value='dotted'>draw as dots</option>
          <option value='hidden'>hide</option>
          <option value='visible'>always show</option>
        </select>
      </div>
    </div>

    <h3>Text</h3>
    <div class='row'>
      <div class='col'>Lettering<param-info k='textItems'></param-info></div>
      <div class='col c-2'>
        <a href='#' @click.prevent='addText(true)'>add title</a>&nbsp;&nbsp;
        <a href='#' @click.prevent='addText(false)'>add text</a>&nbsp;&nbsp;
        <a href='#' @click.prevent='addTextOnSheet()'>add on the sheet</a>
      </div>
    </div>
    <div class='row' v-if='textItems.length || markers.length'>
      <div class='col'>Clear space<param-info k='letteringGap'></param-info></div>
      <div class='col c-2'>
        <input type='range' min='0' max='3' step='0.05' v-model.number='letteringGap'>
        <input type='number' step='0.05' min='0' max='10' v-model.number='letteringGap'>
        <span class='unit'>mm</span>
      </div>
    </div>
    <div class='text-item' v-for='item in textItems' :key='item.id'>
      <textarea v-model='item.text' rows='2' placeholder='Text; a new line for each line'></textarea>
      <div class='text-controls'>
        <select v-model='item.font' title='font'>
          <option v-for='f in textFonts' :value='f.id' :key='f.id'>{{f.name}}</option>
        </select>
        <label title='height of a capital letter, mm'>size <input type='number' step='0.5' min='1' max='60' v-model.number='item.size'></label>
        <select v-model='item.anchor' :title="item.at ? 'which part of the text sits on the spot you placed it' : 'where on the sheet'">
          <option v-for='a in textAnchors' :value='a' :key='a'>{{a}}</option>
        </select>
      </div>
      <div class='text-controls'>
        <label title='nudge right, mm'>x <input type='number' step='1' v-model.number='item.dx'></label>
        <label title='nudge down, mm'>y <input type='number' step='1' v-model.number='item.dy'></label>
        <label title='degrees clockwise'>turn <input type='number' step='5' v-model.number='item.rotation'></label>
        <label title='look-down angle this text is drawn at, degrees. Empty follows the view, like the compass; 90 is flat, as printed on the page'>tilt <input type='number' step='5' min='0' max='90' placeholder='view' v-model.number='item.perspective'></label>
        <input type='color' v-model='item.color' title='pen colour'>
        <input type='number' step='0.05' min='0.05' max='2' v-model.number='item.width' title='pen width, mm'>
        <label title='clear the drawing under the text'><input type='checkbox' v-model='item.clear'> clear</label>
        <a href='#' @click.prevent='removeText(item.id)'>remove</a>
      </div>
      <div class='text-controls'>
        <a href='#' @click.prevent='pickText(item.id)'>{{picking === 'text-' + item.id ? 'now click the sheet (cancel)' : item.at ? 'move on the sheet' : 'place on the sheet'}}</a>
        <span v-if='item.at' class='text-spot' title='from the top-left of the drawable area, mm'>at {{item.at.x}}, {{item.at.y}} mm</span>
        <a href='#' v-if='item.at' @click.prevent='unplaceText(item)'>unplace</a>
      </div>
      <div class='text-controls'>
        <select class='variables' title='add a value from the view that is drawn' @change='insertVariable(item, $event)'>
          <option value=''>insert variable…</option>
          <option v-for='v in variables' :value='v.name' :key='v.name' :title='v.hint'>{{'{' + v.name + '}'}} — {{v.hint}}</option>
        </select>
      </div>
    </div>

    <h3>Symbols</h3>
    <div class='row'>
      <div class='col'>At a place<param-info k='markers'></param-info></div>
      <div class='col c-2'>
        <a href='#' @click.prevent='addMarker()'>add at map centre</a>&nbsp;&nbsp;
        <a href='#' @click.prevent="pickMarker('new')">{{picking === 'new' ? 'now click the map (cancel)' : 'click on the map'}}</a>
      </div>
    </div>
    <div class='text-item' v-for='m in markers' :key="'marker-' + m.id">
      <div class='text-controls'>
        <input type='text' class='coordinates' v-model='m.coords' placeholder='40.3217, -7.6128' title='latitude, longitude'>
        <a href='#' @click.prevent='pickMarker(m.id)'>{{picking === m.id ? 'now click the map (cancel)' : 'move'}}</a>
        <a href='#' @click.prevent='removeMarker(m.id)'>remove</a>
      </div>
      <div class='text-controls'>
        <select v-model='m.symbol' title='symbol'>
          <option v-for='s in symbols' :value='s.id' :key='s.id'>{{s.name}}</option>
        </select>
        <label title='millimetres'>size <input type='number' step='0.5' min='1' max='40' v-model.number='m.size'></label>
        <input type='color' v-model='m.color' title='pen colour'>
        <input type='number' step='0.05' min='0.05' max='2' v-model.number='m.width' title='pen width, mm'>
      </div>
      <div class='text-controls'>
        <input type='text' class='marker-label' v-model='m.label' placeholder='label, e.g. Torre {ele} m'>
        <label title='draw it even where nearer ground hides the place'><input type='checkbox' v-model='m.alwaysShow'> always show</label>
      </div>
      <div class='warning' v-if='markerHint(m)'>{{markerHint(m)}}</div>
    </div>
  </div>
</template>

<script>
import ParamInfo from '../ParamInfo.vue';
import panelMixin from './panelMixin';
import appState from '../../appState';
import { resolveStyle } from '../../gpx/trackFiles';
import { LINE_STYLE_IDS } from '../../core/dash';
import { SYMBOLS } from '../../core/symbols';
import { VARIABLES } from '../../core/variables';
import { parseCoordinates } from '../../core/coordinates';
import { currentPenWidth } from '../../penProfiles';
import { nextIdAfter } from '../../persist';

// Not imported from core/text: that pulls in the glyphs, which only the worker needs.
const TEXT_FONTS = [{ id: 'sans', name: 'Sans' }, { id: 'serif', name: 'Serif' }, { id: 'script', name: 'Script' }];
const TEXT_ANCHORS = [
  'top-left', 'top', 'top-right', 'left', 'centre', 'right', 'bottom-left', 'bottom', 'bottom-right',
];

// Restored items keep their ids (persist.js); new ones carry on above them.
let nextTextId = nextIdAfter(appState.textItems);
let nextMarkerId = nextIdAfter(appState.markers);

/** What is drawn on top of the terrain: the compass, GPX routes, lettering and symbols. */
export default {
  name: 'OverlaysStage',
  mixins: [panelMixin],
  components: { ParamInfo },

  computed: {
    textFonts() {
      return TEXT_FONTS;
    },
    symbols() {
      return SYMBOLS;
    },
    variables() {
      return VARIABLES;
    },
    textAnchors() {
      return TEXT_ANCHORS;
    },
    /** What makes the link long, for when the code is crowded. */
    qrRoom() {
      return this.qrInfo.room.map((part) => `${part.name} ${part.chars} characters`).join(', ');
    },
    lineStyles() {
      return LINE_STYLE_IDS;
    },
  },

  methods: {
    toggleFile(id) {
      // Vue 2 cannot see a plain key added to an object.
      this.$set(this.expanded, id, !this.expanded[id]);
    },
    styleOf(file, section) {
      return resolveStyle(file, section);
    },
    hasOverride(section) {
      return Object.keys(section.override).length > 0;
    },
    override(section, key, value) {
      this.$set(section.override, key, value);
    },
    resetSection(section) {
      for (const key of Object.keys(section.override)) this.$delete(section.override, key);
    },
    removeFile(id) {
      appState.removeTrackFile(id);
    },
    onGpxChosen(event) {
      const files = Array.from(event.target.files || []);
      if (files.length) appState.addGpxFiles(files);
      // Let the same file be chosen again after it is removed.
      event.target.value = '';
    },

    // --- text -------------------------------------------------------------
    addText(asTitle) {
      const id = nextTextId++;
      this.textItems.push(asTitle
        ? { id, text: this.mapName || 'Title', font: 'serif', size: 7, anchor: 'bottom', at: null, dx: 0, dy: 0,
            rotation: 0, perspective: '', color: this.lineColorHex, width: currentPenWidth(this), clear: true }
        : { id, text: 'Text', font: 'sans', size: 4, anchor: 'top-left', at: null, dx: 0, dy: 0,
            rotation: 0, perspective: '', color: this.lineColorHex, width: currentPenWidth(this), clear: true });
      return id;
    },
    /** A new text item, then wait for the click that says where on the sheet. */
    addTextOnSheet() {
      const id = this.addText(false);
      this.pickText(id, () => this.removeText(id));
    },
    removeText(id) {
      if (this.picking === 'text-' + id) appState.cancelPick();
      const at = this.textItems.findIndex((t) => t.id === id);
      if (at >= 0) this.textItems.splice(at, 1);
    },
    /**
     * Wait for a click on the sheet to put this text there; again to cancel. The
     * clicked spot is where the middle of the text goes, and the anchor menu then
     * moves that to a corner or an edge if wanted. `unavailable` runs if there is
     * no sheet drawn to click on.
     */
    pickText(id, unavailable) {
      const key = 'text-' + id;
      if (this.picking === key) {
        appState.cancelPick();
        return;
      }
      const ready = appState.pickSheetPoint((spot) => {
        const item = this.textItems.find((t) => t.id === id);
        if (!item) return;
        this.$set(item, 'at', spot);
        item.anchor = 'centre';
      });
      if (!ready) {
        if (unavailable) unavailable();
        this.error = 'There is no sheet drawn yet to click on.';
        return;
      }
      this.picking = key;
    },
    unplaceText(item) {
      this.$set(item, 'at', null);
    },
    /** Put `{name}` where the cursor is in that item's box, or at its end. */
    insertVariable(item, event) {
      const select = event.target;
      const name = select.value;
      select.value = '';
      if (!name) return;
      const box = select.closest('.text-item').querySelector('textarea');
      const token = `{${name}}`;
      const from = box ? box.selectionStart : item.text.length;
      const to = box ? box.selectionEnd : item.text.length;
      item.text = item.text.slice(0, from) + token + item.text.slice(to);
    },

    // --- symbols ------------------------------------------------------------
    addMarker(at = appState.mapCentre && appState.mapCentre()) {
      if (!at) return;
      this.markers.push({
        id: nextMarkerId++, coords: this.coordinatesOf(at), symbol: 'triangle', size: 4,
        color: this.lineColorHex, width: currentPenWidth(this), label: '', alwaysShow: false,
      });
    },
    coordinatesOf(at) {
      return `${at.lat.toFixed(5)}, ${at.lng.toFixed(5)}`;
    },
    /** Wait for a map click to place a new symbol, or move one; again to cancel. */
    pickMarker(target) {
      if (this.picking === target) {
        appState.cancelPick();
        return;
      }
      appState.pickPoint((at) => {
        if (target === 'new') this.addMarker(at);
        else {
          const marker = this.markers.find((m) => m.id === target);
          if (marker) marker.coords = this.coordinatesOf(at);
        }
      });
      this.picking = target;
    },
    removeMarker(id) {
      if (this.picking === id) appState.cancelPick();
      const at = this.markers.findIndex((m) => m.id === id);
      if (at >= 0) this.markers.splice(at, 1);
    },
    markerHint(marker) {
      if (!parseCoordinates(marker.coords)) {
        return 'Cannot read these coordinates. Try 40.3217, -7.6128 or 40°19\'18"N 7°36\'46"W.';
      }
      if (!this.shouldDraw) return null;
      const status = this.markerReport[marker.id];
      if (status === 'hidden') return 'Behind the ground in this view. Tick always show to draw it anyway.';
      if (status === 'off-sheet') return 'Not on this sheet.';
      return null;
    },
  },
};
</script>
