# Lettering: click to place, and perspective — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Text items can be placed by clicking on the sheet, and are foreshortened by the view's look-down angle (per-item override).

**Architecture:** `core/text.js` gains an optional absolute position (`at`, mm from the drawable's top-left) and a vertical squash applied after rotation. The squash function is shared with the compass. The worker passes the look-down angle in. `main.js` gets a sheet pick mode that converts a click on the sheet to drawable mm; `App.vue` gets the controls.

**Tech Stack:** Vue 2 SFC, vitest, pure `core/` modules.

**Spec:** `docs/superpowers/specs/2026-12-12-lettering-click-place-perspective-design.md`

## Global Constraints

- `core/` stays pure (no DOM).
- Squash is `max(0.35, sin(lookDown))`, the compass's formula, defined once.
- Tilt only: never rotate text with the map heading.
- Old items (no `at`, no `perspective`) and callers that pass no look-down (symbol labels in `markers.js`) must lay out exactly as before.
- The anchor name for the middle is `'centre'` (not `'center'`).

## Review Focus

- A `perspective` of `''`/`null`/missing means follow the view; `0` is a real number (clamped, floors at the 0.35 squash), not "unset".
- A click in the paper margin, outside the drawable area, lands clamped inside the drawable area.
- Rotated text is squashed after rotation: a 90° label shortens in height, it does not widen.
- Cut-outs follow the squashed text, so no stroke is left sticking out of the clear paper.
- `at` with a non-finite value is ignored (falls back to the anchor).

---

### Task 1: Perspective and `at` in the text core

**Files:**
- Modify: `src/core/compass.js` (export `viewSquash`, use it in `viewProjection`)
- Modify: `src/core/text.js` (`placeText`, `textLayers`, `addTextToLayers`; new `pointOnSheet`)
- Test: `src/core/text.test.js`

**Interfaces:**
- Produces: `viewSquash(lookDown: number): number` in `compass.js`.
- Produces: `placeText(item, drawable, { pad, lookDown })`; `textLayers(items, drawable, { lookDown })`; `addTextToLayers(layers, items, drawable, { lookDown })`. `item.perspective` (number, degrees, or `''`/null/absent) overrides `lookDown`. `item.at = {x, y}` mm from the drawable's top-left replaces the anchor point on the drawable.
- Produces: `pointOnSheet(px, py, target, drawable): {x, y}` — CSS pixel point to mm from the drawable's top-left, clamped to the drawable, rounded to 0.1 mm. `target` is `{x, y, width, height}` in the same pixel frame as `px, py`.

- [ ] **Step 1: Write failing tests** in `text.test.js`: 
  - squash: `placeText({text:'MIDDLE',size:6,anchor:'centre'}, drawable, {lookDown:30})` has height ≈ 0.5 × the same call with `lookDown:90`, same width; the centre y is unchanged.
  - `perspective: 90` on the item beats `lookDown: 30`; `perspective: ''` follows `lookDown`; `perspective: 0` squashes to the 0.35 floor.
  - no `lookDown` and no `perspective` equals today's output (`toEqual` against a `lookDown: 90` call).
  - rotation 90 with `lookDown: 30`: the text's height stays at its full length ×0.5 only on the vertical run (assert `maxY-minY` of rotated 'LONG LINE' is ≈ 0.5 × its unsquashed `maxY-minY`, and `maxX-minX` is unchanged).
  - cut-outs cover their strokes with `lookDown: 30` and `rotation: 30` (reuse the `pointInPolygon` check).
  - `at: {x: 50, y: 40}`, `anchor: 'top-left'`, drawable `{x:10,y:10,...}`: `minX` ≈ 60, `minY` ≈ 50 (within the glyph's side bearing, use `toBeCloseTo(…, 0)`); with `anchor: 'centre'` the block's centre is at (60, 50); `dx: 5` shifts it by 5; `at: {x: NaN, y: 1}` falls back to the anchor.
  - `textLayers(items, drawable, { lookDown: 30 })` squashes (layer polylines' height shrinks).
  - `pointOnSheet(150, 250, {x:100,y:200,width:100,height:200}, {width:190,height:277})` → `{x: 95, y: 69.3}`; `pointOnSheet(0, 0, …)` → `{x: 0, y: 0}`; a point past the far corner → `{x: 190, y: 277}`.
- [ ] **Step 2: Run** `npx vitest run src/core/text.test.js` — expect the new tests to FAIL.
- [ ] **Step 3: Implement.** `viewSquash(lookDown)`: `Math.max(MIN_SQUASH, Math.sin(clamp(lookDown,0,90)·π/180))`, `NaN`/non-number → 1. In `text.js` add `textSquash(item, lookDown)` (not exported unless needed): a perspective that is a finite number and not `''`/null wins, otherwise `lookDown`. In `placeText`, the `to()` transform multiplies the rotated y offset (`lx*s + ly*c`) by the squash. `at` is used when both `x` and `y` are finite numbers. `pointOnSheet`: `x = (px - target.x) / target.width * drawable.width`, same for y with heights, clamp to `[0, size]`, round to one decimal.
- [ ] **Step 4: Run** `npx vitest run src/core` — all PASS (compass and markers tests unchanged).
- [ ] **Step 5: Commit** `feat(text): perspective squash and absolute placement in the text core`.

### Task 2: Worker passes the look-down angle

**Files:**
- Modify: `src/worker/render.worker.js:385` (map view, pass `{ lookDown: 90 }`) and `:581` (camera view, pass `{ lookDown: camera.pitch }`)

**Interfaces:**
- Consumes: `addTextToLayers(layers, items, drawable, { lookDown })` from Task 1.

- [ ] **Step 1:** Edit both call sites.
- [ ] **Step 2: Run** `npx vitest run` — all PASS.
- [ ] **Step 3: Commit** `feat(worker): lettering follows the look-down angle`.

### Task 3: Sheet pick mode and the controls

**Files:**
- Modify: `src/main.js` (`pickSheetPoint`, shared cancel, wire onto `appState` beside `pickPoint`)
- Modify: `src/App.vue` (Lettering controls, `pickText`, `clearPlace`, new-item defaults)
- Modify: `src/paramInfo.js` (`textItems` help), `AGENTS.md` (note the new item fields)

**Interfaces:**
- Consumes: `pointOnSheet` from Task 1; `lastTarget`, `lastResult.page.drawable` in `main.js`.
- Produces: `appState.pickSheetPoint(done: ({x, y}) => void): boolean` (false if there is no sheet drawn yet); `cancelPick` also ends it. Escape cancels.

- [ ] **Step 1:** `pickSheetPoint` listens for the next map click, converts `event.originalEvent.clientX/Y` minus the preview canvas's bounding rect through `pointOnSheet(…, lastTarget, lastResult.page.drawable)`, calls `done`. Unlike `pickPoint` it does not hide the preview canvas. Escape (a `keydown` listener removed in `cancelPick`) cancels.
- [ ] **Step 2:** In `App.vue`, per text item: a link "place on sheet" / "now click the sheet (cancel)" / when `item.at` is set "move" plus "unplace"; a `perspective` number input (placeholder `view`, title explains: empty follows the view, 90 is flat); an extra "add text on sheet" link that adds an item then starts the pick. New items get `at: null, perspective: ''`; clicked items get `anchor: 'centre'` set with the position. Use `this.$set` for `at` so old items stay reactive. The anchor select's title reads "which part of the text sits on the spot" while `at` is set.
- [ ] **Step 3:** Update the `textItems` help in `paramInfo.js` and the item fields in `AGENTS.md`.
- [ ] **Step 4: Verify in the app** with the dev server: place a title in the map view and in the camera view and confirm it lands under the cursor (numerically, via `item.at` against the click); in the camera view confirm lettering is foreshortened, and perspective 90 flattens it. `npx vitest run` passes.
- [ ] **Step 5: Commit** `feat(lettering): click to place on the sheet, per-item perspective`.
