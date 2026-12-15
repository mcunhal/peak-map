<template>
  <div class='frame-view' :class='{docked: settingsDocked, overlay}' ref='pane'
       @pointerdown='onPointerDown' @pointermove='onPointerMove' @pointerup='onPointerEnd' @pointercancel='onPointerEnd'
       @contextmenu.prevent>
    <canvas class='frame-canvas' ref='canvas' :style='canvasStyle'></canvas>
    <div class='frame-outline' :style='canvasStyle'></div>
    <div class='frame-draft' v-if='!overlay'
         title='A draft of the sheet: the terrain, the planar layers draped on it, and ridge lines as evenly spaced stripes. Pens show as colour and strength, not line width. The True preview is the real drawing.'>Draft</div>
    <div class='frame-status' v-if='status'>{{status}}</div>
    <div class='fly-panel' v-if='flying && !overlay' @pointerdown.stop @wheel.stop>
      <div class='fly-readout'>
        <span>{{altitudeText}}</span>
        <span>{{heightText}}</span>
        <span>heading {{Math.round(fly.heading)}}&deg;</span>
        <span>look-down {{Math.round(fly.lookDown)}}&deg;</span>
        <span>{{Math.round(fly.focalMm)}} mm</span>
        <span class='fly-lifted' v-if='lifted || renderLifted' title='The camera stays 10 m above the ground: it was raised.'>lifted</span>
      </div>
      <div class='fly-row'>
        <button type='button' v-for='mm in lensPresets' :key='mm' :class='{active: Math.round(fly.focalMm) === mm}'
                @click='flyGesture({type: "lens", focalMm: mm})'>{{mm}}</button>
      </div>
      <label class='fly-row' title='The lens, 12 to 400 mm'>
        <span>Lens</span>
        <input type='range' :min='lensRange[0]' :max='lensRange[1]' step='0.01' :value='Math.log(fly.focalMm)'
               @input='flyGesture({type: "lens", focalMm: Math.exp(Number($event.target.value))})'>
      </label>
      <label class='fly-row' title='Height of the camera above the ground, 10 m to 20 km'>
        <span>Height</span>
        <input type='range' :min='heightRange[0]' :max='heightRange[1]' step='0.01' :value='Math.log(Math.max(10, heightAbove))'
               @input='flyGesture({type: "height", metres: Math.exp(Number($event.target.value))})'>
      </label>
    </div>
  </div>
</template>

<script>
import appState from '../appState';
import { requestFrame, requestGround, isCancellation } from '../renderService';
import { frameArea, frameWidthOf } from '../frame/frameArea';
import { needsFrameJob } from '../frame/frameKey';
import { applyGesture } from '../frame/frameGestures';
import { frameCamera } from '../frame/frameCamera';
import { applyFlyGesture } from '../frame/flyGestures';
import { CLEARANCE, MAX_ALTITUDE, focalToFov } from '../frame/flyCamera';
import { frameSetup, frameRequestParts, nearMetresPerSample, fitSheetRect, groundAtFrame, isFlying } from '../frame/frameState';
import { sheetFootprint } from '../dem/horizonRegion';
import { getDemSource } from '../dem/sources';
import { createPage } from '../core/page';
import { pageSettings } from '../renderRequest';
import { stylePens } from '../restyle';

/** Pixel ratio cap: the draft does not need a retina canvas. */
const DPR_MAX = 2;

/** The lenses the buttons offer, mm; the slider is 12 to 400 mm on a log scale. */
const LENS_PRESETS = [24, 35, 50, 85, 135, 200];
const LENS_RANGE = [Math.log(12), Math.log(400)];
/** The height slider: 10 m above the ground to the whole Earth in view, log scale. */
const HEIGHT_RANGE = [Math.log(CLEARANCE), Math.log(MAX_ALTITUDE)];
/** Metres of the camera's height above the ground, at or under which a settled move asks the worker for the ground. */
const NEAR_GROUND = 300;
/** Quiet time, ms, after the last fly gesture, before the worker is asked for the ground at the foot. */
const SETTLE_MS = 300;

