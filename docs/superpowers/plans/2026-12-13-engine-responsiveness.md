# Engine responsiveness (roadmap phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Settings changes show results during a drag, and pen changes redraw without the worker, with before/after timings recorded.

**Architecture:** The render service finishes the job in flight and keeps one queued request, instead of cancelling. Every worker layer carries a `penRef`, so the main thread can re-apply pens, re-order and re-plan the last result without a render. The worker caches each algorithm's output per elevation field. While a range slider is held, renders go out at reduced detail as fast as the worker returns them.

**Tech Stack:** Vue 2.7, Vite 5, Vitest 2, a module Web Worker, plain ES modules in `src/core/` (pure: no DOM).

**Spec:** `docs/superpowers/specs/2026-12-13-erzberg-lessons-roadmap-design.md`, "Phase 1: engine responsiveness". Read it and `AGENTS.md` first.

## Global Constraints

- `src/core/` stays pure: no DOM, no MapLibre, no canvas.
- Everything on paper is in millimetres.
- LiDAR is frozen. The LiDAR path must keep working as today. It gets no drafts (Task 6), and no caching beyond what already exists.
- The worker cannot be imported by a test, because it sets `self.onmessage` at module scope (AGENTS.md trap). Keep logic out of it: put anything testable in `src/core/` or `src/*.js` and call it from the worker.
- Run tests with `./node_modules/.bin/vitest run`, not `npx vitest`.
- Targets, recorded rather than gated: a pen change redraws in under 100 ms, and during a drag a new draft lands at least every 500 ms.
- Measure on the default A3 landscape sheet over Serra da Estrela (Torre, 40.3217 N 7.6136 W), framed so the sheet spans the range's main ridge.
- Commit on the current branch `plot-quality-and-horizon`. Do not push. End each commit message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A pen changed while a render is in flight.** The result that lands was built with the old pens. The user expects the current pens. Task 4 tests that `presentResult` applies the pens current at arrival.
2. **Export pressed while a render is running or queued.** The worker's `lastExport` belongs to the previous render, so the SVG would not match the screen. Export must wait for the queue to drain. Task 2 tests this.
3. **A drag that ends outside the window, or by keyboard.** If `pointerup` is missed, drafts never stop. Task 6 ends the drag on `pointerup`, `pointercancel`, window `blur` and the input's `change` event, and always sends a full-detail render afterwards. Check it in the browser.
4. **Switching between draft and full detail evicts the elevation field.** `fieldMemo` holds one entry, and the draft's `detail` differs, so every release would rebuild the field. Task 5 makes it hold two, and tests the eviction order.
5. **Algorithm options that are not plain data**, such as functions or typed arrays. They would make cache keys collide or miss silently. Task 5's `cacheKey` returns `null` for these, so the result is computed uncached. Task 5 tests it.

---

### Task 1: Render log and baseline timings

**Files:**
- Modify: `src/main.js` (inside the `updateMap` render promise, near line 843)
- Create: `scripts/benchInteractive.browser.js`
- Modify: `AGENTS.md` (new section "Interactive timings" after "Running things")

**Interfaces:**
- Produces: `appState.renderLog`, an array (newest last, capped at 200 entries) of `{ requestedAt, finishedAt, draft, kind }`, where `kind` is `'render' | 'restyle'` and times come from `performance.now()`. Later tasks push `kind: 'restyle'` and `draft: true` entries into it.

