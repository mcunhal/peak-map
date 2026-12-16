# Engraving cross-hatch

*Registry id: `cross-hatch` · source: [`src/core/algorithms/crosshatch.js`](../../src/core/algorithms/crosshatch.js)*

Shadow built up in layers of hatching, one direction on top of another as the
shadow deepens, as on a copperplate. There are up to four directions. With `L`
directions, direction `k` (counting from 0) is drawn where the darkness is at
least `(k + 1) / (L + 1)`, so the faintest shadow takes one layer and the
deepest takes all of them. With three directions they start at a quarter, a
half and three quarters of full shadow. Level ground and faces turned to the
light stay white.

The darkness is peak-map's own (`computeDarkness`): zero on level ground and on
faces turned to the light, from the one sun every lit technique shares. It
replaces erzberg's `1 − n·l`, which inks a plain mid-grey.

**Pens.** Four slots, one per direction: *Direction 1* to *Direction 4*. Only
as many are used as `crossDirections` asks for. Each is drawn at its own pen's
width, in one pass, as a copperplate engraver might cut each pass with a
different burin.

There are two kinds of stroke:

- **Form** strokes are evenly spaced streamlines (Jobard–Lefer) that bend with
  the ground. The first runs along the contours, the second down the fall line,
  and the third and fourth across the fall line at 45° either way. The
  directions come from the ground blurred by one gap, so a stroke follows a
  region of shade rather than every grain of it. A stroke stops where the
  ground lightens past its threshold.
- **Ruled** strokes are straight rules at `crossAngle`, then 90°, 45° and 135°
  from it, as on an etched plate.

## Parameters

| Parameter | Default | Exposed in the UI as |
|---|---|---|
| [`crossDirections`](#crossdirections) | `3` | Directions (1 to 4) |
| [`crossSpacing`](#crossspacing) | `1` mm | Hatch spacing (mm between lines) |
| [`crossStrokes`](#crossstrokes) | `'form'` | Strokes (following the ground or straight) |
| `crossAngle` | `45` ° | Hatch angle (degrees), shown only for ruled strokes in the map view |
| `azimuth` | `315` ° | not exposed here; the sheet's light sets it |
| `altitude` | `45` ° | not exposed |
| `zFactor` | `3` | not exposed |
| `toneGamma` | `0.8` | not exposed |
| `groundCellSize` | `null` | not exposed; the app passes the true ground size of a sample |

The spacing is set in millimetres and converted to samples at the page scale.
The illustrations are in samples, on a synthetic field taken as 30 m per sample
(`groundCellSize: 30`), and draw every direction in the same ink.

### `crossDirections`

How many directions build up the shadow, 1 to 4. The first appears in the
faintest shadow and each further one deeper in.

![crossDirections swept from 1 to 4](assets/cross-hatch-directions.svg)

### `crossSpacing`

The distance between neighbouring strokes of one direction. The tone comes from
how many directions overlap, not from the spacing, so it is the same everywhere
a direction is drawn. It also sets the blur that form strokes follow.

![crossSpacing swept from 2 to 8 samples](assets/cross-hatch-spacing.svg)

### `crossStrokes`

`form` bends each direction with the terrain. `ruled` draws straight rules at
`crossAngle` and then at 90°, 45° and 135° from it.

![crossStrokes form and ruled](assets/cross-hatch-strokes.svg)

## Camera view

Ruled strokes are used in the map view only. In the camera view a straight line
in the field is not straight on the ground, so the technique uses form strokes
there whatever `crossStrokes` says.

## Credit

After erzberg (<https://github.com/sorny/erzberg>, MIT licence, read at commit
`7c4c035`): Engraving mode, §12 of its `docs/Draw-Modes.md`, and `buildEngraving`
and `engravingByForm` in `src/utils/builders/light.js`.

## See also

- [Cast shadow](cast-shadow.md), the shadow thrown by the relief, from the
  same light.
- [Hillshade hatching](hillshade-hatching.md), one direction of hatching with
  density that follows the tone.
- [Streamlines](streamlines.md), the engine behind the form strokes.
