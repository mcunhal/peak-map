# Frame mode and True preview (roadmap phase 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Framing a sheet is live. A 3D view (Frame mode) shows the terrain through exactly the camera the worker will draw with, plus a draft of the planar layers lying on it. The slow worker render (True preview) runs only when asked for, or when leaving Frame mode.

**Architecture:**
- The camera's maths moves into a pure module, `src/frame/frameCamera.js`. It returns plain view and projection matrices. Tests check them against `cameraForTarget`, `sheetFootprint` and `rasteriseHorizon`'s own `project`.
- A new worker job, `frame`, builds a north-up plan field on a fixed ground grid (whole DEM tiles at one zoom). It runs the enabled planar layers on that field and returns three things:
  - the heights, for the mesh;
  - the lines, in field coordinates;
  - a coarse far ring built from lower-zoom tiles.
- Moving the camera in Frame mode does not re-run the job unless the view leaves the area it covers.
- `three` is a lazy chunk, loaded only by `FrameView.vue`. The mesh's exaggeration, curvature drop and lift are applied in the vertex shader. That GLSL mirrors a JS function, `frameHeight`, which the tests check against `rasteriseHorizon`.
- Milestone A first lands the speed work the spec gives this phase: per-layer camera-view line caching, and caches bounded by bytes.

**Tech Stack:** Vue 2.7, Vite 5, Vitest 2, a module Web Worker, `three` (new, lazy), plain ES modules in `src/core/` and `src/frame/` (pure, no DOM, except `FrameView.vue` and `src/frame/scene.js`).

**Spec:** `docs/superpowers/specs/2026-12-13-erzberg-lessons-roadmap-design.md`, "Phase 4: 3D framing view with True preview", including "Where the time goes today". Read it and `AGENTS.md` first.

## Global Constraints

- `src/core/` stays pure: no DOM, no MapLibre, no canvas, no `three`.
- `three` is imported only by `src/frame/scene.js` and `FrameView.vue`, through a dynamic `import()`. The main bundle must not grow by it. Task 15 checks the chunk list.
- Everything on paper is in millimetres. Everything on the ground is in metres, in a local tangent plane: x east, y north, z up. `three`'s own y-up convention is confined to `scene.js`.
- The worker cannot be imported by a test (AGENTS.md trap). Keep the logic in `src/core/` and `src/frame/`.
- Run tests with `./node_modules/.bin/vitest run`.
- **Never modify or regenerate anything under `src/__fixtures__/`.** The camera and map goldens must pass unchanged. Frame mode adds nothing to them.
- **Naming:** `request.draft` already means a low-detail true render (`previewDraft`, the "draft" badge). The new worker job is called `frame` in code (`type: 'frame'`, `requestFrame`, `composeFrame`). "Draft" is only the label the user sees in Frame mode.
- The 90° switch invariant (AGENTS.md "The two pipelines must agree at 90°") must still hold.
- Restyle stays cheap. Changing a pen in Frame mode changes a material and costs one frame. It must not run the `frame` job.
- Work on branch `frame-mode`, created from `master`. Do not push. End each commit message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Check every UI task at desktop width (1400 px) and phone width (390 px). Headless Chromium has WebGL through SwiftShader (`--use-gl=swiftshader --enable-unsafe-swiftshader`).

## Review Focus

1. **The Frame camera is the worker's camera.** Corners within 0.5 mm of `sheetFootprint` at look-down 90, 75, 45, 20 and 5. Terrain points within 0.5 mm of `rasteriseHorizon`'s `project`, with exaggeration, curvature and lift switched on (Task 6). If these tests are weak, the whole phase is wrong in a way no screenshot shows.
2. **The GLSL and `frameHeight` must not drift.** The shader source is generated from one template that `frameHeight`'s tests also read the constants from (Task 8).
3. **The `frame` job never cancels a true render, and a true render never cancels a `frame` job** (Task 5).
4. **Leaving Frame mode writes exactly what was framed.** Map centre, bearing, `lookDown`, and a zoom whose `frameWidthMetres()` equals the framed width within 0.5 % (Task 12).
5. **Cache memory.** Byte-bounded caches must evict by size, and the camera-view line cache must key per layer the way the map view's does (Tasks 1–2).

---

## Milestone A: the speed work this phase owns

### Task 1: Cache camera-view lines per layer

