# Layer stack and panel (roadmap phase 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A sheet is an ordered list of layers. Each layer is one technique with its own settings, pens and an optional mask, and a technique can be used more than once. The panel is split into stages, with a layer stack you can reorder, duplicate and toggle.

**Architecture:** Settings that describe the sheet stay flat in `appState`. Settings that describe one technique move into an options schema on its registry entry. `appState.layers` replaces `selectedAlgorithms`, `algorithmPens` and the technique part of `algorithmOptions`. The worker request carries `layers`. `composite.js` and `horizon.js` run each enabled layer with the sheet settings merged under its own options. Every output pen layer is suffixed `@<layer id>`, and its `penRef` names the layer's pen slot. A mask becomes nodata in the field (map view) or a clip through the screen buffers (camera view), so no technique has to know about masks. `App.vue` is split into one component per stage.

**Tech Stack:** Vue 2.7, Vite 5, Vitest 2, a module Web Worker, plain ES modules in `src/core/` (pure: no DOM).

**Spec:** `docs/superpowers/specs/2026-12-13-erzberg-lessons-roadmap-design.md`, "Phase 2: the layer stack and the panel". Read it and `AGENTS.md` first.

## Global Constraints

- `src/core/` stays pure: no DOM, no MapLibre, no canvas.
- Everything on paper is in millimetres.
- LiDAR is removed. Do not add special cases for it.
- The worker cannot be imported by a test (AGENTS.md trap). Keep logic out of it.
- Run tests with `./node_modules/.bin/vitest run`, not `npx vitest`.
- **No setting silently stops applying.** Tasks 1–3 build the safety net. No later task may change or regenerate a golden or snapshot from Tasks 1–3 to make a test pass. A golden may change only if a task below says so, and the commit message must say why.
- `renderInputs.test.js` must keep classifying every request key. `paramInfo.test.js` must keep finding an (i) for every `PARAM_INFO` entry. After Task 9 it reads every `.vue` file under `src/`, not only `App.vue`.
- The 90° switch invariant (AGENTS.md "The two pipelines must agree at 90°") must still hold. The existing tests for it must pass unchanged.
- Restyle stays cheap: changing only a layer's pen must not run the worker (phase 1 Task 4). Task 7 keeps this.
- Work on branch `layer-stack`, created from `master`. Do not push. End each commit message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Check every UI task at desktop width (1400 px) and at phone width (390 px).

## Review Focus

1. **Two layers of the same technique.** Layer ids, cache keys, pen refs and plotting order must keep them apart. For example, two `contours` layers with different intervals must give two sets of lines in two pens. Tasks 5, 6 and 7 each test this.
2. **The camera view's shared state.** `buildHorizonLayers` works out `depthRows` (from `rowCount` / `ridgeSpacing`) and `zLevels` once, from the shared options bag (`horizon.js:835-868`). Per layer, these must come from that layer's options. Task 6 tests two ridge-line layers with different densities.
3. **Pen-physical defaults.** `hatchSpacing`, `dotSpacing` and `dotLength` stay as sheet values, and a layer uses them unless it overrides them. Applying a pen profile must still change every layer that has not overridden them. Task 4 tests this.
4. **Restyle vs re-render.** `layers` holds both geometry settings and pens, so a deep watch cannot tell them apart on its own. Task 7 adds a geometry key that leaves out the pens and names.
5. **Masks near nodata.** A masked area is treated like sea. The skyline must not follow the mask edge in the camera view (the `besideHole` lesson). Task 15 tests it.

---

## Milestone A: the safety net (before any model change)

### Task 1: Pull the request builder out of `main.js`

**Files:** create `src/renderRequest.js` and `src/renderRequest.test.js`. Modify `src/main.js` and `src/renderInputs.test.js`.

`buildRequest`, `ridgeRowCount`, `optimizeRequest`, `pageSettings` and `placedMarkers` read `map` in only a few places. They read the camera (`cameraSettings()`), the map bearing, `isHorizon()` and the corners.

- [ ] **Step 1:** Move them into `src/renderRequest.js` as `buildRenderRequest(state, view, { draft })`, a pure function. `view` is `{ camera, bearing, horizon, corners, overplot }`, built in `main.js` from the map. `main.js` calls it and nothing else changes.
- [ ] **Step 2:** Point `renderInputs.test.js` at `renderRequest.js` (as well as `main.js` for anything still read there).
- [ ] **Step 3:** Add a test: `buildRenderRequest` with a fixed `view` returns plain JSON (it survives `JSON.parse(JSON.stringify(...))` unchanged).
- [ ] **Step 4:** Run the full suite. Expected: all pass. Check in the browser that a render still lands.
- [ ] **Step 5:** Commit: `refactor: build the render request in a pure module`.

### Task 2: Request snapshots for the default state and each preset

