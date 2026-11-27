# Shading (hatching or dots)

*Registry id: `hillshade-hatching` (kept from when it was only ruled hatching, so saved links still find it) · source: [`src/core/algorithms/tone.js`](../../src/core/algorithms/tone.js)*

Ink only where the ground is in shadow. A hillshade gives every point a
darkness between 0 and 1 from the slope and the light. Ground darker than
`toneThreshold` gets lines or dots, more densely the darker it is, and level
or sunlit ground stays white paper. This is the app's tonal technique,
alongside the two kinds of hachures: it renders shade, not structure.

There are four styles, all reading the same darkness and threshold:

- **Along contours** (the default) and **down the slope** follow the
  terrain. These are variable-density hatching after Jobard and Lefer: the
  distance between neighbouring lines opens smoothly from `spacing` in the
  deepest shadow to `maxSpacing` in the faintest, so direction carries the
  form and spacing carries the shade. Lines are traced for as long as they
  stay in shadow, so they come out long. On the measured sheets none were
  shorter than a millimetre, against 15 to 31% for the ruled hatching below.
  Slope lines are capped at 14 spacings, or one would run the length of a
  valley.
- **Fixed angle** draws straight, parallel rules, as on an etched plate.
  Rules are never moved to show tone, since shifted rules produce moiré.
  Each one belongs to one of `toneLevels` interleaved passes instead, and a
  pass is drawn only where the ground is dark enough for it. Every rule
  stays at its one position, and the tone comes in steps.
- **Dots** places short marks, a stipple, more of them where it is darker,
  never closer than `dotSpacing`. Each dot is a tiny stroke `dotLength` long,
  because a pen that lowers and lifts without moving can skip, and dots are
  exempt from the short-stroke filter. Every dot is a pen lift, so dots are
  slow to plot.

![The four styles: along contours, down the slope, fixed angle, dots](assets/hillshade-hatching-style.svg)

In the camera view, the shading is drawn differently: as lines of equal
distance between the ridge lines, in tiers that are only drawn where their
spacing on paper is at least `spacing`, so the shading never fills solid.
The direction setting does nothing there.

## Parameters

| Parameter | Default | Exposed in the UI as |
|---|---|---|
| `toneStyle` | `'hatch'` | Style (hatching or dots) |
| `hatchDirection` | `'contour'` | Direction (along contours, down the slope, a fixed angle) |
| [`spacing`](#spacing) | `2` | Hatch spacing (mm) |
| `maxSpacing` | `spacing × 4` | not exposed |
| [`toneThreshold`](#tonethreshold) | `0.06` | Threshold |
| [`angle`](#angle) | `45` | Hatch angle (fixed angle only) |
| [`toneLevels`](#tonelevels) | `4` | Tonal levels (fixed angle only) |
| `dotSpacing`, `dotLength` | `2`, `0.4` | Dot spacing (mm), Dot length (mm) |
| [`azimuth`](#azimuth) | `315` | Light |
| `zFactor` | `3` | *shared constant, see [Shared concepts](README.md#shared-concepts)* |

### `spacing`

The closest the lines come, in the deepest shadow, in field samples (the
panel sets it in millimetres). It is the biggest lever on how dark the sheet
reads, and on plotting time. Set it from the A4 test sheet: the smallest
spacing whose lines stay separate with your pen and paper.

![spacing swept from 1 to 7](assets/hillshade-hatching-spacing.svg)

### `toneThreshold`

How dark the ground must be before it gets any ink, from 0 to 1. At 0, every
slope not facing the light straight on gets at least a faint texture. Raising
it keeps the shading to the real shadows and leaves more white paper, which
is what makes it read as light rather than as a grey veil.

![toneThreshold swept from 0 to 0.4](assets/hillshade-hatching-toneThreshold.svg)

### `angle`

For the fixed-angle style only: the direction of the rules, in degrees on the
paper, `0` being horizontal. It is a drawing choice and has nothing to do
with the light.

![angle swept through 0°, 45°, 90° and 135°](assets/hillshade-hatching-angle.svg)

### `toneLevels`

For the fixed-angle style only: how many interleaved passes the rules are
split into, and so how many steps of tone the drawing can show between every
rule drawn and none. At `1` there is no gradation left, only on or off.

![toneLevels swept from 1 to 8](assets/hillshade-hatching-toneLevels.svg)

### `azimuth`

The direction the light comes from, in degrees clockwise from the top of the
sheet. The app works this out from the **Light** setting: following the view,
it is 315 (top left) looking straight down and swings round behind the
viewer's left shoulder as the view tilts; fixed, it is a compass bearing
turned to the sheet. Tanaka contours and banded hachures get the same light,
through the same `computeHillshade` and `zFactor`, so combining them gives one
consistent relief (see [Shared concepts](README.md#shared-concepts)).

![azimuth swept through 0°, 90°, 180° and 315°](assets/hillshade-hatching-azimuth.svg)

## See also

- [Hachures](hachures.md) and [banded hachures](hachures-lehmann.md), which
  render tone with strokes running down the slope.
- [Illuminated contours (Tanaka)](tanaka.md), which shares this algorithm's
  light exactly.
