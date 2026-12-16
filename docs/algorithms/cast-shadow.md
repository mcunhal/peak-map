# Cast shadow

*Registry id: `cast-shadow` · source: [`src/core/algorithms/shadow.js`](../../src/core/algorithms/shadow.js)*

Where the sun reaches the ground, and where it does not. The other lit
techniques shade by the angle between the ground and the light alone, so a
valley floor behind a high ridge is as bright as open plain. This adds what
stands between the ground and the sun. A sample is lit when nothing blocks the
sun and it faces the sun at all, so the dark region holds both cast shadow and
the faces turned away.

**The sweep.** The field is walked from the sun's side, carrying one number per
sample: the height the shadow has reached there,

    S = max(e, S_upstream − d · tan(altitude))

where `d` is the ground distance of one step toward the sun. A sample is in
shadow when the incoming shadow is above it. It is one pass, O(samples). Each
step is worked out in ground metres from that row's cell size, because a
sample is not square and its size changes by row. Heights are exaggerated by
the same factor as every lit technique (`HILLSHADE_Z_FACTOR`), so the shadow
and the shading agree about the relief. The sun's direction is the sheet's
light; only its height is set here.

The result is drawn two ways. The lit field is a step, so it is blurred by one
sample before anything is traced through it. The shadow line is its half level.
The hatching fills where the blurred shadow is past half, so the two meet.
Without a fill the line is the whole drawing.

**Pens.** Two, one per pen slot:

- *Shadow hatching*, the fill inside the shadow.
- *Shadow line*, the edge where the sunlight stops. It is an outline, so the
  camera view does not thin it where it crowds.

Each is drawn at its own pen's width, in one pass.

## Parameters

| Parameter | Default | Exposed in the UI as |
|---|---|---|
| [`shadowAltitude`](#shadowaltitude) | `30` ° | Sun height (degrees above the horizon) |
| [`shadowFill`](#shadowfill) | `'contour'` | Fill (along contours, fixed angle or none) |
| [`shadowSpacing`](#shadowspacing) | `0.8` mm | Hatch spacing (mm between lines) |
| `shadowAngle` | `45` ° | Hatch angle (degrees), shown only for a fixed-angle fill in the map view |
| `shadowLine` | `true` | Shadow line (on or off) |
| `azimuth` | `315` ° | not exposed here; the sheet's light sets it |
| `zFactor` | `3` | not exposed |
| `groundCellSize` | `null` | not exposed; the app passes the true ground size of a sample |

The spacing is set in millimetres and converted to samples at the page scale.
The illustrations are in samples, on a synthetic field taken as 30 m per sample
(`groundCellSize: 30`). The sun stays at azimuth 315°.

### `shadowAltitude`

How high the sun stands. A shadow thrown across a valley needs a low sun, and
the shading's 45° throws almost none. Lower gives longer shadows. Higher keeps
only the faces turned away from the sun. At 0 or below nothing is lit and
nothing is drawn.

![shadowAltitude swept from 5 to 30 degrees](assets/cast-shadow-altitude.svg)

### `shadowFill`

How the shadow is hatched. `contour` runs along the contours of the ground
blurred by one gap, as erzberg's form strokes do, because a shadow falls across
valley floors where the raw slope turns at every sample. `angle` draws straight
rules at `shadowAngle`. `none` leaves only the line. The panels below use a sun
height of 15°.

![shadowFill contour, angle and none](assets/cast-shadow-fill.svg)

### `shadowSpacing`

The distance between hatch lines inside the shadow. It is the same everywhere
in the shadow: a shadow is either there or not, so it has no tone to follow.
The panels use a sun height of 15°.

![shadowSpacing swept from 2 to 8 samples](assets/cast-shadow-spacing.svg)

## Camera view

A fixed angle is not on the ground in the camera view. There `shadowFill:
'angle'` falls back to `contour`, so the hatching follows the ground.

## Credit

After erzberg (<https://github.com/sorny/erzberg>, MIT licence, read at commit
`7c4c035`): Shadow Line and Shadow Hatch, §33, §34 and §36 of its
`docs/Draw-Modes.md`, and `accumulateSample` and `litField` in
`src/utils/sunHours.js`. erzberg's sweep assumes square cells of one size; this
one works in ground metres per row.

## See also

- [Hillshade hatching](hillshade-hatching.md), tone from the angle of the
  ground to the light, with no shadow thrown across valleys.
- [Engraving cross-hatch](cross-hatch.md), shadow built up in layers from the
  same light.
- [Illuminated contours (Tanaka)](tanaka.md), contours weighted by the same
  light.
