# Algorithm reference

Every algorithm here is the same shape: it takes a `HeightField` — elevation
sampled on a grid — and returns one or more groups of polylines, each meant
for a single pen. This page is a parameter-by-parameter reference for all
fifteen, with every parameter swept across its range so you can see what it
does before you spend a plot on it.

The illustrations were generated straight from the production code
(`renderTerrain` in [`src/core/algorithms/index.js`](../../src/core/algorithms/index.js)),
run against a synthetic two-peak test field rather than real elevation data —
see [how these were made](#how-these-were-made) — so what you see here is the
same code path the app runs, not a mockup of it.

| Algorithm | What it draws |
|---|---|
| [Ridge lines](ridgeline.md) | Horizontal scanlines lifted by elevation, with hidden-line removal. The Joy Division look. |
| [Contour lines](contours.md) | Isolines at fixed elevation intervals by marching squares. |
| [Contours, one pen per level](contours-by-level.md) | The same isolines, split by elevation so index contours take a heavier pen. |
| [Illuminated contours (Tanaka)](tanaka.md) | Contours weighted by the light, so flat isolines read as relief. |
| [Streamlines](streamlines.md) | Evenly spaced strokes running downhill. Reads as drainage and spurs. |
| [Streamlines along the hillside](streamlines-contour.md) | The same even spacing, following the contour direction instead. |
| [Curvature streamlines](curvature.md) | Evenly spaced strokes that follow how the ground bends, not how it slopes: across the form they hoop round ridges, along it they comb down ridges and valleys. |
| [Ridge and valley lines](ridges-valleys.md) | The crests and the valley floors, each traced as one line. A pen each. |
| [Hachures](hachures.md) | Short downslope strokes, longer and denser where steeper, blank where level. |
| [Hachures, banded (Lehmann)](hachures-lehmann.md) | Engraved-map hachures: rows of strokes between auxiliary contours, short on steep ground, long on gentle. |
| [Rock and scree](rock-scree.md) | Swiss-survey rock: strokes down the cliffs, longer on steeper rock, and scree dots below them. A pen each. |
| [Rivers and lakes](drainage.md) | The drainage network found by letting water run downhill, with level water outlined as lakes. |
| [Cast shadow](cast-shadow.md) | Hatching where the sun does not reach, and a line along the shadow's edge. A ridge throws its shadow across the valley beside it. |
| [Engraving cross-hatch](cross-hatch.md) | Shadow built up in up to four directions of hatching, one pen each, as on a copperplate. |
| [Hillshade hatching](hillshade-hatching.md) | Parallel rules whose density follows a computed hillshade. Renders tone. |

## Shared concepts

**Units.** Every parameter below is in *field samples* — the algorithms
never see millimetres. The settings panel exposes several of them in
millimetres instead (line spacing, stroke length, relief height) and converts
using the current page scale before calling in: at higher **Detail**, one
millimetre covers more samples, so the same millimetre value produces a finer
result. If a number you type doesn't look like what a parameter's default
below suggests, that conversion is usually why. The exact multiplier lives in
`sizeToSamples` in [`src/core/composite.js`](../../src/core/composite.js).

**Weight.** An algorithm that varies line weight to convey relief — Tanaka,
contours-by-level, banded hachures, rivers — cannot make one pen change width mid-stroke, so it splits
its output into several groups, each carrying a `weight` in `0..1`. The app
turns that into either extra plotting passes or a wider pen per layer; see
"Heavier lines" in the [main README](../../README.md#heavier-lines). In the
illustrations on this page, weight is simply drawn as stroke thickness.

**Pens.** A technique may have several pens, one per group: rock and scree, the
ridges and the valleys, the shadow hatching and the shadow line, or the
directions of a cross-hatch. Each group names its pen slot and is drawn once, at
its own pen's width. This differs from **Weight**, where one pen is drawn
heavier, by extra passes or a wider pen. A group with a slot carries no weight.
In the layer stack each slot has its own pen (`layerRecord` in
[`src/core/layerRecords.js`](../../src/core/layerRecords.js)), and
`layersFromGroups` in [`src/core/composite.js`](../../src/core/composite.js)
turns each group into a layer of that pen's colour and width.

**`planar`.** Contours, streamlines and hatching are drawn top-down and
nothing in them is behind anything else, so they carry no occlusion of their
own. Hidden-line removal belongs to ridge lines alone — see
[occlude](ridgeline.md#occlude) — though any of the planar algorithms can
still be *draped* onto the relief and cut by it; see Drape, below.

**Drape.** By default, every selected algorithm draws independently and flat
— see the first panel below, where a set of contours simply overlaps the
ridge lines as ink on paper overlaps, with no relationship between the two.
Turning drape on (`buildTerrainLayers({ drape: true, ... })` in
[`src/core/composite.js`](../../src/core/composite.js)) changes that: a
planar algorithm's output is lifted onto the exact displaced surface the
ridge lines are drawn on (`projectFieldPolyline` in
[`src/core/scene.js`](../../src/core/scene.js)) and hidden-line removed
against it, using a horizon built from *every* field row rather than only
the drawn ones — a contour lies on the ground between two ridge-line rows,
so testing it only against the rows that were actually drawn clipped it
into dashes that tracked the line count instead of the terrain. Draping
works even with the relief itself not drawn (`emitTerrain: false`): the
surface is still built and still hides what is behind it, it is just not
emitted, which is what gives contours alone with true hidden-line removal.
In the app, drape turns itself on when ridge lines and a planar algorithm are
first selected together (`drapeAfterSelection` in
[`src/lighting.js`](../../src/lighting.js)), since the two cannot line up
otherwise. In the camera view everything is drawn on the ground the camera
sees, so drape does not apply there.

![Contours drawn flat, draped with the relief, and draped with the relief hidden](assets/shared-drape.svg)

Like ocean level, this is not a per-algorithm parameter — it is a
composition-level option that applies to whichever planar algorithms are
selected — so it has no page of its own either; see "Combining algorithms"
in the [main README](../../README.md#combining-algorithms) for the
user-facing description.

**Ocean level.** One setting, shared by every algorithm: ground at or below
it is cut from the field before anything runs, via `cutBelow` in
[`src/core/heightField.js`](../../src/core/heightField.js). It is not a
per-algorithm parameter and so has no page of its own, but it changes every
algorithm's output the same way — the low ground is simply gone, and does
not count towards the elevation range the others normalise against:

![Ocean level cutting the low flanks off a contour set](assets/shared-ocean-level.svg)

**Light and `zFactor`.** Tanaka, the shading and the banded hachures are all
lit by the same synthetic sun, its azimuth measured clockwise from the top of
the sheet and worked out by the app from the **Light** setting
([`src/lighting.js`](../../src/lighting.js)): following the view by default,
or a fixed compass bearing turned to the sheet. They share one hillshade (`computeHillshade` in
[`src/core/derived.js`](../../src/core/derived.js)), sharing one vertical
exaggeration constant (`HILLSHADE_Z_FACTOR = 3` in the algorithm registry) so
that combining them on one sheet gives one consistent relief rather than two
disagreeing ones. `zFactor` is not exposed in the UI; changing it means
editing that constant.

## How these were made

The synthetic field behind every illustration on this page is two Gaussian
peaks plus a small ripple, built by
[`scripts/generateAlgorithmDocs.test.js`](../../scripts/generateAlgorithmDocs.test.js).
It is a probe in the shape of `scripts/emitWeight.test.js` and
`scripts/probeHatchDrape.test.js` — a vitest file gated behind an environment
variable rather than a real test, so it shares the project's module
resolution instead of needing its own loader, and `npm test` never runs it.
Regenerate all forty-five illustrations with:

```bash
GENERATE=1 ./node_modules/.bin/vitest run scripts/generateAlgorithmDocs.test.js
```

Each sweep isolates one parameter at a time, holding the algorithm's other
options at their registry defaults (the value labelled `(default)` in each
strip). A couple of illustrations — `ridgeline-occlude`, and the
`count`/`separation` used for the Tanaka and streamlines sweeps — use a
value tuned for legibility at this size rather than the literal registry
default; each page says so where it applies.
