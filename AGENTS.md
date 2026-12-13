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

## Layout

| Path | What lives there |
|---|---|
| `src/core/` | Pure pipeline. Height fields, page, occlusion, layers, optimizer, SVG writer, compass. `dash.js` holds the line-style presets and draws them as geometry. `composite.js` chooses and combines the algorithms, flat or draped. `clip.js` cuts polylines against the page edge and against keep-out shapes. |
| `src/core/algorithms/` | The ten terrain-to-line algorithms, behind one registry interface. `drainage.js` holds pit filling and rivers and lakes, `lehmann.js` the banded hachures. `tone.js` holds tone hatching (Jobard–Lefer, variable density), ruled hatching and stipple, for the shading algorithm. |
| `src/core/horizon.js` | The horizon view: screen-buffer renderer and its layers. `smooth.js` holds the nodata-aware Gaussian and Chaikin smoothing. |
| `src/dem/` | Tile math, elevation source registry, height-field construction. Plus the Portugal LiDAR path: `ptLidarGrid` (grid formula + TM06), `ptLidarCatalog` (public STAC search), `ptLidarRaster` / `rasterMosaic` (GeoTIFF to height field), `lidarCache` (bucket + dropped files), `resolution` (pen-vs-data). |
| `src/gpx/` | GPX parsing, and `trackFiles.js`: routes grouped by source file, with per-section style overrides. |
| `src/worker/` | The render worker: tiles in, SVG out. It owns no drawing logic. |
| `src/main.js` | Map wiring, request building, preview. |
| `src/App.vue` | The whole UI. Vue 2 SFC, one file. |
| `src/components/` | `LidarPanel.vue` and the smaller UI pieces. |
| `scripts/` | Guarded probes and benches, a Node PNG decoder, and the LiDAR fetcher (`fetchLidar.mjs` + `dgtAuth.mjs` + `lidarRegions.mjs`). |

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
it then throws away. **Note the over-plot band may fall outside the fetched LiDAR
tiles**, since `LidarPanel` picks them from `appState.bounds` rather than the
sheet; `rasterMosaic` tolerates the gap, so the bottom band simply will not fill.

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
npm test          # about 710 tests, offline, ~20s
npm run dev
npm run deploy    # builds and pushes to Cloudflare
```

Portugal LiDAR, which needs a free DGT account in `.env` (see `.env.example`):

```bash
npm run lidar:list                                   # tile counts and storage budget
node scripts/fetchLidar.mjs --region "Sintra" --dry-run
node scripts/fetchLidar.mjs --region "Sintra" --out /path/to/cache
node scripts/fetchLidar.mjs --bbox -9.5,38.75,-9.32,38.85 --resolution 2m
```

Nothing in `src/` ever reads those credentials, and nothing may: the site is
public, so a credential in the bundle is a credential given to every visitor.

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
(a quarter, at least 150; never with LiDAR tiles loaded). `pointerup`,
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

- **Portuguese LiDAR is built and in use.** It is the one thing that changes what
  a pen can draw at small scales, and it took a while to find the right route, so
  the dead ends are recorded below to stop anyone walking back down them.

  **The route that works.** DGT publishes rasters through a STAC catalogue at
  `https://cdd.dgterritorio.gov.pt/dgt-be/v1`, which is public and needs no
  account to read:

      MDT-50cm, MDT-2m    terrain, bare earth
      MDS-50cm, MDS-2m    surface, including trees and buildings
      LAZ                 the point cloud
      ORTOS-1995..2025    orthophotos
      ACORES-*            the Azores

  `POST /search` with a bbox and a collection returns STAC items whose ids embed
  the tile name (`MDT-50cm-197501-07-2025`). Each carries one asset: a Float32
  GeoTIFF in EPSG:3763, one square kilometre, nodata -999. 50cm tiles are
  2000x2000 and 21.35MB; 2m tiles are 500x500 and about 1.33MB.

  **The tile index is a formula**, in `ptLidarGrid.js`. Tile names look opaque and
  are not: they encode the tile's position on a one-kilometre grid in EPSG:3763.

      col = floor(x / 1000)
      row = floor(y / 1000)
      name = (col + 200) * 1000 + (row + 301)

  Checked against all 91196 tiles in DGT's published index
  (`LiDAR2024_2025_Secciona.gpkg`, plain SQLite) with no mismatches, every tile
  exactly 1000m square. That module also carries the ETRS89 / Portugal TM06
  projection both ways with no dependency: Torre at 40.3217N 7.6136W projects to
  (44154, 72684), naming tile LO-244373, which the service confirms belongs to
  Covilha, Manteigas and Seia — the three municipalities meeting at the summit.
  A real file closed the loop: `MDT-50cm-238372-04-2024_v01.tif` is 2000x2000 at
  exactly 0.500m, extent x 38000..39000 y 71000..72000, precisely what
  `tileBounds` predicts from the name.

  **The minting endpoint is `/dgt-be/v1/download/<sha256>`, and the public search
  hands it to you.** Each asset `href` is that URL, not a bucket path, and no
  account is needed to read it — which is why adding to the cart works logged
  out. Logged out, a GET answers `302 -> /auth/login`; logged in, the same GET
  answers `302 -> <presigned URL>`. *The redirect is the mint.* A HAR of a real
  download appears to contain no minting call because DevTools does not log the
  `<a download>` navigation, only the presigned request it redirects to. That
  absence is misleading and cost an afternoon.

  Presigned URLs last an hour (`X-Amz-Expires: 3600`), sign only `host`, and
  carry no `X-Amz-Security-Token` — so a static MinIO key signs them
  server-side, not temporary credentials held by the browser. Nothing signs
  anything client-side: all nine scripts in that HAR were checked and none
  contains `aws4_request`, `hmac`, or a key.

  **Why a page cannot do this, and a script can.** CORS is a rule browsers impose
  on themselves; the server blocks nothing. `/dgt-be/v1` sends no
  `Access-Control-Allow-Origin` for any origin, so a page cannot call it — its
  preflight answers 204 with allow-credentials and allow-methods but no
  allow-origin, which a browser rejects. `curl`, the QGIS plugin and
  `scripts/fetchLidar.mjs` send no `Origin` and never ask. The object store
  itself does reflect any origin, so a presigned URL *is* fetchable from a page;
  only obtaining one is closed.

  **Per-visitor login does not work, and it was worth checking.** Each person
  using their own account would leak nothing and is how any OAuth app behaves.
  Keycloak refuses it: the client is `aai-oidc-dgt` and its only registered
  redirect is `https://cdd.dgterritorio.gov.pt/auth/callback`. An authorization
  request naming any other origin answers 400. A direct grant answers
  `unauthorized_client`, which is about the client rather than the credentials.
  Only DGT can change this. The QGIS plugin sidesteps it by using DGT's own
  callback and following the redirect itself — legal for a script, impossible for
  a page, which would need to land somewhere it controls.

  **Licence trap: STAC says `proprietary`, and it is wrong.** All five LiDAR
  collections report `license: "proprietary"` and `summaries.access: ["private"]`.
  That is STAC 1.0's placeholder for "not an SPDX id", left unfilled, and
  `access` describes the download gate rather than the terms. Every collection's
  `metadataLink` points at one INSPIRE record
  (`077a8c94-8b46-4a8a-8796-0d7fc4662f0c`), which states *Acesso publico sem
  restricoes* and CC-BY-4.0. **The INSPIRE record governs.** Redistribution is
  permitted with attribution, which is what makes mirroring tiles legal at all.
  Keep `ATTRIBUTION` from `ptLidarCatalog.js` with anything served from a cache.
  Do not trust the STAC field; this repo talked itself out of the correct licence
  once already on the strength of it.

  **The point cloud is the wrong route**, though it works. `portugal3d.dgterritorio.gov.pt`
  is CORS-open, accepts `Range`, and exposes `/info/{id}`, `/laz/meta/{file}`,
  `/laz/{file}`, `/search/position/{lat},{lon}` and `/search/place/{name}`.
  `/continente/LO-235379` gives `LO-235379-04-2024_v01.laz`, 323MB for one tile.
  Against that, the raster for the same ground is twenty times smaller and
  already gridded, so laz-perf, octree traversal and ground classification all
  fall away. The other DGT channels are dead ends outright: WCS is switched off,
  the WMS serves a coloured picture, and the INSPIRE ATOM download is 50m
  hypsometry, coarser than Terrarium.

