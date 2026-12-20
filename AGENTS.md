# Notes for agents

Read this before changing anything. It records the shape of the code and the
traps that cost real time to find, most of which look like working code.

Human-facing docs are in `README.md`. The original design is in
`docs/superpowers/specs/2026-08-28-peak-map-plotter-design.md`, which is accurate
about intent but predates several decisions recorded here.

## What this is

A fork of `anvaka/peak-map` rebuilt to produce plot-ready SVG. Upstream computed
everything in browser pixels; this computes in millimetres on a sheet of paper.
Deployed as a static-assets-only Cloudflare Worker at `maps.ai-forged.uk`.

## The pipeline

```
DemSource ──tiles──▶ HeightField ──▶ algorithm ──▶ polylines (field samples)
                          │                              │
                     Region (4 corners)             PageMapper
                          │                              │
                     GPX tracks ─────────────────▶ LayerSet (millimetres)
                                                         │
                                              Optimizer ──▶ SvgWriter
```

Everything in `src/core/` is pure: no DOM, no MapLibre, no canvas. That is what
lets the algorithms be tested against synthetic terrain and run in a worker. Keep
it that way — if you need the DOM in `core/`, the design is wrong.

The whole pipeline runs in `src/worker/render.worker.js`, off the main thread,
because dense algorithms take seconds.

There is one camera, aimed at the map centre, and two pipelines behind it.
`lookDown` (degrees below level, 1–90) picks between them: at 90 the sheet is
the **map view** above, the sheet seen from above with relief lifted off it;
below `MAX_PITCH + 0.25` (89.75) it is the **camera view**, internally still
"horizon" (`request.view === 'horizon'`), the land seen from an aircraft, from
nearly straight down to low and level with the horizon on the sheet. The map
zoom sets the framing (ground metres across the sheet at the map centre),
`cameraAltitude` sets only how strong the perspective is, and the lens is
derived from the two (`cameraForTarget`, clamped 1.5–120°; the panel warns when
it clamps). By default (`cameraAuto`) the altitude is not the user's at all:
`autoAltitude` gives the one that holds a 45° lens at the current zoom. A fixed
8 km default had pinned the lens at 120° from about 40° of look-down, so the
sheet showed less than the zoom framed. The MapLibre pitch is the same angle, `90 - lookDown`, synced both
ways and capped at 85. The camera view runs its own pipeline:

The outline on the map is `sheetFootprint`: the sheet cast onto level ground at
the aim point. Do not draw the region's `outline` there: it is the ground
*sampled*, padded for relief, and at 20° from 8 km it started 3.7 km too close
at half the width. `sheetFootprint.test.js` holds it against the rasteriser.

```
camera (map centre, map bearing) ──▶ horizonRegion (pivot lines; rows = log distance from the pivot)
        ──▶ HeightField ──▶ smoothByDistance ──▶ rasteriseHorizon (z-buffer: FX FY Z D ZC)
        ──▶ isolines of the buffers = every layer ──▶ Optimizer ──▶ SvgWriter
```

See `src/dem/horizonRegion.js` and `src/core/horizon.js`. It has no over-plot
by design. Its compass is not on the ground: `viewProjection` turns the rose to
the heading and squashes it by the look-down angle, never below 0.35, because
true ground perspective in a corner is a sliver near the horizon.

**Symbols are placed by the pipelines and drawn by `core/markers.js`.** Each
pipeline reports where a point lands and whether it can be seen
(`onPoints` in `composite.js`, `points` from `buildHorizonLayers`); both give
`{x, y, visible, elevation}` in millimetres, or null. Both visibility tests are
deliberately looser than a track's, by half a millimetre: a symbol usually marks
a summit, which strictly tested hides itself. Order on the sheet is compass,
symbols, text, each clearing what is under it.

**Lettering variables are filled in the worker** (`core/variables.js`), after
the elevation is loaded, so they describe the sheet actually drawn. `core/text.js`
and `core/markers.js` carry the fonts: the panel imports only `symbols.js`,
`variables.js` and `coordinates.js`.

