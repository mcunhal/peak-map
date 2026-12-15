# Fly the camera (roadmap phase 4b) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Besides today's camera aimed at the map centre, there is a camera you fly. You set its position, its altitude above sea level, its heading and look-down, and its lens. It is never under the ground.

**Spec:** `docs/superpowers/specs/2026-12-13-erzberg-lessons-roadmap-design.md`, "Phase 4b: fly the camera". Read it, AGENTS.md (especially "Frame mode" and the Frame traps), and `docs/superpowers/plans/2026-12-14-frame-mode.md` first.

## The interface every task shares

Camera settings, as `cameraSettingsFor` returns them and the worker reads them, gain `altitudeReference: 'target' | 'sea'`. Default `'target'`: today's meaning, untouched, so the goldens do not move.

With `'sea'`:

| Field | Meaning |
|---|---|
| `lng`, `lat` | The camera's foot |
| `altitude` | The eye, in metres above sea level |
| `heading` | Degrees from north |
| `pitch` | Look-down, `[0, MAX_PITCH]`; level is allowed |
| `fov` | From the lens |
| `targetAhead`, `targetLng`, `targetLat`, `frameWidth` | Not set by the caller |

`flyGeometry({ camera, groundFoot })` in `src/frame/flyCamera.js` (pure) returns `{ eye, lifted, targetAhead, target, frameWidth }`:
- `eye = max(altitude, groundFoot + 10)`, and `lifted` says whether it was raised.
- `targetAhead = (eye - groundFoot) / tan(pitch)` when `pitch > 0`, capped at `maxDistance`; otherwise `null`. This is where the axis meets level ground at the foot's height.
- `frameWidth = 2 · hypot(targetAhead, eye - groundFoot) · tan(fov/2)`, or `null`.

The worker and Frame both call it, so they agree.

Every horizon result reports `camera: { eye, ground, lifted }`. `eye` is the eye height used and `ground` is the exaggeration base (`groundUnderCamera`).

## Global Constraints

- Same as the Frame mode plan: `core/` pure, `three` only in `scene.js`, millimetres on paper, metres on the ground.
- Never touch `src/__fixtures__/`.
- `./node_modules/.bin/vitest run` takes about 4 minutes; give it a long timeout or run it in the background.
- `cameraMode: 'map'` must behave exactly as today. Its tests and the goldens pass unchanged.
- Branch `fly-camera`. Do not push. Commits end with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Check UI at 1400 px and 390 px.

## Review Focus

1. **Never under the ground.** Lowering the altitude, panning, flying, the panel, and a raw worker request (spec, "Correctness tests").
2. **Place camera from map does not move the picture.** Its corners agree within 0.5 mm.
3. **`frameCamera` still agrees with `rasteriseHorizon`** within 0.5 mm, with `'sea'`.

---

### Task 1: The worker flies (core and worker)

**Files:**
- Create `src/frame/flyCamera.js` and `src/frame/flyCamera.test.js`.
- Modify `src/core/horizon.js`, `src/core/sheet.js`, `src/worker/render.worker.js` and `src/frame/frameCamera.js`.
- Add tests in `src/core/horizon.test.js` and `src/frame/frameCamera.test.js`.

- [ ] **Step 1:** Tests for `flyGeometry`:
  - the lift;
  - `targetAhead` at pitch 30 and 89.5, and `null` at 0;
  - `frameWidth`;
  - the `maxDistance` cap.
- [ ] **Step 2:** `rasteriseHorizon`: with `options.eye` given, use it as the eye (with `ground` still from `groundUnderCamera`). Return `eye` and `ground` as today. A test checks that the same field with `eye = ground + altitude` gives identical buffers to today's call. The `'target'` path stays byte-identical, and the goldens pass.
- [ ] **Step 3:** Worker, horizon render with `'sea'`:
  1. Read the ground at the foot from the tiles. Add `groundAtPoints(source, points, zoom)` in `src/dem/` (pure apart from `loadTile`, which is injected), with a test using a fake loader.
  2. Call `flyGeometry`.
  3. Fill in `targetAhead`, the target and `frameWidth`.
  4. `planCameraView`.
  5. Render with `eye`.

  Report `camera: { eye, ground, lifted }` on every horizon result, for `'target'` too.
- [ ] **Step 4:** Worker job `type: 'ground'`, `{ sourceId, points: [{lng, lat}] }`, returns heights in metres, or null where there is no data. `renderService.requestGround(points)` is superseded like `requestFrame`, and is tested with the fake worker.
- [ ] **Step 5:** `frameCamera` accepts `eye` (absolute) instead of `ground + altitude`. Extend the `rasteriseHorizon` agreement test with `'sea'`, a lifted eye, pitch 0 and pitch 89.5.
- [ ] **Step 6:** Full suite and build. Commit: `feat: the worker flies a camera set above sea level`.

### Task 2: The fly camera in the state and the request

**Files:**
- Modify `src/frame/flyCamera.js`, `src/frame/frameState.js`, `src/appState.js`, `src/main.js`, `src/renderRequest.js`, `src/paramInfo.js` and `src/renderInputs.test.js`.

