# Rock and scree

*Registry id: `rock-scree` · source: [`src/core/algorithms/rockscree.js`](../../src/core/algorithms/rockscree.js)*

Alpine rock as the Swiss survey draws it. Points are placed on a grid of
`rockSpacing`, each nudged at random within its cell so the grid does not show.
What is drawn at a point depends on the slope there:

- **Rock**, on cliffs (at least `cliffSlope`): a short stroke straight down the
  slope, longer on steeper rock, turned a little to one side or the other (by
  about 10°), as an engraver's hand would. A stroke that would run off the
  ground is shortened, and dropped if it never comes back on.
- **Scree**, on the steep ground below the cliffs (from `screeSlope` up to the
  cliff): a dot whose chance rises toward the cliff, so the debris thickens
  where it falls from. The chance runs from 0 at `screeSlope` to
  `screeDensity` at the cliff.

Where erzberg grades by the slope over the sheet's steepest, this reads the
slope in degrees of real ground, from a gradient in ground metres, so a cliff
is a cliff on any sheet. A zoomed-out sheet averages a cliff into the ground
around it, so it shows less rock, which is what the data can say.

The generator is seeded (`rockSeed`, 42), so the same sheet draws the same
strokes twice.

**Pens.** Two, one per pen slot:

- *Rock*, the strokes.
- *Scree*, the dots. They are deliberately short, and the short-stroke filter
  leaves them alone.

Each is drawn at its own pen's width, in one pass.

## Parameters

| Parameter | Default | Exposed in the UI as |
|---|---|---|
| [`cliffSlope`](#cliffslope) | `40` ° | Cliff from (degrees of slope) |
| [`screeSlope`](#screeslope) | `25` ° | Scree from (degrees of slope) |
| [`rockSpacing`](#rockspacing) | `0.8` mm | Spacing (mm) |
| [`rockLength`](#rocklength) | `1.2` mm | Stroke length (mm) |
| [`screeDensity`](#screedensity) | `0.5` | Scree density (0 to 1) |
| `dotLength` | `0.05` mm | Dot length (mm); the same setting as the stipple's |
| `rockSeed` | `42` | not exposed |
| `groundCellSize` | `null` | not exposed; the app passes the true ground size of a sample |

Sizes are set in millimetres and converted to samples at the page scale. The
illustrations are in samples, on a synthetic field taken as 30 m per sample
(`groundCellSize: 30`). Its steepest flanks reach about 18°, far below the
default cliff of 40°, so the sweeps use lower slopes. They also use a spacing
of 4 samples to keep the files small. The default, 3 samples, is denser.

### `cliffSlope`

The slope from which ground is rock. Lower draws more of the field as rock and
less as scree. Scree is held at 3° here.

![cliffSlope swept from 6 to 12 degrees](assets/rock-scree-cliffSlope.svg)

### `screeSlope`

The slope from which ground is scree, up to the cliff. Set it as high as the
cliff to draw rock alone. The cliff is held at 8° here.

![screeSlope swept from 0 to 7 degrees](assets/rock-scree-screeSlope.svg)

### `screeDensity`

The chance of a dot in a cell just below the cliff. It falls off toward the
foot of the scree. At 0 no scree is drawn. The cliff is held at 8° and the
scree at 2° here.

![screeDensity swept from 0.1 to 0.9](assets/rock-scree-screeDensity.svg)

### `rockSpacing`

The grid the strokes and dots are placed on. Smaller is denser, and slower to
plot.

### `rockLength`

The length scale of a rock stroke. The stroke is `rockLength × (0.6 + 1.2 ×
slope / 90)`, so steeper rock gets longer strokes.

## Credit

After erzberg (<https://github.com/sorny/erzberg>, MIT licence, read at commit
`7c4c035`): Rock & Scree mode, §13 of its `docs/Draw-Modes.md`, and
`buildSwissRockScree` in `src/utils/builders/tone.js`. The seeded generator
(mulberry32) is the one erzberg uses.

## See also

- [Hachures](hachures.md), strokes down the slope, with length and density
  that follow the steepness.
- [Hachures, banded (Lehmann)](hachures-lehmann.md), the engraved-map
  treatment of the gentler slopes, which also reads slope in degrees.
- [Rivers and lakes](drainage.md), the other technique that reads the ground
  size of a sample.
