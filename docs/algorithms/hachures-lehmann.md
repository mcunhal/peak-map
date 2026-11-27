# Hachures, banded (Lehmann)

*Registry id: `hachures-lehmann` · source: [`src/core/algorithms/lehmann.js`](../../src/core/algorithms/lehmann.js)*

Hachures the way the engraved maps of the nineteenth century built them,
following Lehmann's 1799 system. Auxiliary contours, never drawn, cut the
slope into bands. Strokes start at even spacing along each band edge and run
straight down the fall line to the next one, stopping a little short of both
edges, so the bands read as rows. A stroke is exactly as long as the
horizontal distance between two contours, so steep ground gets short strokes
and gentle ground long ones. The steepness comes out in the stroke length
alone, while the density stays constant (Imhof's rule). Ground flatter than
`minSlopeDeg` is left white.

Strokes on the side away from the light go into a second group,
`hachures-shadow`, with twice the weight of the lit `hachures-light`. Plotted
as extra passes or with a heavier pen, that gives the shadowed slopes the
darker tone engravers gave them. The light is the same as for the shading:
it follows the view unless fixed (see **Light** in the app).

This differs from [Hachures](hachures.md), which cuts the even downhill
flowlines of [Streamlines](streamlines.md) into dashes whose length *and*
spacing follow the slope. Lehmann's bands give the regular, rowed texture of
an engraving; flowline hachures give a softer, continuous one.

## Parameters

| Parameter | Default | Exposed in the UI as |
|---|---|---|
| [`hachureSpacing`](#hachurespacing) | `1.1` mm | Hachure spacing (mm) |
| [`bandInterval`](#bandinterval) | auto | Band interval (m) |
| `minSlopeDeg` | `3` | not exposed |
| `minRing` | `hachureSpacing × 8` | not exposed |

The spacing is set in millimetres and converted to samples at the page
scale, like every other size in the app. The illustrations below are in
samples, on a synthetic field taken as 30 m per sample. The band interval is
in metres of elevation in both.

`minRing` is the fix for the summit starburst. The topmost contours of a
summit are small rings, and strokes started evenly round a small ring fan out
like a star. Engraved maps leave the summit cap white, so a closed band edge
shorter than `minRing` starts no strokes. Strokes from larger rings still
stop where they would crowd their neighbours.

### `hachureSpacing`

The distance between neighbouring strokes along a band edge. It sets the
density of the whole drawing, and so most of the plotting time: halving it
doubles the stroke count. About 1 mm suits a 0.3 mm pen on A3.

![hachureSpacing swept from 2 to 8 samples](assets/hachures-lehmann-spacing.svg)

### `bandInterval`

The elevation between the auxiliary contours. Smaller intervals make more,
shorter rows; larger ones make fewer rows of longer strokes. Left on auto,
it is picked from the terrain so that a stroke on the median slope is about
three spacings long, rounded to an interval a map would use (5, 10, 20, 25,
50, 100 m…).

![bandInterval swept from auto to 80 m](assets/hachures-lehmann-bandInterval.svg)

## See also

- [Hachures](hachures.md), the flowline version, whose stroke spacing varies
  with the slope as well as its length.
- [Hillshade hatching](hillshade-hatching.md), tone from a computed hillshade
  rather than from the slope itself.