- [ ] **Step 1: Add the render log in `src/main.js`.** Record `requestedAt` when `requestRender` is called and `finishedAt` when the result is applied, with `draft: false` and `kind: 'render'`. Add `renderLog: []` to `src/appState.js`.
- [ ] **Step 2: Write `scripts/benchInteractive.browser.js`.** It is a snippet to evaluate in the dev page, exposing `async function benchInteractive()`. It runs three cases and returns `{ case, samples, medianMs, maxGapMs }` for each:
  - `contour-drag`: set `appState.contourInterval` to 10, 11, … 40, one step every 50 ms. Record when each render lands. `maxGapMs` is the longest gap between landings during the drag, counted from the first change.
  - `pen-colour`: change `algorithmPens.contours.color` five times, waiting for each to land. Time from change to landing.
  - `layer-toggle`: add `hachures` to `selectedAlgorithms`, then remove it, five times each. Time from change to landing.

  It waits for landings by polling `appState.renderLog.length`. Do not use a long rAF loop: the automation tab is hidden, and a long `await` on rAF hangs (AGENTS.md "Driving the app in a browser").
- [ ] **Step 3: Measure the baseline.** Start the dev server with preview_start `{name: "peak-map"}` (port 5179). Frame Serra da Estrela, select contours, and evaluate the snippet three times. Expected: three result tables. `contour-drag` should show few or no landings during the drag, because the 250 ms debounce and the cancelling service hold them back.
- [ ] **Step 4: Record it.** Add an "Interactive timings" section to `AGENTS.md`: date, machine, sheet and a "before" row for each case, and how to run the snippet.
- [ ] **Step 5: Commit.** `git add src/main.js src/appState.js scripts/benchInteractive.browser.js AGENTS.md`, message `perf: render log and interactive baseline timings`.

---

### Task 2: Finish the running render, keep one queued

**Files:**
- Create: `src/renderPolicy.js`, `src/renderPolicy.test.js`
- Modify: `src/renderService.js` (whole module), `src/worker/render.worker.js` (`self.onmessage`, near line 118)
- Create: `src/renderService.test.js`

**Interfaces:**
- Produces:
  - `shouldAbandon(elapsedMs: number, recentMs: number[]): boolean` in `src/renderPolicy.js`. It returns true when `elapsedMs > Math.max(2000, 3 * median(recentMs))`. With no history, the floor of 2000 alone applies.
  - `requestRender(request, onProgress): Promise<result>` keeps its signature. A request replaced while queued rejects with `{ cancelled: true }`, which `isCancellation` recognises.
  - `requestExport(optimize, style): Promise<…>` gains a second argument (Task 4 fills it). It waits until no render is running or queued.
  - Worker messages: the main thread may send `{ type: 'abandon', id }`. The worker replies `{ id, type: 'abandoned' }`, and the service treats that as a cancellation of `id`.

- [ ] **Step 1: Write the policy tests.**

```js
import { shouldAbandon } from './renderPolicy';
it('never abandons under the two second floor', () => {
  expect(shouldAbandon(1999, [])).toBe(false);
  expect(shouldAbandon(1999, [100, 100, 100])).toBe(false);
});
it('abandons an outlier at three times the median', () => {
  expect(shouldAbandon(3100, [900, 1000, 1100])).toBe(true);
  expect(shouldAbandon(2900, [900, 1000, 1100])).toBe(false);
});
```

- [ ] **Step 2: Write the service tests** with a fake `Worker`, via `vi.stubGlobal('Worker', FakeWorker)`. `FakeWorker` records `postMessage` calls and lets the test call `onmessage`. Tests:
  - `does not post a second render while one runs`: two `requestRender` calls give one posted message, until the first gets `{type:'done'}`. Then the second is posted.
  - `replaces the queued request`: three calls while the first runs. The second rejects with `isCancellation(err) === true`, the third is posted after the first finishes, and the first resolves with its own result.
  - `export waits for the queue`: `requestExport` called while a render runs and another is queued is not posted until both have finished.
  - `abandoned settles as cancelled`: after `{id, type:'abandoned'}`, that request rejects as a cancellation and the queued one is posted.
