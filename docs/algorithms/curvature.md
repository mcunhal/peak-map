# Curvature streamlines

*Registry id: `curvature` · source: [`src/core/algorithms/curvature.js`](../../src/core/algorithms/curvature.js)*

Evenly spaced strokes that follow how the ground bends rather than how it
slopes. The direction comes from the Hessian of the ground (`hessian.js`): the
matrix of its second differences. At each point it has a direction of
strongest bending and one of weakest.

- **Across** follows the direction of strongest bending. The lines hoop round
  a ridge and across a valley, like the burin lines of an engraving.
- **Along** follows the direction of weakest bending. The strokes comb out
  along ridges and valleys.

Both are chosen by magnitude, so a mode means the same on a crest and in a
basin. The strength is always the stronger of the two curvatures. On a ridge
the weaker one is zero, so a threshold on it would erase "along" exactly where
it means most.

Two things differ from erzberg. The spacing is peak-map's Jobard–Lefer
([Streamlines](streamlines.md)), seeded from each accepted line, so the
strokes keep the same even separation. It takes the direction field through
the `direction` option of `evenlySpacedStreamlines`, in place of the slope.
And the direction is interpolated as a tensor: the three Hessian terms are
sampled bilinearly and decomposed at the point, so there is no eigenvector sign
to flip between neighbouring samples.

Ground that barely bends is left white: below `curvatureThreshold` times the
98th percentile of the strength. The percentile is taken from the data, so the
setting means the same on any sheet.

**Pens.** One: *Curvature streamlines*.

## Parameters

| Parameter | Default | Exposed in the UI as |
|---|---|---|
| [`separation`](#separation) | `4` mm | Line spacing (mm between lines) |
| [`curvatureDirection`](#curvaturedirection) | `'across'` | Strokes run (across or along the form) |
| [`curvatureScale`](#curvaturescale) | `3` mm | Form scale (mm) |
| [`curvatureThreshold`](#curvaturethreshold) | `0.15` | Least bending (0 to 1) |
| `stepSize` | `0.5` samples | not exposed |
| `minLength` | `4` samples | not exposed |

Sizes are set in millimetres and converted to samples at the page scale, like
every other size in the app. The illustrations below are in samples, on a
synthetic field taken as 30 m per sample. `separation` is the same setting as
for [Streamlines](streamlines.md#separation) and is not swept again here. The
synthetic field has a ripple that bends the ground more sharply than its two
hills do, so the strokes follow the ripple as well as the hills.

### `curvatureDirection`

Which principal direction the strokes follow: `across` (strongest bending) or
`along` (weakest).

![curvatureDirection across and along](assets/curvature-direction.svg)

### `curvatureScale`

How far the ground is blurred (a Gaussian sigma) before its bending is
measured. A second difference picks up every grain in the data, so this is
also the size of the forms the strokes follow. Small follows every spur and
gully; large only the main ridges.

![curvatureScale swept from 1 to 8 samples](assets/curvature-scale.svg)

### `curvatureThreshold`

The least bending that gets a stroke, as a share of the 98th percentile of the
strength on the sheet. At 0 strokes run wherever the ground bends at all.
Raising it leaves slopes and flat floors as paper.

![curvatureThreshold swept from 0 to 0.7](assets/curvature-threshold.svg)

## Credit

After erzberg (<https://github.com/sorny/erzberg>, MIT licence, read at commit
`7c4c035`), Curvature mode, §14 of its `docs/Draw-Modes.md`. The Hessian
decomposition follows erzberg's `buildCurvature`.

## See also

- [Streamlines](streamlines.md), which follow the slope instead.
- [Streamlines along the hillside](streamlines-contour.md), the contour
  direction at the same even spacing.
- [Ridge and valley lines](ridges-valleys.md), which use the same Hessian to
  draw the crests and floors as single lines.
