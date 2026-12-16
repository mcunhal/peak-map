# Techniques from erzberg's catalogue (roadmap phase 5) Implementation Plan

**Goal:** Five new techniques in the layer stack, in the spec's order: curvature
streamlines, cast shadow hatch and shadow line, engraving cross-hatch, rock and
scree, ridge and valley lines.

**Spec:** `docs/superpowers/specs/2026-12-13-erzberg-lessons-roadmap-design.md`,
"Phase 5". Read it and AGENTS.md first. The formulas are erzberg's
(<https://github.com/sorny/erzberg>, MIT, read at 7c4c035): `docs/Draw-Modes.md`
§9, §10, §12, §13, §14, §33, §34, §36, and `src/utils/builders/lines.js`,
`light.js`, `tone.js` and `src/utils/sunHours.js`. Every file that ports one
says so in its header, with the licence.

## The interface every task shares

**A technique may have more than one pen.** The model and the UI already allow
it (`layer.pens` is by slot, `resolvePen` reads `layer:<id>/<slot>`,
`frameCompose` collects every slot). The parts that assumed one slot are
`layerRecord`, `layersFromGroups` (composite) and `emitParts` (camera view).

- A group may name a `slot`. It is drawn with that slot's pen and carries
  `penRef: layer:<id>/<slot>`.
- A group with **no `weight`** is unweighted: its own pen's width, one pass.
  A group with a weight behaves as today (passes or a wider pen).
- The first slot of a technique is its id. Further slots are `<id>-<name>`.
- `layerRecord(layer).penFor(slot)` and `.penRefFor(slot)`; `pen` and `penRef`
  stay as the first slot's, so every existing technique is unchanged.

**Sizes.** New millimetre options go in `MILLIMETRE_OPTIONS` (composite). The
camera view's generic path converts the same table for any key the layer
carries, so the two views agree. The old six keys keep their old handling.

**Camera view.** Every new technique goes through the generic path (computed on
the ground, kept where seen). Options that only make sense in plan view (a fixed
hatch angle) are hidden there (`showIf` with `c.horizon`). The generic path
passes `cameraView: true`, and those techniques use their form-following
strokes instead.

**Each technique** gets: a registry entry (family, pen slots, schema, defaults
in samples), its `ALGORITHM_OPTION_KEYS` list, new internal keys in
`INTERNAL_OPTION_KEYS`, `PARAM_INFO` entries for every schema `stateKey`, a
glyph, a `layerSummary` phrase, tests on synthetic fields, and a
`docs/algorithms` page. New option keys must not collide with an existing key
of a different meaning (AGENTS "Name collisions in the options bag").

## Tasks

1. **Multi-pen groups.** `layerRecord`, composite, camera view; the metadata
   test allows several slots; tests that a slotted group gets its slot's pen and
   penRef in both views and that restyle re-colours it. No golden moves.
2. **Curvature streamlines** (`curvature`, family lines). Hessian of the surface
   blurred by `curvatureScale` mm; the direction is the eigenvector of the
   larger (across form) or smaller (along form) |λ|, interpolated as a tensor
   so it has no sign to flip. Jobard–Lefer through `evenlySpacedStreamlines`,
   which learns to take a direction field. Strength is max |λ|; ground under
   `curvatureThreshold` of its 98th percentile is left white.
3. **Cast shadow** (`cast-shadow`, family shading; pens: hatch, line). The sun
   sweep of erzberg §34 generalised to non-square cells that vary by row: lit
   = not blocked and facing the sun. Exaggeration is the hillshade's
   (`HILLSHADE_Z_FACTOR`), azimuth the sheet's, altitude a layer setting
   (`shadowAltitude`, default 30°). The line is the half level of the lit field
   blurred by about a sample; the hatch fills inside it, along the contours or
   at a fixed angle.
4. **Engraving cross-hatch** (`cross-hatch`, family shading; four pens, one per
   direction). Darkness is `computeDarkness` from the one light. Direction k of
   L draws where darkness ≥ (k+1)/(L+1). Form strokes (contour, fall line, ±45°
   from the fall line) by default, or straight rules at angle + {0, 90, 45, 135}.
5. **Rock and scree** (`rock-scree`, family rock; pens: rock, scree). Slope in
   ground degrees: at least `cliffSlope` gets a downslope stroke, seeded
   wobble, longer on steeper rock; `screeSlope` to `cliffSlope` gets dots whose
   chance rises toward the cliff. Seeded, so a sheet draws the same twice.
6. **Ridge and valley lines** (`ridges-valleys`, family lines; pens: ridges,
   valleys). Hessian of the surface blurred by `featureScale` mm: ridge
   strength −λ₁, valley λ₂, kept where they are a maximum across the line
   (non-maximum suppression along the eigenvector) and the topographic
   position index agrees (high ground for ridges, low for valleys). Hysteresis
   between `featureThreshold` and half of it, chained into polylines, smoothed,
   short ones dropped.
7. **Docs** (Sonnet agent): a page per technique in `docs/algorithms`, the
   README table, generator panels.
8. **Cross-view tests** (Sonnet agent): each technique in the flat view,
   draped, and the camera view (spans the sheet), and cache-key coverage.
9. Panel lists that name lit or weighted techniques read the registry instead.
   README and AGENTS updated. Merge to master, deploy.

## Gate after each task

`./node_modules/.bin/vitest run` (all of it) and `npm run build`, run by the
orchestrator, never taken from a delegated report.

## Not in this phase

- Geomorphons, prominence, map grid (spec item 6, "later").
- Adding rock and scree to the Swiss preset: the request snapshot
  (`src/__fixtures__/requests`) is never regenerated, and the preset's
  technique list is part of it. That needs the user's call.
