<template>
  <div class='frame-view' :class='{docked: settingsDocked}' ref='pane'>
    <canvas class='frame-canvas' ref='canvas' :style='canvasStyle'></canvas>
    <div class='frame-outline' :style='canvasStyle'></div>
    <div class='frame-draft'
         title='A draft of the sheet: the terrain, the planar layers draped on it, and ridge lines as evenly spaced stripes. Pens show as colour and strength, not line width. The True preview is the real drawing.'>Draft</div>
    <div class='frame-status' v-if='status'>{{status}}</div>
  </div>
</template>

<script>
import appState from '../appState';
import { requestFrame, isCancellation } from '../renderService';
import { frameArea, contains } from '../frame/frameArea';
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
  },

  mounted() {
    this.frame = appState.frameFromMap ? appState.frameFromMap() : null;
    if (!this.frame) {
      this.status = 'The map is not ready';
      return;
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
    (this.stops || []).forEach((stop) => stop());
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.scene) this.scene.dispose();
    this.scene = null;
  },

  methods: {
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

    /** Something that moves the camera, restyles, or may change the layers happened. */
    changed() {
      if (this.destroyed || !this.scene || !this.frame) return;
      this.frame.lookDown = Number(appState.lookDown);
      const parts = frameRequestParts(appState, this.frame);
      const { drawable } = createPage(pageSettings(appState));
      const footprint = sheetFootprint({ ...parts.camera, aspect: drawable.width / drawable.height });

      const stale = !this.area || !contains(this.area, footprint) || parts.geometryKey !== this.geometryKey;
      if (stale) this.request(parts, footprint, drawable);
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
      requestFrame(
        {
          sourceId: parts.sourceId,
          camera: parts.camera,
          area,
          layers: parts.layers,
          sheetOptions: parts.sheetOptions,
          mmPerSample: (nearMetresPerSample(area, parts.camera.targetLat) * drawable.width) / parts.camera.frameWidth,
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
      this.schedule();
    },

    /** One frame per change, never an idle loop. */
    schedule() {
      if (this.raf) return;
      this.raf = requestAnimationFrame(() => {
        this.raf = 0;
        if (this.scene) this.scene.render();
      });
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
}
.frame-view.docked {
  left: app-width;
}
.frame-canvas {
  position: absolute;
  display: block;
  background: white;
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
