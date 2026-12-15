<template>
  <div class='frame-view' :class='{docked: settingsDocked, overlay}' ref='pane'
       @pointerdown='onPointerDown' @pointermove='onPointerMove' @pointerup='onPointerEnd' @pointercancel='onPointerEnd'
       @contextmenu.prevent>
    <canvas class='frame-canvas' ref='canvas' :style='canvasStyle'></canvas>
    <div class='frame-outline' :style='canvasStyle'></div>
    <div class='frame-draft' v-if='!overlay'
         title='A draft of the sheet: the terrain, the planar layers draped on it, and ridge lines as evenly spaced stripes. Pens show as colour and strength, not line width. The True preview is the real drawing.'>Draft</div>
    <div class='frame-status' v-if='status'>{{status}}</div>
  </div>
</template>

<script>
import appState from '../appState';
import { requestFrame, isCancellation } from '../renderService';
import { frameArea, frameWidthOf } from '../frame/frameArea';
import { needsFrameJob } from '../frame/frameKey';
import { applyGesture } from '../frame/frameGestures';
import { frameCamera } from '../frame/frameCamera';
import { frameSetup, frameRequestParts, nearMetresPerSample, fitSheetRect } from '../frame/frameState';
import { sheetFootprint } from '../dem/horizonRegion';
import { getDemSource } from '../dem/sources';
import { createPage } from '../core/page';
import { pageSettings } from '../renderRequest';
import { stylePens } from '../restyle';

/** Pixel ratio cap: the draft does not need a retina canvas. */
const DPR_MAX = 2;

/** Settings that only move the camera or restyle; they redraw, and rerequest only if the area or layers changed. */
const WATCHED = [
  'cameraExaggeration', 'cameraCurvature', 'lookDown', 'cameraAuto', 'cameraAltitude', 'cameraMaxDistanceKm',
  'paper', 'orientation', 'margin', 'paperColor', 'includeBackground', 'heightScale', 'drape',
  'sunFollowsView', 'sunAzimuth', 'demSource', 'oceanLevel', 'terrainSmoothing',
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
    return { status: 'Loading Frame view', rect: { x: 0, y: 0, width: 0, height: 0 }, settingsDocked: appState.settingsDocked };
  },

  computed: {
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
      this.frame.lookDown = Number(appState.lookDown);
      const parts = frameRequestParts(appState, this.frame);
      const { drawable } = createPage(pageSettings(appState));
      const footprint = sheetFootprint({ ...parts.camera, aspect: drawable.width / drawable.height });

      if (needsFrameJob(this.geometryKey, parts.geometryKey, this.area, footprint)) this.request(parts, footprint, drawable);
      if (this.result) this.draw(parts);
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
          const now = frameRequestParts(appState, this.frame);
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
      const setup = frameSetup(appState, this.frame, this.result);
      const fc = frameCamera({
        camera: setup.camera,
        ground: setup.ground,
        drawable: setup.drawable,
        pxPerMm: setup.pxPerMm,
        curvature: setup.curvature,
        exaggeration: setup.exaggeration,
        lift: setup.lift,
        liftBase: setup.liftBase,
      });
      return { fc, setup };
    },

    /** Camera and pens to the scene, then one frame. */
    draw(parts) {
      if (!this.scene || !this.result) return;
      const { fc, setup } = this.cameraFor();
      this.scene.setCamera(fc, {
        heading: this.frame.heading,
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

    wheel(event) {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 400 : 1;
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
