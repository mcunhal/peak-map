# Rivers and lakes

*Registry id: `drainage` · source: [`src/core/algorithms/drainage.js`](../../src/core/algorithms/drainage.js)*

The drainage network, found by letting water run downhill over the terrain,
with level water surfaces outlined as lakes. It is computed from the
elevation alone, not from a map's river data. So it draws the valleys the
terrain actually has, at whatever scale the sheet is, including ones too
small to be named.

How it works:

1. **Pits are filled first.** Elevation data is full of small hollows, real
   and spurious, and water that runs into one has nowhere to go. A
   priority-flood (Barnes et al., 2014) raises each hollow to its spill point,
   plus a tiny gradient, so every cell has a way down and a river carries on
   through a dip instead of stopping in it.
2. **Water flows to the steepest of the eight neighbours** (D8), and each
   cell's catchment is the ground area that drains through it.
3. **A river is drawn where the catchment is larger than `riverCatchment`.**
   It is split into minor and major stretches at `majorFactor` times that.
   Major rivers have twice the weight, so they plot heavier.
4. **Lakes are exactly level ground** in the original, unfilled elevations:
   reservoirs and lakes are flat in the data, real slopes almost never are.
   Level regions above a minimum size are outlined, and rivers stop at their
   shores.

D8 paths step in multiples of 45°, so each river is simplified and then
smoothed before it is drawn.

Three groups come out: `rivers`, `rivers-major` and `lakes`. They are
usually given one blue pen, and the major rivers plot heavier through extra
passes or a wider pen (see "Heavier lines" in the
[main README](../../README.md#heavier-lines)).

## Parameters

| Parameter | Default | Exposed in the UI as |
|---|---|---|
| [`riverCatchment`](#rivercatchment) | `0.1` | Rivers from (% of sheet) |
| [`majorFactor`](#majorfactor) | `15` | not exposed |
| [`lakes`](#lakes) | `true` | Lakes |

The catchment is a percentage of the ground the sheet covers, not an area in
square kilometres. So the same setting gives the same density of rivers
whether the sheet covers a valley or a mountain range. Areas are measured on
the ground (`groundCellSize`), so the camera view, whose samples cover more
ground the further away they are, gets the same rivers as the flat map.

The illustrations use their own synthetic field, falling towards the bottom
edge and cut by valleys with side valleys feeding them. Smooth peaks have no
valleys for water to gather in, so they show nothing useful here.

### `riverCatchment`

The smallest catchment drawn as a river, as a percentage of the sheet's
ground. Lower values add ever smaller tributaries, up towards the ridges;
higher ones keep only the trunk rivers. On real terrain, values between 0.05
and 0.5 suit most sheets.

![riverCatchment swept from 0.1% to 8%](assets/drainage-riverCatchment.svg)

### `majorFactor`

How many times the river threshold a catchment must be for the stretch to be
drawn as a major river. The illustration draws weight as stroke thickness.

![majorFactor swept from 3 to 60](assets/drainage-majorFactor.svg)

### `lakes`

Outline level water surfaces. The illustration's field has a pond held in a
basin on a valley floor: with lakes off, the river runs straight through it;
with lakes on, the shore is outlined and the river stops at it and starts
again from the outlet. Lakes smaller than 0.02% of the sheet are ignored, so
a flat pixel or two in the data does not become a lake.

![lakes off and on](assets/drainage-lakes.svg)

## See also

- [Streamlines](streamlines.md), which also follow the water downhill, but
  at even spacing everywhere, so they show the shape of the slopes rather
  than where water gathers.
