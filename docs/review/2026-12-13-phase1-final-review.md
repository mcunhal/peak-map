# Final whole-branch review: engine responsiveness (phase 1)

Range 6193235..579e0bf on `plot-quality-and-horizon`. I left out 8fdfe3d (the LiDAR review doc from another session).
Inputs: the plan, spec Phase 1 (with its Anti-goals and Constraints), the review package diff, the ledger, and the per-task reviews where I needed detail.
I read the diff in four passes and then read the surrounding source: algorithm registry and option reads, `horizonRegion`, the worker's horizon path, `penPlan.orderForPlotting`, App.vue export and drag handlers.
No tests were run. No doubt came up that a focused test would settle better than reading the code: each finding below follows directly from the code paths cited.

## Strengths

- **The coalescing service is clean and small.** `src/renderService.js` has `running`, `queued` and `exportQueue`, and a single `pump()`. Superseded promises settle as cancelled. Late replies for ids that have already settled are ignored by `pending.get(id)` and by the `running.id !== id` guard. The tests cover replacing the queued request, an export waiting for the queue, abandonment, and the outlier timer.
- **There is one presentation path.** `presentResult` (`src/restyle.js`) handles every landed render and every restyle. The worker's `runExport` applies the same `applyPens` and `orderForPlotting` to `lastExport.layers`. The screen and the SVG therefore get pens, order and pen plan from the same pure functions, as spec 1b asks ("never a copy").
- **The restyle-equals-rerender test is the right test.** `src/core/restyle.test.js` runs every algorithm in flat, draped and camera views under both weight modes. Ruling R1 (`widthFromWeight` in horizon's `weighted(pen, 1, id)`) holds up.
- **Cache safety is designed in, not bolted on.** Results are cached before pens and keyed per owner in a WeakMap. `cacheKey` returns null for non-plain data and spells out NaN and Infinity. The defacing test (`does not change the cached lines when layers are made from them`) checks the never-mutate rule directly.
- **The ALGORITHM_OPTION_KEYS table is correct today.** I checked every option the app sends (`main.js` `algorithmOptions`), plus `optionsFor`'s derived `stepSize` and `smoothSteps`, against each algorithm's reads in `algorithms/index.js`, `contours.js`, `streamlines.js`, `hachures.js` and `drainage.js`. I found no read that is missing from its key.
- **The LiDAR freeze is respected.** LiDAR never drafts (`buildRequest`), and its path is otherwise untouched.
- **The timings are recorded honestly.** The drag maxGap is split into the gap during the drag and the gap to the full render after release, and the thin margin is stated (R5).

## Plan and spec alignment (deviations)

- The spec puts the classification "next to `PARAM_INFO`, one field per entry". It lives in `src/renderInputs.js` as lists instead, and the plan sanctions this. Acceptable: the test guarantee the spec actually needs is there.
- The spec lists track file styles as style. The code keeps them as geometry, because tracks with the same pen merge in `buildLayers`. This is justified, and it is the builder's call the spec allows.
- The spec says draped mode is "cached as a whole". Per the plan's recorded refinement, each planar algorithm's groups are cached and the drape walk re-runs. Acceptable.
- The spec says `requestExport` is "unchanged". It now waits for the queue and takes `style`. This is a necessary deviation: without it the export would not match the screen.
- The plan says for Task 6: "The result carries `draft: true` when it was a draft render." It does not. Only `appState.previewDraft` is set, so `exportToSVG` cannot tell it is about to export a draft. See Important 1.

## Issues

### Critical (Must Fix)

None.

### Important (Should Fix) — all four are must-fix before the branch is done

**1. An export in the 250 ms after a slider is released writes the draft geometry to the SVG.**
- File: `src/App.vue:1078` (`endDrag` → `scheduleRender` → `setTimeout(..., 250)` at `:1069`), `src/main.js:907` (`exportToSVG`), `src/renderService.js` `pump()`.
- What is wrong: after release, the full render is only a debounced timer in App. Until it fires, the service has nothing running or queued, so `requestExport` goes straight to the worker. The worker's `lastExport` is the last draft: a quarter of the detail, with fewer lines and a different hachure density. The download carries no hint of this. The on-screen badge says "draft", but nothing tells the user that the *file* is a draft. Plan Review Focus 2 says export must use the newest result, and the debounce slips past it.
- Why it matters: it hits the spec anti-goal "the screen and the SVG disagree without the user being told", and in the worst way: what gets plotted is a degraded file. Releasing a slider and then clicking "Plot-ready SVG" is a natural sequence. The 250 ms is short, but the move from the last slider to the export link is just as short. The same window already existed before this branch for ordinary debounced edits, which then exported the previous render's geometry. Drafts make it much worse.
- How to fix: in `doExportToSVG`, if `this.renderTimer` is pending or `appState.previewDraft` is set, clear the timer and call `updateMap()` before `exportToSVG()`. `requestExport` then queues behind that full render, as designed. Optionally, also carry `draft` on the result as the plan specified, and have `exportToSVG` refuse or flush when `lastResult.draft` is set.

**2. The camera-view buffer cache can hold close to a gigabyte after one slider drag.**
- File: `src/core/horizon.js:722` (`memoOrCompute(cache, field, rasterKey, ...)`) with `src/core/renderCache.js:88` (`perField = 24`).
- What is wrong: one `rasteriseHorizon` entry is five `Float32Array`s of `bw*bh`. On A3 at the default 4 px/mm (about 1600 x 1108 px), that is about 35 MB. Buffer size follows `pxPerMm`, not `detail`, so a draft's buffers are as large as a full render's.
  - `cameraCurvature` (range, 21 steps) is in the raster key but not in `regionInputs` or the field key. Each value it takes during a drag stores another 35 MB entry under the same smoothed field, up to 24 of them, about 840 MB.
  - `terrainSmoothing` (31 steps) does the same through a new smoothed-field owner per value, each one owning its buffers.
  - These entries live as long as the field stays in `fieldMemo` (the two most recent fields). That covers both the draft and the full field, and lasts until the camera moves twice.
- Why it matters: the spec leaves "how the worker caches are bounded in memory" to the builder, but a bound of about 24 x 35 MB per owner is not a reasonable one. Phase 1 makes these drags cheap and frequent, and the spec says "phone usable": a mobile worker will be killed long before this.
- How to fix: give the raster buffers (and, ideally, the field-sized cut and blur results) a much smaller per-owner cap than algorithm lines. One way is a second `createRenderCache({ perField: 2 })` used for the `rasteriseHorizon`, `smoothByDistance`, `cutSea` and blur entries. Another is a per-key-class cap in `memo`. Add a test that a sweep of 20 curvature values leaves at most N raster entries alive (count misses after re-requesting the first value).

**3. The ALGORITHM_OPTION_KEYS audit cannot detect a dropped enum or array option.**
- File: `src/core/compositeCache.test.js:129` (`const candidates = [7, false, 'dots']`), with the bases at `:130`.
- What is wrong: the test says "a key dropped from the table must still be tried, or the check could not notice the drop". Each key is tried, but only with values that some read options ignore:
  - `mode` falls back to `'slope'` for `7`, `false` and `'dots'`, so removing `mode` from `STREAMLINE_KEYS` passes.
  - `levels` is honoured only as an array (`contours.js:197`), so removing it from `CONTOUR_KEYS` passes.
  - Any future string-enum option whose non-default values are not `'dots'` is invisible in the same way.
  I checked the current table and it is correct, so no lines are stale today. The gap is in the guard, and the guard protects a spec anti-goal ("a setting that silently stops applying"). That anti-goal is explicitly about the layer-stack change in Phase 2, where per-layer options will be added and this table edited.
- How to fix: give each key candidates that fit its type. Add arrays (`[100, 300]`) and the known enum values (`'contour'`, `'slope'`, `'fall'`, `'angle'`, `'hatch'`, `'dots'`) to the candidate set. Add a self-check that removing a listed key that is known to be read (`mode` for `streamlines-contour`, then `levels` for `contours`) makes the audit fail. This is cheap, and it turns the comment's claim into a fact.

**4. AGENTS.md says the service "never cancels the running render", but `cancelPending` does.**
- File: `AGENTS.md:93`. Code: `src/renderService.js:132` `cancelPending`, called from `src/main.js:834` when drawing is switched off. It posts `abandon` for the running job, drops the queue, and rejects any waiting export.
- Why it matters: AGENTS.md is the file this repo uses for invariants that "must not be broken". The next agent will rely on "a running job always lands or is abandoned only as an outlier", for example when reasoning about `lastExport` or about an export promise that rejects as "Superseded". The fix is one clause, so there is no reason to ship it inaccurate.
- How to fix: say it never cancels for a newer render, but that `cancelPending()` (drawing switched off) abandons the running job, clears the queue, and rejects waiting exports.

### Minor (Nice to Have) — can wait

1. **The panel is inconsistent after an export followed by a restyle.** `src/main.js:927-936`. The metrics stay optimised because of the `metricsOptimized` guard, while `penPlan` is replaced by the raw plan for the new pens. Either set `metricsOptimized = false` and show the raw metrics, or keep the old plan and mark it stale. This affects only the panel's numbers; the SVG is right. (Task 4.)
2. **Repeated restyles can order tied pens differently from the export.** `src/main.js:930` restyles `lastResult`, which has already been reordered. The worker's `runExport` reorders from `lastExport.layers` in the worker's order. `orderForPlotting` breaks rank ties by first index in its *input*, so after two restyles, layers with equal rank but different colours can end up in a different order on screen and in the panel's pen plan than in the SVG. Fix: keep the landed result and always present from it. (Related to the "tie order" minor from Task 4.)
3. **`planOf(lastRequest)` uses the newest request, not the one that produced the landed result.** `src/main.js:864`, `:930`. Under coalescing these differ: the title, machine and `minStrokeLength` can come from a request that has not landed yet. This is transient, and the newer request lands soon. Keep the request alongside its promise.
4. **The abandon history mixes draft and full durations.** In `src/renderService.js`, after a drag `recentMs` is mostly drafts, so the threshold collapses to the 2 s floor. On heavy sheets, a normal full render of 2 s or more is then treated as an outlier whenever anything is queued. This is no worse than the baseline cancel-on-every-request behaviour. Record drafts separately, or only full renders.
5. **After `cancelPending` the service treats the worker as idle while the old job may still be finishing a synchronous loop.** This only adds latency. (Task 2.)
6. **Exports wait until nothing is running or queued.** In theory they can starve under a continuous stream of renders. In practice the user cannot drag and click at the same time. (Task 2.)
7. **The new behaviour of `cancelPending` (abandon, dropping waiting exports) has no test.** (Task 2.)
8. **The map-view cache is also generous.** Each smoothing value keeps a blurred field-sized surface (2-7 MB), up to 24 per field, each owning its algorithm lines. It is bounded and an order of magnitude below Important 2, but the fix for Important 2 should cover it. (Task 5.)
9. **LiDAR is passed the cache and never hits it.** The UI does not say that phase 1's speed-ups do not apply with LiDAR, which the spec Constraint ("and say so") asks for. The LiDAR panel cannot be reached from the page today (docs/review), so this can wait for the LiDAR decision. (Task 5.)
10. **`compositeCache.test.js` takes about 13 s.** (Task 5.)
11. **A cache hit skips `onProgress`, so the progress messages jump.** (Task 5.)
12. **`renderLog.requestedAt` excludes the time spent in `buildRequest`.** (Task 1.)
13. **The 200-entry cap on `renderLog` has no test.** (Task 1.)
14. **`penWidth` is not coerced at `src/core/layers.js:67`.** `terrainPen.width` can be a string from a `v-model`, while a restyle gives a number. Harmless, because `penKey` and `orderForPlotting` both call `Number()`. (Task 3.)
15. **The restyle tests miss some fallbacks.** The skyline-pen fallback and hatching with `toneStyle: 'dots'` in the camera view are not covered. The compass is covered in `pens.test.js`. (Task 3.)
16. **`same()` in `core/restyle.test.js` ignores `dots`, `penRef` and `widthFromWeight`.** (Task 3.)
17. **Applying a preset or pen profile runs several restyles in one tick.** That is about 14 ms each. Coalesce them in a microtask. (Task 4.)
18. **`describePlot` runs twice for each landed render, once in the worker and once in `presentResult`.** The main-thread cost lands on every draft. (Task 4.)
19. **The machine speeds are `NOT_INPUTS`, so the panel's time estimate stays stale until the next render.** `restyle()` could refresh it cheaply. (Task 4.)
20. **One assertion in `src/restyle.test.js` is weak.** (Task 4, line 63 as reported.)
21. **The drag lifecycle (`onRangePointerDown`, `endDrag`, `draftsRequested`) has no automated test.** Extracting it would make "a full render always follows" testable. (Task 6.)
22. **A comment near `src/main.js` `const drafted` is garbled.** It reads "A draft has no lidar tiles to freeze only when none are loaded". (Task 6.)
23. **`previewDraft` only updates when a render lands.** After a failed render that followed a draft, the badge stays on. That is accurate, because the draft is still on screen. (Task 6.)
24. **The panel's metrics and pen-plan time describe the draft geometry while a draft is on screen.** Only the preview carries the badge. This is transient.
25. **`renderInputs.test.js` scans six named functions only.** It does not scan `horizonSheet`, `currentSheet` or `isHorizon`. The keys those read happen to be classified already.
26. **The split between the gap during the drag and the gap after release comes from a snippet that is not committed.** (Task 7.)
27. **The drag gap target has a thin margin** (442-480 ms against 500). It is recorded, not gated. (Task 7.)

## Deferred-minor triage (ledger)

| Source | Item | Ruling |
|---|---|---|
| T1 | bench comments, settle, timeouts, length detection | Fixed in Task 6 (R4) |
| T1 | requestedAt excludes buildRequest; no test for the log cap | Can wait (Minor 12, 13) |
| T2 | cancelPending untested; service treats the worker as idle after cancelPending; exports wait for full idle | Can wait (Minor 5-7) |
| T3 | penWidth not coerced; restyle test gaps; `same()` blind fields | Can wait (Minor 14-16) |
| T4 | panel inconsistent after export then restyle | Can wait (Minor 1). The screen and the SVG agree on geometry and pens; only the panel figures disagree |
| T4 | several restyles per preset; describePlot twice; tie order; machine speeds; weak assertion | Can wait (Minor 2, 17-20) |
| T5 | **ALGORITHM_OPTION_KEYS audit blind spots** | **Must fix (Important 3).** The table is correct today, but the guard for an anti-goal is weaker than its own comment claims, and Phase 2 edits this table |
| T5 | LRU cap 24 includes field-sized copies | **Must fix for camera buffers (Important 2)**; the map-view part can wait (Minor 8) |
| T5 | LiDAR gets the cache with no hits; test takes 13 s; cache hits skip onProgress | Can wait (Minor 9-11) |
| T6 | drag lifecycle untested; garbled comment; previewDraft only on landing | Can wait (Minor 21-23) |
| T6 | export in the post-release window uses the draft | **Must fix (Important 1).** Promoted: the window is the 250 ms debounce, during which the service is idle. It is not the 0.5-0.8 s the Task 6 reviewer gave: once the full render is queued, the export correctly waits for it |
| T7 | **AGENTS.md "never cancels" overstates** | **Must fix (Important 4).** Trivial, and the statement sits in the invariants document |
| T7 | during-drag/release split not committed | Can wait (Minor 26) |

## Declined to judge

- **LiDAR's own breakages** (Find button, CORS, decoding on every render). The spec freezes LiDAR, and the other session's review covers them.
- **Optimiser behaviour at export** (merging, sorting, simplifying). It is unchanged by this branch apart from receiving the current pens.
- **Whether 150 is the right floor for `draftDetail`, and whether a quarter is the right fraction.** The spec leaves this to the builder.
- **The abandon thresholds (2 s floor, 3x median).** The spec leaves these to the builder. I only flagged the history mixing (Minor 4).
- **The badge's look and position.** Spec 1d asks only for "a small draft marker", and the badge is one.
- **The timing figures themselves.** The ledger accepts the implementer's report (R3, R5), and I did not re-measure.
- **The 90°/89.75 pipeline agreement.** No diff hunk touches the lift, smoothing or pitch logic. The caching in `buildHorizonLayers` keys on the smoothing and the whole raster view, so it cannot change that output (cached equals uncached is tested).
- **The `detail` number input can be typed below its `min='200'`.** In that case `draftDetail` would raise the detail rather than lower it. This comes from the existing input validation and is outside phase 1.

## Recommendations

- Fix Important 1 at the App level (flush the debounce before exporting). That also closes the older non-draft version of the same window.
- For Important 2, split the cache into two tiers ("lines" at 24 per owner, "field-sized and buffers" at 2 per owner) rather than tuning one number.
- When Phase 2 starts editing `ALGORITHM_OPTION_KEYS`, consider deriving each key list from the algorithm's `defaults` plus an explicit `extraReads` list. That makes "forgot to list it" a default-on failure.

## Assessment

**Ready to merge: With fixes**

**Reasoning:** The architecture is sound. Coalescing, the single presentation path for screen and export, and caching before pens all work together, and the restyle-equals-rerender and cached-equals-uncached tests cover the hardest invariants. Four things stand between this and done. An export right after releasing a slider ships the draft. The camera-buffer cache can grow to about 1 GB in one drag. The option-key audit cannot see enum and array options. AGENTS.md misstates the cancel behaviour. Each fix is small.
