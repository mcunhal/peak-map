# Final fix re-review: engine responsiveness phase 1 (579e0bf..107d563)

### Finding Verdicts

- **1. Export in the post-release debounce window downloads the draft; result should carry `draft: true`.** ADDRESSED.
  - `src/App.vue:1143-1146`: `doExportToSVG` clears a pending `renderTimer` and calls `appState.updateMap()` before `exportToSVG()` when `needsFullRenderBeforeExport` says so (`src/renderPolicy.js:580`). `renderTimer` is nulled when it fires (`App.vue:1071-1072`) and when it is cleared (`:1063`), so `!!this.renderTimer` is accurate.
  - `updateMap()` calls `requestRender` synchronously, so the full render is queued before `requestExport`. `pump()` (`src/renderService.js:69`) holds the export until nothing is running or queued.
  - The flag the plan asked for: the request carries `draft` (`src/main.js:548`). The worker returns it and stores it on `lastExport` (`src/worker/render.worker.js:701,704,727,730`). `runExport` refuses a draft through `assertExportable` (`render.worker.js:678`, `renderPolicy.js:585`).
  - Tests: `renderPolicy.test.js:620-640`. The browser check is recorded in the fix report.
- **2. Camera-view buffers and field-sized entries need their own small cap (2 per owner).** ADDRESSED.
  - `src/core/renderCache.js:408-449`: each owner now has separate `lines` and `bulky` maps. `perBulky = 2` by default, and lines keep 24.
  - Marked bulky: `rasteriseHorizon`, `smoothByDistance` and `cutSea` (`src/core/horizon.js:361,366,377`); `cutSea` and the blur (`src/core/composite.js:186,209`). `memoOrCompute` forwards the options (`renderCache.js:473`).
  - The `cameraCurvature` sweep, one owner with many raster keys, is now capped at 2. A `terrainSmoothing` sweep creates a new owner per value: those owners are in the bulky map of `cut`, which holds 2, so at most two smoothed fields (and their buffers) stay reachable.
  - Tests: `renderCache.test.js:491-520` cover eviction with lines untouched, and a 20-value sweep that leaves 2 alive.
- **3. The option-key audit must try type-fitting values and prove it detects a dropped key.** ADDRESSED.
  - `src/core/compositeCache.test.js:252-272`: `valuesFor` gives enums (`mode`, `toneStyle`, `hatchDirection`), arrays for `levels`, both booleans, and numbers 7 and 40.
  - `:297-312`: self-checks remove `mode`, `levels`, `interval`, `toneStyle`, `hatchDirection`, `angle` and `useHillshade` from their key lists and assert that the audit then reports a leak. These cover the reviewer's two named blind spots.
  - The report says the old candidates fail the `mode` and `levels` self-checks. That claim is consistent with the code.
  - Note: the self-check for `mode` uses `streamlines`, where the review named `streamlines-contour`. It still proves the audit detects a dropped enum.
- **4. AGENTS.md "never cancels" corrected for `cancelPending()`.** ADDRESSED. `AGENTS.md:93-98` now says the service never cancels "for a newer one" in normal use, and names the `cancelPending()` exception: it abandons the running job, clears the queue and rejects waiting exports. This matches `src/renderService.js:132-143`.

### Named-risk check: a refused export, and the normal path

- **Refusal surfaces as an error.** `runExport` throws inside the worker's `try`, which posts `{type: 'error'}` (`render.worker.js:137-142`). The service rejects the pending export, because `settle(id,'reject',...)` runs for any non-done reply (`renderService.js:111-113`). `exportToSVG` rejects (`main.js:911`). `doExportToSVG`'s `catch` sets `this.error`, which is `appState.error` because `data()` returns `appState` (`App.vue:806-807`), and it is shown at `App.vue:688-690`. `finally` clears `exporting`. Nothing hangs.
  - Paths that can still refuse:
    - The queued full render fails.
    - Drawing is off: `updateMap` returns after `cancelPending()`, and `lastExport` is still a draft.
    - A new drag starts while the export waits.
  - In all three the user gets "The last render was a draft; render in full before exporting." That is a visible error, not a silent draft download or a hang.
- **The normal path is unaffected.** With no timer pending and `previewDraft` false, the guard is skipped. A non-draft request has `detail === Number(appState.detail)`, so `draft` is false and `assertExportable` passes.
- **The main-thread check was removed, and nothing replaced it.** `exportToSVG` (`main.js:909-917`) has no draft check, as the report says. The worker check is the only refusal, and it sees the right state: `lastExport` after the queued full render has landed.

### New Breakage in the Fix Diff

None Critical or Important.

- Minor: `src/main.js:548`: `draft: detail !== Number(appState.detail)` is true for a full render if `appState.detail` is not a number, because `NaN !== NaN`. For example, the number input might be cleared. Every export would then be refused as a draft. A render with a NaN detail is likely broken anyway, so this is an edge case. `draft && detail !== ...` would be exact.
- Minor: a new drag between the export click and the export running now gives an error instead of an export. This is the correct direction (spec anti-goal), but the message tells the user to "render in full", not to retry. Low impact.
- Minor (from the report): with `previewDraft` true and a full render already in flight, the export asks for one extra full render. It costs one render and is correct.

### Out-of-Scope Observations

None new. The bulky cap keeps at most two smoothed-field owners per cut. The algorithm lines cached under an evicted surface go with it. The report records this as an accepted trade-off.

### Verdict

**Fix round:** All findings addressed, no new Critical/Important breakage.
