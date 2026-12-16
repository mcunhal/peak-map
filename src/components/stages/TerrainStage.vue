<template>
  <div class='stage stage-terrain'>
    <h3>View</h3>
    <div class='row'>
      <div class='col'>Camera<param-info k='cameraMode'></param-info></div>
      <div class='col c-2 camera-mode'>
        <label><input type='radio' name='cameraMode' value='map' :checked='!flies' @change='setCameraMode("map")'> Aimed at the map centre</label>
        <label><input type='radio' name='cameraMode' value='fly' :checked='flies' :disabled='!shouldDraw' @change='setCameraMode("fly")'> Fly</label>
      </div>
    </div>
    <div class='row' v-if='!shouldDraw && !flies'>
      <div class='col'></div>
      <div class='col c-2 hint'>Draw the region first: Fly starts from the camera the map is aiming.</div>
    </div>
    <template v-if='flies'>
      <div class='row'>
        <div class='col'>Position<param-info k='flyPosition'></param-info></div>
        <div class='col c-2 fly-position'>
          <input type='number' step='0.0001' min='-90' max='90' :value='flyField(flyCamera.lat, 5)' @change='setFlyNumber("lat", $event, -90, 90)' aria-label='Camera latitude'>
          <input type='number' step='0.0001' min='-180' max='180' :value='flyField(flyCamera.lng, 5)' @change='setFlyNumber("lng", $event, -180, 180)' aria-label='Camera longitude'>
          <span class='unit'>lat, lng</span>
        </div>
      </div>
      <div class='row'>
        <div class='col'>Altitude (m)<param-info k='flyAltitude'></param-info></div>
        <div class='col c-2'>
          <input type='number' class='wide-number' step='10' :value='flyField(flyCamera.altitude, 0)' @change='setFlyNumber("altitude", $event, -500, maxAltitude)' aria-label='Camera altitude above sea level'>
          <span class='unit'>above sea level</span>
        </div>
      </div>
      <div class='row'>
        <div class='col'></div>
        <div class='col c-2'>
          <input type='range' min='0' max='1000' step='1' :value='flyAltitudeSlider' @input='setFlyAltitudeSlider($event.target.value)' aria-label='Camera altitude slider'>
        </div>
      </div>
      <div class='row' v-if='flyHeightAboveGround !== null || flyRaised'>
        <div class='col'></div>
        <div class='col c-2 hint'>
          <template v-if='flyHeightAboveGround !== null'>{{flyHeightAboveGround}} m above the ground here. </template>
          <strong v-if='flyRaised'>Raised to clear the ground.</strong>
        </div>
      </div>
      <div class='row'>
        <div class='col'>Heading (&deg;)<param-info k='flyHeading'></param-info></div>
        <div class='col c-2'>
          <input type='number' step='1' min='0' max='360' :value='flyField(flyCamera.heading, 1)' @change='setFlyHeading($event)' aria-label='Camera heading'>
        </div>
      </div>
      <div class='row'>
        <div class='col'>Look down (&deg;)<param-info k='flyLookDown'></param-info></div>
        <div class='col c-2'>
          <input type='range' min='0' max='89.5' step='0.5' :value='flyCamera.lookDown' @input='setFlyNumber("lookDown", $event, 0, 89.5)' aria-label='Camera look-down slider'>
          <input type='number' step='0.5' min='0' max='89.5' :value='flyField(flyCamera.lookDown, 1)' @change='setFlyNumber("lookDown", $event, 0, 89.5)' aria-label='Camera look-down'>
        </div>
      </div>
      <div class='row'>
        <div class='col'>Lens (mm)<param-info k='flyLens'></param-info></div>
        <div class='col c-2'>
          <select @change='setFlyNumber("focalMm", $event, 1, 1000)' aria-label='Lens presets'>
            <option v-for='mm in lensPresets' :key='mm' :value='mm' :selected='mm === lensPreset'>{{mm}} mm</option>
            <option v-if='lensPreset === ""' value='' selected>{{flyField(flyCamera.focalMm, 0)}} mm</option>
          </select>
          <input type='number' class='wide-number' step='1' min='1' max='1000' :value='flyField(flyCamera.focalMm, 0)' @change='setFlyNumber("focalMm", $event, 1, 1000)' aria-label='Camera lens in mm'>
        </div>
      </div>
      <div class='row'>
        <div class='col'></div>
        <div class='col c-2'><button type='button' @click='placeCameraFromMap()'>Place camera from map</button></div>
      </div>
      <div class='row' v-if='!flyAims'>
        <div class='col'></div>
        <div class='col c-2 hint'>Looking level, or with no ground in view, the camera aims at no point on the map.</div>
      </div>
    </template>
    <div class='row' v-if='!flies'>
      <div class='col'>Look down (&deg;)<param-info k='lookDown'></param-info></div>
      <div class='col c-2'>
        <input type='range' min='1' max='90' step='0.5' v-model.number='lookDown'>
        <input type='number' step='0.5' v-model.number='lookDown' min='1' max='90'>
      </div>
    </div>
    <div class='row' v-if='!isHorizon'>
      <div class='col'></div>
      <div class='col c-2 hint'>Straight down: the sheet is a map. Lower this, or tilt the map (right-drag, or two fingers), to look across the land as from an aircraft.</div>
    </div>
    <template v-if='isHorizon'>
      <div class='row' v-if='!flies'>
        <div class='col'>Camera altitude (m)<param-info k='cameraAltitude'></param-info></div>
        <div class='col c-2'>
          <label><input type='checkbox' :checked='cameraAuto' @change='setCameraAuto($event.target.checked)'> match the zoom</label>
        </div>
      </div>
      <div class='row' v-if='!flies && !cameraAuto'>
        <div class='col'></div>
        <div class='col c-2'>
          <input type='range' min='0' max='1000' step='1' v-model.number='altitudeSlider'>
          <input type='number' class='wide-number' step='100' v-model.number='cameraAltitude' min='50' max='200000'>
        </div>
      </div>
      <div class='row' v-if='!flies && cameraInfo && !cameraInfo.fly'>
        <div class='col'></div>
        <div class='col c-2 hint'>
          {{Math.round(cameraInfo.altitude)}} m up, aimed at the map centre, {{cameraInfo.distanceKm.toFixed(1)}} km away, through a {{cameraInfo.fov.toFixed(1)}}&deg; lens, framing {{cameraInfo.frameKm.toFixed(1)}} km there.
          <strong v-if='cameraInfo.fovClamped'>{{cameraInfo.fov >= 100 ? 'Too low for this framing: the sheet shows less than the map. Climb, or zoom the map in.' : 'So high the lens is as long as it goes: the sheet shows more than the map. Descend, or zoom out.'}}</strong>
        </div>
      </div>
      <div class='row'>
        <div class='col'>Exaggeration<param-info k='cameraExaggeration'></param-info></div>
        <div class='col c-2'>
          <input type='range' min='1' max='10' step='0.1' v-model='cameraExaggeration'>
          <input type='number' step='0.1' v-model='cameraExaggeration' min='1' max='10'>
        </div>
      </div>
      <div class='row'>
        <div class='col'>Max distance (km)<param-info k='cameraMaxDistanceKm'></param-info></div>
        <div class='col c-2'>
          <input type='range' min='0' max='1000' step='1' v-model.number='maxDistanceSlider'>
          <input type='number' class='wide-number' step='10' v-model='cameraMaxDistanceKm' min='5' max='3000'>
        </div>
      </div>
      <div class='row'>
        <div class='col'>Earth curvature (%)<param-info k='cameraCurvature'></param-info></div>
        <div class='col c-2'>
          <input type='range' min='0' max='100' step='5' v-model.number='cameraCurvature'>
          <input type='number' step='5' v-model.number='cameraCurvature' min='0' max='100'>
        </div>
      </div>
      <div class='row'>
        <div class='col'>Distant detail<param-info k='distantDetail'></param-info></div>
        <div class='col c-2'>
          <input type='range' min='0' max='1' step='0.05' v-model='distantDetail'>
          <input type='number' step='0.05' v-model='distantDetail' min='0' max='1'>
        </div>
      </div>
      <div class='row'>
        <div class='col'>Depth bands<param-info k='depthBands'></param-info></div>
        <div class='col c-2'>
          <select v-model.number='depthBands'>
            <option :value='1'>1 (one layer)</option>
            <option :value='2'>2 (near, far)</option>
            <option :value='3'>3 (near, mid, far)</option>
          </select>
        </div>
      </div>
      <div class='row'>
        <div class='col'>Skyline<param-info k='showSkyline'></param-info></div>
        <div class='col c-2'>
          <input type='checkbox' v-model='showSkyline'>
          <template v-if='showSkyline'>
            <input type='color' v-model='skylinePen.color'>
            <input type='number' step='0.05' min='0.1' max='2' v-model.number='skylinePen.width'>
            <span class='unit'>mm</span>
          </template>
        </div>
      </div>
    </template>

    <h3>Terrain</h3>
    <template v-if="canDrape && !isHorizon">
      <div class='row'>
        <div class='col'>Drape<param-info k='drape'></param-info></div>
        <div class='col c-2'>
          <label><input type='checkbox' v-model='drape'> onto the relief</label>
        </div>
      </div>
      </template>

    <div class='row'>
      <div class='col'>Terrain smoothing (mm)<param-info k='terrainSmoothing'></param-info></div>
      <div class='col c-2'>
        <input type='range' min='0' max='3' step='0.1' v-model='terrainSmoothing'>
        <input type='number' step='0.1' v-model='terrainSmoothing' min='0' max='3'>
      </div>
    </div>

    <div class='row' v-if='showsReliefHeight'>
      <div class='col'>Relief height (mm)<param-info k='heightScale'></param-info></div>
      <div class='col c-2'>
        <input type='range' min='2' max='120' step='1' v-model='heightScale'>
        <input type='number' step='1' v-model='heightScale' min='2' max='120'>
      </div>
    </div>
    <div class='row' v-if='showsReliefHeight && isHorizon'>
      <div class='col'></div>
      <div class='col c-2 hint'>At {{sheetLookDown}}&deg; the camera keeps {{Math.round(reliefShare * 100)}}% of it; the rest of the relief is perspective.</div>
    </div>
    <div class='row'>
      <div class='col'>Ocean level<param-info k='oceanLevel'></param-info></div>
      <div class='col c-2'>
        <input type='range' min='-20' max='500' step='1' v-model='oceanLevel'>
        <input type='number' step='1' v-model='oceanLevel' min='-20' max='500'>
      </div>
    </div>
    <div class='row' v-if='hasRelief && !isHorizon'>
      <div class='col'>Hide what is behind<param-info k='occlude'></param-info></div>
      <div class='col c-2'><input type='checkbox' v-model='occlude'></div>
    </div>

    <div class='row' v-if='isLit'>
      <div class='col'>Light<param-info k='sunFollowsView'></param-info></div>
      <div class='col c-2'><label><input type='checkbox' v-model='sunFollowsView'> follows the view</label></div>
    </div>
    <div class='row' v-if='isLit && sunFollowsView'><div class='col'></div><div class='col c-2 hint'>From {{lightDescription}}.</div></div>
    <div class='row' v-if='isLit && !sunFollowsView'>
      <div class='col'>Sun bearing<param-info k='sunAzimuth'></param-info></div>
      <div class='col c-2'>
        <input type='range' min='0' max='359' step='1' v-model='sunAzimuth'>
        <input type='number' step='1' v-model='sunAzimuth' min='0' max='359'>
      </div>
    </div>
  </div>