**The two pipelines must agree at 90°.** Three things make the switch at 89.75
invisible, and each must be kept: Relief height carries into the camera view as
a screen-space lift (`liftMmPerMetre`, `liftBase`) faded by `liftWeight` — full
at 90, half at 60, none at 30 and below, and only where the map view would lift
(ridge lines or drape); terrain smoothing is sent in paper millimetres and
converted to ground metres at the map centre's scale (`frameWidth /
drawable.width`); and a high camera is near-orthographic. Fading the lift by
60° instead left a trough of flat-looking relief between 90 and 30.

**Responsiveness notes (three things the code relies on).**
- Which settings restyle and which re-render is decided by the lists in
  `src/renderInputs.js` (`GEOMETRY_INPUTS`, `DEEP_INPUTS`, `STYLE_INPUTS`,
  `PREVIEW_INPUTS`, `NOT_INPUTS`). `renderInputs.test.js` reads `main.js` and
  fails on any request key in none of them, so a new key must be classified.
- In normal use the render service never cancels the running render for a newer
  one. It lets that job finish, keeps at most one request queued (a newer one
  replaces it), and only sends `abandon` for a job far slower than usual
  (`renderPolicy`). The exception is `cancelPending()`, which `main.js` calls when
  drawing is switched off: it abandons the running job, clears the queue and
  rejects any waiting exports. The worker handles
  `abandon` only when the job reaches an `await`, so a long synchronous
  algorithm loop runs to its end first.
- Cached algorithm output and camera buffers (`src/core/renderCache.js`) are
  shared by every later render: never mutate them, copy or only read. Pens are
  applied after the cache. The per-algorithm option table `ALGORITHM_OPTION_KEYS`
  in `src/core/composite.js` must list every option an algorithm reads, or its
  cache key ignores a change and its lines go stale.
- **TRAP: geometry in a cache key is rounded.** MapLibre never gives back the
  same camera twice: an unmoved sheet's corners and camera differ in the 12th
  digit after a trip through the other view, or between a draft and its full
  render. Exact keys never matched, so every view switch re-sampled the
  elevation and rasterised the camera buffers again, whatever the cache size.
  The worker's field keys and the camera view's `regionKey` go through
  `cacheKey(…, { precision: GEOMETRY_PRECISION })`. A new key made from where
  the sheet is must do the same. The worker keeps its fields (`fieldMemo`) in a
  byte-bounded memo: 600 MB by `sizeOf` (typed-array bytes, polylines at 16 bytes
  a point), at most 16 fields, least recently used out first, a single oversize
  field kept alone. Draft and full fields of each view, and several framings,
  survive; do not go back to a count of four.

## The layer stack

What is drawn on a sheet is a list of layers, not a set of ticked algorithms.
`appState.layers` is `[{ id, technique, name, enabled, options, pens, mask }]` in
plot order (index 0 plots first), built by `src/layers.js` (`newLayer`,
`duplicateLayerAt`, `moveLayer`, `deleteLayerAt`). `nextLayerId` hands out `L1`,
`L2`, ... and an id is never reused: cache keys, pen refs and output ids all hang
off it, so a deleted layer's id must not come back as a different layer.

- **Output ids.** Every group a layer makes is `<name>@<layerId>`, built by
  `layerRecord().outId` in `core/layerRecords.js`; a band suffix goes before the
  `@` (`contours-near@L3`). Two layers of one technique make groups with the same
  names, so without the suffix they would collide.
- **Pen refs.** `penRef` is `layer:<id>/<slot>`; the slot is the technique's
  pen slot (the first, unless the group names another; see below). This is what `resolvePen` and
  the restyle path read. The old `algorithm:<id>` refs are still produced by
  `layersFromLegacy` (a list of technique ids, one shared option bag), which core
  tests use to prove the output is byte-identical to before layers existed. The app
  itself never takes that path.
- **A technique may have several pens.** Its first slot is its id, further
  slots are `<id>-<name>` (`cross-hatch-2`, `rock-scree-dots`). A group that
  names a `slot` is drawn with that slot's pen at its own width, in one pass,
  under `penRef` `layer:<id>/<slot>`: `layerRecord().penFor(slot)` and
  `penRefFor(slot)`, read by `layersFromGroups` (composite) and `emitParts`
  (camera view). Such a group has **no `weight`**. Weight is the other way to
  vary a line: one pen drawn heavier by passes or a wider pen. Do not give a
  slotted group a weight, or "Heavier lines by" draws it three times.
  `multiPen.test.js` holds both views and the restyle.
- **`skylinePen`** is the camera view's skyline and belongs to the sheet, not to
  a layer, so it is in `appState` and in `request.pens.skyline`.

### Sheet settings and layer settings

`core/layerOptions.js` splits settings three ways. `SHEET_OPTION_KEYS`
(`heightScale`, `oceanLevel`, `occlude`, `smoothing`, `azimuth`) are one value for
the sheet: every technique reads the same ground and the same light, and
`oceanLevel` is cut from the field once. `PEN_DEFAULT_KEYS` (`spacing`,
`dotSpacing`, `dotLength`) are what the pen can physically draw: the sheet holds a
default, a layer may override it. Everything else is a schema key and lives in
`layer.options`. `request.sheetOptions` carries the sheet's, and
`optionsForLayer(sheetOptions, layer)` lays the layer's on top. The technique's
registry `defaults` go underneath later, in composite's `optionsFor`.

Ridge-line `rowCount` is shared on purpose. The camera view hatches between depth
rows, read from the options of the layer being drawn. Before layers one shared bag
gave every technique the ridge lines' count, so shading hatched at the ridge
lines' density. `layersFor()` in `renderRequest.js` keeps that: a non-ridge layer
takes the `rowCount` and `ridgeSpacing` of the first enabled ridge-line layer, or
60 and none when there is no such layer. Remove that and every golden's camera
sheets change density.

### Restyle versus re-render

`layerGeometryKey(layers)` (`core/layerKey.js`) is what decides. It leaves out each
layer's `pens` and `name` and nothing else, so id, technique, enabled, options,
order and **mask** all need a render, and a pen colour or a rename restyles the
last result without the worker. Anything you add to a layer that does not change
geometry has to be excluded there, or it costs a render per keystroke.

### Masks

`layer.mask` is `null` or `{ mode: 'include' | 'exclude', elevation: [min, max],
slope: [min, max], polygons: [[ [lng, lat], ... ], ...] }`. Blank bounds are open
ends. `maskCriteria` returns null for a mask that limits nothing, and
`maskForRequest` turns that into no `mask` key at all, so the request of an
unmasked layer is what it was before masks. That includes a mask whose only
criterion is polygons that cannot be placed (off the region, or behind the
camera): it must limit nothing, or an exclude mask would rule out the whole sheet.

`maskBitmap(field, surface, mask, groundCellSize, region)` gives one byte per
sample (1 = draw); `maskedField(surface, bitmap)` is a copy with the masked samples
set to nodata. Both are in `core/mask.js`.

- **Map view.** The layer's technique is drawn from the masked copy, so no
  technique knows about masks (they all handle nodata already). The copy is cached
  under the surface as `mask:<cacheKey>` in its own allowance (`perMask`, 16 per
  surface), not the BULKY one. The copy is also the owner its lines are cached
  under, so an edited mask is a different owner and never finds the old lines.
- **TRAP: the allowance.** In BULKY (now four per surface) a fifth masked layer
  would evict the first on every render, taking its lines with it: every masked
  layer was drawn again on every change, however unrelated. One copy is in use
  per masked layer, so the mask allowance (16) has to cover a whole sheet of
  them, and masks stay out of BULKY. Each surface also has a byte budget
  (`maxBytes`, 600 MB in the worker) across lines, bulky and mask entries
  together, oldest first, the newest entry always kept; the counts are the
  backstop when `sizeOf` under-counts.
- **TRAP: `rangeFrom`.** The copy carries `rangeFrom`, the surface it was cut
  from, and `computeRange` follows it. Without it the range is that of the
  surviving samples: auto contours re-space their levels and ridge lines rescale
  under a mask, so include plus exclude of one band stops adding up to the plain
  layer. A mask only takes lines away; it must never change the ones that remain.
- **Camera view.** Techniques draw unmasked and the pixel polylines are clipped
  in `toBands` (`core/horizon.js`) through the screen buffers `FX`/`FY` (the field
  sample each pixel shows), so lines are cut where the mask begins, not dropped.
  A pixel with no ground is let through, which keeps the ends of a line. The
  bitmap is cached under the field as `mask:<cacheKey>`.
- **Never masked:** the skyline, and whatever is drawn after the layers.
- **Draped** (map view, `drape` on): the relief the drapes hang on is the first
  ridge-line layer, and it ignores its mask, because it also hides the drapes
  behind it and a masked relief would stop hiding things. Without tracks a masked
  relief layer is drawn normally; with tracks it keeps the tracks (hidden by the
  whole terrain) and takes its own lines from the masked surface.

### The panel

`src/App.vue` is now the shell: the map, the rail and the render watchers. The
panel is six stage components in `src/components/stages/` (`AreaStage`,
`TerrainStage`, `LayersStage`, `OverlaysStage`, `SheetStage`, `OutputStage`) plus
`panelMixin.js`, listed in order in `src/panelStages.js` (`PANEL_STAGES`; the rail
on desktop, tabs on a phone; `appState.panelStage` is the current one). The
layer UI is in `components/layers/` (`LayerRow`, `LayerEditor`, `AddLayerSheet`
with one tile per technique, grouped by family, glyphs in `techniqueGlyphs.js`).

**TRAP: a stage must not declare its own `data()`.** `panelMixin` gives every
stage `data() { return appState; }`; Vue merges a component's own `data()` with
the mixin's into a new object of *copies*, and from then on the stage's writes
never reach `appState`. Nothing errors; the panel just stops driving the map.
Panel state goes in `appState`. `stages.test.js` guards this. The render watchers
live in `App.vue` and must stay there, once.

The settings search is `SettingsSearch.vue` over `settingsIndex.js`, which lists
every sheet setting with an (i) and every option of every current layer, and names
the stage (and layer) that holds the control so the panel can open it, scroll to
it and flash it. `SETTING_STAGE` maps each sheet setting to its stage and is kept
in step with the stage files by `settingsIndex.test.js`, which reads every literal
`<param-info k='...'>` out of `stages/*.vue`: add a setting to a stage and the
test fails until the map agrees. `MASK_KEYS` are the mask settings, found at each
layer's mask heading.

Drawing a mask area is `mapPolygon.js`, plain data (a session
`{status, vertices}`, every step returns a new one, so it is tested without a
map), wired to clicks by `drawPolygon`, `finishPolygon` and `cancelPolygon` in
`main.js`. Those are put on `appState` (`appState.drawPolygon = ...`) so a stage
can call them without importing the map. Double-click or a click on the first
corner closes it; Escape cancels. A "near" click is measured in screen pixels,
so it works at any zoom.

## Frame mode

A switch above the preview: **Frame** (a live 3D draft) and **True preview**
(the worker render). Spec: `docs/superpowers/specs/2026-12-13-erzberg-lessons-roadmap-design.md`,
Phase 4; plan: `docs/superpowers/plans/2026-12-14-frame-mode.md`.

**Naming.** `request.draft` already means a low-detail true render
(`previewDraft`, the "draft" badge). The Frame view's worker job is `frame`
(`type: 'frame'`, `requestFrame`, `composeFrame`); "Draft" is only the label on
screen. Do not call the new job `draft` anywhere in code.

| Module | Job |
|---|---|
| `frame/frameCamera.js` | The worker's camera as view and projection matrices, `toPage`, `frameHeight` (exaggeration and curvature), `liftNdc`, `lngLatToLocal` |
| `frame/frameShader.js` | GLSL for terrain and lines, built from `HEIGHT_EXPR` and `LIFT_EXPR`; `uniformsFor`, stripes for ridge lines |
| `frame/frameArea.js` | The ground the `frame` job loads: whole tiles at one zoom (near) plus a coarse far ring |
| `frame/frameJob.js` | The pure part of the worker's `frame` job |
| `core/frameCompose.js` | The planar layers on the frame field, lines in field samples; ridge lines as stripe specs |
| `frame/frameMesh.js` | Mesh, far ring and draped lines as plain typed arrays |
| `frame/frameState.js` | `cameraSettingsFor` (shared with `main.js`'s `cameraSettings`), `frameSetup`, `groundLikeWorker` |
| `frame/frameKey.js` | `frameGeometryKey` and `needsFrameJob`: when a new `frame` job runs |
| `frame/frameGestures.js` | `applyGesture`: drag turns and tilts, wheel and pinch frame, shift-drag altitude |
| `frame/frameSync.js` | Map ↔ frame, `fitZoom`, `trueRenderKey` and the export decision |
| `frame/scene.js` | The only `three` module, loaded with `import()` (its own chunk) |
| `components/FrameView.vue` | The view, its gestures, and the overlay on the True preview |

- **The Frame camera is the worker's camera.** `cameraSettingsFor` is the one
  camera set-up for both. `frameCamera.test.js` checks the footprint corners at
  look-down 90, 75, 45, 20 and 5 and 800 terrain points against
  `rasteriseHorizon`'s own `project`, all to about 1e-11 mm. Keep those tests
  strict; a loose tolerance there hides a wrong camera that no screenshot shows.
- **A `frame` job runs only when** there is no area yet, the geometry key
  changed (pens and names never count; the light counts only for techniques
  that read it), or the sheet's footprint left the loaded area. Moving the
  camera inside the area is one GPU frame.
- **No true render while framing.** `shouldTrueRender` gates `updateMap`.
  Leaving Frame writes centre, bearing, pitch and a fitted zoom into MapLibre
  with the move handlers off, then makes exactly one render.
- **Export** runs a True preview first unless the last full render's
  `trueRenderKey` is the current one.

### The fly camera

`cameraMode: 'map'` is the camera aimed at the map centre (`cameraForTarget`):
its altitude is above the ground at the target, and the lens follows the
framing. `cameraMode: 'fly'` is `appState.flyCamera`, which is
`{lng, lat, altitude, heading, lookDown, focalMm}`:
- `lng`, `lat` is the point under the camera;
- `altitude` is metres above sea level;
- `lookDown` runs from 0 to `MAX_PITCH`, so a flying camera is always drawn by
  the camera pipeline.

Spec "Phase 4b"; plan `docs/superpowers/plans/2026-12-15-fly-camera.md`.

- **`altitudeReference: 'sea'`** in the camera settings is how the worker
  knows. It reads the ground under the camera from the tiles
  (`dem/groundAtPoints.js`, zoom 13). `completeFlyCamera` (`frame/flyCamera.js`)
  then fills in the eye, the aim, the frame width and `maxDistance` before
  `planCameraView`. `rasteriseHorizon` takes the absolute `eye`; without it,
  nothing changed. Every camera result reports `camera: {eye, ground, lifted}`.
- **Never under the ground.** The eye is at least `CLEARANCE` (10 m) above the
  ground under the camera. Each place enforces it with its own ground:
  - the worker, from the tiles;
  - Frame (`applyFlyGesture`), from its fields, then the worker's `ground` job
    near the limit;
  - the map and the panel (`clearGround`), from the `ground` job.

  A lifted altitude is stored, so moving back does not drop it.
- **Placing from the map does not move the picture.** `placeFromMap` takes the
  eye the true render used, and the plane that render aimed at
  (`result.camera.ground`) as `aimGround`, `aimFrom`. While the camera stays
  where it was placed, `flyGeometry` aims at that plane, so the aim, the field
  and the exaggeration base all match. Any move drops it. Aiming at the ground
  under the camera instead moved the picture about 2 px. The browser check is
  zero differing pixels at 1400 and 390.
- **The map in fly mode:**
  - It shows a camera marker and the footprint.
  - Panning the map moves the camera, and rotating it turns the camera.
  - Zooming only zooms; it makes no render, because the camera object is
    unchanged.
  - The map's pitch stays 0.
  - Leaving Frame centres the map on the aim point.
  - Shift-scroll climbs the camera (`climbFlyCameraOnWheel`, a capture
    listener on the map's container, so MapLibre never sees the wheel).
- **`MAX_ALTITUDE`** (`frame/flyCamera.js`, 36,000 km) caps climbing and every
  altitude slider. The curvature is still the parabola every view uses, so very
  high up the true drawing is a flat world map, not a ball, and Frame's mesh
  stops matching it above a few hundred km (it also draws the sea).
- **The place search** (`MapSearch.vue`, `lib/placeTarget.js`,
  `appState.goToPlace`) queries Nominatim on submit only, at most once a second,
  per its usage policy. A fly camera keeps its offset from the map centre in
  metres; `panCamera` is wrong for this, because over a jump of a continent one
  latitude's metres per degree puts it tens of km off. `fitBounds` gets the
  map's bearing, or it turns the map north up under a camera that did not turn.

## Share links are a format

A link (`#map=…&v=<n>&b=<build>&s=<payload>`) is read years after it is made, so
treat its encoding like a file format. Spec:
`docs/superpowers/specs/2026-12-20-share-link-qr-design.md`.

| Module | Job |
|---|---|
| `shareLink/hash.js` | The page address: named `map=` hash, `v`, `b`, `s`, old bare hashes |
| `shareLink/linkKeys.js` | `LINK_EXCLUDED` (`trackFiles`, panel state, `nextLayerId`, `presetId`, `selectedBoundShortName`, the machine's calibration, pen profile and speeds) and `linkKeysOf` |
| `shareLink/validate.js` | Decoded values are untrusted: finite numbers, hex colours, shape-checked lists; amounts are never bounded |
| `shareLink/apply.js` | Applies an opened link over the saved settings; backs the saved blob up first |
| `shareLink/codec.js` | Diff against the version's frozen defaults, positional keys, `fflate` (sync: the link is restored before the first render) |
| `shareLink/migrations.js` | One step per version bump, shared by links and saved settings |
| `shareLink/index.js` | `linkFor`, `openLink`, the notices, boundary lookup guard (`lookupStillCurrent`) |
| `shareLink/schema/v<n>.json` | Frozen keys, `optionKeys` and defaults of that version |
| `shareLink/__fixtures__/` | Frozen real links; `scripts/writeLinkFixtures.mjs` writes them and refuses to overwrite |
| `buildId.js`, `scripts/treeState.mjs` | Build ID: git short hash, `-dirty` exactly when `requireCleanTree.mjs` would block |

- **A link stores only differences from that schema version's frozen defaults**
  (`schema/v<n>.json`), never the app's current ones, so changing an app default
  never changes an old link. Layer `optionKeys` include the sheet pen-default keys
  (spacing, dotSpacing, dotLength) but `optionDefaults` omits them: absent means
  inherit the sheet value.
- **A new setting or option** means `./node_modules/.bin/vite-node scripts/freezeLinkSchema.mjs --append`. The schema test tells you.
- **A new schema version** (copy the file to `v<n+1>.json`, add the migration, bump
  `CURRENT_SCHEMA`, add fixtures) is needed to rename or remove a key, change a
  value's meaning or units, or rename or merge a technique.
- **Released schema files, fixtures and migrations are never edited.**
- **The freeze scripts are wired to v1.** `scripts/freezeLinkSchema.mjs`,
  `scripts/writeLinkFixtures.mjs` and `schema.test.js` name `v1` directly; the first
  version bump must parameterise them by `CURRENT_SCHEMA` (and drop
  `writeLinkFixtures.mjs --force`, which exists only for the regeneration done
  before v1 was released).
- **Object-valued settings are frozen only at the top level.** A link diffs
  `skylinePen` key by key but the schema fixes which keys exist, so adding a
  sub-key to `skylinePen` (or a field to a text item or symbol, which travel whole)
  changes what old links mean; think of it as a format change.
- **Machine keys are deliberately not in links** (`timingT1-3`, `timingFit`,
  `penProfileName`, `drawSpeed`, `travelSpeed`, `penLiftTime`): opening a link must
  not replace the opener's plotter calibration. Opening restores the saved settings
  first, then the link; the opener's tracks are cleared and the saved blob is copied
  raw to `peak-map.settings.beforeLink.v1` (kept while it holds tracks).
- **Decoded values are validated** (`validate.js`) before `restoreSettings`, but
  only for what can never be part of a drawing (non-finite numbers, non-hex
  colours, mis-shaped list elements). **Never bound an amount** there: a link
  carries whatever was printed, past the slider or not.
- **The plotted QR code** (`core/qr.js`, `shareLink/qrCode.js`) is a `dots` +
  `noMerge` layer, always flat on the page. Its test plots it, rasterises the
  strokes and reads them back with `jsqr`: a change to how modules are filled
  must keep that passing, at every size it tests.
- **The size test is a budget.** Presets must fit QR v11 (251 characters at
  `maps.ai-forged.uk`, ECC M; measured 181 to 214), "busy" v15 (412). A failure is
  discussed, never fixed by dropping settings.
- **Boundaries travel as `{osm: 'R…'}`**, re-fetched from Nominatim lookup without
  moving the view; a stale lookup never overrides a newer pick.
- **`restoreSettings` migrates saved versions 1..`CURRENT_SCHEMA`**, returns false
  for newer or invalid ones, and never throws. `mapName` and
  `selectedBoundShortName` (null or string) are restored via `NULL_OR_STRING`.
- **The notices bar sits in the left column's flow** under the control row, because
  a link opens with the settings panel closed; the place search is offset by
  `--notice-h`.
- **`npm run deploy` refuses a dirty tree.** The dirty rule ignores untracked
  `.claude/`, `review-out/`, `.superpowers/` and `vite.config.js.timestamp-*.mjs`.

## Layout

| Path | What lives there |
|---|---|
| `src/core/` | Pure pipeline. Height fields, page, occlusion, layers, optimizer, SVG writer, compass. `dash.js` holds the line-style presets and draws them as geometry. `composite.js` chooses and combines the algorithms, flat or draped. `clip.js` cuts polylines against the page edge and against keep-out shapes. |
| `src/core/algorithms/` | The fifteen terrain-to-line algorithms, behind one registry interface. `drainage.js` holds pit filling and rivers and lakes, `lehmann.js` the banded hachures. `tone.js` holds tone hatching (Jobard–Lefer, variable density), ruled hatching and stipple, for the shading algorithm. Ported from erzberg (MIT, each file says which section): `curvature.js`, `shadow.js` (the sun sweep, `litField`), `crosshatch.js`, `rockscree.js`, `ridges.js`; `hessian.js` holds the Hessian, its eigenvectors and `blurLinear` for both curvature and ridges. |
| `src/core/horizon.js` | The horizon view: screen-buffer renderer and its layers. `smooth.js` holds the nodata-aware Gaussian and Chaikin smoothing. |
| `src/dem/` | Tile math, elevation source registry, height-field construction. |
| `src/gpx/` | GPX parsing, and `trackFiles.js`: routes grouped by source file, with per-section style overrides. |
| `src/worker/` | The render worker: tiles in, SVG out. It owns no drawing logic. |
| `src/main.js` | Map wiring, request building, preview. |
| `src/App.vue` | The UI shell: map, stage rail, render watchers. Vue 2 SFC. |
| `src/components/` | The panel: `stages/` (one component per stage, plus `panelMixin.js`), `layers/` (the layer stack), `SettingsSearch.vue`, and the smaller pieces. |
| `src/layers.js`, `src/settingsIndex.js`, `src/mapPolygon.js` | Layer list helpers, the settings search index, mask-area drawing. |
| `src/__fixtures__/` | Golden request snapshots and preset SVGs. See "Goldens". |
| `scripts/` | Guarded probes and benches, and a Node PNG decoder. |

## Invariants

Break any of these and something will look right while being wrong.

**The ocean is cut at the boundary, not by each algorithm.** `composite.js` calls
`cutBelow(field, oceanLevel)` once, before anything runs, and every algorithm then
sees water as nodata — which they all already handle. Do not add an `oceanLevel`
test inside an algorithm: that is how this broke. `ridgeline.js` and `scene.js`
still carry theirs, because they are called directly too, but they are now
redundant when the call came through `composite`.

Left as a per-algorithm option, exactly one algorithm honoured it. Everything
reached through `computeGradient` — hachures, both streamline modes, hillshade
hatching — knows about nodata and nothing else, so on a coastal sheet the ridge
lines stopped at the shore while the other four drew five kilometres of Atlantic
seabed. Measured on an A4: ink 84mm to the left of where the coast actually
falls, against 1.6mm for the ridge lines. It reads as the algorithms being
misaligned with the map, and it is not a transform bug — they simply disagreed
about where the land was. `contours` had the same bug in a quieter form:
`chooseLevels` divides the range by the contour count, and a range holding the
ocean floor is two and a half times the range of the land, so a sheet set to 10
contours got 5 and its lowest line started 500m up the hill.

The camera view has its own entry point and cuts the ocean too: `buildHorizonLayers`
calls `cutBelow` before smoothing. It did not, and a tilted False Bay was drawn as
straight lines across the water, so the bay read as a plain. The cut leaves holes, so
the skyline must not follow them: a triangle beside a nodata sample counts as an
edge in `rasteriseHorizon` (`besideHole`), or the coast gets a jagged vertical
"skyline". Any new entry point that takes a raw field has to cut the sea itself.

Both pipelines cut with `cutSea`, not `cutBelow`. `cutBelow` (everything at or under
the level) is kept for direct callers and tests. `cutSea` tells sea from low land by
signature: open water in the tiles is exactly flat (0.00 at False Bay, high zoom),
low land varies, and a two-sample blur fringe sits between them. Water must be flat
or clearly below the level, and connected to a flat or deep (>50m) seed; textured
hollows no sea reaches (polders) and textured land at 0-1.5m beyond the fringe stay.
It is a heuristic: a flat salt pan or runway at the level reads as water.

**The optimiser runs at export, not at render.** `render.worker.js` returns the layers
as the algorithms made them (plotting order, short strokes settled) and keeps them;
`runExport` (message `type: 'export'`, `requestExport` in renderService) optimises, sorts,
simplifies and writes the SVG on demand. Panel figures describe the unoptimised drawing
until the first export (`metricsOptimized`). Only the short-stroke setting runs at render
(`settleShortStrokes`), because it changes what is drawn. Do not move merge/sort/simplify
back into render: it was the slow part of every slider nudge.

**Elevation is cached three ways.** The worker memoises the last height field by what it
was built from (`memoField`: source, region, size), so changing a pen or spacing does not
re-download or re-sample. Decoded tiles are held in an 80 MB LRU keyed by URL, and the
raw responses go in Cache Storage (`peak-map-dem-tiles-v1`), because the tile host sends
no headers the HTTP cache can use. Fields must never be modified in place: they are shared.

**Broken ridge lines in the camera view are mostly real hidden-line removal.** Measured
on the False Bay / Hottentots Holland view (`scripts/probeFragments.test.js`, needs the
network): 500 pieces with the occlusion cut, 103 without it. Without it lines hug
silhouettes (marching squares interpolates across a depth jump), so the cut is needed,
and a sustained-jump test changed nothing: the jumps are ridges in front of ridges, not
noise. A 0.5 mm halo and the 0.25 mm pixel then leave dashes under 1 mm (219 of 500).
Short strokes "join, then drop" at 1 mm leaves 287 pieces, none under 1 mm, with the same
ink. It is off by default (`minStrokeLength: 0`) on purpose.

**Ridge-line pieces closer than `bridgeGap` are joined** (ridge-line layer option,
mm, default 1; 0 is the old behaviour exactly). `bridgeGaps` in horizon.js runs per
depth level, before Chaikin, on the isolines: ends closer than the gap that point at
each other (within 90 degrees; under a pixel, any) are joined, closest first, never
closing a loop. It is not the sustained-jump test above: the cut still happens, so
lines do not hug silhouettes; only the gap it leaves is drawn across when it is
narrower than the pen. On the Cape Town view (29.5 km up, A4, z8) the strokes went
1,259 -> 778 at 1 mm and 564 at 2 mm, with the same ink; what is left in the far
band is 1-4 mm pieces between gaps wider than that, real hidden-line structure.
The camera view only; the map view's ridge lines do not read it.

**A link's tilt is the camera's angle.** On load, a hash with a pitch sets `lookDown`;
only a level map takes the default look-down. It used to level the map, so a shared
tilted view opened flat and could not be reproduced.

**Distant detail is paper spacing for terrain lines, not just ridge-line rows.** In the
camera view, contours and tanaka thin their levels by how close they land on the paper
(`contourTiers`: every 2nd, 4th, 8th level as the gradient of the height buffer, divided
into the interval, shrinks; level k is drawn where its rank, the power of 2 dividing k,
is at least the pixel's tier, so thinned lines end without leaving gaps), and streamlines
and hatching thin where they crowd (`thinCrowded`, longest first). The gap is
`2 * (1 - distantDetail) * 1.5 mm`: 3 mm at 0, 1.5 at the 0.5 default, none at 1. Index
contours thin by their own wider interval; minor ones draw only where every level is
legible. Rivers are exempt. Measured on the Hottentots Holland view at 2000 km, flat
earth: the densest 4 mm2 cells hold 52.8 mm of ink at detail 1 and 14.3 at 0.5
(`scripts/probeDistance.test.js`).

**Earth curvature is a camera setting, and it is why a far coast vanishes.** `curvature`
(0 to 1, UI per cent) scales the drop term in `rasteriseHorizon`. At 1 the ground falls
away like a real camera's: from 12 km up the horizon is about 420 km, so Max distance
above that draws nothing more (15,146 mm of contour ink at 2000 km; 24,501 with
curvature 0). Max distance goes to 3000 km on a log slider.

**TRAP: the cut sea is still a surface.** `cutSea` leaves the water as nodata, and
a hole hides nothing, so with curvature on, land beyond the horizon showed through
the sea: a Cape Town view at 3,000 km from 29.5 km up drew the Namibian highlands,
1,600 km off, beside a coast 200 km away, and every ridge line along that shore
broke on the depth jump (231 of 1,131 cut ends; `scripts/probeBreaks.test.js`).
`buildHorizonLayers` passes the cut-out water to `rasteriseHorizon` (`water`,
`waterLevel`), which rasterises it at the sea's level into `ZC` only: it hides,
draws nothing (FX/FY/Z/D stay nodata), and is no skyline. Land the sea hides
cannot be the skyline either (`wet`).

**The camera view stops at the horizon.** `planCameraView` caps Max distance at
`horizonReach`: the farthest ground the curve could let through, with the ground
under the camera and the highest peak taken at their worst (8,849 m), so nothing
visible is clipped. It is only a saving, but a large one: that view's far edge
went from 3,000 to 1,232 km, 120 tiles at z7 became 30, and the same 128-tile
budget now buys z8. Finer tiles draw more strokes there (1,093 at z7, 1,260 at z8,
less ink): the extra breaks are real occlusions under a pen width, see above.

**Ridge lines by count or by distance.** `ridgeSpacing` (mm, blank = use `lineDensity`).
Map view: `ridgeRowCount()` in main.js turns it into a row count, the drawable height
over the distance (rows are even on paper there). Camera view: `depthLinesBySpacing`
picks depths near to far, keeping each line at least that far from the last, measured
at the middle column over level ground (`buffers.project(W/2, rowOfPivot(e), ground)`);
capped at `MAX_RIDGE_LINES` (800). In that mode Distant detail no longer spaces ridge
lines, since the paper spacing is even by construction.

**Pen and paper defaults are the A3 HP paper profile.** `appState` starts at the values
read off the plotted test sheet (line spacing 0.6, dot spacing 0.6, dot length 0.05,
shortest stroke 0.4 with join-or-drop, smallest loop 1, three passes 0.1 mm apart) and `BUILTIN_PROFILES`
in `penProfiles.js` holds them to apply again; keep the two in step (a test checks it).
`minLoopDiameter` is new: `dropSmallLoops` removes closed loops (a line ending where it
began, within 0.1 mm) whose longer bounding side is under it, at render after merging,
and again at export. Dot layers are exempt.

**Heavier lines are passes drawn side by side, not retraced.** On A3 HP paper a retraced
line adds no ink, but lines under about 0.2 mm apart run into a solid black (the test
sheet shows it). So `multipassPolylines(lines, n, { offset })` draws n copies shifted
across the line by (i - (n-1)/2) * offset (`offsetPolyline`, mitred and clamped at 2x),
joined into one serpentine stroke so there is one pen lift. `passOffset` 0 retraces, as
it used to. Each pass adds about `offset` of width: 3 passes of a 0.25 pen at 0.1 is
about 0.45 mm. They are made at export; the preview draws the layer that much wider
(`drawPreview` option `passOffset`) and follows the setting live. vpype's `multipass`
retraces, so the recipe leaves it out when offset passes are on. The A4 test sheet's
passes block now draws them this way.

**Terrarium's deep bathymetry only exists at low zoom.** The same box off Lisbon
reads -4850m at z10 and -8m at z11: the shallower pyramid levels flatten the sea.
So a zoomed-in coastal sheet has an ocean about ten metres deep, and only a
zoomed-out one carries the five kilometres that wrecks the elevation range. Both
halves of the bug are real, but they show up at different zooms — the sea is
*drawn* at every zoom, while the range distortion needs z10 or below. A coastal
fixture that does not pin `tileBudget` will silently test only the easy half; the
guarded coast test in `scripts/renderRealMap.test.js` pins it to 16 for exactly
this reason, and asserts the fixture is deep before asserting anything else.

Worth knowing how bad it was: on that sheet the contour layer came out **empty**.
The range including the seabed is 5346m, which over 12 contours gives a 500m step,
and the highest land is 496m — so not one level fell on the land.

**One light, one exaggeration.** Tanaka and the hillshade hatching both render a
hillshade from the sun the app sends, so both read `HILLSHADE_Z_FACTOR` in
`algorithms/index.js`. They disagreed — 4 against 3 — because Tanaka's lived as a
`?? 4` inside `run`, where neither the defaults table nor the UI could see it. A
default that is not in `defaults` is a default nobody can find.

**Sizes are millimetres at the boundary, samples inside.** The app sends every
size in millimetres; `core/composite.js` converts to field samples against
`mapper.scale`, via `MILLIMETRE_OPTIONS`. Algorithms only ever see samples. If you
add a size setting, add it to that table, or raising the detail will silently
change how the map looks. This is exactly the bug that made relief fall from 74mm
to 14mm as detail went 300 to 1600.

**A slope needs the ground, not the sample.** `composite.js` also measures how
much ground a sample covers, via `regionCellSizes`, and passes it as
`groundCellSize` for `computeGradient`'s `cellSize`. Only the two lit algorithms
read it — Tanaka and the hillshade hatching, through `litGradient` in
`algorithms/index.js`, so they cannot drift apart the way the exaggeration above
once did.

Left at the default of one sample, the gradient is metres per *sample*, and a
sample is 200m of ground on a zoomed-in sheet and 1700m on a zoomed-out one. At
map scale that saturates: the normal lies down flat, and the hillshade stops
being a hillshade and becomes a clamped aspect mask. Measured on a z7 sheet of
Iberia, 805m a sample: **49% of the land clamped to pure black**, mean 0.24,
nothing above 0.94 — and the same figures at detail 200, 400, 800 and 1600,
because all four were far past saturation. That last part is what makes it look
like working code: the sheet is not obviously wrong, and it does not respond to
any setting. In ground units the same sheet gives mean 0.69 and 0.1% black.

The cell size is two arrays, one per axis, because a sample is not square. Even
north-up it is not: that sheet is 805m across and 1106m down. Under pitch the
far rows cover several times the ground the near ones do, and depth foreshortens
harder than width — so one figure for both axes tilts the normal sideways and
swings the light off its azimuth.

Two things still read the gradient in sample units, and both are saturated in
the same way: the hachures' `minSlope` cut, and `computeSlope`, which weights the
hachure strokes. `atan(hypot(...))` is about 90 degrees almost everywhere, so
neither setting does much. Fixing those changes how the hachures draw, which is
why it was not bundled in with the light.

**The sheet is drawn past its bottom edge, and cut off there.** The relief lifts
a line up the page, so a peak on the near edge is raised clear of it and leaves
blank paper beneath — 21mm of an A3 at Serra da Estrela, measured. `main.js`
unprojects a screen rectangle that reaches below the sheet, and the extra rows
are drawn and then clipped at `drawable` bottom in the worker.

This is safe only because screen-to-ground is a homography and `createRegion`
fits one through four corners: lengthening the rectangle re-parametrises the same
map, so the sheet's own rows land on exactly the ground they did before.
`tileMath.test.js` asserts it row by row. Two things must then follow the sheet
rather than the field, and both are silent when wrong:

- `createPageMapper` fits `field.sheetHeight`, not `field.height`, or the map
  shrinks to make room for the over-plot instead of extending past it.
- `regionRowScales` normalises at mid-*sheet*, and `composite.js` scales
  `rowCount` by the same ratio. Otherwise extending the field rescales the whole
  relief and thins the lines out, which is the millimetre bug below arriving from
  the other direction.

Everything asks `sheetRows(field)`, which falls back to `field.height`, so a
field with no over-plot behaves exactly as it always did. The fraction is zero
unless something actually lifts: a plan-view contour map would only sample ground
it then throws away.

**The sheet is a projective region, not a bounding box.** `createRegion` in
`src/dem/tileMath.js` maps the unit square onto four corners. A box cannot express
a rotated view, and a parallelogram cannot express a tilted one: at 55 degrees of
pitch the far edge of the view covers nearly three times the ground the near edge
does. `main.js` gets the corners by unprojecting the sheet's screen rectangle,
which settles angle and aspect together. Both the terrain and the GPX tracks must
go through the same region or they will disagree.

**And through the same end of it.** A region carries two mappings, and they are
half a sample apart. `toLngLat`/`fromLngLat` map the sheet's outer boundary, so
sample 0 begins at the very edge; `sampleToLngLat`/`sampleFromLngLat` map sample
*centres*, which is where a height field's values actually live. Anything filling
a field, or placing something against one, wants the centre pair — the plain pair
is for measuring the sheet's extent, and for the compass, which projects page to
ground and back and needs the two to be exact inverses.

Getting this wrong is quiet and uniform. The terrain was sampled at centres while
GPX tracks were placed at corners, so every route sat half a sample right and
down of the ground it crossed, on north-up, rotated and tilted sheets alike. Half
a sample is 0.98mm on an A3 at detail 200 and 0.65mm at 300 — wider than the pen
drawing it — and it shrinks as detail rises, which makes it read as a vague
inaccuracy rather than a constant offset. No test caught it because the fixtures
built their tracks from the same corner convention the bug used; assert a track
lands on the sample it stands on, not merely that it round-trips.

**Occlusion is depth-ordered.** A track point is hidden only by terrain nearer
than it. `scene.js` decides visibility in depth order and emits geometry in route
order, because a route weaves back and forth in depth and cannot be walked with a
cursor. Testing tracks against the finished occlusion buffer erases foreground
routes entirely. There are tests for both.

**Tracks never mark the occlusion buffer.** A route is paint on the surface; it
does not hide terrain. Adding tracks must leave the terrain byte-identical. The
same holds for drapes.

**A drape is cut by the ground, not by the strokes.** `scene.js` keeps two
horizons: the terrain buffer, marked only by the rows actually drawn, which is
what makes ridge lines hide each other; and a second one marked from *every*
field row, which is what drapes are tested against. Sharing one buffer looks
right and is not — see the trap below.

**The compass sits on cleared paper.** A rose drawn over ridge lines is
unreadable, and a plotter cannot fill a disc behind it, so `compassCutout` builds
a keep-out shape and every other layer is cut against it before the optimizer
runs. Cutting afterwards would invalidate a plot path already sorted.

The shape is the convex hull of the rose's own geometry, not a circle: the ring
has radius 1 but the N stands clear above it and reaches 1.49, so a disc that
covered the letter would blank a needless amount of paper on the other three
sides. It goes through the *same* transform the rose does — `placeRose` is shared
— so on a tilted sheet the cut-out is the same projected ellipse the rose is.

**Multipass runs last.** Retracing a stroke looks exactly like a duplicate to
`deduplicate`, which will remove it. Order in `optimizePolylines` is
dedup → merge → sort → reloop → simplify → multipass.

**The SVG contract.** Millimetre root with a numerically identical viewBox; every
path carries its own `stroke` and `stroke-width` rather than inheriting from its
layer group (simple viewers do not implement inheritance and render blank); never
a fill; never `stroke-dasharray`. Tests assert all of it.

**A line style is geometry, never `stroke-dasharray`.** `core/dash.js` holds the
four presets and `dashAlong`, which cuts a run into marks along its arc length.
`scene.js` keeps `dotsAlong` as well, and the two are not interchangeable:
`dotsAlong` clips every mark at the end of the polyline segment it starts in,
which is invisible at a 0.3mm dot and ruinous at a 1.8mm dash, because a GPX
track recorded every few metres has segments shorter than the dash on paper. A
solid track's hidden run still goes through `dotsAlong`, which is what keeps a
default sheet byte-identical.

Patterns are millimetres and convert in `composite.js` like every other size. A
pattern passed through in millimetres shrinks with the detail slider.

Gaps must stay well clear of `mergeTolerance` — 0.15mm by default against a
smallest gap of 0.8mm. Raise merge tolerance past the gap and the optimizer
joins every dash back into a solid line with nothing to say it did.

A mark is measured by its **arc length**, not by its first segment. `dashAlong`
carries a mark around a corner, so a dash straddling a track vertex comes back
with three points and a first segment far shorter than the dash: measuring that
segment reads 0.17mm for a correct 1.8mm mark, which looks exactly like the
millimetre bug above. A test measuring the wrong thing here cost real time.

**A file is the unit, not a segment.** `parseGpx` returns one entry per track
segment; `gpx/trackFiles.js` groups them under the file they came from, which is
what a person actually names and colours. A section inherits its file's style
until it overrides a key, then holds it until reset, so a file-level change never
disturbs something set by hand. The palette advances per file.

**Peak-map draws; the Cricut companion plots.** Decided 2026-12-16, spec
`docs/superpowers/specs/2026-12-16-map-plotter-split-design.md`. A setting
belongs here only if it changes the picture. Speed, retrace passes, pen priming,
plot order, time estimates, the optimiser and the test sheets belong to the
companion (`C:\Users\Miguel\CricutRE\cutter`), and the ones still here are due
to move (phase 3 of the spec). Do not add new ones. Line weight is a
`stroke-width`: how a pen reaches it (passes, the driver's scrub, a broader pen)
is the plotter's choice, never one method chosen here.

**Layer groups carry hints for the plotter.** `svgWriter` writes `data-dots`
(from `layer.dots`: never merge, retrace or drop as short), `data-no-merge`
(from `layer.noMerge`, set on every route layer in `buildLayers`: dashes and
hidden-run dots are gaps a merge would sew up) and `data-min-gap` (from
`layer.minGap`, mm; nothing sets it yet). A new layer with deliberate gaps or
deliberately short strokes must set the matching flag.

**The SVG has one layer per pen, not one per section.** A plotter does a pen
change per layer, so a twenty-segment ride in one colour is one layer. Sections
merge on colour and width alone — a dash is geometry by then, not a pen — and the
label lists the files that contributed. The layer list therefore does not map
one-to-one onto files; the panel is where the file grouping shows. Measured on
two real rides: 22 segments across two files came out as two route layers.
`scene.js` passes `fileName` through untouched so the label can be built.

**Shade means darkness against level ground, not `1 - hillshade`.** Level ground
under a 45° sun has a hillshade of sin 45° ≈ 0.71, so `1 - hillshade` puts ink
on every flat field and lake. `computeDarkness` in `derived.js` is 0 on the
level and on lit faces and rises only on faces turned from the light. Every tone
— hatching, dots, Tanaka classes, horizon shading — reads it. Do not go back to
`1 - hillshade` for a tone.

**One smoothed surface for everything.** `composite.js` blurs the field once
by `smoothing` millimetres (default 0.5) and every algorithm, the ridge lines,
the relief the drapes hang on and the tracks read that one surface. DEM pixels
sampled finer than they are, and terrarium's quantisation, otherwise make every
line wobble at the sample pitch. It used to be two — planar algorithms on a
blurred copy, ridge lines on the raw field with their own per-row
`smoothSteps` — so a draped contour was computed on one surface and hung on
another. `smoothSteps` is now 0 by default and has no control; do not bring back
a second smoothing setting. The camera view's `smoothByDistance` is the same
setting, converted to ground metres.

**Short strokes are a setting, never a hard-coded cut.** `optimize.js`
`handleShortStrokes` runs after merging and before sorting, and only when
`minStrokeLength > 0`; the action (keep, join, join-or-drop, drop, extend) is the
user's. A layer marked `dots: true` is exempt: a stipple is short on purpose.
Algorithms must not drop their own short strokes to look tidy.

**Horizon view: the light is measured from straight ahead.** Azimuth is
clockwise from the top of the sheet in every view. In the horizon view the top
of the sheet is the direction the camera looks, so 225 means light from behind
the viewer's left shoulder, which is what reads as form. 315 is a map
convention and back-lights the view.

**Horizon view: the field rows are depth, not latitude.** Pitched down by θ,
every column plane of the drawing meets level ground in a line through one
*pivot*, `altitude·tan θ` behind the camera's foot. Rows are log-spaced in
distance from the pivot, `farPivot` (row 0) to `nearPivot`; a column is
`across = slope × that distance`, slope even. At θ = 0 this is the old
direction/log-depth layout. Use `pivotAt`/`rowOfPivot`, not `depthAt`, for
spacing. The camera is a true pitched pinhole (no lens shift) and the screen is
a z-buffer triangle rasteriser, so steep views need no special case.
Anything that assumes field rows are a fixed ground distance apart — a blur in
samples, a slope from `computeGradient` — is wrong there. Use
`smoothByDistance` and `horizonGradient`. Algorithms from the map view are run
on the field and then kept only where the buffers show the ground they are on
(`seenAt`), which is also how tracks are placed.

**Horizon view: the DEM is sampled bilinearly.** `buildHeightField` takes
`interpolation: 'bilinear'` for it. Within a few hundred metres of the camera a
single DEM pixel spans dozens of samples, and nearest-pixel sampling draws the
foreground as terraces. The map view keeps nearest.

**Horizon view: the extent is fixed before elevation loads.** `viewExtent`
widens near, far and the column slope for relief of ±1000 m × exaggeration,
because ground outside the sampled field is blank paper. Raise `RELIEF` if a
view of bigger relief shows blank corners, not the margins. The skyline is only
the top of real terrain: triangles on the field's side edges, and on its far row
unless the far edge is the view's limit (`farIsLimit`), are not skyline. Seen
steeply, relief is foreshortened by cos θ, so exaggeration runs to 10.

**Lettering is plotted, in Hershey single-stroke fonts.** `core/text.js` lays
out and places text items and clears the paper under them (one cut-out ring per
line, padded by about a third of the cap height so a block clears as one); it
runs in both pipelines after everything else and before the optimizer. The
glyphs in `core/fonts/hershey.js` are generated from Inkscape's SVG fonts by
`scripts/buildFonts.mjs`; their licence requires the acknowledgement to travel
with the data, so `FONT_ACKNOWLEDGEMENT` goes into the SVG attribution of any
sheet that has text, and into the test sheet. The UI must not import
`core/text.js` statically: it would pull 140 KB of glyphs into the page; the
test sheet loads it on demand. (For that reason `pointOnSheet`, which turns a
click into millimetres, lives in `core/page.js`.)

Text is flattened by the view's tilt like the compass: `placeText` turns the
block, then scales the turned y by `viewSquash(lookDown)` (`core/compass.js`,
the compass's own formula and 0.35 floor) about the anchor. The worker passes
`lookDown` (90 in the map view, `camera.pitch` in the camera view); an item's
`perspective` (degrees, `''` = follow the view) overrides it. Tilt only, never
the heading. A caller that passes no `lookDown`, such as symbol labels, is not
flattened. An item's `at` ({x, y}, mm from the drawable's top-left, set by
clicking on the sheet) replaces the anchor's point of the drawable; the anchor
then names which point of the text sits on it. Both are optional, so old items
and presets load unchanged, except that in a tilted view their text is now
foreshortened until `perspective` is set to 90.

**The pen and paper test sheet calibrates the time estimate.**
`core/calibration.js` builds an A4 sheet of spacing ladders, dot grids, short
strokes, passes and circles, plus three timing blocks dominated by drawing,
travel and pen lifts. `fitMachine` solves `drawSpeed`, `travelSpeed` and
`penLiftTime` from the three measured times exactly (Cramer's rule); a negative
answer is reported, not used. Pen profiles (`src/penProfiles.js`) keep the
results per pen and paper in localStorage, guarded, so the app works without it.

**Every setting has an explanation in `src/paramInfo.js`.** `<param-info k>` in
App.vue opens it in the sticky panel at the foot of the settings.
`paramInfo.test.js` fails if a button has no entry, an entry has no button, or a
`related` key dangles: add the entry with the setting. Tonal levels only apply
to ruled hatching at a fixed angle in the map view (and always in the camera
view); the panel hides it elsewhere rather than offering a dead control.

**The plot goes light pens first, and the SVG says how.** Both pipelines run
`orderForPlotting` (`core/penPlan.js`) before measuring and optimising: light
to dark, fine to broad, broad pens (0.8 mm and up) last whatever their colour,
and layers that share a pen together. `penPlan` turns the result into steps
(one per pen, with the time `measurePlot` gives it), which go into the SVG's
`<desc>` as text and into the panel's "Pens, in order". More than 5% of strokes
(dots excluded) under the minimum length raises a warning there.

**Presets name pens and settings, never a plot order or a region.**
`src/presets.js`; camera presets give a look-down angle and a lens, and the
altitude that gives that lens over the framed ground is worked out when the
preset is applied (`altitudeForLens`). Every preset sets short strokes to
join-or-drop at 1 mm (the camera view's occlusion alone leaves a third of its
strokes shorter), and a flat preset draws its compass with a pen it already
uses, or the compass costs a pen change of its own. Engraving 3D looks down at
20°: much steeper and the ground fills the sheet, so there is no skyline for
its 1.0 pen. `presets.test.js` holds all three.

**The light is given to every pipeline from the top of the sheet.** Straight
ahead in the camera view, north on a north-up map. `src/lighting.js` makes it:
following the view (the default), 315 straight down sweeping to 225, behind the
left shoulder, at 30° and below on `liftWeight`'s curve, so the two pipelines
agree at the switch; fixed, `sunAzimuth` is a compass bearing and the map
bearing is subtracted, so the shading stays on the same slopes when the map
turns. A fixed 315 used to back-light every tilted view, since the UI always
sent it and the camera pipeline's own 225 default never applied.

**Drape turns itself on when ridge lines and a planar layer are first selected
together** (`drapeAfterSelection`, a watcher in App.vue). Only on the change that
forms the combination, and never off: untick it after and it stays unticked.

**The coastline is the edge of the data, not a contour.** The sea reaches the
algorithms as nodata, so a contour at the ocean level finds nothing (marching
squares skips every cell touching a hole). `algorithms/coastline.js` traces a
land mask instead: blurred by `coastSmoothing` (mm), padded with sea after the
blur so land at the sheet's edge is closed along it, traced at 0.6 (a little
inland), rings narrower than `coastMinSize` (mm) dropped, then each point pulled
onto the nearest land sample. That last step is what lets a drape lift it:
`projectFieldPolyline` drops a point whose rounded sample is water, which at
0.5 is half the coast. It is its own layer and pen, so it meets the ridge rows'
ends without being part of them. An earlier take joined each row's ends to the
next row's inside the ridge-line algorithm; on False Bay it outlined every
sliver of beach and every rock (591 extra strokes), and was dropped for this.
`scripts/probeCoastline.test.js` (PROBE=1) writes that sheet with and without it.

**Motifs clear the sea the way lettering does.** The waves and beads are cut
only within `MOTIF_GAP` + half of each pen (the Motifs pen and the waves' or
beads' own, centre line to centre line) of a motif's strokes (`clearAroundStrokes`
from wrap.js), not by its box. The box is still what `placeMotifs` uses to keep
motifs apart and on water. Strokes alone would leave water showing inside an
open fin or a whale's back, so `solidsOf` closes every stroke whose two ends
sit on the waterline, and the inside of each solid is cleared as well.

**Boats and sea monsters are generated for the pen that draws them.**
`ships.js` and `monsters.js` (after niklasprobul/shipdraw) build each one from
a seed: structure first (hull, masts, sails; body, neck, head, tentacles), the
details last, every random drawn up front so a thicker pen only *removes*
parts and never reshuffles the rest. A part goes in only if it fits:
`fits(spacing, pen)` is `spacing >= 2 * pen`, one pen of ink and one of paper.
The invariant the tests hold at 0.3, 0.5, 0.8 and 1.0 mm is `blots(strokes,
pen)` empty: no two strokes of a motif that do not touch come closer than a
pen width, centre to centre, or the plot fills the gap and the boat becomes a
blob. **The joint rule** is the one exception: two strokes that both touch a
third (two sails on one yard, a sail's corners at its mast) may come near each
other within 2 pens of it, because that is a corner, not a gap; outside that
zone the rule holds. The builder (`drawer`, `clearOf`) and the test (`blots`)
sample at the same zone/8 step and must stay in step, or the builder accepts
what the test rejects. A boat too small for its rig falls down a ladder (ship
or galleon to brig, to sloop, to rowing boat; schooner to sloop; steamers to a
tug), so a 6 mm boat at a 1 mm pen is still a boat. Because the drawing depends
on the Motifs pen, a sea layer's pen widths are part of its geometry key
(`layerKey.js`): a new width re-renders it, a new colour only restyles.
Seeds are a comma-separated list dealt round the count (`dealSeeds`); empty
gives each its own. An old saved layer's sailboats, rowing boats and steamships
become that many boats on load (`migrateSeaOptions`, in `persist.js`).
`scripts/motifSheet.test.js` (PROBE=1, MOTIF_PENS, BOAT_SEEDS, MONSTER_SEEDS)
writes a contact sheet per pen; judge new parts there before trusting the counts.

**Sea monsters are a kit of parts on spines, drawn rung by rung.** A part
(`monsterParts.js`: heads, horns, crests, fins, flippers, tentacles, bodies) is
built on a `spine` (`spine.js`): a centre curve and a width, whose inner side is
clamped to 0.9 of the curve's radius, read over a window as wide as the body, so
a tight bend narrows instead of folding into a knot. Every part comes in three
rungs: 0 its silhouette (or its centre line, under the same name, where the pen
cannot draw two edges), 1 the features that say what it is (eyes, teeth, ribs,
claws, suckers, a narwhal's spiral), 2 texture (`texture.js`: scales, hatching
on the side away from the light, which comes from the sheet's upper left
whichever way the monster faces). `monsters.js` lays a recipe's parts out
front to back and adds *every* part's rung 0, then every part's rung 1, then 2,
so detail is spent across the monster and never takes a silhouette's room; a
part's detail needs its silhouette, each drawn part hides those after it, and a
silhouette that crowds what is in front breaks behind it (`trimClear`) rather
than vanishing. Rung 2 waits for a body 30 pens wide. Each part draws its
randoms from its own sub-seed (`rng(seed * 101 + 7919 * k + 17)`), so adding a
part to a recipe changes only what comes after it. A monster returns its own
`solids` (the rings its parts hide the water with, fog's puffs among them), and
`finishSea` clears the waves with those instead of guessing them from strokes.
The surround (`surround.js`: fog, whirlpool, ripples, splash) is chosen with the
recipe, and the body is laid out to `size / SPREAD[surround]` whether or not
the pen then lets the surround be drawn, so a monster's scale never jumps with
the pen. The layout is fitted to that width with detail included and, because
parts change form as they shrink, keeps the widest layout that fitted. Parts
wholly behind others come back in `hidden`, not `drawn`; the tests allow for
them. `strokeGap` culls segment pairs by box: without it monsters took 100 ms.

**The far edge of a raised sheet is the top cut.** The occlusion buffer hides
anything lifted above the field's top (y < 0), so ridge lines end on that line
and the many rows ending there read as the sheet's top edge. A drape point on
the far edge row (the coastline's frame) would always be lifted past it and
lost, leaving a bay that runs off the top as a floating curl. So far-edge drape
points lifted past the cut are laid along it and drawn, those below it are
judged against the drawn rows as the far ridge line is (not every field row:
low rising ground between the rows would hide them), and any hidden drape
point above the cut is brought down to it, because a visible run shares its
boundary point and would otherwise poke above the sheet.

**The sea is placed at sea level, and shaped on paper.** Every drape drops a
point that falls on nodata, which is right for contours and rivers (they stop
at the coast) and wrong for the sea layer, whose lines *are* the water. So a
drape or camera-view group flagged `seaLevel` keeps such points at the ocean
level instead (`projectFieldPolyline`, `seenAt`); nothing else is flagged, and
the surface buffer marks only land, so nearer land still hides the sea. The
waves, beads and motifs are drawn afterwards by the technique's `finish(groups,
options)` hook, on the placed lines in millimetres, in both `composite.js` and
`horizon.js`: drawn on the ground and projected, a boat at the back of a raised
sheet would be a speck. Motifs are placed where their box holds no line end
(line ends are the coast, land in front and the sheet edge). The sea cannot tell
a missing tile from water, so it draws nothing without an ocean level, and does
draw over a missing tile on a coastal sheet.

**Rivers come from a pit-filled surface.** `fillPits` is priority-flood with a
small epsilon (Barnes 2014), so D8 always finds a way down and a river carries
through a hollow instead of stopping in it. The catchment threshold is a
percentage of the sheet's ground, so the same setting gives the same density at
any scale; that needs `groundCellSize`, which both pipelines pass (the camera
view's comes from `groundCells()`, metres per sample per row). Lakes are
exactly level 3×3 regions of the *unfilled* surface above a minimum share of the
sheet, and rivers stop at them. D8 courses are staircases, so they are
simplified before Chaikin.

**Lehmann hachures run between auxiliary contours.** Each stroke goes down the
fall line from one band edge to the next, so steep ground gets short strokes and
gentle ground long ones. The band interval is picked from the terrain unless
set. A closed band edge shorter than `minRing` (a small summit) seeds no
strokes: seeded, every stroke radiates from one point, a starburst.

## Running things

```bash
npm test          # about 1600 tests, offline; about 4 minutes on the Pi 5
npm run dev
npm run deploy    # builds and pushes to Cloudflare
```

**Use `./node_modules/.bin/vitest`, not `npx vitest`.** `npx` resolves to a
different cached major version that swallows `console.log`, which will make you
think a probe produced no output.

Several tests are guarded by environment variables so `npm test` stays offline and
fast. They are the fastest way to check real behaviour:

```bash
REAL_DATA=1 SAMPLE_DIR=/tmp ./node_modules/.bin/vitest run scripts/renderRealMap.test.js
# that file holds two: Serra da Estrela (inland, writes an SVG per algorithm) and
# a real coastal sheet asserting no algorithm draws on the water. Add `-t "real
# coast"` for the second alone.
GPX_DIR=/path/to/gpx SAMPLE_DIR=/tmp ./node_modules/.bin/vitest run scripts/renderUserRoutes.test.js
BENCH=1 ./node_modules/.bin/vitest run scripts/bench.test.js
# The horizon view over Serra da Estrela and Zermatt, one SVG per style, with
# stroke, short-stroke and time counts printed:
REVIEW=1 SAMPLE_DIR=/tmp ./node_modules/.bin/vitest run scripts/reviewHorizon.test.js
# The 2026-11 algorithm review's probes (gallery, prototypes, drape,
# screen-space) are REVIEW-gated too; docs/review/algorithm-review.html is the
# write-up they fed.
```

`scripts/pngDecode.js` decodes PNG on `node:zlib`, so the pipeline can be driven
against real tiles outside a browser. Node has no `createImageBitmap`.

Regenerate the stroke fonts (only if the font set changes):

```bash
node scripts/buildFonts.mjs "/c/Program Files/Inkscape/share/inkscape/extensions/svg_fonts"
SAMPLE_DIR=/tmp ./node_modules/.bin/vitest run scripts/emitTestSheet.test.js   # writes the test sheet
```

To rasterise an SVG for inspection, headless Chrome works and needs no dependency:

```bash
"/c/Program Files (x86)/Google/Chrome/Application/chrome.exe" --headless=new \
  --disable-gpu --window-size=1400,1000 --default-background-color=FFFFFFFF \
  --screenshot=out.png wrapper.html
```

## Clearing round lettering

Text and symbols clear the drawing along their own strokes (`core/wrap.js`), not
round a box: a line keeps `gap` (`letteringGap`, carried on each text item and
marker in the request, 0.5 mm by default) of paper between its ink and theirs,
so the distance from centre line to centre line is the gap plus half of both
pens. A symbol's outlines are solid as well (a pin's head, a flag's pennant).
A piece the cut makes that is shorter than the letters' cap height is dropped,
or a word fills with dashes between its letters. Because the clearing reads the
layers' pen widths, a pen width is geometry on a sheet with lettering:
`App.vue` then keys the layers with `layerGeometryKey(layers, { penWidths: true })`,
so a new width renders instead of restyling.

## Goldens

Two sets of fixtures pin what a sheet is, both built from the requests in
`src/__fixtures__/goldenRequests.js` (the default settings and each preset, against
one fixed view over Serra da Estrela):

- `src/__fixtures__/requests/*.json`: the worker request each one builds, in
  today's layered shape: every layer's options and every pen slot
  (`renderRequest.snapshot.test.js`). A diff means a setting stopped reaching the
  worker, or a deliberate change. Until 2026-12-16 these held the request as it
  was before the layer stack, compared through a converter back to that shape;
  it had one pen per technique and could not see a second pen, so it was retired
  once the layer stack was the only input.
- `src/__fixtures__/preset-svg/*.json`: the SVG each one renders
  (`presetSvg.test.js`).

`UPDATE_GOLDENS=1 ./node_modules/.bin/vitest run src/renderRequest.snapshot.test.js
src/presetSvg.test.js` rewrites both sets; a missing file fails rather than being
created.

The
rule: **a golden changes only in a commit whose message says why.** They exist to
show that a refactor changed nothing, so a diff in them under a "no behaviour
change" commit is a bug, not something to regenerate away. When one is meant to
change, say which and why in the message, and read the diff first.

## Interactive timings

`appState.renderLog` (newest last, capped at 200) holds one
`{ requestedAt, finishedAt, draft, kind }` per landed render, times from
`performance.now()`; `kind` is `'render' | 'restyle'`.
`scripts/benchInteractive.browser.js` is a snippet, not a module: frame the
sheet, select contours, let one render finish, evaluate it in the dev page
(`(0,eval)(await (await fetch('/scripts/benchInteractive.browser.js')).text())`),
then `await benchInteractive()`. It takes about 60 s, longer than one
javascript_tool call allows: start it with `.then(r => window.__r = r)` and poll.
It waits by polling `renderLog.length` with setTimeout, never rAF.

Baseline, 2026-12-13, Windows 11 desktop (32 logical cores, 32 GB), Serra da
Estrela at `#11.3/40.3217/-7.6136`, A3 landscape, contours, field 900 x 616.
Median of three runs; "samples" is landings. Times in ms.

| case | before: samples | before: medianMs | before: maxGapMs |
| --- | --- | --- | --- |
| contour-drag (interval 10..40, 50 ms steps) | 1 (0 during the drag) | 3173 | 3173 |
| pen-colour (x5) | 5 | 781 | 835 |
| layer-toggle (hachures on/off, x10) | 10 | 904 | 1052 |

For contour-drag the one landing arrives about 3.2 s after the drag starts: the
drag lasts 1.5 s, then the 250 ms debounce and the render. Nothing lands during it.

After drafts (Task 6, 2026-12-13, same machine): `pointerdown` on a range input
sets `appState.dragging`; while it is set `scheduleRender` calls
`updateMap({ draft: true })` at once, and the request uses `draftDetail(detail)`
(a quarter, at least 150). `pointerup`,
`pointercancel`, window `blur` or `change` ends it with one full render. The
bench now simulates the drag (panel must be open) and reports `timeouts`,
`landedDuringDrag`, `draftsDuringDrag`. Three runs, contour-drag: 19-21 landings
during the drag, median gap 94-103 ms, maxGapMs 488-497.

After phase 1 (Task 7, 2026-12-13, same machine, same sheet, contours only,
settings panel open; one warm-up run discarded, then three recorded; median of
the three, `timeouts` 0 throughout):

| case | after: samples | after: medianMs | after: maxGapMs |
| --- | --- | --- | --- |
| contour-drag (interval 10..40, 50 ms steps) | 23 (22 during the drag) | 93 | 479 |
| pen-colour (x5) | 5 | 14 | 16 |
| layer-toggle (hachures on/off, x10) | 10 | 377 | 438 |

Targets: pen colour under 100 ms (met, 14-19 ms) and drag gap under 500 ms (met,
442-480 ms across the runs). The drag figure has two parts. The longest gap
*during* the drag was 273-402 ms (median 338; every landing in it a draft). The
rest of maxGapMs is the gap before the full-detail render after release, which
is a full render and not a draft: 438-474 ms from release (median 449). Both
sit under 500 ms here, but a run on the same checkout earlier the same day
recorded 488-497 ms and others 757-925 ms, so the margin is thin and varies
with the machine's load; do not read 500 as a guarantee. The during-drag and
release figures come from the bench snippet extended in the page, not from the
committed file, which reports only the combined maxGapMs.

After the layer stack (Task 17, 2026-12-14, Raspberry Pi 5 under Chromium with
SwiftShader, so absolute numbers are far slower than the Windows desktop above and
only the shape is comparable). Same sheet and view, but the layers are one
contours layer (added from the Layers stage, the default ridge-line layer
removed), settings panel open. One warm-up run discarded, then three recorded,
median of the three, `timeouts` 0 throughout, nothing else running (a first
attempt with the test suite running alongside was discarded):

| case | after layers: samples | after layers: medianMs | after layers: maxGapMs |
| --- | --- | --- | --- |
| contour-drag (interval 10..40, 50 ms steps) | 4 (2 during the drag) | 782 | 1069 |
| pen-colour (x5) | 5 | 37 | 49 |
| layer-toggle (hachures on/off, x10) | 10 | 682 | 935 |

Pen colour is still a restyle: the last `renderLog` entry after a pen change has
`kind: 'restyle'`, and its 33-37 ms is the whole cost. The drag lands only 1-2
drafts during its 1.5 s on this machine (19-21 on the desktop) because a draft
takes about as long here as the drag has steps; compare the pen-colour row, which
is machine-independent in kind, rather than the drag row. The run 0 warm-up gave
a drag with no landing during it (2813 ms median), which is why it is discarded.
Run it from /tmp/pmsmoke with playwright-core:
`chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox',
'--use-gl=swiftshader', '--enable-unsafe-swiftshader'] })`, add the contours layer
through the tiles, then evaluate the snippet and poll `window.__r`.

## Driving the app in a browser

`window.appState` is exposed in dev builds only. In production, find the Vue
instance by walking for an element whose `__vue__` has the property you want —
`.app-container.__vue__` is not reliably the App component.

**The automation tab is always `document.hidden`.** rAF is throttled, so MapLibre
never paints and its style never finishes loading: you will see `isStyleLoaded()`
false and conclude the basemap is broken when it is not. Taking a screenshot pumps
frames and it recovers. Verify placement and geometry numerically; leave "how it
looks" to a human. A long `await` loop over rAF will hang the CDP call.

## Traps already paid for

Each of these was a real bug that looked like working code.

**Camera view: ground-computed lines converted to millimetres twice.**
Algorithms the camera view has no special case for (hachures, streamlines,
Lehmann, drainage) are computed on the field and kept where `seenRuns` says
they are seen. `seenRuns` returned millimetres, and `toBands` converted them
again as if they were buffer pixels: every such layer came out a quarter size
in the sheet's top-left corner, four times too dense, at the wrong depth band.
It looked like an algorithm that does not suit perspective. The giveaway is a
bounding box identical across algorithms. `seenRuns` returns pixels;
`horizonGeneric.test.js` holds it.

**Camera view: the ground-computed path converts sizes from the map view's
table.** Besides its own six (`GENERIC_MM`), it converts every key of
`MILLIMETRE_OPTIONS` (composite.js) that the layer carries, so a new millimetre
option is converted in both views by adding it there once. It also passes
`cameraView: true`: a technique whose plan-view stroke would be straight in the
field (a fixed hatch angle) uses its form-following stroke instead, since a field
row here is a depth, not a line on the ground. Hide such an option in the
camera view with `showIf(o, c) => !c.horizon`. `CROWDING` thins a technique's
strokes where they crowd on paper; dots are never thinned, nor is a group
marked `thin: false` (outlines: the shadow line, ridges and valleys).

**Second differences need a blur that keeps planes plane.** The shared
`blurGrid` renormalises its weights where the window runs off the data. That is
right for a surface, but on a plain slope it bends the blurred ground along the
sheet's edge and round every hole (the sea, once cut), and a Hessian reads that
bend as strongly as a real crest. Ridge lines drew a crest along the edge of a
ramp, and curvature strokes hooped along the border. `hessianField` and the
ridges' TPI use `blurLinear` (`algorithms/hessian.js`), which reflects each run
of data through its end sample, f(a − k) = 2 f(a) − f(a + k), so any plane
passes through unchanged. Do not switch them to `blurGrid`; do not switch
`blurGrid` to this either, or every golden moves.

**Ridge lines are height ridges, not curvature maxima.** Thinning by the
curvature strength put a "valley" at the foot of every slope, where the ground
bends up hardest but still falls across the line. `ridges.js` keeps a cell where
the blurred height is highest (lowest) across the line, and uses the strength
only for the thresholds.

**Camera view: margins on pivot distances.** `near`/`far` in the camera view
are distances from the pivot, which looking nearly straight down is thousands
of kilometres behind the camera's foot. `far * 0.98` as "a little short of the
far edge" cut every ridge line off the sheet from 100 km up, and the top
quarter from 8 km, while the rasteriser covered the whole sheet. Take margins as
a share of `far - near`. `horizonSteep.test.js` holds it.

**`bitmap.close()` before reading `bitmap.width`.** Closing an `ImageBitmap` sets
its dimensions to zero, so a tile came back claiming to be empty and every sample
became nodata while reporting that all tiles had loaded. Read dimensions first.
`buildHeightField` now also counts a zero-dimension tile as missing.

**Unbounded nearest-neighbour search.** The spatial index in `optimize.js` widens
until it finds *something*, however far, only for the caller to reject it as out of
tolerance. Merging must pass its tolerance as `maxDistance`. Symptom: sparse
geometry is slower than dense — 493 segments took 5.6s while 11920 took 0.9s.

**Name collisions in the options bag.** All algorithms share one options object.
`levels` meant an array of contour elevations to one and a tonal step count to
another. Hatching's is renamed `toneLevels` at the registry boundary, and
`contourLevels` accepts only an actual array.

**Marching squares on exact sample values.** A level landing precisely on grid
values (a cone at round numbers) produces zero-length segments and junctions shared
by six segments, chaining into fragments. The level is nudged below measurable
precision and degenerate crossings dropped.

**Allocation in the streamline hot loop.** `sampleGradient` returning a fresh
object twice per step, over millions of steps, was most of the running time. Use
`sampleGradientInto` with the module-level scratch objects.

**Fixed slope ranges for hachures.** Normalising steepness across a fixed span of
angles gives uniform static on real terrain, which occupies a narrow band of it.
`slopePercentiles` takes the range from the data. This turned 124740 strokes into
22712 and made the map legible.

**Streamlines give uniform density by design.** That is the Jobard & Lefer
guarantee. They convey direction, not height. Hachures are the density-varying
member of that family; do not "fix" streamlines by making them vary.

**One occlusion buffer for both the strokes and the drapes.** A contour draped
on the relief lies on the ground *between* the ridge-line strokes, so testing it
against the buffer those strokes mark lets every nearer one that crests above it
take a bite: the contour comes out as dashes. It looks like a rendering artifact
with no cause, and the giveaway is that it follows the line-count slider rather
than the terrain — 105 pieces at 10 rows, 837 at 120, and back to 80 once every
row was drawn. Drapes get a horizon marked from every field row, which also means
changing the line count no longer changes which contours are visible. Note that a
smooth hill cannot show this: its contours run parallel to the rows and never
graze one. It takes terrain the contours wander across.

**A plain-http tile cache on an https page.** The browser refuses the request
without sending it, and `loadFromCache` files a rejected fetch as a *miss* —
deliberately, because a miss is ordinary. So a cache that is up and serving
reports every tile absent, and nothing says the page never asked.
`describeCacheBase` decides this before any fetch and the panel shows the reason.
Localhost is exempt, which is what makes a local tile server work under
`npm run dev` but not against the deployed site.

**The seabed setting the baseline for the land.** Terrarium carries real
bathymetry, so a coastal sheet's lowest sample is the ocean floor: off Iberia
-5246m against a 3436m summit. `oceanLevel` stops those lines being *drawn*, but
`computeRange` still counted them, so water positioned and scaled a drawing it
was not part of. Two symptoms at once, and only the first is obvious. Every line
on the sheet was lifted by one constant — 34.5mm of an A3, measured at Lisbon,
Porto, Cadiz and Gijon alike — so the whole drawing sat north of the map beneath
it in every perspective, which is what makes it read as a projection bug rather
than an elevation one. And the relief silently shrank: only 3436 of 8682 metres
of range was land, so a 57mm setting gave the land 22mm. `computeRange` now takes
a `floor`, and both places that derive displacement (`scene.js`,
`algorithms/ridgeline.js`) pass `oceanLevel` — measure the range over the ground
that will actually be drawn.

**An opaque CSS background under the preview canvas.** Upstream painted a
checkerboard behind `.height-map` to show the overlay area. It sits between the
sheet and the map, so paper transparency revealed checkers rather than terrain.
Removed — but the lesson is to check the stylesheet before believing a screenshot.

**Frame: the GLSL and `frameHeight` are one formula.** The terrain and line
shaders apply exaggeration and curvature with `HEIGHT_EXPR`, spliced from
`frameShader.js`; `frameShader.test.js` evaluates that exact string against
`frameHeight`. Edit the formula there, never in the GLSL text by hand, or the
draft drifts from the true render with every test still green.

**Frame: longitude scales at the camera's foot.** The worker's region and
`sheetFootprint` scale longitude by the cosine of the *foot's* latitude. A local
frame scaled at the target's was off by up to 0.67 mm on paper at look-down 5.
Convert with `lngLatToLocal(..., fc.origin)`, whose `scaleLat` carries this.

**Frame: the eye stands where the worker's does.** `rasteriseHorizon` sets the
eye from the median of the middle tenth of the target's row
(`groundUnderCamera`). Taking the height at the target alone sat the whole Frame
view 6 to 8 px below the true render. `groundLikeWorker` follows the worker's
rule.

**Frame: never transfer a memoised field.** The `frame` job posts its heights
as transferables, which detaches them. They are copies; posting the
`fieldMemo` field's own `data` would empty it for every later render.

**Frame: three prepends its own lines to a `RawShaderMaterial`.** A source that
starts with `#version 300 es` then fails to compile. `scene.js` strips that line
and sets `glslVersion: THREE.GLSL3`.

## Test-writing traps

Five test expectations in this repo were wrong while the code was right. Three
had the same shape: a fixture that could not show the effect being asserted.

- **Radially symmetric terrain hides directional effects.** A gaussian hill's
  contours are circles, so rotating the light provably changes nothing. Use
  asymmetric terrain for anything involving direction.
- **Near and far are easy to invert.** The top of a sheet is the *far* ground, so
  rows there cover *more* ground, and a camera compresses them. Got this backwards
  twice, once in a region test and once in a compass test. A third time while
  testing the ocean baseline: a fixture whose land rose *towards* the viewer let
  the nearest row occlude every row behind it, so the drawing was one line and
  the assertion measured nothing. Put the coast down the sheet rather than
  across it, and every row carries both the shore and the summit.
- **A point on a polygon's boundary is not inside or outside it.** Ray casting is
  undefined there and will answer either way. Two assertions were written against
  it and both were wrong while the code was right: a convex hull's own vertices
  lie on its boundary, and a clip lands its cut vertices exactly on it. Assert
  what actually matters instead — for a convex ring, that the point is on the
  inner side of every edge; for clipped geometry, that points sampled *along* each
  stroke are outside, since ink is segments and a vertex touching the edge is
  fine.
- **Physical intuitions need checking against the algorithm.** Flooding a cone
  *reduces* line count, because a horizontal cut through a cone is one interval,
  not two. Occlusion is correctly a no-op until displacement outruns row spacing.

When a test fails, work out which of the code and the test is wrong before
changing either. Several of these bugs were found because a *test* was wrong in an
informative way.

## Deployment notes

- Adding a `route` to `wrangler.jsonc` **silently disables the workers.dev URL**
  unless `workers_dev: true` is set. It is set; leave it.
- `index.html` already serves `Cache-Control: max-age=0, must-revalidate`. There is
  no stale-bundle problem; a normal reload is enough. Do not advise hard refreshes.
- The local network resolves `ai-forged.uk` to `192.168.0.1`, so `curl` from this
  machine cannot reach the deployed site. Use `--resolve` with a Cloudflare IP.
- Cloudflare injects a bot-detection script, so the served page is about 900 bytes
  larger than the built one. That is not a bug.

## Things deliberately not done

- G-code, HPGL and machine-specific backends. Output is generic layered SVG.
- **OpenTopography and Copernicus GLO-30. Measured, and not worth building.**
  COP30 is more accurate than SRTM, by roughly one to five metres. On an A3 sheet
  of Serra da Estrela the relief maps 1742m of elevation onto 26mm of paper, which
  is 15 microns per metre of height, so that whole accuracy gain is 0.015 to
  0.075mm: under a third of a 0.25mm pen. Measured high-frequency detail in the
  current data averages 2.1m, which is 0.031mm on paper. None of it is drawable.

  It would not help where data *is* the limit either. Below about 3km across, a
  30m sample covers more than a third of a millimetre of paper and stair-steps,
  but COP30 is also 30m.

  Terrarium is not plain SRTM, and is already better than COP30 in places: 3DEP at
  10m over the United States, ArcticDEM at 5m above 60 degrees north, EUDEM plus
  national data across Europe, UK at 2m.

  What would actually improve close-up maps is national LiDAR: Spain publishes
  MDT02 at 2m (PNOA, free for non-commercial use via CNIG) and Portugal publishes
  0.5m and 2m DTM under CC BY 4.0 via DGT. That is 15 to 60 times finer, and it is
  the only thing that changes what a pen can draw at small scales.

- **Portugal LiDAR: built, then removed (2026-12-13).** DGT's 50cm and 2m
  terrain models were wired in end to end, but the panel could not be used from
  the page (it read the place-search result as the sheet, and DGT's catalogue
  search refuses cross-origin calls), tiles had nowhere sanctioned to be hosted,
  and the gain only reaches paper on sheets under about 3km across. The code is
  in the tag `lidar-last`. Everything learned — the DGT STAC route, the tile-grid
  formula, the licence trap, the CORS and Keycloak dead ends, the R2 and tunnel
  hosting analysis, the fixes a revival needs first, and how to restore it — is
  in `docs/archive/portugal-lidar.md`. Read that before rebuilding any of it.
  The review is `docs/review/2026-12-13-portugal-lidar-review.md`.

### Next

- 2-opt path refinement. The sort interface is open for it.