- [ ] **Step 3: Run the tests and see them fail.** Run `./node_modules/.bin/vitest run src/renderPolicy.test.js src/renderService.test.js`. Expected: FAIL, because `renderPolicy` does not exist yet and the second request is posted immediately.
- [ ] **Step 4: Implement `src/renderPolicy.js`, then `src/renderService.js`.**
  - The service keeps `running` (`{id, startedAt}`) and `queued` (`{request, onProgress, resolve, reject}`), plus the last five render durations.
  - When a request is queued while a job runs, check `shouldAbandon` on a 500 ms interval while both exist, and post `abandon` at most once per job.
  - `cancelPending` stays exported and rejects both `running` and `queued`.
  - In the worker: on `abandon`, if `currentJob === id`, set `currentJob = 0` and post `abandoned`. The existing `stillCurrent()` checks then end the job. Note in the code that the message is only handled at an `await`, so a job in a long synchronous algorithm loop finishes that loop first.
- [ ] **Step 5: Run the tests and see them pass.** Same command. Expected: PASS. Then run `./node_modules/.bin/vitest run`. Expected: everything passes.
- [ ] **Step 6: Commit.** Message: `perf: finish the running render and keep one queued instead of cancelling`.

---

### Task 3: Every layer knows its pen

**Files:**
- Create: `src/core/pens.js`, `src/core/pens.test.js`
- Modify: `src/core/composite.js` (`layersFromGroups`, `buildLayers` calls), `src/core/layers.js` (`buildLayers` terrain layer), `src/core/horizon.js` (each `layers.push` at about lines 849, 895, 915, 1014, 1038), `src/core/compass.js` (layer near line 333)
- Test: `src/core/restyle.test.js`

**Interfaces:**
- Produces:
  - `layer.penRef: string | undefined` on every layer whose pen comes from the style settings. Values: `'algorithm:<id>'` (the algorithm id, not the group name), `'skyline'` and `'compass'`. Track, marker and text layers have no `penRef`, so restyling leaves them alone.
  - `layer.widthFromWeight: true` on layers whose width comes from group weight (`weightMode: 'pen'`). Restyling sets their colour but not their width.
  - `resolvePen(penRef: string, pens: StylePens): {color, width} | null`.
  - `applyPens(layers: Layer[], pens: StylePens): Layer[]` returns new layer objects. It leaves `polylines` arrays shared, not copied.
  - `StylePens = { terrain: {color, width}, algorithmPens: {[id]: {color, width}}, compass: {color, width} }`. `resolvePen` copies today's fallbacks: `'algorithm:x'` → `algorithmPens[x] || terrain || {color:'#161616', width:0.3}`; `'skyline'` → `algorithmPens.skyline || resolvePen('algorithm:ridgeline')`; `'compass'` → `compass` (falling back to `#161616` and 0.35).

- [ ] **Step 1: Write the `pens.test.js` unit tests.** One test per `resolvePen` fallback above. `applyPens` leaves a layer without `penRef` identical, by reference. It keeps `penWidth` on a `widthFromWeight` layer while changing `penColor`.
- [ ] **Step 2: Write the restyle-equals-rerender test in `src/core/restyle.test.js`.** For every algorithm id in `listAlgorithms()`, and for each case of flat map view, `drape: true` and the camera view (`buildHorizonLayers`, built the way `horizonGeneric.test.js` builds its inputs from `core/testFields.js`):
  - Build the layers with pens A, then with pens B, where B changes every colour and width.
  - Assert `applyPens(layersA, pensB)` deep-equals `layersB` on `id`, `penColor`, `penWidth`, `passes` and `polylines`.
  - Run the camera view under both `weightMode: 'passes'` and `'pen'`.
- [ ] **Step 3: Run the tests and see them fail.** Run `./node_modules/.bin/vitest run src/core/pens.test.js src/core/restyle.test.js`. Expected: FAIL, because `pens.js` does not exist yet.
- [ ] **Step 4: Implement `src/core/pens.js`, and set `penRef` and `widthFromWeight` at each layer construction site listed under Files.** In `layersFromGroups` and horizon's `weighted(pen, weight)`, set `widthFromWeight` exactly when `weightMode` is `'pen'` and there is more than one group.
- [ ] **Step 5: Run the tests and see them pass.** Same command. Expected: PASS. Then run the full suite. Expected: all pass, and existing snapshots are unchanged apart from the new fields.
- [ ] **Step 6: Commit.** Message: `refactor(core): tag layers with the pen they draw with`.