### Portugal LiDAR: what is built

- `ptLidarCatalog.js` names the tiles a sheet needs from the public search and
  chooses the collection: 50cm only below about 600m across, 2m up to 2.3km,
  nothing finer above that, because past three samples per millimetre the pen is
  the limit. A 2m tile is sixteen times smaller, so this choice is most of the
  storage budget.
- `rasterMosaic.js` samples a set of projected rasters as one surface, tolerating
  gaps, since a sheet routinely spans tiles that were never flown.
  `ptLidarRaster.js` reads a GeoTIFF and samples it onto a sheet through the same
  region the tiled path uses, so rotation and tilt carry over untouched, and
  reports what fraction of the sheet the tiles actually cover.
- `lidarCache.js` fetches tiles from a configured base URL and matches dropped
  files to the sheet, tolerating the `_v01` suffix filenames carry and ids do
  not. **Cache keys are the full item id, never the grid number**: tiles get
  reflown, and `236380` alone would silently serve superseded data.
- **The cache needs no S3 API.** The client does `GET <base>/<item-id>.tif`,
  anonymous, with CORS. No listing, no auth, no signing, no multipart. MinIO,
  Garage and SeaweedFS are all machinery for an interface this never calls; a
  static file server is the whole requirement. The base is a runtime setting
  (`appState.lidarCacheUrl`, remembered in `localStorage`), with
  `VITE_LIDAR_CACHE_URL` only supplying its default, so one deployed page can be
  pointed at a bucket or at a machine on the LAN without a rebuild.