**Files:** create `src/renderRequest.snapshot.test.js` and `src/__fixtures__/requests/*.json`.

- [ ] **Step 1:** Write a test that builds the request for the default `appState` (a deep copy), and for each preset applied to it with `applyPreset(state, preset, { frameWidth: 30000 })`. Use one fixed `view`: Serra da Estrela, bearing 0, a fixed camera from `cameraForTarget`, and fixed corners. Leave out `date`.
- [ ] **Step 2:** Write each request to `src/__fixtures__/requests/<name>.json` when `UPDATE_GOLDENS=1`. Otherwise compare against the file. Generate them now.
- [ ] **Step 3:** Commit: `test: snapshot the worker request for the default state and each preset`.

### Task 3: Preset SVG goldens

**Files:** create `src/presetSvg.test.js`, `src/presetSvg.harness.js` and `src/__fixtures__/preset-svg/*.json`.

- [ ] **Step 1:** Write a harness that renders a request without the worker. It runs `buildTerrainLayers` (map view) or `buildHorizonLayers` (camera view) on the synthetic hills field from `horizonGeneric.test.js`, at 200 x 300 samples, then runs the export path (`optimize`, `writeSvg`) exactly as `runExport` does. Move the shared part of `runExport` into a pure function in `src/core/` if needed, and call it from both the worker and the harness.
- [ ] **Step 2:** Normalise the SVG: for each pen (`color width`), a sorted list of path `d` strings. Layer ids, names and the order of paths within a pen are left out.
- [ ] **Step 3:** Golden per preset and for the default state, with the same `UPDATE_GOLDENS=1` switch. Generate them now. Each test must take under 10 s on this machine.
- [ ] **Step 4:** Commit: `test: SVG goldens per preset, per pen`.

---

## Milestone B: the model and the worker

### Task 4: Option schemas in the registry

**Files:** modify `src/core/algorithms/index.js`. Create `src/core/layerOptions.js` and `src/core/layerOptions.test.js`.

- [ ] **Step 1:** Give each registry entry an `options` schema: `[{ key, stateKey, default, units, info, kind }]`. `key` is the option the algorithm reads. `stateKey` is today's `appState` key (for example `contourInterval` → `interval`), which is also the `PARAM_INFO` entry. `kind` is `'number' | 'choice' | 'bool' | 'blankable'`. Each entry also gets `family` (`'lines' | 'shading' | 'water' | 'rock' | 'accents'`) and `pens: [{ slot, label }]`. Today every technique has one slot, named after the technique.
- [ ] **Step 2:** Define in `layerOptions.js`:
  - `SHEET_OPTION_KEYS`: the sheet-level option keys (`heightScale`, `oceanLevel`, `occlude`, `smoothing`, `azimuth`, and anything else every technique shares).
  - `PEN_DEFAULT_KEYS`: `spacing` (hatch), `dotSpacing`, `dotLength`.
  - `optionsForLayer(sheetOptions, layer)`: technique defaults, then sheet options, then the layer's overrides.
- [ ] **Step 3:** Tests:
  - Every key in `ALGORITHM_OPTION_KEYS[id]` is either in the schema of `id` or in `SHEET_OPTION_KEYS`, or is internal (`stepSize`, `groundCellSize`, and the like). List the internal ones explicitly.
  - A layer with no overrides gets the sheet's pen defaults. A layer that overrides `spacing` keeps its own after the sheet value changes.
- [ ] **Step 4:** Commit: `feat(core): option schemas, families and pen slots per technique`.

### Task 5: Layers in the request and in the map view

**Files:** modify `src/core/composite.js` and `src/worker/render.worker.js`. Create `src/core/compositeLayers.test.js`.

- [ ] **Step 1:** `buildTerrainLayers` takes `layers` (enabled only, in plot order) and `sheetOptions`, instead of `algorithmIds` + `algorithmOptions`. Keep an adapter, `layersFromLegacy(algorithmIds, algorithmOptions, algorithmPens)`, so callers and tests that pass the old shape still work until Task 8.
- [ ] **Step 2:** Run each layer with `optionsForLayer`. Suffix each output layer `id` with `@<layer id>`. Set `penRef: 'layer:<layer id>/<slot>'` and `pen` from `layer.pens[slot]`. Cache with `algorithmCacheKey(technique, options)` as now. Two layers with equal options share the cached lines, which is correct. Draping, tracks and `locate()` take the relief from the first enabled non-planar layer, as now.
- [ ] **Step 3:** Tests: two `contours` layers with intervals 10 and 50 and different pens give layers `…@L1` and `…@L2`, with different line counts and their own pens. A disabled layer draws nothing. Order is kept.
- [ ] **Step 4:** Run the full suite and the Task 2–3 goldens. Expected: all pass, because goldens compare per pen and ignore ids.
- [ ] **Step 5:** Commit: `feat(core): the map view draws a list of layers`.

