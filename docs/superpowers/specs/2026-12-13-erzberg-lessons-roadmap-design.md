# Lessons from erzberg: faster redraws, a layer stack, OpenStreetMap, a 3D framing view

Date: 2026-12-13
Status: approved 2026-12-13

## Intent

The user likes four things about [erzberg](https://github.com/sorny/erzberg)
(MIT, v1.86.2, read at commit 7c4c035):

1. It redraws quickly while settings are tuned.
2. It has many drawing techniques, and they are easy to combine.
3. Its panel: draw modes as a list you compose, each with its own settings.
4. It pulls OpenStreetMap features (rivers, sea, peaks, POIs) onto the terrain.

The user dislikes three things, and peak-map already avoids all of them, so
they must stay avoided:

- erzberg only draws the file you loaded. peak-map draws anywhere, from tiles.
- erzberg picks an area by place-name search. peak-map picks it visually on the
  map.
- erzberg carries features this project does not want: soundscapes,
  murmurations, colour and Riso modes, satellite imagery, land cover, STL/PNG/WebM.

The aim is to take erzberg's engine ideas and its composition model into
peak-map, not to merge the two programs.

## Why erzberg feels fast (the findings this rests on)

| erzberg | peak-map today |
|---|---|
| Geometry is built once in 3D; the GPU projects it, so moving the camera rebuilds nothing. | Lines are computed in paper millimetres for one camera; every pan or tilt re-runs the pipeline. |
| Three cost tiers. A derived key list decides what rebuilds; colour, weight and dash are shader uniforms. | `algorithmPens` changes call `scheduleRender()`: a full render. |
| The worker caches each input separately: raster, blur, vector drapes, masks. | `fieldMemo` holds the elevation field (and `buildHeightField` caches decoded tiles). Every algorithm re-runs on any change. |
| Requests coalesce: a running build finishes, the newest request waits, the rest are dropped. They measured that cancelling meant nothing ever finished under a continuous stream. | `renderService.requestRender` cancels the job in flight on every request. |

## Goals

- Changing a setting while dragging a slider shows a result during the drag,
  not only after release.
- Pen colour and width changes redraw without running the worker.
- A sheet is a list of layers. Each layer is one technique with its own
  settings and pen, and the same technique can appear more than once.
- A layer can be limited to part of the sheet (a mask).
- OpenStreetMap features can be loaded for the sheet and drawn as layers,
  draped and hidden behind the terrain like GPX tracks.
- A 3D view for framing and tuning, where moving the camera is immediate, and a
  **True preview** switch that shows exactly what will be exported.
- More techniques from erzberg's catalogue, one at a time.

## Non-goals

- Anything from erzberg's "dislike" list above.
- Loading arbitrary heightmap files or GeoTIFFs in other CRSs.
- Any LiDAR work. It was removed; see "LiDAR is removed" under Constraints.
- A GPU renderer for the export. The SVG keeps coming from the worker.
- G-code, HPGL, plotter drivers (unchanged from AGENTS.md).

## Anti-goals (would be failures even if they work)

- The screen and the SVG disagree **without the user being told**. The 3D view
  must say it is a draft; the True preview must match the SVG exactly.
- A setting that silently stops applying after the layer-stack change.
- The 90° map view and the camera view stop matching at the 89.75 switch
  (AGENTS.md "The two pipelines must agree at 90°").
- The true render gets slower to buy a faster draft.

## Constraints

- `src/core/` stays pure: no DOM, no MapLibre, no canvas, no three.js.
- Everything on paper is in millimetres (AGENTS.md invariants).
- Vue 2.7 single-page app, Vite, deployed as static assets on a Cloudflare
  Worker. No server is added.
- Network requests happen only when the user presses a button (OSM fetch).
- **LiDAR is removed** (user, 2026-12-13, after
  `docs/review/2026-12-13-portugal-lidar-review.md`). Every phase is built on
  the tiled sources only, with no LiDAR special cases. If it comes back it
  returns as its own piece of work, from `docs/archive/portugal-lidar.md` and
  the tag `lidar-last`.
- erzberg code or formulas that are ported carry an MIT credit in the file
  header.
- No settings are persisted between visits today except pen profiles
  (`peak-map.penProfiles.v1`) and the tile cache URL; presets live in
  `src/presets.js`. The URL hash carries only the map position. So the layer
  stack migrates code presets and pen profiles, not saved user sessions.

## Approaches considered

For the overall shape:

- **A. Port erzberg's ideas into peak-map, phase by phase (chosen).** Keeps the
  map, the tiles, the millimetre pipeline and the 766 tests. Each phase
  ships on its own.
- B. Fork erzberg and add a map and tiles to it. Gets its panel and 80 modes for
  free, but it is React/three.js, desktop-only, file-based, and every one of
  peak-map's camera-view, plot-quality and LiDAR pieces would have to be
  rebuilt. Rejected.
- C. Only port techniques, leave the engine. Cheapest, but adds nothing to the
  two things the user named first (speed, combining). Rejected.

For the 3D view, see Phase 4.

## Phases

The order is fixed by dependencies: 1 makes everything after it cheaper to use;
2 is the model 3 and 5 plug into; 4 can start after 1 but is the largest.
Each phase gets its own implementation plan.

---

### Phase 1: engine responsiveness

**1a. Coalesce instead of cancel.** `renderService.requestRender` no longer
cancels the running job. While a job runs, a new request becomes the single
`queued` request (replacing any older queued one, whose promise settles as
superseded). When the running job finishes, the queued one is sent. A running
job is still abandoned at its next `stillCurrent()` checkpoint if it has run
much longer than recent renders (builder's call on the threshold; erzberg uses
an outlier test against measured cadence). `requestExport` is unchanged.

**1b. Style-only redraws.** Every request-affecting setting is classified as
`geometry` or `style`. `style` covers pen colour and width per layer, track
file styles, paper colour, compass colour and pen width, and preview-only
settings (`paperOpacity`, `passOffset`). A style change re-applies pens to the
last result's layers on the main thread and calls `redrawPreview`; the export
receives the current pens. The classification lives next to `PARAM_INFO`
(one field per entry), and a test fails if a key the request reads is
unclassified. Builder to confirm which settings are truly style-only (for
example whether pen width feeds the pass count under `weightMode: 'passes'`).

A pen change can change the plot order (`orderForPlotting` sorts light to dark
and broad last), which sections merge at export, and the pen plan. So a style
redraw re-runs ordering and the pen plan on the main thread through the same
pure functions in `core/penPlan.js` the worker uses, never a copy; the preview
draws layers in that order. *(Call made after review.)* A setting that turns
out to change geometry (for example through `minLoopDiameter` or the pass
count) is classified `geometry`.

**1c. Cache each layer in the worker.** In the flat map view, each layer's
output is memoised on (field key, layer id, its resolved options). Draped mode
interleaves all layers in one depth walk, so it is cached as a whole. In the
camera view, `rasteriseHorizon`'s buffers are cached on (field key, camera,
smoothing), and layers are re-derived from them.

