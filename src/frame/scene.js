/**
 * The Frame view's three.js scene. The ONLY module that imports `three`, and
 * only ever loaded through a dynamic `import()` (see FrameView.vue), so three
 * stays in its own chunk.
 *
 * three's own camera is not used: the view and projection matrices of
 * `frameCamera` (Float64, the worker's camera) are passed as the shaders'
 * `uView` / `uProjection`, and `renderer.render` gets a dummy camera. The
 * vertex shader applies `frameHeight` (exaggeration, curvature drop) and the
 * lift, so the meshes hold RAW elevations in local metres, x east, y north,
 * z up: no y-up swap is needed because three never transforms them.
 *
 * Shader sources start with `#version 300 es`, but three puts its own `#define`
 * lines in front of a RawShaderMaterial's source, which makes a leading
 * `#version` illegal ("must occur before anything else"). So the first line is
 * stripped here and `glslVersion: THREE.GLSL3` has three write `#version 300 es`
 * first, exactly once (WebGLProgram.js: `versionString` comes before the prefix).
 */
import * as THREE from 'three';
import {
  VERTEX_SHADER,
  TERRAIN_FRAGMENT_SHADER,
  LINE_FRAGMENT_SHADER,
  uniformsFor,
  lineUniformsFor,
  stripeUniforms,
} from './frameShader';
import { gridMesh, farRing, drapeLines, segmentsFor, meshStepFor } from './frameMesh';
import { lngLatToLocal } from './frameCamera';
import { resolvePen } from '../core/pens';