### Task 6: Layers in the camera view

**Files:** modify `src/core/horizon.js`. Create `src/core/horizonLayers.test.js`.

- [ ] **Step 1:** The shared work stays shared: the cut, the smoothing, the buffers, `darkBuffer` and the skyline. Move `depthRows` (from `rowCount` / `ridgeSpacing` / `distantDetail`) and `zLevels` into a function of the layer's options, computed per layer. Memoise them by their inputs inside one call.
- [ ] **Step 2:** Use the same `@<layer id>` suffix and `penRef` as Task 5. Band names keep their band suffix before the `@`: `contours-b1@L2`. The skyline stays a sheet feature, `penRef: 'skyline'`, with its pen in `state.skylinePen`.
- [ ] **Step 3:** Tests: two ridge-line layers with `rowCount` 30 and 90 give different line counts. Two contours layers give separate pens. The existing `horizonGeneric.test.js` and the 90° agreement tests pass unchanged.
- [ ] **Step 4:** Commit: `feat(core): the camera view draws a list of layers`.

### Task 7: Pens and restyle by layer

**Files:** modify `src/core/pens.js`, `src/restyle.js` and `src/renderInputs.js`, plus their tests.

- [ ] **Step 1:** `resolvePen('layer:L2/contours', { layers, terrain })` returns the layer's slot pen, falling back to the first slot, then to `terrain`. `'skyline'` reads `skylinePen`. Keep `'algorithm:<id>'` working until Task 8 removes the last user.
- [ ] **Step 2:** `layerGeometryKey(layers)`: JSON of the layers without `pens` and `name`. In the panel's watcher (still `App.vue` at this point), a deep change to `layers` restyles if the geometry key is unchanged, and re-renders otherwise.
- [ ] **Step 3:** Extend `restyle.test.js` (restyle equals re-render) to two-layer sheets, including two layers of one technique.
- [ ] **Step 4:** Commit: `feat: pens and restyle per layer`.

### Task 8: Switch the state to layers, and rewrite the presets

**Files:** modify `src/appState.js`, `src/renderRequest.js`, `src/presets.js`, `src/presets.test.js`, `src/renderInputs.js`, `src/App.vue` (minimal changes, so the panel still works; the real panel is Milestone C), and `src/main.js`.

- [ ] **Step 1:** `appState.layers` replaces `selectedAlgorithms` and `algorithmPens`. Technique settings (`contourInterval`, `hatchAngle`, `tanakaClasses`, and so on) move into layer `options`. Sheet settings stay flat. `skylinePen` is new. Ids come from a counter (`L1`, `L2`, …) that is never reused.
- [ ] **Step 2:** The request carries `layers` (enabled, plot order, options already merged by `optionsForLayer`) and `sheetOptions`. Remove `algorithms`, `algorithmOptions` and `pens.algorithmPens`.
- [ ] **Step 3:** Presets in layer form. `applyPreset` builds the layer list with new ids. Update `presets.test.js` to the new shape, keeping every check it makes today.
- [ ] **Step 4:** Equivalence: write `legacyView(request)`, which maps a new request back to the old shape. It takes the enabled techniques in order, merges sheet and layer options into one bag, and keys pens by technique. The Task 2 snapshot test now compares `legacyView(newRequest)` with the stored old request. Allowed differences, listed in the test: `date`, and keys an old request carried that no technique reads. Each allowed difference is named; there is no blanket ignore.
- [ ] **Step 5:** The Task 3 SVG goldens must pass unchanged.
- [ ] **Step 6:** Remove `layersFromLegacy` and the `algorithm:` pen refs if nothing uses them. Full suite, then a browser check of each preset.
- [ ] **Step 7:** Commit: `feat: the sheet is a list of layers; presets in layer form`.

---

## Milestone C: the panel

### Task 9: Split `App.vue` into stages, with no change in behaviour

**Files:** create `src/components/stages/{AreaStage,TerrainStage,LayersStage,OverlaysStage,SheetStage,OutputStage}.vue`. Modify `src/App.vue` and `src/paramInfo.test.js`.

- [ ] **Step 1:** Move each panel section, without changing it, into the stage that owns it:
  - Area: region, DEM source, detail.
  - Terrain: smoothing, height scale, light, camera and view.
  - Layers: whatever the algorithm UI looks like after Task 8.
  - Overlays: GPX, text, symbols, compass.
  - Sheet: paper, margins, colour, pen and paper profiles.
  - Output: optimiser, this plot, export, debug.
  Components read and write `appState` directly (import it and return it from `data()`, as `App.vue` does). Methods that call into `main.js` stay reachable the way they are today.