---

### Task 4: Pen and paper changes redraw without the worker

**Files:**
- Create: `src/renderInputs.js`, `src/renderInputs.test.js`, `src/restyle.js`, `src/restyle.test.js`
- Modify: `src/App.vue` (`RENDER_INPUTS` near line 790 moves out; the watchers near lines 841–880), `src/main.js` (`buildRequest`, the result handler, `exportToSVG`, plus a new `restyle()` set on `appState`), `src/worker/render.worker.js` (`describeRaw` moves out; `runExport` applies the style), `src/core/penPlan.js`

**Interfaces:**
- Consumes: `applyPens` and `StylePens` (Task 3), and `requestExport(optimize, style)` (Task 2).
- Produces:
  - `src/renderInputs.js` exports four arrays of `appState` keys:
    - `GEOMETRY_INPUTS`: today's `RENDER_INPUTS`, minus the style keys below.
    - `STYLE_INPUTS = ['algorithmPens', 'terrainPenColor', 'terrainPenWidth', 'compassColor', 'compassPenWidth', 'paperColor', 'includeBackground']`.
    - `PREVIEW_INPUTS = ['paperOpacity', 'passOffset']`.
    - `NOT_INPUTS`: the `appState` keys the request builders read that are not settings, such as `lidarLoaded`.
  - `stylePens(appState): StylePens` and `styleOf(appState): { pens: StylePens, background: string | null }` in `src/restyle.js`.
  - `presentResult(result, style, plan: {machine, optimize, title}): result` in `src/restyle.js`. It returns `{...result, layers: orderForPlotting(applyPens(result.layers, style.pens)), metrics, penPlan}`, with the metrics and pen plan from `describePlot`.
  - `describePlot(layers, machine, optimizeSettings, title): {metrics, penPlan}` in `src/core/penPlan.js`. It is the worker's `describeRaw`, moved, with `planFor` alongside it.
  - Track styles, marker and text colours stay geometry. Tracks with the same pen merge into one layer in `buildLayers`, so re-colouring one could split a layer. Write this in a comment above `STYLE_INPUTS`.

- [ ] **Step 1: Write `src/renderInputs.test.js`.**
  - `every request key is classified`: read `src/main.js` as text, collect every `appState.<name>` inside `buildRequest`, `cameraSettings`, `optimizeRequest`, `pageSettings`, `ridgeRowCount` and `placedMarkers`, and assert each is in exactly one of the four lists.
  - `lists are disjoint`.
  - `every style key is read by stylePens or styleOf`.
- [ ] **Step 2: Write `src/restyle.test.js`.**
  - `presentResult applies the pens current at arrival`: a result built with pen A, presented with style B, has B's colours.
  - `reorders when a pen becomes broad`: make one layer 1.0 mm wide, and assert it now sorts last, matching `orderForPlotting`.
  - `pen plan follows the new pens`: the `penPlan` steps list B's colours.
- [ ] **Step 3: Run the tests and see them fail.** Run `./node_modules/.bin/vitest run src/renderInputs.test.js src/restyle.test.js`. Expected: FAIL, because the modules do not exist. Note any request key that comes back unclassified, such as `terrainPenColor`, which is not watched today. Classify it. Do not delete it.
- [ ] **Step 4: Implement the four pieces.**
  - **The modules:** create `renderInputs.js` and `restyle.js`, and move `describeRaw` and `planFor` into `penPlan.js` as `describePlot`.
  - **App.vue:** watch `GEOMETRY_INPUTS` for `scheduleRender`, as now. Watch `STYLE_INPUTS`, deeply for `algorithmPens`, to call `appState.restyle()`. Watch `PREVIEW_INPUTS` for `redrawPreview`.
  - **main.js:**
    - `restyle()` sets `lastResult = presentResult(lastResult, styleOf(appState), …)`, updates `appState.metrics` and `appState.penPlan`, calls `redrawPreview()`, and pushes a `kind: 'restyle'` entry into `renderLog`.
    - The render result handler also passes through `presentResult` before being stored.
    - `exportToSVG` calls `requestExport(optimizeRequest(), styleOf(appState))`.
  - **The worker:** `runExport(optimize, style)` sets `lastExport.layers = orderForPlotting(applyPens(lastExport.layers, style.pens))` and uses `style.background`, before optimising.