- [ ] **Step 1:** `appState.cameraMode` is `'map'` by default. `appState.flyCamera` is `{ lng, lat, altitude, heading, lookDown, focalMm }`, or null.
  - `focalToFov(f) = 2·atan(36/(2f))`, and `fovToFocal` is its inverse. The lens is clamped to the fov limits `MIN_FOV` and `MAX_FOV`.
  - Tests: a round trip; 50 mm gives a field of view of about 39.6°.
- [ ] **Step 2:** `cameraSettingsFor` in fly mode builds the `'sea'` settings from `flyCamera`, with `lookDown` capped at `MAX_PITCH`. `main.js` `cameraSettings()` and `isHorizon()` follow: a fly camera is always the horizon pipeline. `renderInputs.test.js` must still classify every request key.
- [ ] **Step 3:** `placeFromMap(lastHorizonResult, mapCameraSettings)` gives the fly camera:
  - the foot as position;
  - `altitude = result.camera.eye`;
  - `heading`;
  - `lookDown = pitch`;
  - `focalMm = fovToFocal(fov)`.

  `main.js` `placeCameraFromMap()` runs a true render of the current map framing first, if the last one is stale (reuse `prepareExport`'s logic), then places.

  Test: the request built from the placed fly camera, given the reported eye, projects the sheet's footprint corners onto the same page points as the map camera, within 0.5 mm. Use `frameCamera` on both.
- [ ] **Step 4:** `paramInfo` entries for the camera position, altitude ASL, heading, look-down and lens, and `cameraMode`. Keep `paramInfo.test.js` green.
- [ ] **Step 5:** Full suite. Commit: `feat: a fly camera in the settings and the request`.

### Task 3: Frame flies

**Files:**
- Create `src/frame/flyGestures.js` and its test.
- Modify `src/components/FrameView.vue`, `src/frame/frameState.js` and `src/frame/frameKey.js` as needed.

- [ ] **Step 1:** Pure `applyFlyGesture(camera, gesture, { groundAt })` covers:
  - `look {dx, dy}`: heading and lookDown, with the same signs and rates as `applyGesture`;
  - `move {dx, dy, metresPerPx}`: over the ground, relative to the heading;
  - `fly {deltaY}`: forward or back along the heading, by a fraction of the height above the ground, so it is fast high up and slow low down;
  - `climb {deltaY}`;
  - `lens {focalMm}`.

  After every gesture, `altitude = max(altitude, groundAt(lng, lat) + 10)`, and the result records `lifted`.

  Tests cover:
  - each gesture;
  - lowering stops at ground + 10;
  - moving onto a hill lifts the camera;
  - moving back off it keeps the lifted altitude;
  - a `groundAt` returning null leaves the altitude alone.
- [ ] **Step 2:** FrameView in fly mode:
  - **Gestures:** drag looks; right-drag or two-finger drag moves; wheel or pinch flies; shift-wheel climbs.
  - **`groundAt`:** from the frame result, near field then far ring (`groundAt` in `frameState.js`).
  - **Readout:** altitude, height above ground, heading, look-down, lens, and "lifted" when it was.
  - **Lens presets and a slider; an altitude slider** for phones.
  - **Frame jobs** still follow `needsFrameJob`. The frame area is computed from the fly camera's footprint and foot.
- [ ] **Step 3:** Browser check:
  - Fly into the highest hill in view at a low altitude and confirm the camera lifts.
  - Lower it with the slider and confirm it stops.
  - Change the lens and confirm only the lens changed.
  - Take screenshots at 1400 and 390.
- [ ] **Step 4:** Commit: `feat: fly the camera in Frame view`.

### Task 4: The map and the panel with a fly camera

**Files:** modify `src/main.js`, `src/App.vue`, `src/components/stages/TerrainStage.vue` (or wherever the camera settings are) and `src/settingsIndex.js` with its test.

- [ ] **Step 1:** Map in fly mode:
  - A camera marker at the foot, plus the existing footprint wedge.
  - Panning the map moves the camera by the same ground offset.
  - Rotating the map sets the heading.
  - Zooming the map changes only the map.
  - The map's pitch stays 0 in fly mode (no lean preview).
  - Leaving Frame centres the map on the aim point, or on the foot when the axis meets no ground.
  - True renders follow `flyCamera` changes; map moves that only zoom do not re-render.
- [ ] **Step 2:** Panel:
  - A Camera mode switch: "Aimed at the map centre" / "Fly".
  - In fly mode, five editable fields (position as decimal lat and lng, altitude m ASL, heading, look-down, lens mm) and **Place camera from map**.
  - Typing an altitude below ground + 10 shows it raised, using `requestGround` for the foot.
  - Each field has its (i). `settingsIndex` finds them, and its test reads the stage file.
- [ ] **Step 3:** Browser check at 1400 and 390:
  - Place from map, then check that the true render does not move. Measure it with the band-shift check in `/tmp/pmsmoke/cmp2.cjs`; the shift must be (0, 0).
  - Pan the map and check the camera follows.
  - Type an altitude under the ground and check it is raised.
- [ ] **Step 4:** Full suite and build. Commit: `feat: the map and the panel fly the camera`.

### Task 5: Docs and gate

- [ ] **Step 1:** AGENTS.md: the fly camera (`altitudeReference`, `flyGeometry`, the ground job, the clamp everywhere). README: how to fly.
- [ ] **Step 2:** Run the full suite and the build. Confirm the fixtures are untouched and `three` is still in its own chunk.
- [ ] **Step 3:** Commit: `docs: fly the camera`.
