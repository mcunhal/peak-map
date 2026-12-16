# Map / plotter split: peak-map draws, the companion plots

Status: draft, 2026-12-16. Spans two repositories: `D:\Dev\peak-map` (the map app,
"map forge") and `C:\Users\Miguel\CricutRE\cutter` (the Cricut companion, with
the native driver in `CricutRE\native-driver`).

## Why

The map app grew plotting features (optimiser, passes, timings, test sheets)
before the companion existed. Now the companion drives the machine, so they move
there. Asked for on 2026-12-16 after a plot of the British Isles showed long
lines fainter than short ones, which looks like ink starvation. The fixes for that
(slower speed, retracing, priming the pen) are plotting parameters, not drawing.

## The rule

**The map decides what the paper should look like. The companion decides how
this pen, on this machine, gets it there.**

A setting stays in the map when it changes the picture. It moves to the companion
when it changes how the picture is laid down (order, speed, passes, path).

## The contract: the SVG

The map's SVG is the only thing passed between them. It already has most of this
(`src/core/svgWriter.js`).

- Root in millimetres with a matching viewBox: one user unit is 1 mm.
- One Inkscape layer per pen (colour + width). Layers that share a colour but
  differ in width stay separate. The companion keeps them apart already
  (`steps.js` `splitItems` splits on stroke width).
- `stroke` = pen colour. `stroke-width` = **the width of ink wanted on paper**,
  not the pen's tip. A heavier Tanaka class is a wider stroke-width, nothing more.
- Nothing filled, no dash arrays (unchanged).
- **New hints for the companion**, as attributes on the layer `<g>`:
  - `data-dots="true"`: strokes are short on purpose (stipple, T3-style dots).
    Never merge, retrace, widen or drop them as short.
  - `data-no-merge="true"`: gaps are part of the drawing (dashed and dotted tracks,
    whose smallest gap is 0.8 mm). Do not merge ends here.
  - `data-min-gap="<mm>"`, optional: the smallest deliberate gap in the layer, so a
    companion that does merge keeps its tolerance under it.
- An SVG without hints (old exports, Affinity files) is treated conservatively by
  the companion: merge tolerance no more than 0.1 mm, nothing treated as dots.
- Layer order in the file is the drawing order (what sits on top); the
  companion chooses the plotting order.

## Line weight is a width, and how it's achieved is open

Tanaka (illuminated contours), contours by level and Lehmann hachures give some
lines more weight. Which lines, and how much, is drawing: the map writes it as a
stroke-width. How the machine gets that width is not fixed to one method.

- Side-by-side passes (today's `multipassPolylines` with an offset).
- Micro-vibration "scrub": the native driver's `stroke.rs` already turns a width
  over the tip into scrub bands (`thickness_passes`, `Mode::NaturalHairline`,
  `CalligraphyScrub` and others).
- A broader pen in its own colour.
- Retracing the same path, where the paper takes more ink.

The companion picks the method per pen profile. The map's `weightMode` collapses
to "wider line" (same colour, wider stroke-width) or "own pen" (a different
colour/pen per class). `weightPasses` and `passOffset` leave the map. The preview
already draws the wider line, so it stays true to the paper.

## What stays in the map

- Terrain, algorithms, camera, lighting, lettering, compass, markers, tracks.
- Pen colour and the intended line width per layer.
- The pen-dependent drawing limits, because they change the picture:
  `penWidth` (the tip, used to space lines), `hatchSpacing`, `dotSpacing`,
  `dotLength`, `minStrokeLength` and its action, `minLoopDiameter`.
- Short-stroke joining (`settleShortStrokes`) and the merge it needs first: it
  changes what is drawn, so the preview must show it. Algorithm-internal uses of
  `mergePolylines` (contours) and `simplifyPolyline` (drainage) stay too. They're
  geometry, not plot optimisation.
- The >5% short-stroke warning (legibility).
- Pen profiles, cut down to the six drawing limits above. **Values are typed in
  by hand** from a test sheet plotted by the companion. No sync between the apps,
  since the sheet can only be plotted through the companion anyway (decided
  2026-12-16).

## What moves to the companion

| From peak-map | To the companion |
|---|---|
| Optimiser: dedup, merge, sort, reloop, simplify (`core/optimize.js`) | Runs on import, before chunking, honouring the layer hints |
| Weight passes / `passOffset` | Width method per pen profile (see above) |
| Retrace passes (built in the map 2026-12-16, then pulled) | Per pen profile: N passes, reversing each time, dots exempt |
| Pen prime (built in the map, then pulled) | Per pen: a zig-zag before the pen's first line, on bare mat or a taped scrap strip beside the art, not on the paper margin |
| Speed | Already per colour (Custom tool, 0.5–12 in/s); becomes part of the pen profile |
| Plot order (`core/penPlan.js` `orderForPlotting`: light first, broad last) | Step order |
| Time estimate, `measurePlot`, timing fit (`fitMachine`) | Estimate per step from the pen profile |
| Pen and paper test sheet (`core/calibration.js`) | Companion generates and plots it |
| Speed test sheet (new) | Same long lines and short strokes at six speeds (6 in/s down to 1), one colour each |
| vpype recipe | Dropped |

The code built and then pulled from the map on 2026-12-16 is in peak-map's
`git stash` ("prime+retrace+speed sheet (to port to companion)"). It holds
`core/prime.js` with tests, `retracePasses` in `optimize.js` and
`buildSpeedSheet` in `calibration.js`, and is the starting point for the port.

### Companion pen profile (new)

One per physical pen (and paper): tip width, speed, pressure, width method and
its parameters, retrace count, prime on/off and its place, optimiser tolerances,
the three timings. Assigned to a colour the way a tool is today.

## Order of work

1. **Map: add the hints** (`data-dots`, `data-no-merge`, `data-min-gap`). Additive;
   nothing else changes.
2. **Companion: build the plotting side.** Optimiser on import, pen profiles,
   retrace, prime on the mat, width method (wire SVG width to `stroke.rs`'s
   thickness translation), both test sheets, estimate. Port from the stash and
   from `core/optimize.js` / `core/calibration.js`.
3. **Map: remove what moved**, only once step 2 is in use, so there is never a
   version where nothing optimises: the Plot optimisation section, machine timings
   and fit, test-sheet links, pens-in-order panel and time estimate, `weightPasses`
   and `passOffset`. `paramInfo` entries go with their controls.

## Costs and risks

- **Unoptimised SVGs are bigger.** Contours and hatching have many coincident
  segments that dedup removes today. The companion must dedup before its chunking
  (400 paths per chunk to stay inside the ~7–8 min Bluetooth window), or the
  chunk count balloons.
- **Merging dashes.** A companion merge without the `data-no-merge` hint joins a
  dashed track back into a solid line with no sign it did (see AGENTS.md on
  `mergeTolerance`).
- **Retracing or widening dots** turns stipple into blots: `data-dots` must be
  honoured by every companion stage.
- **Test sheet labels need Hershey text.** The companion needs `core/text.js` and
  its font data (about 140 KB) and must carry `FONT_ACKNOWLEDGEMENT` into the SVG,
  as the licence requires.
- **Other plotters.** The live site (maps.ai-forged.uk) will export unoptimised
  SVGs. For anything other than the Cricut, vpype does that job.

## Decided

- **No time estimate in the map** (2026-12-16). It can't know the pen's speed.
- **No cap on line weight in the map.** The map asks for whatever width the
  drawing needs. Whether a pen can reach it is the companion's question:
  `stroke.rs` clamps to `max_width_in` today without saying so. The companion must
  warn instead, naming the layer, the width asked for and the widest its pen
  profile reaches.