/** Settings that only move the camera or restyle; they redraw, and rerequest only if the area or layers changed. */
const WATCHED = [
  'cameraExaggeration', 'cameraCurvature', 'lookDown', 'cameraAuto', 'cameraAltitude', 'cameraMaxDistanceKm',
  'paper', 'orientation', 'margin', 'paperColor', 'includeBackground', 'heightScale', 'drape',
  'sunFollowsView', 'sunAzimuth', 'demSource', 'oceanLevel', 'terrainSmoothing', 'cameraMode', 'flyCamera',
];

/**
 * Frame mode: the 3D draft of the sheet, drawn by `frame/scene.js` (three, a lazy
 * chunk) through exactly the camera the worker will draw with.
 *
 * Deliberately not a panel stage: it holds its own frame state and reads
 * `appState` through watchers. It declares no `data()` that shadows appState
 * keys (the `panelMixin` trap does not apply, it uses no mixin), only
 * the few UI values below. Everything else lives on the instance, not reactive.
 */
export default {
  name: 'FrameView',

  // `overlay`: the same draft laid over the True preview at half strength. It
  // follows the map's camera (never writes it), takes no gestures and starts no
  // true render.
  props: { overlay: { type: Boolean, default: false } },

  data() {
    return {
      status: 'Loading Frame view',
      rect: { x: 0, y: 0, width: 0, height: 0 },
      settingsDocked: appState.settingsDocked,
      // Fly mode: what the last draw knew (eye above sea level, the ground at the foot) and whether the last gesture raised the camera.
      eyeAsl: null,
      groundFoot: null,
      lifted: false,
      renderLifted: false,
      lensPresets: LENS_PRESETS,
      lensRange: LENS_RANGE,
      heightRange: HEIGHT_RANGE,
    };
  },

  computed: {
    /** The fly camera is the camera (Frame holds no framing of its own then). */
    flying() {
      return isFlying(appState);
    },
    fly() {
      return appState.flyCamera || { altitude: 0, heading: 0, lookDown: 0, focalMm: 35 };
    },
    eye() {
      return Number.isFinite(this.eyeAsl) ? this.eyeAsl : Number(this.fly.altitude);
    },
    heightAbove() {
      return Number.isFinite(this.groundFoot) ? this.eye - this.groundFoot : this.eye;
    },
    altitudeText() {
      return `${Math.round(this.eye).toLocaleString('en')} m above sea level`;
    },
    heightText() {
      return Number.isFinite(this.groundFoot) ? `${Math.round(this.heightAbove).toLocaleString('en')} m above ground` : 'ground unknown';
    },
    canvasStyle() {
      const r = this.rect;
      return { left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` };
    },
  },

  created() {
    // Not reactive on purpose: set once, replaced as a whole.
    this.frame = null;
    this.scene = null;
    this.result = null;
    this.area = null;
    this.geometryKey = '';
    this.pendingSignature = '';
    this.seq = 0;
    this.raf = 0;
    this.destroyed = false;
    this.dirty = false;
    this.pointers = new Map();
    this.lastPinch = 0;
    // Fly mode: the worker's ground at the camera's foot (what the true render
    // clamps with), the foot it was asked for, and the settle timer that asks.
    this.workerGround = null;
    this.askedKey = '';
    this.settleTimer = 0;
    this.sourceId = 'terrarium';
  },

  mounted() {
    this.frame = appState.frameFromMap ? appState.frameFromMap() : null;
    if (!this.frame) {
      this.status = 'The map is not ready';
      return;
    }
    if (!this.overlay) {
      appState.frame = this.frame;
      this.onWheel = (event) => this.wheel(event);
      // Not passive: the page must not scroll or zoom under the gesture.
      this.$refs.pane.addEventListener('wheel', this.onWheel, { passive: false });
    } else {
      // The map is the camera: follow it whenever it stops moving.
      this.stopMap = appState.onMapMoveEnd(() => this.followMap());
    }
    this.measure();
    this.onResize = () => this.measure();
    window.addEventListener('resize', this.onResize);
    this.stops = WATCHED.map((key) => this.$watch(() => appState[key], () => this.changed()));
    this.stops.push(this.$watch(() => appState.layers, () => this.changed(), { deep: true }));
    this.stops.push(this.$watch(() => appState.settingsDocked, () => { this.settingsDocked = appState.settingsDocked; this.$nextTick(() => this.measure()); }));

    import('../frame/scene')
      .then(({ createFrameScene }) => {
        if (this.destroyed) return;
        this.scene = createFrameScene(this.$refs.canvas);
        this.resizeScene();
        this.changed();
      })
      .catch((error) => {
        this.status = `Frame view failed to load: ${error.message || error}`;
      });
  },

  beforeDestroy() {
    this.destroyed = true;
    window.removeEventListener('resize', this.onResize);
    if (this.$refs.pane && this.onWheel) this.$refs.pane.removeEventListener('wheel', this.onWheel);
    if (this.stopMap) this.stopMap();
    clearTimeout(this.settleTimer);
    if (!this.overlay && appState.frame === this.frame) appState.frame = null;
    (this.stops || []).forEach((stop) => stop());
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.scene) this.scene.dispose();
    this.scene = null;
  },

  methods: {
    /** Overlay: the map moved, so the frame is the map's now. */
    followMap() {
      const frame = appState.frameFromMap && appState.frameFromMap();
      if (!frame || !this.frame) return;
      this.frame = frame;
      this.changed();
    },

    /** Fit the sheet's drawable rectangle into the pane, as the map view's preview does. */
    measure() {
      const pane = this.$refs.pane;
      if (!pane) return;
      const { width, height } = pane.getBoundingClientRect();
      const { drawable } = createPage(pageSettings(appState));
      this.rect = fitSheetRect(drawable.width / drawable.height, width, height);
      this.$nextTick(() => {
        this.resizeScene();
        this.changed();
      });
    },

    resizeScene() {
      if (!this.scene) return;
      this.scene.resize(this.rect.width, this.rect.height, Math.min(window.devicePixelRatio || 1, DPR_MAX));
    },

    /** Something that moves the camera, restyles, or may change the layers happened: handled once, next frame. */
    changed() {
      this.dirty = true;
      this.schedule();
    },

    /** The work of `changed`, once per animation frame however many changes came. */
    update() {
      if (this.destroyed || !this.scene || !this.frame) return;
      const flying = isFlying(appState);
      if (!flying) this.frame.lookDown = Number(appState.lookDown);
      // A fly camera's footprint needs the ground at its foot (it sets the eye's height).
      const groundFoot = flying ? this.footGround() : null;
      const parts = frameRequestParts(appState, this.frame, { groundFoot });
      this.sourceId = parts.sourceId;
      if (flying && !this.groundSettled()) {
        // Nothing here knows the ground yet: ask the worker, draw what is held meanwhile.
        this.askGround();
        if (this.result) this.draw(parts);
        return;
      }
      const { drawable } = createPage(pageSettings(appState));
      const footprint = sheetFootprint({ ...parts.camera, aspect: drawable.width / drawable.height });
      // The area must hold the camera's foot too (the near field is where the clamp reads the ground).
      const held = flying ? { ring: [...footprint.ring, { lng: parts.camera.lng, lat: parts.camera.lat }] } : footprint;

      if (needsFrameJob(this.geometryKey, parts.geometryKey, this.area, held)) this.request(parts, footprint, drawable);
      if (this.result) this.draw(parts);
    },

    // --- the ground under a fly camera ---------------------------------------

    /**
     * The ground at a place, metres: the worker's own reading where we have it
     * for exactly that place (what the true render will clamp with), else the
     * frame result's (near field, then far ring). Null when neither knows.
     */
    groundAtPoint(lng, lat) {
      const w = this.workerGround;
      if (w && w.lng === lng && w.lat === lat && Number.isFinite(w.value)) return w.value;
      return groundAtFrame(this.result, lng, lat);
    },

    footGround() {
      const fc = appState.flyCamera;
      return fc ? this.groundAtPoint(fc.lng, fc.lat) : null;
    },

    /** The foot's ground is known, or the worker has said there is none there (the sea, no data). */
    groundSettled() {
      const fc = appState.flyCamera;
      if (!fc) return true;
      const w = this.workerGround;
      return Number.isFinite(this.footGround()) || !!(w && w.lng === fc.lng && w.lat === fc.lat);
    },

    /**
     * Ask the worker for the ground at the foot, once per foot. Its answer is the
     * one the true render clamps with, and the frame fields can differ from it by
     * metres, so it replaces the frame's for the foot and raises a camera that
     * the frame's ground left under it.
     */
    askGround() {
      const fc = appState.flyCamera;
      if (!fc || this.destroyed) return;
      const key = `${fc.lng},${fc.lat}`;
      if (this.askedKey === key) return;
      this.askedKey = key;
      requestGround([{ lng: fc.lng, lat: fc.lat }], this.sourceId)
        .then(([value]) => {
          if (this.destroyed) return;
          const ground = Number.isFinite(value) ? value : null;
          this.workerGround = { lng: fc.lng, lat: fc.lat, value: ground };
          const now = appState.flyCamera;
          if (ground !== null && now && now.lng === fc.lng && now.lat === fc.lat && now.altitude < ground + CLEARANCE) {
            appState.flyCamera = { ...now, altitude: ground + CLEARANCE };
            this.lifted = true;
          }
          this.changed();
        })
        .catch(() => {
          if (this.askedKey === key) this.askedKey = '';
        });
    },

    /** After a quiet moment: a camera close to the ground has the worker's ground put beside the frame's. */
    settled() {
      const fc = appState.flyCamera;
      if (!fc || this.destroyed) return;
      const ground = this.footGround();
      if (!Number.isFinite(ground) || fc.altitude - ground <= NEAR_GROUND) this.askGround();
    },

    request(parts, footprint, drawable) {
      const source = getDemSource(parts.sourceId);
      const area = frameArea({
        camera: parts.camera,
        footprint,
        maxDistance: parts.camera.maxDistance,
        sourceMaxZoom: source ? source.maxZoom : 15,
      });
      // The same area and layers already asked for: wait for that answer.
      const signature = `${area.key}|${parts.geometryKey}`;
      if (signature === this.pendingSignature) return;
      this.pendingSignature = signature;
      const seq = ++this.seq;
      if (!this.result) this.status = 'Loading terrain';
      if (import.meta.env.DEV) window.__frameJobs = (window.__frameJobs || 0) + 1;
      requestFrame(
        {
          sourceId: parts.sourceId,
          camera: parts.camera,
          area,
          layers: parts.layers,
          sheetOptions: parts.sheetOptions,
          mmPerSample: (nearMetresPerSample(area, parts.camera.targetLat ?? parts.camera.lat) * drawable.width) / frameWidthOf(parts.camera, footprint),
          drawableHeightMm: drawable.height,
        },
        (progress) => {
          if (seq === this.seq && !this.result) this.status = progress.message || 'Loading terrain';
        }
      )
        .then((result) => {
          if (this.destroyed || !result || seq !== this.seq) return;
          this.result = result;
          this.area = area;
          this.geometryKey = parts.geometryKey;
          this.pendingSignature = '';
          this.status = '';
          // Rebuild from the current state, which may have moved on while the job ran.
          const now = frameRequestParts(appState, this.frame, { groundFoot: isFlying(appState) ? this.footGround() : null });
          this.scene.setTerrain(result, this.cameraFor().fc);
          this.draw(now);
          this.schedule();
        })
        .catch((error) => {
          if (isCancellation(error) || this.destroyed) return;
          this.pendingSignature = '';
          this.status = `Frame failed: ${error.message || error}`;
        });
    },

    /** The camera for the frame state now, over the terrain held: `{ fc, setup }`. */
    cameraFor() {
      const setup = frameSetup(appState, this.frame, this.result, { groundFoot: this.flying ? this.footGround() : undefined });
      const fc = frameCamera({
        camera: setup.camera,
        ground: setup.ground,
        drawable: setup.drawable,
        pxPerMm: setup.pxPerMm,
        curvature: setup.curvature,
        exaggeration: setup.exaggeration,
        lift: setup.lift,
        liftBase: setup.liftBase,
        eye: setup.eye,
      });
      return { fc, setup };
    },

    /** Camera and pens to the scene, then one frame. */
    draw(parts) {
      if (!this.scene || !this.result) return;
      const { fc, setup } = this.cameraFor();
      if (isFlying(appState)) {
        this.eyeAsl = setup.eye;
        this.groundFoot = Number.isFinite(setup.groundFoot) ? setup.groundFoot : null;
        this.renderLifted = setup.lifted;
      }
      this.scene.setCamera(fc, {
        heading: isFlying(appState) ? Number(appState.flyCamera.heading) : this.frame.heading,
        light: { azimuth: parts.lightAzimuth },
        background: appState.includeBackground ? appState.paperColor : '#ffffff',
      });
      this.scene.setLayers(this.result.layers, stylePens(appState), { mmPerMetreAtTarget: setup.mmPerMetreAtTarget });
    },

    /** One frame per change, never an idle loop. */
    schedule() {
      if (this.raf) return;
      this.raf = requestAnimationFrame(() => {
        this.raf = 0;
        if (this.dirty) {
          this.dirty = false;
          this.update();
        }
        if (!this.scene) return;
        const t0 = performance.now();
        this.scene.render();
        if (import.meta.env.DEV) (window.__frameTimes = window.__frameTimes || []).push(performance.now() - t0);
      });
    },

    // --- hand framing -----------------------------------------------------

    /** Run a gesture through the reducer and write the result: appState for the camera, the frame's own for the rest. */
    gesture(g) {
      if (!this.frame || this.overlay) return;
      if (isFlying(appState)) return this.flyGesture(g);
      const before = { ...this.frame, lookDown: Number(appState.lookDown), altitude: Number(appState.cameraAltitude), cameraAuto: appState.cameraAuto };
      const after = applyGesture(before, g);
      if (after === before) return;
      this.frame.heading = after.heading;
      this.frame.frameWidth = after.frameWidth;
      this.frame.lookDown = after.lookDown;
      if (after.lookDown !== before.lookDown) appState.lookDown = after.lookDown;
      if (!appState.cameraAuto && after.altitude !== before.altitude) appState.cameraAltitude = after.altitude;
      // The panel's camera readout follows live; the map is not touched.
      appState.cameraInfo = appState.cameraPreview ? appState.cameraPreview() : null;
      this.changed();
    },

    /**
     * A fly gesture: through `applyFlyGesture`, which never leaves the camera
     * under the ground it can read, and written to `appState.flyCamera` as a new
     * object. One frame per change; no true render (Frame holds that off).
     */
    flyGesture(g) {
      const camera = appState.flyCamera;
      if (!camera || this.overlay) return;
      const out = applyFlyGesture(camera, g, { groundAt: (lng, lat) => this.groundAtPoint(lng, lat) });
      this.lifted = out.lifted;
      if (out.camera !== camera) appState.flyCamera = out.camera;
      clearTimeout(this.settleTimer);
      this.settleTimer = setTimeout(() => this.settled(), SETTLE_MS);
      this.changed();
    },

    /**
     * Ground metres under one pixel of the sheet at its centre: the length of the
     * centre ray to level ground (height / sin of the look-down, at least 3 degrees),
     * across the sheet. What a grabbed ground moves by, so the point under the finger
     * stays under it.
     */
    metresPerPx() {
      const fov = focalToFov(this.fly.focalMm) * (Math.PI / 180);
      const down = Math.max(3, Number(this.fly.lookDown)) * (Math.PI / 180);
      const reach = Math.max(CLEARANCE, this.heightAbove) / Math.sin(down);
      return (reach * 2 * Math.tan(fov / 2)) / Math.max(1, this.rect.width);
    },

    wheel(event) {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 400 : 1;
      if (isFlying(appState)) {
        // Shift often turns the wheel sideways (deltaX); either is the amount.
        const deltaY = (event.deltaY || event.deltaX) * unit;
        this.gesture({ type: event.shiftKey ? 'climb' : 'fly', deltaY });
        return;
      }
      this.gesture({ type: 'wheel', deltaY: event.deltaY * unit });
    },

    onPointerDown(event) {
      if (event.pointerType === 'mouse' && event.button !== 0 && event.button !== 2) return;
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      this.lastPinch = this.pinchDistance();
      try { this.$refs.pane.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
      event.preventDefault();
    },

    pinchDistance() {
      if (this.pointers.size !== 2) return 0;
      const [a, b] = [...this.pointers.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    },

    onPointerMove(event) {
      const last = this.pointers.get(event.pointerId);
      if (!last) return;
      const dx = event.clientX - last.x;
      const dy = event.clientY - last.y;
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (isFlying(appState)) {
        if (this.pointers.size === 1) {
          // Right button: grab the ground and move over it. Otherwise: look.
          const right = event.pointerType === 'mouse' && (event.buttons & 2) !== 0;
          this.gesture(right ? { type: 'move', dx, dy, metresPerPx: this.metresPerPx() } : { type: 'look', dx, dy });
        } else if (this.pointers.size === 2) {
          // Each finger reports its own move: half of it is the pair's. The pair moves; spreading flies.
          this.gesture({ type: 'move', dx: dx / 2, dy: dy / 2, metresPerPx: this.metresPerPx() });
          const now = this.pinchDistance();
          if (this.lastPinch > 0 && now > 0) this.gesture({ type: 'fly', deltaY: -(now / this.lastPinch - 1) * 400 });
          this.lastPinch = now;
        }
        return;
      }
      if (this.pointers.size === 1) {
        const modifier = event.pointerType === 'mouse' && (event.shiftKey || event.altKey);
        this.gesture(modifier ? { type: 'altitude', dy } : { type: 'drag', dx, dy });
      } else if (this.pointers.size === 2) {
        // Each finger reports its own move: half of it is the pair's.
        this.gesture({ type: 'tilt', dy: dy / 2 });
        const now = this.pinchDistance();
        if (this.lastPinch > 0 && now > 0) this.gesture({ type: 'pinch', scale: now / this.lastPinch });
        this.lastPinch = now;
      }
    },

    onPointerEnd(event) {
      this.pointers.delete(event.pointerId);
      this.lastPinch = this.pinchDistance();
    },
  },
};
</script>

<style scoped lang='stylus'>
@import('../variables.styl');

.frame-view {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 3;
  background: #9a9a9a;
  overflow: hidden;
  touch-action: none;
  cursor: grab;
}
.frame-view.docked {
  left: app-width;
}
.frame-view.overlay {
  /* Over the true preview: see-through, and deaf to the pointer. */
  background: transparent;
  pointer-events: none;
  opacity: 0.5;
  z-index: 4;
}
.frame-view.overlay .frame-canvas {
  background: transparent;
}
.frame-view.overlay .frame-outline {
  border-color: rgba(224, 36, 94, 0.8);
}
.frame-canvas {
  position: absolute;
  display: block;
  background: white;
  touch-action: none;
}
.frame-outline {
  position: absolute;
  box-sizing: border-box;
  border: 1px solid rgba(0, 0, 0, 0.55);
  pointer-events: none;
}
.frame-draft {
  position: absolute;
  bottom: 8px;
  right: 8px;
  padding: 1px 8px;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  border-radius: 3px;
}
.fly-panel {
  position: absolute;
  left: 8px;
  bottom: 8px;
  max-width: calc(100% - 90px);
  width: 320px;
  box-sizing: border-box;
  padding: 6px 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 11px;
  color: #fff;
  background: rgba(0, 0, 0, 0.6);
  border-radius: 4px;
  cursor: default;
  touch-action: none;
}
.fly-readout {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 10px;
  font-variant-numeric: tabular-nums;
}
.fly-lifted {
  padding: 0 5px;
  background: #e0245e;
  border-radius: 3px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}
.fly-row {
  display: flex;
  align-items: center;
  gap: 4px;
}
.fly-row span {
  width: 42px;
  flex: none;
}
.fly-row input[type=range] {
  flex: 1;
  min-width: 0;
  margin: 0;
}
.fly-row button {
  flex: 1;
  padding: 2px 0;
  font-size: 11px;
  color: #fff;
  background: rgba(255, 255, 255, 0.15);
  border: 1px solid rgba(255, 255, 255, 0.35);
  border-radius: 3px;
  cursor: pointer;
}
.fly-row button.active {
  background: rgba(255, 255, 255, 0.4);
}
.frame-status {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  padding: 6px 12px;
  background: rgba(255, 255, 255, 0.9);
  border-radius: 4px;
  font-size: 13px;
}
</style>