- `LidarPanel.vue` lists the tiles a sheet needs, links each to DGT for the user
  to fetch signed in, and takes dropped files.
- `scripts/fetchLidar.mjs` fills a local cache, with `scripts/dgtAuth.mjs` doing
  the Keycloak flow. `npm run lidar:list` prints the budget. Credentials come
  from `.env`, gitignored, and never from anything bundled.
- The worker takes `lidarTiles` and decodes with a dynamic `import('geotiff')`.
  That is why `vite.config.js` sets `worker.format = 'es'`: the default IIFE
  cannot code-split, and the 221KB of decoder should not load for everyone.

  Politeness, measured from the QGIS plugin rather than guessed: 0.2s between
  downloads, session revalidation every 10 files, 5s between *retries*. An
  earlier note in this file said 5s between downloads; that was wrong.

### Portugal LiDAR: next

- **Draw trees and buildings alongside the terrain.** `nDSM = MDS - MDT` gives
  height above ground; the two products share a grid, a tiling and a projection,
  so it is a per-pixel subtraction with no resampling. Threshold around 2m, run
  the existing marching squares on the mask, and emit building footprints and
  canopy outlines into their own SVG layer with their own pen, exactly as the GPX
  layer works. Buildings and vegetation separate on local planarity: roofs are
  flat, canopy is rough. Costs double the tiles for that ground.
- **Mirroring to R2 is designed but deliberately not switched on.** Egress is
  free and storage is $0.015/GB-month past 10GB (10GB-month free), so all 61GB
  of the local mirror would be $0.77 a month. Reads are Class B with 10 million
  free per month, and a sheet pulls tens of tiles, so they never bill. Fill it
  lazily from real use rather than bulk-scraping the country: the licence permits
  the latter, courtesy does not.

- **Serving the tiles from home through a Cloudflare Tunnel is against the CDN
  terms.** The content restriction moved out of the Self-Serve Subscription
  Agreement into the Application Services service-specific terms, and it lets
  Cloudflare limit the CDN where it is used "to serve video or a disproportionate
  percentage of pictures, audio files, or other large files" — on Free, Pro and
  Business alike. The stated exception is content served through the Developer
  Platform, Images or Stream, which is what makes **R2 the sanctioned route** for
  exactly this. There is no way around it with a tunnel: `cloudflared` always
  egresses through Cloudflare's edge, so a tunnelled hostname is proxied by
  definition — there is no grey-cloud tunnel. Serving from a LAN-only hostname
  that Cloudflare never fronts is fine, because the CDN is not in the path.

- 2-opt path refinement. The sort interface is open for it.