- [ ] **Step 5: Run the tests and see them pass.** Run the same command, then the full suite. Expected: all pass.
- [ ] **Step 6: Check it in the browser.** On the dev server, change the contours pen colour.
  - Expected: `appState.renderLog` gains a `restyle` entry and no `render` entry.
  - Expected: the preview shows the new colour.
  - Expected: an exported SVG contains the new colour hex.
  - Expected: the restyle entry takes under 100 ms.
- [ ] **Step 7: Commit.** Message: `perf: pen and paper changes restyle the last render instead of re-rendering`.

---

### Task 5: Cache each algorithm's output per field

**Files:**
- Create: `src/core/renderCache.js`, `src/core/renderCache.test.js`
- Modify: `src/core/composite.js` (`buildTerrainLayers` gains `cache`: the `blurField` call near line 156 and both `renderTerrain` calls in `flat()` and `draped()`), `src/core/horizon.js` (`buildHorizonLayers` gains `cache`: `smoothByDistance(cutSea(…))` and `rasteriseHorizon` near line 694), `src/worker/render.worker.js` (one module-level cache; `fieldMemo` becomes two entries)
- Test: `src/core/compositeCache.test.js`

**Interfaces:**
- Produces:
  - `createRenderCache({ perField = 24 } = {}): RenderCache`.
  - `RenderCache.memo(owner: object, key: string | null, compute: () => T): T`. Entries live in a `WeakMap` keyed by `owner` (a field or surface object), each holding a `Map` capped at `perField` and evicting the least recently used. A `null` key always computes.
  - `RenderCache.stats(): {hits, misses}`.
  - `cacheKey(value): string | null` is the JSON of plain data (numbers, strings, booleans, null, arrays, plain objects), and `null` if the value holds anything else.
  - `buildTerrainLayers({..., cache})` and `buildHorizonLayers({..., cache})`: `cache` is optional, and without it nothing is cached.
  - The worker's `memoField` keeps the two most recent fields, which is what lets a full render follow a draft without a rebuild.
- Decision recorded here (it refines the spec): draped mode caches each planar algorithm's `renderTerrain` output too. The draping walk itself re-runs, because it interleaves everything.

- [ ] **Step 1: Write `renderCache.test.js`.**
  - `memo computes once per key`.
  - `separate owners do not share`.
  - `evicts least recently used past perField`.
  - `null key always computes`.
  - `cacheKey returns null for a function or Float32Array anywhere in the value, and stable JSON for plain data`.
  - A `memoField`-style two-entry test lives in the same file as a pure helper `createRecentMemo(size)`, which the worker then uses. Assert that the third distinct key evicts the oldest.
- [ ] **Step 2: Write `compositeCache.test.js`.**
  - `cached output equals uncached`: for every algorithm, flat and draped, deep-equal layers with and without a cache.
  - `changing one algorithm's option re-runs only that algorithm`: two algorithms selected, a second call with only the contour interval changed. `stats().misses` rises by exactly 1, plus 0 for the blur.
  - `camera view reuses the buffers`: a second `buildHorizonLayers` call that changes only `contourInterval` leaves the `rasteriseHorizon` entry hit. Assert this through `stats()` and the deep-equal of the unaffected layers.