**Files:** modify `src/core/horizon.js` and `src/core/renderCache.js`. Add tests to `src/core/horizonLayers.test.js`.

Today `buildHorizonLayers` redraws every layer's lines from the screen buffers on every render (spec: "A framing that was drawn just before still takes 3 s").

- [ ] **Step 1:** Write the failing tests:
  - Two renders of the same camera request: the second makes no new line computations, counted with a spy cache as `mask.test.js` "keeps every masked layer of a sheet" does.
  - Changing one layer's option (a ridge-line spacing) recomputes that layer only.
  - Two layers of the same technique with different options give two cache entries.
- [ ] **Step 2:** Memo each layer's lines under the screen buffers as the owner. The key is `layerGeometryKey(layer)` plus the view inputs that layer reads (`depthRows`, `zLevels`, halo, distant detail), via `cacheKey(..., { precision: GEOMETRY_PRECISION })`. Masked layers stay in the `mask` bucket.
- [ ] **Step 3:** Run the full suite. The camera goldens must pass unchanged.
- [ ] **Step 4:** In the browser (`/tmp/pmsmoke/pan6.cjs` pattern), pan 30 px and back in the camera view. Expected: the return render is well under 1 s (it was 2.6 s).
- [ ] **Step 5:** Commit: `perf: cache camera-view lines per layer`.

### Task 2: Bound the worker caches by bytes

**Files:** modify `src/core/renderCache.js`, `src/worker/render.worker.js` and AGENTS.md (the two cache TRAP notes).

- [ ] **Step 1:** Failing tests in `renderCache.test.js`:
  - `createRecentMemo({ maxBytes })` evicts the oldest entries until the total is under budget. Size comes from a `sizeOf(value)` that sums the byte lengths of typed arrays found one or two levels deep.
  - One value larger than the budget is still kept, alone.
  - `createRenderCache({ maxBytes })` does the same per owner across its buckets, keeping the count caps as a backstop.