**1d. Coarse result while dragging.** During a slider drag (`input` events),
render at a reduced `detail` (builder's call, about a quarter); on release
(`change`), render at full detail. The preview shows a small "draft" marker
while a reduced render is on screen. A draft may differ visibly from the full
render (fewer lines, different hachure density); it is not required to be a
subsample. *(Call made after review.)*

**Done when:** before/after timings for three cases are recorded in AGENTS.md:
dragging the contour interval, changing a pen colour, toggling one layer, on
the default A3 sheet over Serra da Estrela. The first measurement is taken
before any change. Targets *(call made after review; a record, not a CI
gate)*: a pen change redraws in under 100 ms; during a drag a new draft lands
at least every 500 ms.

---

### Phase 2: the layer stack and the panel

**Model.** `selectedAlgorithms`, `algorithmPens` and the flat
`algorithmOptions` are replaced by:

```js
layers: [
  {
    id: 'L3',                 // stable, used in pen-layer names: 'contours@L3'
    technique: 'contours',    // a registry id from core/algorithms
    name: 'Contours, fine',   // user-editable
    enabled: true,
    options: { interval: 10 },// only what this layer overrides
    pens: { contours: { color: '#8a5a2b', width: 0.3 } },  // one per sub-layer
    mask: null,               // see Masks
  },
]
```

**Sheet settings vs layer settings.** Settings that describe the sheet stay
flat in `appState`: paper, camera, `heightScale`, `terrainSmoothing`, the
light, `drape`, `occlude`, ocean level, optimiser. Settings that describe one
technique move into its registry entry as an options schema (key, default,
units, which `PARAM_INFO` entry explains it). Pen-physical settings that pen
profiles carry today (`hatchSpacing`, `dotSpacing`, `dotLength`) stay
sheet-level **defaults**: a layer uses the sheet value unless it overrides it,
so a pen profile still changes every layer that has not been tuned by hand.

**Worker request.** `request.layers` replaces `algorithms` + `algorithmOptions`.
`composite.js` runs each enabled layer with sheet settings merged under its
own options, and suffixes each output pen layer with `@<layer id>`. The pen
plan and plot ordering work on the resulting pens as now. The skyline stays a
sheet feature with its own pen.

**Duplicate.** Each layer has "duplicate", which copies it with a new id.

**Masks.** A layer's `mask` limits where it draws:

```js
mask: {
  mode: 'include' | 'exclude',
  elevation: [min, max] | null,   // metres
  slope: [min, max] | null,       // degrees
  polygons: [[[lng, lat], ...]],  // drawn on the map, or from OSM areas (Phase 3)
}
```

The mask is evaluated once per field sample into a bitmap the technique
receives; techniques skip masked cells (erzberg's `maskedTerrain` pattern).
The camera view rasterises the bitmap into its buffers like the other fields.
Polygons are drawn on the MapLibre map (click to add vertices, double-click to
close). Polygon editing beyond add/delete is the builder's call.

**Presets.** `PRESETS` are rewritten in layer form and `applyPreset` builds the
layer list. Each preset's SVG output is compared before and after the change
on the test field and must match. The comparison is on the final optimised
SVG, per pen (colour + width), on path data, ignoring layer ids and names
(the `@L3` suffixes are new) and the order of paths within one pen's merged
group. *(Call made after review.)* Layers that share a pen merge at export as
sections with the same pen do today.

**No setting silently stops applying.** Before the model change and before the
`App.vue` split, a snapshot test records the worker request built from each
preset and from the default state. After each change the request (mapped to
the new shape) must be equivalent. This, the preset SVG comparison, and the
existing `paramInfo.test.js` are the acceptance checks for the split.
*(Call made after review.)*

**The panel**, after erzberg:

- A stage rail down the panel edge: **Area** (region, data source, and the
  elevation source),
  **Terrain** (smoothing, height scale, light, camera), **Layers**,
  **Overlays** (GPX, OSM, text, symbols, compass), **Sheet** (paper, margins,
  paper colour), **Output** (optimiser, pen plan, export).
- **Layers** shows the stack, top-to-bottom in plot order. Each row: on/off,
  name, pen swatch, a one-line summary of its settings when collapsed (for
  example `10 m · 0.3 brown`), drag to reorder, duplicate, delete.
- "Add layer" opens a sheet of technique tiles grouped by family (Lines,
  Shading, Water, Rock, Accents), each with a small glyph of its mark.
- A search field at the top filters settings across all stages by label and
  `PARAM_INFO` text.
- The (i) explanations stay.

`App.vue` (1800 lines, one file) is split into one component per stage as
part of this phase.

---

### Phase 3: OpenStreetMap layers

**Fetch.** A "Load map features" button in Overlays fetches from the Overpass
API for the sheet's sampled region (its outline, padded). One query, built from
the ticked categories. Mirrors tried in order (overpass-api.de,
overpass.kumi.systems, overpass.private.coffee), with a timeout and a feature
budget that is reported, never silently applied. Results are kept per
(region, categories) for the session.

**Catalogue**, ported from erzberg's `osmCategories.js` (MIT), first set:
water bodies, waterways, coastline and sea, peaks and saddles, springs and
viewpoints, roads and paths, railways, hiking routes, cliffs, admin
boundaries. Buildings and land use are later. Each category splits features
into buckets by tag value ("Roads · Track", "Roads · Primary"); empty buckets
are not created.

**Layers.** Each bucket becomes an overlay layer in the stack with its own
visibility and the GPX visibility mode (dotted / hidden / visible behind
terrain). Pens: by default every bucket in a category shares the category's
pen (all waterways one blue pen), so a first load adds at most one pen per
ticked category; a bucket can be given its own pen. The panel warns when the
sheet needs more than six pens. *(Call made after review.)*

- **Lines** go through the existing GPX path: projected, draped, occluded, in
  both views. Segments are densified to the field step before sampling (a
  400 m motorway segment must not cut through a ridge) and simplified first to
  half a field sample.
- **Areas** draw their outline, plus an optional hatch fill (angle, spacing in
  mm) clipped to the polygon with `clip.js`, draped and occluded the same way.
- **Points** draw as symbols through `core/markers.js`; peaks get an optional
  Hershey name label from the OSM `name` and `ele` tags.
- **As masks:** any OSM area bucket can be picked as a layer's mask polygons
  (stipple only inside forest, no contours on lakes).

**Sea.** An opt-in "Sea from OpenStreetMap" setting. OSM coastline arrives as
open ways with the land on the left, so they are joined and closed against the
sheet's sampled outline into a sea polygon. That polygon becomes a nodata mask
fed into the existing ocean-cut stage, so every algorithm keeps its one nodata
contract and the camera view's skyline rules are unchanged. Where it is on and
coastline exists, OSM wins; elsewhere the ocean-level cut applies as today.
*(Call made after review.)*

**Credit.** "© OpenStreetMap contributors (ODbL)" joins the SVG attribution
whenever an OSM layer is visible.

Labels along lines (river names) are a follow-up, not in this phase.

---

### Phase 4: 3D framing view with True preview

**Approaches considered:**

- **A. A three.js canvas with peak-map's own camera (chosen).** The view uses
  the exact camera from `cameraForTarget` (position, lens, sheet aspect), so
  framing carries over to the export.
- B. MapLibre's own 3D terrain (`setTerrain`). No new dependency, but pitch
  stops at 85° (the low, near-horizon views cannot be framed), and its lens and
  altitude are not the pipeline's. Rejected.
- C. A MapLibre custom layer drawing three.js inside the map. Same pitch and
  camera limits as B. Rejected.

**Modes.** A switch above the preview: **Frame** (3D, live) and **True
preview** (the worker render, as today). Export is only enabled after a True
preview of the current settings has finished, or it runs one first.

**Frame mode.**

- The canvas shows the sheet's drawable rectangle, with the margins drawn
  around it.
- Drag turns the heading and changes the look-down angle around the map
  centre. The wheel changes the framing (the ground width across the sheet).
  With `cameraAuto` off, a modifier-drag changes the altitude. A two-finger
  drag tilts on touch. Each change writes `lookDown`, the map bearing and the
  framing live, and MapLibre is synced when the user leaves Frame mode (see
  "Decided by the user").
- **Terrain:** a mesh from the same tile cache. Near ground comes from the
  sheet's field. Far ground, out to `cameraMaxDistanceKm`, comes from a coarse
  ring built from lower-zoom tiles. It applies `cameraExaggeration` and
  `cameraCurvature` as the pipeline does, and is shaded with the sheet's light
  (`lighting.js`).
- **Draft layers:** layers that draw in plan (contours, hachures, drainage,
  streamlines, shading) plus GPX and OSM are built by the worker once per
  setting change as polylines on the ground, and lifted to 3D on the mesh.
  This is a **new worker job, `draft`**, always run on a plan (ground) field,
  even when the true render is the camera view: the camera view's own field is
  parametrised by distance from the pivot and its lines come from screen
  buffers, so neither can be reused for a camera-independent draft. The draft
  field covers the sheet footprint plus the far ring at a modest detail, has
  its own cache key next to the true render's, and moving the camera in Frame
  mode does not re-run it unless the view leaves the area it covers.
  *(Call made after review; this makes Phase 4 the largest phase.)*
  Pen colour and width are material properties, so changing them costs a
  frame. Ridge (depth) lines are view-dependent in the camera view, so the
  draft shows evenly spaced cross-view profile lines in their pen instead.
- A "Draft" label stays visible in Frame mode.

**True preview** is the existing worker render and preview canvas, unchanged.
A toggle overlays the draft on it, so differences can be seen.

**Correctness tests:**
- The sheet's four corners projected through the three.js camera matrices
  match `cameraForTarget` and `sheetFootprint` within 0.5 mm on the sheet,
  across look-down angles 90, 75, 45, 20 and 5.
- At 90 the draft and the map view frame the same ground.

**Dependency:** `three`, loaded as a lazy chunk the first time Frame mode
opens. No React or R3F.

**Where the time goes today (measured 2026-12-14, Pi 5, after 8560ac0).** A
30–50 px pan in the camera view takes about 6 s:

| Step | Time |
|---|---|
| Wait for MapLibre to settle | 0.4 s |
| Tiles | 0 s when they were seen before, about 1 s for 36 new ones |
| Sampling the tiles into the camera's grid | 1.25 s |
| Projecting the terrain onto the page (screen buffers) | ~2 s |
| Lines from the buffers | ~2 s |

The same pan in the map view takes about 1 s. A camera-view framing that was
drawn just before still takes 3 s. Tiles are not the cost: they come from
Cache Storage and the decoded cache. Everything after them is laid out from
the camera, so any move changes every sample. Frame mode is the answer to
framing speed, so there is no low-detail "draft while moving" for the true
render. Phase 4 also does the following work:

**After Phase 4 (measured 2026-12-15, Pi 5, headless Chromium on SwiftShader).**

| Action | Before | After |
|---|---|---|
| Move the camera while framing | about 6 s per step, a full camera render | one GPU frame. The CPU time per step is under 1 ms typically, 6.5 ms at most; SwiftShader does not report GPU time. No worker job runs |
| Open Frame, first time over this ground | — | about 2.8 s for the `frame` job |
| Open Frame again over the same ground | — | about 0.03 s |
| Leave Frame | — | one true render, as long as any camera render of new ground (about 5 s) |
| Camera view, back to a framing just drawn | 2.6 s | 0.54 s |
| Camera view, a framing five moves back | a full redraw | 0.62 s |

Leaving Frame lands on the framed width within 0.0001 % after one zoom step. The
Frame draft overlays the true render to within a pixel or two at heading 40 and
look-down 45.

- **True preview of an unchanged framing is quick.** Leaving Frame mode, or
  toggling True preview, at a framing already rendered should take well under
  a second. This needs two things:
  - Camera-view lines are cached per layer, keyed on the screen buffers plus
    the layer's geometry key, as the map view's are. Today one layer's edit,
    or a revisit, redraws every layer's lines.
  - The worker keeps more recent framings. `fieldMemo` is 4 today, and the
    buffers' bulky allowance is 2 per field. Memory is not the limit (owner's
    call: a self-use tool). Size these by bytes, not by count.
- **The draft field sits on a fixed ground grid.** The `draft` job's plan
  field is laid on cells fixed to the ground (for example the tile pixel grid
  at its zoom), in chunks. When the view leaves the area covered, only the
  new chunks are sampled and drawn. The camera view's own field is measured
  from the pivot and cannot do this. That is one reason the draft is a
  separate job.
- **Optional: screen buffers on the GPU.** Once `three` is loaded, the camera
  view's projection and hidden-ground step (`rasteriseHorizon`, ~2 s) could
  render as a depth pass on the GPU. Lines would still come from those
  buffers on the CPU. This is a follow-up after Frame mode works, and only if
  a WebGL depth readback matches the CPU buffers closely enough. Its output
  is checked against the existing camera goldens.

---

### Phase 4b: fly the camera

*Asked for by the owner on 2026-12-15, after using Frame mode.*

**Why.** The camera is aimed at the map centre (`cameraForTarget`).
- "Altitude" is the height above the ground *at that centre*. Changing it slides
  the camera along its line of sight, so it behaves as a distance, not an
  altitude.
- The lens changes on its own to keep the same ground across the sheet. Raising
  the camera is therefore a dolly zoom: the framing stays and the perspective
  changes.

Frame mode made this visible. A 3D view needs a camera that behaves like one.

**The model.** The camera is the thing you set:

| Setting | Meaning |
|---|---|
| Position | The point on the ground under the camera (lng, lat) |
| Altitude | Metres above sea level. Changing it moves the camera straight up or down |
| Heading | Degrees from north, turning the camera where it stands |
| Look-down | 0 (level) to 90 (straight down), tilting it where it stands |
| Lens | A focal length in mm, as on a full-frame camera across the sheet's width: `fov = 2·atan(36 / 2f)` |

What lands on the sheet is what that camera sees. The map's centre and zoom
follow from the camera; they no longer drive it.

**Modes.**
- `cameraMode: 'map'` is the existing aimed camera, unchanged. Presets and
  shared settings keep working.
- `cameraMode: 'fly'` is the new model.
- **Place camera from map** turns a map framing into a fly camera, using
  `cameraForTarget` and the current settings. The picture on the sheet is
  unchanged by the switch. "Match the zoom" becomes this one-off placement.

**Frame controls (fly).**

| Input | Effect |
|---|---|
| Drag (one finger) | Look around: heading and look-down, camera stays put |
| Right-drag, or two-finger drag | Move over the ground, relative to the heading; altitude kept |
| Wheel, or pinch | Fly forward or back along the heading; altitude kept |
| Shift-wheel, or the altitude slider | Up or down |
| Lens presets (24, 35, 50, 85, 135, 200 mm) and a slider | The lens |

- A small readout in Frame shows altitude, height above the ground under the
  camera, heading, look-down and lens.

**Never under the ground** (owner's call). The camera is always at least 10 m
above the ground directly under it:
- **Lowering it** stops at that height.
- **Moving or flying over rising ground** at a fixed altitude lifts it to clear
  the ground. The altitude stored is the lifted one, so going back does not
  drop it again.
- **Typing a lower altitude in the panel** keeps that height.

The readout says when the camera was lifted. Frame takes the ground from its own
fields; the far ring always covers the point under the camera. The worker
enforces the same rule: it reads the ground under the camera from the tiles and
reports when it lifted the eye. So a camera set before any terrain loaded is
still never drawn from inside a hill.

**Map and True preview (fly).**
- The map shows the camera's position and the sheet's footprint.
- Panning the map moves the camera with it.
- Rotating the map turns the heading.
- Zooming the map only zooms the map.
- Leaving Frame centres the map on the point the view's axis meets the ground,
  or on the camera itself when the axis meets no ground.

**Panel.** The Terrain stage's camera settings show the five settings above,
each editable, plus "Place camera from map".

**The worker.** It already takes a position, heading, look-down and lens. One
change: with `altitudeReference: 'sea'`, the eye is `altitude`, not the ground
at the target plus `altitude` (`groundUnderCamera`). The ground still sets the
reference height for exaggeration. The goldens are unaffected, because `'map'`
is the default.

**Straight down.** A fly camera stops at `MAX_PITCH` (89.5), so the camera
pipeline always draws it. At 89.5 that pipeline already matches the map view
(AGENTS.md "The two pipelines must agree at 90°"), so nothing is lost, and the
map's corners, which come from MapLibre's camera and not this one, are never
needed.

**Correctness tests.**
- A fly camera placed from a map framing reproduces that framing: same corners
  within 0.5 mm.
- Raising the altitude moves the eye straight up, with the same position,
  heading and lens.
- No input can put the eye lower than 10 m above the ground under it: lowering
  the altitude, moving over a hill, flying into one, typing it in the panel, or
  a request sent straight to the worker.
- `frameCamera` still agrees with `rasteriseHorizon` within 0.5 mm with
  `altitudeReference: 'sea'`.

---

### Phase 5: techniques from erzberg's catalogue

Each technique is a registry entry in `core/algorithms`, with options in
millimetres, tests on the synthetic fields in `core/testFields.js`, an entry in
`docs/algorithms`, and an MIT credit to erzberg. Each must work in the flat map
view, draped, and in the camera view (through the generic camera path that
`horizonGeneric.test.js` covers). In order:

1. **Curvature streamlines** (erzberg §14). The existing Jobard–Lefer
   streamlines, on a principal-curvature direction field from the Hessian,
   "across form" and "along form".
2. **Cast shadow hatch and shadow line** (§33, §36). A sun sweep gives a lit
   field (cast shadow plus self-shading); hatching fills the shadow, and the
   line is its edge. New: peak-map's shading only uses the angle to the light
   today.
3. **Engraving cross-hatch** (§12). Up to four hatch directions, each switched
   on above a tone threshold, one pen per direction.
4. **Rock and scree** (§13). Downslope strokes on cliffs and dots on scree,
   two pens. For the Swiss preset.
5. **Ridge and valley lines** (§9, §10), from the Hessian and the topographic
   position index.
6. Later: geomorphon landforms (§58), prominence, map grid.

## What is left to the builder

- Thresholds and constants marked "builder's call" above.
- How the worker caches are bounded in memory (by bytes, generous; see Phase 4).
- Component boundaries inside each panel stage.
- Mesh resolution and level-of-detail rings in Frame mode.
- Polygon editing UI beyond add, close and delete.

## Decided by the user after review

- **Desktop first, phone usable.** The panel and Frame mode are designed for
  a desktop. On a phone the stage rail collapses to tabs, and Frame mode takes
  touch gestures (one-finger drag turns and tilts, pinch frames). Each phase
  is checked at phone width as well as desktop.
- **Frame mode replaces the map while it is on.** Same pane: switching Frame
  on covers the MapLibre map with the 3D view; switching it off brings the map
  back for panning and picking the area. Camera changes in Frame mode write to
  the settings live (`lookDown`, bearing, framing); MapLibre's own camera is
  synced when Frame is switched off. Opening Frame runs the `draft` job only,
  not a true render.