</template>

<script>
import ParamInfo from '../ParamInfo.vue';
import panelMixin from './panelMixin';
import { liftWeight } from '../../dem/horizonRegion';
import { viewLightAzimuth } from '../../lighting';
import { MAX_ALTITUDE } from '../../frame/flyCamera';
import { readsLight } from '../../frame/frameKey';

// Altitude is set on a log slider, 100 m to 100 km: the difference between
// 200 and 400 m matters as much as between 20 and 40 km.
const ALT_MIN = 100;
const ALT_DECADES = 3;

// The fly camera's altitude slider, log scale from sea level to MAX_ALTITUDE:
// the slider reads log(altitude + FLY_ALT_OFFSET), so its left end is exactly 0.
const FLY_ALT_OFFSET = 10;
const FLY_ALT_SPAN = Math.log10((MAX_ALTITUDE + FLY_ALT_OFFSET) / FLY_ALT_OFFSET);

/** The lens presets, in mm: 24 and 35 wide, 50 normal, 85 to 200 long. */
const LENS_PRESETS = [24, 35, 50, 85, 135, 200];

/** The land itself: the view and camera, smoothing, relief height, ocean, light. */
export default {
  name: 'TerrainStage',
  mixins: [panelMixin],
  components: { ParamInfo },

  computed: {
    lensPresets() {
      return LENS_PRESETS;
    },
    /** The preset the lens is at, or '' when it is in between. */
    lensPreset() {
      const mm = this.flyCamera ? Number(this.flyCamera.focalMm) : NaN;
      return LENS_PRESETS.find((p) => Math.abs(p - mm) < 0.5) || '';
    },
    maxAltitude() {
      return MAX_ALTITUDE;
    },
    /** Where the fly camera's altitude sits on its slider, 0 to 1000. */
    flyAltitudeSlider() {
      const a = Math.min(MAX_ALTITUDE, Math.max(0, Number(this.flyCamera && this.flyCamera.altitude) || 0));
      return Math.round((Math.log10((a + FLY_ALT_OFFSET) / FLY_ALT_OFFSET) / FLY_ALT_SPAN) * 1000);
    },
    /** The eye above the ground under the camera, once that ground is known, else null. */
    flyHeightAboveGround() {
      const info = this.cameraInfo;
      if (!this.flyCamera || !info || !info.fly || !Number.isFinite(info.ground)) return null;
      return Math.round(Number(this.flyCamera.altitude) - info.ground);
    },
    /** Whether the camera's axis meets the ground at some point the map can show. */
    flyAims() {
      return !!this.cameraInfo && this.cameraInfo.frameKm > 0;
    },
    /** Max distance on a log scale: 5 km to 3000 km is too wide a range for a straight slider. */
    maxDistanceSlider: {
      get() {
        const km = Math.max(5, Number(this.cameraMaxDistanceKm) || 5);
        return Math.round((Math.log10(km / 5) / Math.log10(600)) * 1000);
      },
      set(t) {
        const km = 5 * Math.pow(600, Number(t) / 1000);
        this.cameraMaxDistanceKm = km < 50 ? Math.round(km) : km < 500 ? Math.round(km / 10) * 10 : Math.round(km / 50) * 50;
      },
    },
    altitudeSlider: {
      get() {
        const a = Math.max(ALT_MIN, Number(this.cameraAltitude) || ALT_MIN);
        return Math.round((Math.log10(a / ALT_MIN) / ALT_DECADES) * 1000);
      },
      set(t) {
        const a = ALT_MIN * Math.pow(10, (ALT_DECADES * Number(t)) / 1000);
        // Round to a sensible number of figures for the box beside it.
        const step = a < 1000 ? 10 : a < 10000 ? 50 : 500;
        this.cameraAltitude = Math.round(a / step) * step;
      },
    },
    /** How much of the relief height a tilted camera still draws as lift. */
    reliefShare() {
      return liftWeight(this.sheetLookDown);
    },
    /**
     * Relief height does something from above, and in a camera view only while
     * the lift has not faded out; below 30 degrees the perspective alone shows
     * the relief, so the setting would be a dead control.
     */
    showsReliefHeight() {
      return this.hasRelief && (!this.isHorizon || this.reliefShare > 0);
    },
    canDrape() {
      // Draping only moves planar linework; with ridge lines alone it is a
      // switch that does nothing, so it is not offered.
      return this.algorithms.some(
        (a) => a.planar && this.techniques.includes(a.id)
      );
    },
    /**
     * Whether a relief is being built at all.
     *
     * Draping builds one even when the ridge lines are not drawn — the drapes
     * still ride it and are still cut by it. So the settings that shape the
     * relief have to be reachable then too; hiding them behind the ridge lines
     * left the drape hint promising something the panel gave no way to control.
     *
     * Line count and smoothing stay with the ridge lines, because neither
     * reaches a drape: the drape horizon is marked from every field row rather
     * than the drawn ones, and from raw elevations rather than smoothed strokes.
     */
    hasRelief() {
      return this.drawsRows || this.drape;
    },
    isLit() {
      // Any technique lit by the sun: the registry says so with an azimuth default.
      return this.techniques.some(readsLight);
    },
    /** Where the light following the view comes from, in words. */
    lightDescription() {
      const a = viewLightAzimuth(this.sheetLookDown);
      const where = this.isHorizon
        ? (a < 240 ? 'behind your left shoulder' : a < 300 ? 'your left' : 'ahead and to the left')
        : 'the top left of the sheet';
      return `${where} (${Math.round(a)}° from the top of the sheet)`;
    },
  },

  methods: {
    /** Switching to Fly places the camera where the map's aimed one stands; back to aimed lets the map aim again. */
    async setCameraMode(mode) {
      if (mode === 'fly') {
        if (!this.flies) await this.placeCameraFromMap();
      } else {
        this.cameraMode = 'map';
      }
    },
    /** A number for a field, to `digits` places, without trailing noise. */
    flyField(value, digits) {
      const n = Number(value);
      return Number.isFinite(n) ? Number(n.toFixed(digits)) : '';
    },
    /** One fly camera field from an input, clamped to what it may be; a bad entry leaves the camera as it was. */
    setFlyNumber(key, event, min, max) {
      const n = Number(event.target.value);
      if (event.target.value === '' || !Number.isFinite(n)) {
        event.target.value = this.flyField(this.flyCamera[key], 5);
        return;
      }
      this.setFlyCamera({ [key]: Math.min(max, Math.max(min, n)) });
    },
    /** The altitude slider: sea level at 0, the whole Earth in view at 1000; under the ground is raised as typing is. */
    setFlyAltitudeSlider(t) {
      const a = FLY_ALT_OFFSET * Math.pow(10, (FLY_ALT_SPAN * Number(t)) / 1000) - FLY_ALT_OFFSET;
      // Round to a sensible number of figures for the box above it.
      const step = a < 1000 ? 10 : a < 10000 ? 50 : a < 100000 ? 500 : Math.pow(10, Math.floor(Math.log10(a)) - 2);
      this.setFlyCamera({ altitude: Math.min(MAX_ALTITUDE, Math.round(a / step) * step) });
    },
    setFlyHeading(event) {
      const n = Number(event.target.value);
      if (event.target.value === '' || !Number.isFinite(n)) return;
      this.setFlyCamera({ heading: ((n % 360) + 360) % 360 });
    },
    /** Leaving "match the zoom" starts from where it had the camera. */
    setCameraAuto(on) {
      if (!on && this.cameraInfo) {
        this.cameraAltitude = Math.max(50, Math.round(this.cameraInfo.altitude / 10) * 10);
      }
      this.cameraAuto = on;
    },
  },
};
</script>