- [ ] **Step 2:** Implement. Worker budgets (owner's call, a self-use tool): `fieldMemo` 600 MB, render cache 600 MB per owner. Keep `fieldMemo` count ≥ 8.
- [ ] **Step 3:** Browser check. Pan to five positions in the camera view, then back to the first. Expected: a cache hit (no "Sampling elevation" message). Report the worker's heap from `performance.measureUserAgentSpecificMemory` if available, else skip with a note.
- [ ] **Step 4:** Commit: `perf: bound the render caches by bytes, not count`.

---

## Milestone B: the `frame` job

### Task 3: The frame area on a fixed ground grid

**Files:** create `src/frame/frameArea.js` and `src/frame/frameArea.test.js`.

- [ ] **Step 1:** Failing tests for `frameArea({ camera, footprint, maxDistance, sourceMaxZoom, budget })`, which returns:
  - `near`: a north-up tile range at zoom `zNear`, the lowest zoom whose pixel is ≤ the sheet's ground per field sample at the target (detail 600 across the sheet). It covers the footprint ring plus 25 % margin, capped by `budget` tiles (64), lowering the zoom to fit.
  - `far`: a tile range at `zNear - 3` (at least 5) covering a square of side `2 × maxDistance` around the camera foot, capped at 64 tiles.
  - `key`: a string built from the two ranges only.

  Two cameras 30 px apart on screen give the same `key`. `contains(area, footprint)` is true for every footprint corner, and false once the footprint leaves `near`.
- [ ] **Step 2:** Implement. The area is whole tiles, so the field is the tiles' own pixel grid. Sampling it is a copy, and a small move reuses everything.
- [ ] **Step 3:** Commit: `feat: the frame area, whole tiles on a fixed grid`.

### Task 4: `composeFrame`, the planar layers on the frame field

**Files:** create `src/core/frameCompose.js` and `src/core/frameCompose.test.js`.

- [ ] **Step 1:** Failing tests, on a synthetic cone field:
  - `composeFrame({ layers, sheetOptions }, field, range, { cache })` returns `[{ id, layerId, penRef, polylines }]` in **field coordinates** (fx, fy), for enabled planar layers only.
  - A disabled layer is left out.
  - A `ridgeline` layer returns `{ layerId, penRef, stripes: { spacingMm } }` instead of lines. Frame mode draws it as stripes in the shader (Task 10).
  - Masks apply as in the map view (`maskedField`).
  - Two contour layers with different intervals give two line sets.
  - A second call with the same inputs computes nothing (spy cache).
- [ ] **Step 2:** Implement by calling `buildTerrainLayers` with a mapper whose scale is 1 and offset 0, so millimetres are field units. Pass `drape: false`, no tracks, no markers, no compass, no text. Do not touch `composeMapView`.
- [ ] **Step 3:** Run the full suite.
- [ ] **Step 4:** Commit: `feat: compose the planar layers for Frame mode`.

### Task 5: The `frame` worker job and `requestFrame`

**Files:** modify `src/worker/render.worker.js` and `src/renderService.js`. Add tests to `src/renderService.test.js`.

- [ ] **Step 1:** Failing `renderService` tests with the existing fake worker:
  - `requestFrame(request)` resolves with the result.
  - A newer `requestFrame` supersedes an older one.
  - A `requestRender` neither cancels nor is cancelled by a pending `requestFrame`, and both resolve.
  - Draft and true jobs keep separate "current job" ids in the worker, so `stillCurrent()` for one is not reset by the other.
- [ ] **Step 2:** Worker `type: 'frame'`:
  - Build the near field from `frameArea.near` with `buildHeightField`, region = the tile range's bbox. Memo it in `fieldMemo` under `['frame', sourceId, key]`.
  - Build the far field from `frameArea.far` at 256 samples across.
  - Run `composeFrame`.
  - Return `{ near: { bbox, width, height, heights }, far: {...}, layers, range }`, with the heights as transferable `Float32Array`s (copied, because the memoised field must not be detached).
- [ ] **Step 3:** Run the full suite. In the browser, call `requestFrame` from the console on the default sheet and log the timing. Expected: under 2 s cold, under 0.3 s for a repeat.
- [ ] **Step 4:** Commit: `feat: the frame job in the worker`.

---

## Milestone C: the Frame view

### Task 6: `frameCamera`, the worker's camera as matrices

**Files:** create `src/frame/frameCamera.js` and `src/frame/frameCamera.test.js`.

- [ ] **Step 1:** Failing tests:
  - `frameCamera({ camera, groundAtTarget, aspect, drawable })` returns `{ eye, view, projection, toPage(x, y, z) }`:
    - `camera` is `cameraSettings()`'s shape;
    - `view` and `projection` are column-major `Float64Array(16)`;
    - `x, y, z` are local metres with the origin at the target;
    - `toPage` returns millimetres on the drawable.
  - The `sheetFootprint` ring, at level ground at `groundAtTarget` with curvature 0, lands on the drawable's four corners within 0.5 mm, at look-down 90, 75, 45, 20 and 5. At 90 the camera clamps to `MAX_PITCH`, as the worker's does.
  - For 200 random terrain points of a synthetic field, `toPage` after `frameHeight` agrees with `rasteriseHorizon(...).project` converted to mm within 0.5 mm. This holds with exaggeration 2, curvature 1, and the lift at look-down 85.
  - At look-down 90 it frames the same ground as `currentSheet()`'s corners for the same map state. Use a fixed fixture of corners from the snapshot request.
- [ ] **Step 2:** Implement `frameHeight(z, d2, { ground, exaggeration, drop })` = `ground + (z - ground) × exaggeration - d2 × drop`. Here `d2` is the squared ground distance from the camera foot. This is the same formula as `rasteriseHorizon`'s `project`; export the shared constants (`REFRACTION`, `EARTH_RADIUS`) from `horizon.js` rather than copying them.
- [ ] **Step 3:** Commit: `feat: the worker's camera as view and projection matrices`.

### Task 7: Mesh geometry, without three

**Files:** create `src/frame/frameMesh.js` and `src/frame/frameMesh.test.js`.

- [ ] **Step 1:** Failing tests:
  - `gridMesh({ bbox, width, height, heights, origin, step })` returns `{ positions: Float32Array, indices: Uint32Array }` in local metres. Nodata becomes a hole: no triangle uses a nodata vertex.
  - `step` decimates (step 2 has about a quarter of the triangles).
  - `farRing(far, near)` leaves out the far triangles wholly inside `near`'s bbox, so the two do not overlap.
  - `drapeLines(polylines, field, origin)` turns field-coordinate lines into local metres, with z from bilinear heights. Line points over nodata split the line.
- [ ] **Step 2:** Implement.
- [ ] **Step 3:** Commit: `feat: frame mesh and draped lines as plain arrays`.

### Task 8: The vertex shader and its JS twin

**Files:** create `src/frame/frameShader.js` and `src/frame/frameShader.test.js`.

- [ ] **Step 1:** `frameShader.js` exports the GLSL for the terrain and line materials. It is built from one template that inlines `frameHeight`'s formula and takes uniforms `uGround`, `uExaggeration`, `uDrop`, `uFoot`, `uLift`, `uLiftBase`. The lift is a clip-space y offset of `2 × lift × (z − liftBase) / bufferHeightPx`.
- [ ] **Step 2:** Tests, which do not run GLSL:
  - The template's height line, with its uniform names swapped for JS names, evaluates to `frameHeight` for 50 random inputs. Use `new Function` on the extracted expression; the test documents why.
  - Every uniform the GLSL declares is set by `uniformsFor(frameCamera, options)`, and the other way round.
- [ ] **Step 3:** Commit: `feat: frame shaders tied to frameHeight`.

### Task 9: `FrameView.vue` and `scene.js`, the picture

**Files:** create `src/frame/scene.js` and `src/components/FrameView.vue`. Modify `package.json` (`three`).

- [ ] **Step 1:** `npm install three` (pin the minor version).
- [ ] **Step 2:** `scene.js`, the only `three` module:
  - `createFrameScene(canvas)` returns `{ setTerrain(frameResult), setCamera(frameCamera), setLayers(layers, pens), setSheet(drawable, margins), render(), dispose() }`.
  - Projection and view matrices are copied from `frameCamera`. Do not rebuild them from `PerspectiveCamera` fields.
  - Terrain uses a `ShaderMaterial` lit by `sheetAzimuth` (`src/lighting.js`).
  - Lines use `LineSegments`, with `polygonOffset` on the terrain so lines win.
  - Pens map to `color` (and to `linewidth` where WebGL allows it; most do not, so the width shows only as opacity steps; note this in the UI's Draft label tooltip).
- [ ] **Step 3:** `FrameView.vue`:
  - Covers the map pane.
  - Draws the drawable rectangle and grey margins as a DOM overlay, sized like `horizonSheet().screenRect`.
  - Shows a "Draft" label at all times.
  - Re-renders on camera change via `requestAnimationFrame`, one frame per change, with no idle loop.
  - Calls `requestFrame` when the layers' geometry key changes or `frameArea` says the view left the area.
  - Loads `scene.js` with `import()`.
- [ ] **Step 4:** Browser check at 1400 and 390, look-down 30 and 90, on the default sheet: terrain, contours and the sheet frame show; no console errors. Save screenshots for review.
- [ ] **Step 5:** Commit: `feat: Frame view draws the terrain and the draft layers`.

### Task 10: Ridge lines as stripes, and pens

**Files:** modify `src/frame/frameShader.js` and `src/frame/scene.js`. Add tests to `frameShader.test.js`.

- [ ] **Step 1:** Ridge-line layers draw as stripes in the terrain fragment shader:
  - Lines of constant distance ahead of the camera foot, along the heading. Spacing is the layer's spacing in millimetres converted to metres at the target.
  - Drawn in the layer's pen.
  - The heading and spacing are uniforms, so turning the camera costs one frame.
- [ ] **Step 2:** Test `uniformsFor` gives the stripe uniforms for a ridge-line layer and none without one.
- [ ] **Step 3:** Changing a pen colour in Frame mode updates materials only. Test with a spy on `requestFrame`: zero calls.
- [ ] **Step 4:** Commit: `feat: ridge lines and pens in Frame view`.

### Task 11: Gestures

**Files:** create `src/frame/frameGestures.js` and `src/frame/frameGestures.test.js`. Modify `FrameView.vue`.

- [ ] **Step 1:** Failing tests for a pure reducer `applyGesture(frame, gesture)`. `frame` is `{ target, heading, lookDown, frameWidth, altitude, cameraAuto }`.
  - Drag `dx`: heading turns (0.3° per px), wrapped to [0, 360).
  - Drag `dy`: lookDown changes, clamped to [`MIN_LOOK_DOWN`, 90].
  - Wheel: frameWidth × `2^(deltaY / 500)`, clamped to [200 m, 400 km].
  - Modifier-drag with `cameraAuto` off: altitude, clamped to ≥ 10 m. With `cameraAuto` on it does nothing.
  - Two-finger drag: tilt.
  - Pinch: frameWidth.
- [ ] **Step 2:** Wire pointer, wheel and touch events in `FrameView.vue`, with `touch-action: none` on the canvas. Each change writes `appState.lookDown` and the frame state live. The map is not touched.
- [ ] **Step 3:** Browser check:
  - Drag, wheel and modifier-drag at 1400.
  - A synthetic two-finger touch drag and a pinch at 390 (Playwright `touchscreen` / CDP `Input.dispatchTouchEvent`).
  - The panel's camera readout (`cameraPreview`) follows live.
- [ ] **Step 4:** Commit: `feat: frame the sheet by hand in Frame view`.

### Task 12: Modes, syncing the map back, export gating, overlay

**Files:** modify `src/App.vue`, `src/main.js` and `src/appState.js`. Create `src/frame/frameSync.js` and `src/frame/frameSync.test.js`.

- [ ] **Step 1:** Failing tests for `frameSync.js`:
  - `zoomForFrameWidth(currentZoom, currentWidth, wantedWidth)` = `currentZoom + log2(currentWidth / wantedWidth)`.
  - `frameFromMap(...)` and `mapFromFrame(...)` round-trip `{ target, heading, lookDown, frameWidth }`.
  - After `mapFromFrame` is applied to a fake map, `frameWidthMetres()` matches the wanted width within 0.5 %, iterating once if the first zoom lands outside that.
- [ ] **Step 2:** `appState.viewMode`, either `'map'` or `'frame'`. A switch above the preview: **Frame** / **True preview**.
  - Opening Frame takes the frame state from the map and runs the `frame` job only, not a true render.
  - Leaving Frame syncs MapLibre (`jumpTo` centre, bearing, pitch via `syncPitchToLookDown`, zoom from `zoomForFrameWidth`). The map's `moveend` then runs the true render as today.
  - "True preview" on its own runs a true render at the current settings.
- [ ] **Step 3:** Export:
  - Enabled only when the last true render's request matches the current one, by `layerGeometryKey` plus the camera `cacheKey`.
  - Otherwise the export button runs a true render first, then exports.
  - Test the decision as a pure function in `frameSync.test.js`.
- [ ] **Step 4:** Overlay toggle on True preview: draws the Frame view with the same camera onto a transparent canvas above the preview, at 50 % opacity.
- [ ] **Step 5:** Browser check at 1400 and 390:
  - Open Frame.
  - Turn 40°, tilt to 30, zoom out.
  - Leave. The true render's corners match the Frame view's sheet within a few px in a screenshot diff of the outline.
  - Export is gated.
  - The overlay lines up.
- [ ] **Step 6:** Commit: `feat: Frame and True preview modes`.

---

## Milestone D: finish

### Task 13: Docs and traps

- [ ] **Step 1:** AGENTS.md:
  - a Frame mode section: modules, the `frame` job, the naming rule, the camera tests;
  - TRAP notes for the GLSL/`frameHeight` pairing and for transferable heights detaching a memoised field.
- [ ] **Step 2:** README: how to frame (gestures, desktop and phone), and what "Draft" means.
- [ ] **Step 3:** Commit: `docs: Frame mode`.

### Task 14: Measure

- [ ] **Step 1:** On the Pi, in headless Chromium, time:
  - opening Frame (cold and warm);
  - one drag step (frame time);
  - leaving Frame (true render);
  - a camera pan and return (after Task 1).
- [ ] **Step 2:** Add the numbers to the spec's "Where the time goes today" table as an "after" column. Commit: `docs: Phase 4 timings`.

### Task 15: Gate

- [ ] Full suite, `npm run build`, fixtures untouched (`git diff master -- src/__fixtures__` empty).
- [ ] `three` is in its own chunk.
- [ ] Smoke at 1400 and 390 with no console errors.

## Not in this plan

- **Screen buffers on the GPU** (the spec's optional follow-up). Only after Frame mode works and Task 14's numbers say projection is still the cost.
- Line widths beyond what WebGL `LineSegments` gives. Fat lines (`Line2`) are a later polish if the draft is hard to read.