- [ ] **Step 3: Run the tests and see them fail.** Run `./node_modules/.bin/vitest run src/core/renderCache.test.js src/core/compositeCache.test.js`. Expected: FAIL.
- [ ] **Step 4: Implement `renderCache.js` and thread `cache` through `composite.js`, `horizon.js` and the worker.** Cached results are never mutated: confirm that `toMm` and the drape walk build new arrays, and add a comment where they rely on it.
- [ ] **Step 5: Run the tests and see them pass.** Run them, then the full suite. Expected: all pass.
- [ ] **Step 6: Commit.** Message: `perf: cache each algorithm's lines and the camera buffers per field`.

---

### Task 6: Drafts while a slider is held

**Files:**
- Modify: `src/renderPolicy.js` (+ test), `src/App.vue` (`scheduleRender` near line 1077, drag listeners, a "draft" badge on the preview), `src/main.js` (`updateMap({ draft })`, `buildRequest`), `src/appState.js` (`dragging: false`, `previewDraft: false`)

**Interfaces:**
- Consumes: the coalescing service (Task 2) and `renderLog` (Task 1).
- Produces:
  - `draftDetail(detail: number): number` returns `Math.max(150, Math.round(detail / 4))`.
  - `updateMap({ draft = false } = {})`.
  - The result carries `draft: true` when it was a draft render. `appState.previewDraft` mirrors it.

- [ ] **Step 1: Write the tests.** Test `draftDetail(900) === 225`, `draftDetail(400) === 150` and `draftDetail(1600) === 400`.
- [ ] **Step 2: Run them and see them fail.** Run `./node_modules/.bin/vitest run src/renderPolicy.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement it.**
  - **Starting a drag:** `pointerdown` on any `input[type=range]` in the panel sets `appState.dragging = true`.
  - **Ending a drag:** `pointerup` or `pointercancel` on `window`, a window `blur`, or the input's `change` event ends it: set `dragging = false`, then call `scheduleRender()` for a full-detail render.
  - **While dragging:** `scheduleRender()` calls `updateMap({ draft: true })` immediately, with no 250 ms debounce. The service's queue does the pacing.
  - **The request:** `buildRequest` uses `draftDetail(detail)` when `draft` is set, unless LiDAR tiles are loaded. LiDAR is frozen, so it always renders at full detail.
  - **The badge:** the preview shows a small "draft" badge while `previewDraft` is true.
- [ ] **Step 4: Run the tests and see them pass.** Run the renderPolicy test, then the full suite. Expected: all pass.
- [ ] **Step 5: Check it in the browser.**
  - Run `benchInteractive()`. Expected: `contour-drag` `maxGapMs` is under 500.
  - After the drag, the last `renderLog` entry has `draft: false` and the badge is gone.
  - Simulate a drag that ends with a window `blur` (dispatch `pointerdown`, then `blur`). Expected: a full render follows.
- [ ] **Step 6: Commit.** Message: `perf: render at reduced detail while a slider is held`.

---

### Task 7: After timings and notes for agents

**Files:**
- Modify: `AGENTS.md` ("Interactive timings" gets the "after" rows; the pipeline section gains three short notes)

- [ ] **Step 1: Re-run the benchmarks.** Run `benchInteractive()` three times on the same sheet as Task 1. Expected: pen colour under 100 ms, `contour-drag` gap under 500 ms. If a target is missed, record the number anyway and say which case missed.
- [ ] **Step 2: Record the results.** Add the "after" rows to `AGENTS.md`, plus three notes:
  - Style keys are listed in `src/renderInputs.js`, and a new request key fails `renderInputs.test.js` until it is classified.
  - The render service never cancels. `abandon` is only handled at an `await`.
  - Cached algorithm output is shared across renders and must never be mutated.
- [ ] **Step 3: Run the full suite and the build.** Run `./node_modules/.bin/vitest run` and then `npm run build`. Expected: all tests pass and the build succeeds.
- [ ] **Step 4: Commit.** Message: `docs: interactive timings after phase 1`.