- [ ] **Step 2:** Make `paramInfo.test.js` read every `.vue` under `src/`.
- [ ] **Step 3:** Full suite and build. Browser check that every control still works, at both widths.
- [ ] **Step 4:** Commit: `refactor(ui): one component per panel stage`.

### Task 10: Stage rail and phone tabs

- [ ] A rail down the panel edge selects a stage, and only that stage shows. Below 700 px wide the rail becomes a row of tabs at the top of the panel. Remember the last stage (panel state, not a render input).
- [ ] Commit: `feat(ui): stage rail`.

### Task 11: The Layers stage

**Files:** create `src/components/layers/{LayerRow,LayerEditor}.vue` and `src/layerSummary.js` (with a test).

- [ ] Rows top to bottom in plot order. Each row has: on/off, an editable name (`EditableLabel`), a swatch per pen slot, a collapsed one-line summary from `layerSummary(layer)` (for example `10 m · 0.3 brown`), a drag handle to reorder (pointer events, working on touch), duplicate (new id, name `… copy`), and delete. Expanding a row opens `LayerEditor`, which builds its controls from the technique's `options` schema with the existing `param-info` (i).
- [ ] Commit: `feat(ui): the layer stack`.

### Task 12: Add layer

- [ ] "Add layer" opens a sheet of technique tiles grouped by `family`, each with a small inline SVG glyph of its mark. Families with no techniques yet (Rock, Accents) are hidden until Phase 5 fills them. A new layer goes on top, with default options and a pen from the last layer's pen.
- [ ] Commit: `feat(ui): add a layer from technique tiles`.

### Task 13: Settings search

**Files:** create `src/settingsIndex.js` (with a test).

- [ ] A search field at the top of the panel. `settingsIndex` lists `{ key, label, stage, layerId? }` for every sheet setting and every option of every current layer, from `PARAM_INFO` and the schemas. Typing filters on label and `PARAM_INFO` text. Choosing a result opens its stage (and layer), then scrolls to and highlights the control.
- [ ] Commit: `feat(ui): search the settings`.

---

## Milestone D: masks

### Task 14: Elevation and slope masks

**Files:** create `src/core/mask.js` and `src/core/mask.test.js`. Modify `composite.js`, `horizon.js` and `LayerEditor.vue`.

- [ ] **Step 1:** `maskBitmap(field, surface, mask, groundCellSize)` returns a `Uint8Array` per sample (1 = draw). Elevation is read from the cut field. Slope is in degrees, from `computeSlopeDegrees` on the smoothed surface. Polygons go through `region.sampleFromLngLat`. `include` / `exclude` work as in the spec. A null mask means no bitmap.
- [ ] **Step 2:** Map view: `maskedField(surface, bitmap)` sets masked samples to nodata. It is memoised under the surface, keyed by `cacheKey(mask)`, and the layer's technique runs on it. Everything already handles nodata, so no technique changes.
- [ ] **Step 3:** Mask editor in `LayerEditor`: mode, elevation range, slope range.
- [ ] **Step 4:** Tests on `coneField`: an elevation band includes a ring of contours and nothing outside it, and exclude does the reverse. A slope mask on `rampField` is all or nothing.
- [ ] **Step 5:** Commit: `feat: mask a layer by elevation and slope`.

### Task 15: Masks in the camera view

- [ ] For a masked layer in the camera view, clip its polylines where the bitmap, read through the buffers' `FX`/`FY` at each point, is 0. Split lines at the edge rather than dropping whole lines. The skyline ignores masks.
- [ ] Tests: the same cone band as Task 14, seen at 35°, keeps lines only inside the band. The skyline is unchanged by a mask.
- [ ] Commit: `feat: masks in the camera view`.

### Task 16: Polygon masks drawn on the map

**Files:** create `src/mapPolygon.js`. Modify `src/main.js` and `LayerEditor.vue`.

- [ ] "Draw area" on a layer's mask: clicking on the MapLibre map adds vertices, and double-clicking or clicking the first vertex closes the polygon. Escape cancels. The drawn sheet is lifted out of the way while drawing, as `pickPoint` does. Polygons are shown on the map as a GeoJSON layer while the layer's editor is open. Each polygon has a delete button. Editing beyond add and delete is out of scope.
- [ ] Commit: `feat: draw a mask area on the map`.

---

## Task 17: Finish

- [ ] Run the full suite and `npm run build`. Re-run `benchInteractive()` (AGENTS.md "Interactive timings"). Pen colour must still restyle without the worker.
- [ ] Update `AGENTS.md`:
  - the layer model, and `@<layer id>` / `penRef: 'layer:…'`;
  - the sheet/layer settings split;
  - how masks are applied in each view;
  - where the goldens live, and the rule that they change only with a stated reason.
  Also update `README.md` for the new panel.
- [ ] Commit: `docs: the layer stack`.