/** A GLSL source without its leading `#version` line (three re-adds it; see the header). */
export const withoutVersion = (source) => source.replace(/^#version[^\n]*\n/, '');

/** Plain uniform values to three's `{ name: { value } }`; matrices become Matrix4. */
function wrap(values) {
  const out = {};
  for (const [name, value] of Object.entries(values)) out[name] = { value: toUniform(name, value) };
  return out;
}
function toUniform(name, value) {
  return name === 'uView' || name === 'uProjection' ? new THREE.Matrix4().fromArray(value) : value;
}
function assign(material, values) {
  for (const [name, value] of Object.entries(values)) {
    if (material.uniforms[name]) material.uniforms[name].value = toUniform(name, value);
  }
}

const penColour = (pens, ref) => {
  const pen = resolvePen(ref, pens);
  return pen && pen.color ? pen.color : '#161616';
};
/** WebGL lines are one pixel wide: a heavier pen shows as a stronger line. */
const penOpacity = (pens, ref) => {
  const width = Number(resolvePen(ref, pens)?.width);
  return Number.isFinite(width) ? Math.min(1, Math.max(0.4, 0.4 + width * 1.2)) : 0.8;
};

export function createFrameScene(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setClearColor(0xffffff, 1);
  const scene = new THREE.Scene();
  const dummyCamera = new THREE.Camera();

  let fc = null; // the camera
  let camOpts = {};
  let terrain = null; // { result, origin, near, far } the geometry and the data it came from
  let terrainMaterial = null;
  let layers = [];
  let pens = {};
  let layerOpts = {};
  let lines = []; // { item, mesh }
  let disposed = false;

  const nearMesh = new THREE.Mesh(new THREE.BufferGeometry());
  const farMesh = new THREE.Mesh(new THREE.BufferGeometry());
  for (const mesh of [nearMesh, farMesh]) {
    mesh.frustumCulled = false;
    mesh.visible = false;
    scene.add(mesh);
  }

  /** The camera as the uniforms see it, in the MESH's origin (see below). */
  function meshFrameCamera() {
    if (!terrain) return fc;
    // The meshes were built around the origin of the camera at `setTerrain`.
    // When the camera's origin has moved since (the target changed), express
    // the mesh origin in the camera's frame and fold that shift into the view
    // matrix, and shift the foot the other way, instead of rebuilding.
    const [ox, oy] = lngLatToLocal(terrain.origin.lng, terrain.origin.lat, fc.origin);
    if (Math.abs(ox) < 1e-6 && Math.abs(oy) < 1e-6) return fc;
    const view = Float64Array.from(fc.view);
    for (let row = 0; row < 3; row++) view[12 + row] += fc.view[row] * ox + fc.view[4 + row] * oy;
    return { ...fc, view, foot: [fc.foot[0] - ox, fc.foot[1] - oy] };
  }

  function stripes() {
    const refs = {};
    for (const layer of layers) if (layer.stripes) refs[layer.penRef] = penColour(pens, layer.penRef);
    return stripeUniforms(layers, refs, layerOpts.mmPerMetreAtTarget);
  }

  function ensureTerrainMaterial(values) {
    if (terrainMaterial) return;
    terrainMaterial = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: withoutVersion(VERTEX_SHADER),
      fragmentShader: withoutVersion(TERRAIN_FRAGMENT_SHADER),
      uniforms: wrap(values),
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    nearMesh.material = terrainMaterial;
    farMesh.material = terrainMaterial;
  }

  function lineValues(item) {
    return lineUniformsFor(meshFrameCamera(), {
      color: penColour(pens, item.penRef),
      opacity: penOpacity(pens, item.penRef),
    });
  }

  function applyCamera() {
    if (!fc) return;
    const values = uniformsFor(meshFrameCamera(), {
      stripes: stripes(),
      light: camOpts.light ?? { azimuth: 315 },
      heading: camOpts.heading ?? 0,
    });
    if (terrainMaterial) assign(terrainMaterial, values);
    else ensureTerrainMaterial(values);
    for (const { item, mesh } of lines) assign(mesh.material, lineValues(item));
    if (camOpts.background) renderer.setClearColor(new THREE.Color(camOpts.background), 1);
  }

  function disposeLines() {
    for (const { mesh } of lines) {
      scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    lines = [];
  }

  function buildLines() {
    disposeLines();
    if (!terrain || !fc) return;
    const { near, origin } = terrain;
    for (const item of layers) {
      if (!item.polylines || !item.polylines.length) continue;
      const segments = segmentsFor(drapeLines(item.polylines, near, near.heights, origin));
      if (!segments.length) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(segments, 3));
      const material = new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: withoutVersion(VERTEX_SHADER),
        fragmentShader: withoutVersion(LINE_FRAGMENT_SHADER),
        uniforms: wrap(lineValues(item)),
        transparent: true,
        depthWrite: false,
      });
      const mesh = new THREE.LineSegments(geometry, material);
      mesh.frustumCulled = false;
      scene.add(mesh);
      lines.push({ item, mesh });
    }
  }

  function setGeometry(mesh, { positions, indices }) {
    mesh.geometry.dispose();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    mesh.geometry = geometry;
    mesh.visible = indices.length > 0;
  }

  return {
    /** The frame job's result as meshes, around the origin of `frameCamera` `fc`. */
    setTerrain(result, camera) {
      const origin = { ...camera.origin };
      const near = { ...result.near };
      const step = meshStepFor(near.width, near.height);
      terrain = { result, origin, near };
      // The job's layers are in this result's field coordinates, so they come with it.
      layers = result.layers || [];
      setGeometry(nearMesh, gridMesh({ grid: near, heights: near.heights, origin, step }));
      setGeometry(farMesh, farRing(result.far, near, origin, 1));
      fc = camera;
      applyCamera();
      buildLines();
    },

    /**
     * @param {object} camera - a `frameCamera`
     * @param {object} [opts] - `{ heading, light: {azimuth, altitude?}, background }`
     */
    setCamera(camera, opts = {}) {
      fc = camera;
      camOpts = opts;
      applyCamera();
    },

    /**
     * The frame job's layers with the pens to draw them in. Lines are rebuilt
     * only when `nextLayers` is a different array than last time; a call with
     * the same layers and new pens only updates materials.
     * @param {object} nextPens - `stylePens(appState)`
     * @param {object} [opts] - `{ mmPerMetreAtTarget }` for the ridge-line stripes
     */
    setLayers(nextLayers, nextPens, opts = {}) {
      const changed = nextLayers !== layers;
      layers = nextLayers || [];
      pens = nextPens || {};
      layerOpts = opts;
      if (changed) buildLines();
      applyCamera();
    },

    render() {
      if (disposed || !fc || !terrainMaterial) return;
      renderer.render(scene, dummyCamera);
    },

    resize(width, height, dpr = 1) {
      renderer.setPixelRatio(dpr);
      renderer.setSize(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)), false);
    },

    dispose() {
      disposed = true;
      disposeLines();
      for (const mesh of [nearMesh, farMesh]) mesh.geometry.dispose();
      if (terrainMaterial) terrainMaterial.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
