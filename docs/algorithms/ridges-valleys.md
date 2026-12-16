# Ridge and valley lines

*Registry id: `ridges-valleys` · source: [`src/core/algorithms/ridges.js`](../../src/core/algorithms/ridges.js)*

The crests and the valley floors, each traced as one line: the skeleton of the
land. erzberg marks cells and joins neighbours into two-point segments, or
draws ticks. A pen wants long strokes, so this finds the same cells and traces
them.

1. **Shape, from the Hessian** of the ground blurred by `featureScale`. With
   eigenvalues λ1 ≤ λ2, a crest bends down hard across itself: its strength is
   −λ1. A floor bends up: λ2. Each is measured across the line, along its
   eigenvector.
2. **Position, from the topographic position index:** the height above the mean
   of the ground around it, taken with a blur four times as wide. A crest must
   sit high and a floor low. That keeps the shoulder of a broad hill, which
   bends like a crest, from being drawn as one. The blur is `blurLinear`
   (`hessian.js`), which leaves a plane unchanged up to the edge of the data,
   so the sheet is not framed by false ridges.
3. **One line, not a band.** A cell is kept only where the ground is highest
   across the line, or lowest for a valley. This is a height ridge, after
   Eberly: the non-maximum suppression an edge detector thins its edges with,
   applied to the height.
4. **Hysteresis.** Strong cells, at least `featureThreshold` of the sheet's 98th
   percentile, start a line. Weaker ones, down to half that, carry it on, so a
   crest that dips for a moment is not broken there.
5. **Traced** into polylines, corner-cut, and those shorter than
   `featureMinLength` dropped.

**Pens.** Two, one per pen slot: *Ridges* and *Valleys*. Each is drawn at its
own pen's width, in one pass. Both are outlines of the land's form, so the
camera view does not thin them.

## Parameters

| Parameter | Default | Exposed in the UI as |
|---|---|---|
| [`featureShow`](#featureshow) | `'both'` | Draw (ridges, valleys or both) |
| [`featureScale`](#featurescale) | `1.5` mm | Form scale (mm) |
| [`featureThreshold`](#featurethreshold) | `0.3` | Strength (0 to 1) |
| [`featureMinLength`](#featureminlength) | `4` mm | Shortest line (mm) |

Sizes are set in millimetres and converted to samples at the page scale. The
illustrations are in samples, on a synthetic field taken as 30 m per sample,
and draw both pens at the same weight. Two smooth hills have few valleys, so
the valley lines are sparse; the field is better at showing ridges.

### `featureShow`

Which of the two to draw: `both`, `ridges` or `valleys`.

![featureShow both, ridges and valleys](assets/ridges-valleys-show.svg)

### `featureScale`

How far the ground is blurred before its bending is measured. Small finds every
spur and gully; large only the main crests and valleys. The ground a point is
compared with, for height, is four times as wide.

![featureScale swept from 1 to 8 samples](assets/ridges-valleys-scale.svg)

### `featureThreshold`

How sharp a crest or floor must be to start a line, as a share of the sharpest
on the sheet. Higher draws only the most marked ones. The panels use a scale of
4 samples.

![featureThreshold swept from 0.05 to 0.9](assets/ridges-valleys-threshold.svg)

### `featureMinLength`

Lines shorter than this are left out, which takes away the small crests on
every bump and keeps the ones that run. Its default is 4 mm, 8 samples in the
module's own defaults. It is not swept here.

## Credit

After erzberg (<https://github.com/sorny/erzberg>, MIT licence, read at commit
`7c4c035`): Ridge Detection and Valley Detection, §9 and §10 of its
`docs/Draw-Modes.md`, and `buildRidgeLines` and `buildTpiFeatures` in
`src/utils/builders/lines.js`. The eigen-decomposition is erzberg's.

## See also

- [Curvature streamlines](curvature.md), which use the same Hessian to run
  strokes across or along the form.
- [Contour lines](contours.md), the other way of showing the shape of the
  ground in lines.
- [Rivers and lakes](drainage.md), the drainage that collects in the valleys
  found here.
