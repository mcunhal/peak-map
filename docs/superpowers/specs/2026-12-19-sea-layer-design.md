# Sea layer — design

Date: 2026-12-19. Status: draft for approval.

## Intent

Peak-map sheets with a coast leave the sea blank. The user wants the sea drawn
as part of the plot: lines across the water that range from dead flat (reading
like a continuation of the ridge lines) to curly, broken waves with small beads
between them, and scattered nautical motifs (boats, shark fins, a whirlpool…)
whose number and kind they control. The sea should be plottable with a
different pen and, if wanted, a different line spacing from the land, with a
way to keep sea lines joined to the ridge lines at the coast.

This is drawing, not plotting: everything here is geometry in the SVG. No pen
speeds, passes or plotter settings (those belong to the Cricut companion, see
AGENTS.md / the map-plotter split).

## Goals

- A **Sea** technique in the layer stack (family `water`), with its own pens,
  settings and help text, like Coastline.
- **Waves**: one setting, *Wave style*, running continuously from flat → swell
  → choppy → curly (sketch below).
- **Beads**: small dots in the gaps between broken wave marks, appearing as the
  style moves into the curly end.
- **Motifs**: sailboat, rowing boat, steamship, shark fin, whirlpool, whale
  (back and tail). A count for each kind; placement random from a seed the
  user can change; kept clear of the coast and of each other; wave lines are
  cut away under each motif.
- **Spacing**: free spacing in mm, or **Join to ridge lines**, where each sea
  line sits on a ridge-line row (every row / every 2nd / every 3rd…) so it
  starts where that row meets the coast.
- Works in the plan view, the raised (draped) map view, and the camera view.

```
flat     ───────────────────────────────
swell    ‿‿⁀‿‿⁀‿‿⁀‿‿⁀‿‿⁀‿‿⁀‿‿⁀‿‿⁀‿‿    one line, gentle
choppy   ︶︶  ︶︶︶  ︶︶  ︶︶︶          breaks into separate wave marks
curly    ~@   ·  ~@   ·   ~@   ·  ~@    crests curl over, beads in the gaps
```

## Non-goals

- No lakes or rivers: the sea is what `cutSea` removed at the ocean level, not
  every nodata hole (a missing tile is not sea).
- No bathymetry: the sea is flat at sea level.
- Joined lines are not one stroke. Land and sea are different pens, so they are
  separate strokes that touch at the coast.
- No user-drawn or imported motifs in this round.

## Anti-goals

- Sea showing *through* land. On a raised map, a headland or hill nearer the
  viewer must hide the sea behind it, exactly as it hides the ridge rows.
- Motifs that change size with distance so a boat at the back is a speck: a
  motif is a fixed size in mm on the paper.
- A layer so dense it reads as grey tone. Defaults must look like an
  engraved-map sea, sparse enough to plot in reasonable time.
- Adding plotter-process settings.

## Constraints (how the code works today)

- `composite.js` cuts the sea once (`cutSea(field, oceanLevel)`); every
  technique sees water as nodata. A planar technique's lines are in field
  samples; in the draped view `projectFieldPolyline` (scene.js) lifts each
  point by the elevation beneath it and **drops any point over nodata**. The
  camera view (`horizon.js`) does the same (around lines 1431 and 1514).
- Draped points are tested against the `surface` occlusion buffer, built
  nearest-row-first from every field row, marking only land above
  `oceanLevel`. So sea-level points behind land are already hidden correctly
  once they are placed instead of dropped.
- Ridge rows come from `createRowIterator(rowCount, height)` (ridgeline.js):
  evenly spaced, nearest first.
- A technique returns groups `{name, weight, polylines, slot?, thin?, dots?}`;
  a group naming a slot uses that slot's pen. Sizes are mm at the boundary
  (`MILLIMETRE_OPTIONS`); every option read must be listed in
  `ALGORITHM_OPTION_KEYS` (cache key); every option needs a `paramInfo.js`
  entry; `restyle.test.js` checks restyle = re-render for every technique in
  map and camera views (the Coastline precedent: `seaFor` gives that fixture
  a sea).
- `symbols.js` already turns a named symbol into pen strokes at a size — the
  motif drawings can live beside it.

## Approaches considered

- **A. Continue the ridge rows across the water.** Joining is free and
  occlusion is the rows' own, but the sea only exists with ridge lines on,
  cannot have its own spacing or work on a flat map, and grows the ridge-line
  code further.
- **B. A separate Sea layer placed at sea level.** *Chosen by the user.* Own
  layer, pens, spacing and seed. The draped projection learns to place a
  sea point at sea level instead of dropping it, and the existing surface
  buffer hides it behind nearer land. Joining reads the ridge rows' positions.
  Cost: it touches the 3D placement code, the riskiest part of the map.
- **C. Draw the sea onto the page unoccluded.** Cheapest, but the sea shows
  through headlands once land is raised. Rejected.

## Design

### The technique

`sea` in `ALGORITHMS`: planar, family `water`, pens:

- `sea` — wave lines
- `sea-beads` — the beads (dots)
- `sea-motifs` — boats, fins, whirlpools, whales

Three slots so beads and motifs can take another pen (e.g. a finer one for
beads, a darker one for boats); by default all three share the layer's colour.

Settings (defaults are the builder's to tune on False Bay; these are starting
points):

| Setting | Key | Kind | Default |
|---|---|---|---|
| Wave style | `seaWaveStyle` | number 0–1 (0 flat … 1 curly) | 0.3 |
| Wave size | `seaWaveSize` | mm (height of a wave mark) | 1.2 |
| Join to ridge lines | `seaJoin` | bool | on |
| Every nth ridge row | `seaJoinEvery` | number ≥1 | 2 |
| Line spacing | `seaSpacing` | mm, used when not joined | 3 |
| Keep clear of coast | `seaCoastGap` | mm | 1 |
| Sailboats / rowing boats / steamships / shark fins / whirlpools / whales | `seaSailboats` … `seaWhales` | count | 2 / 1 / 0 / 2 / 1 / 0 |
| Size, one per kind | `seaSailboatSize` … `seaWhaleSize` | mm across | 8 each (whirlpool 10) |
| Whirlpool turns | `seaWhirlTurns` | number | 3 |
| Whirlpool arms | `seaWhirlArms` | number 1–3 | 1 |
| Whirlpool openness | `seaWhirlOpenness` | number (1 = even spacing, higher = tight eye, wide rim) | 1.4 |
| Seed | `seaSeed` | number | 1 |

### Base lines

Sea lines are horizontal lines of field samples (one field row each), cut to
the runs where the row is sea, ending `seaCoastGap` short of land. The
ending is where the Coastline layer sits, so with both layers on the coast
line closes the gap.

- **Joined:** the rows are the relief layer's ridge rows
  (`createRowIterator(rowCount, height)` with the relief layer's
  `rowCount`), keeping every `seaJoinEvery`-th. A sea run that touches land
  starts on the same field row as the ridge row that ends there, so they meet.
  With no ridge-line layer on the sheet, the join setting has nothing to join
  to and free spacing is used. *Call:* when joined, a run that meets land
  ignores `seaCoastGap` at that end and touches the ridge row's end; the gap
  applies only to free spacing. The wave eases in from flat over its first
  wave length so the join point is clean.
- **Free:** rows every `seaSpacing` mm (converted to samples).

### Placing at sea level

`projectFieldPolyline` (and the camera view's equivalent) gain an opt-in:
a drape flagged as sea places a point that falls on sea at
`elevation = max(oceanLevel, minHeight)` instead of dropping it. Other drapes
are unchanged — contours, rivers etc. still drop over water. The surface
buffer already marks only land, so the sea is hidden behind nearer land and
hides nothing itself. In the plan view nothing is lifted, so no change there.

### Wave shape

The wave shape is applied **after** placement, to the projected line, in
page units: displacement in mm along the paper's vertical, so a wave is the
same size near and far and curls stay round. Occlusion is decided on the
base point, so a whole wave mark is hidden or shown with the stretch of sea it
sits on.

Along the style setting:

- **0 — flat:** the base line, untouched.
- **swell:** a gentle continuous wave, amplitude rising with the style.
- **choppy:** the line breaks into separate marks with gaps between them;
  the gap share rises with the style.
- **curly:** each mark's crest curls over into a small loop (the ~@ shape),
  and **beads** — single dots, in the `sea-beads` group with `dots: true` —
  sit in the gaps, one per gap at first, more as the style reaches 1.

Mark positions are jittered from the seed and staggered between neighbouring
lines so the sea does not form vertical columns. Changing the style must not
reshuffle everything: the same seed gives the same marks, only their shape
changes.

### Motifs

- Placed at random from `seaSeed` over the sea, in field samples, then
  placed at sea level like the lines. Rejected if within a clearance of land,
  of the sheet edge, of another motif, or of the compass.
- Drawn as fixed-size strokes around the placed point, in the `sea-motifs`
  group. Each kind has its own size setting (user's decision), so e.g. boats
  can be small and whirlpools large on the same sheet.
- Wave lines and beads are cut away inside each motif's outline plus a small
  margin, as the compass cutout does.
- A motif behind nearer land is hidden whole (it is a small object; half a
  boat poking over a headland reads as a mistake).
- Each kind is its own drawing, single-stroke where possible to keep pen-ups
  down. Shark fin: a dorsal fin in side profile — a strongly convex leading edge
  sweeping up and back to a tip that points aft, and a near-straight trailing
  edge with a slight hollow — with a short wash either side and a wake line
  (user's decision, from the 2026-12-19 sketch).
- **Whirlpool is generated**, not a fixed drawing (user's decision): one to
  three interleaved spiral arms, each winding *turns* times, with radius
  growing as `t^openness` so higher openness gives a tight eye and a wide rim;
  a slight wobble from the seed so no two are identical; squashed vertically
  to lie on the water. Each whirlpool is a separate stroke per arm. Whale: a back hump with a spout, or a raised tail. Boats: hull,
  and mast/sail or funnel/smoke or oars.
- If the sea is too small for the requested counts, place as many as fit
  and stop; no error.

### UI and help

Settings appear in the layer editor through the normal option list; counts
grouped under a "Motifs" heading if the editor supports it, otherwise in
order. Every option gets a `paramInfo.js` entry and the technique a glyph in
`techniqueGlyphs.js`. A short AGENTS.md note records the sea-level placement
rule and why it is opt-in.

### Other views and presets (calls made after review)

- **Camera view:** sea is placed at sea level there too, but *Join to ridge
  lines* is not attempted (its ridge lines are depth levels, not field rows);
  it falls back to free spacing.
- **Drape off with ridge lines on:** the sea behaves like every other planar
  layer — drawn flat, as the user asked by turning drape off. Drape turns on
  by itself when ridge lines and a planar layer are first combined, so this
  is a deliberate choice.
- **Frame mode:** out of scope. The frame job must accept a `sea` layer without
  failing; drawing it there is a later piece.
- **Presets:** add-only; no preset includes the sea, so preset goldens are
  untouched.

## Testing

- Unit: base lines lie only on sea and end clear of land; joined lines sit on
  the relief's ridge rows; style 0 gives straight lines; beads appear only
  toward the curly end; motifs never overlap land, each other or the compass;
  same seed → same output; counts respected or capped when the sea is small.
- Draped: a sea point behind a nearer headland is hidden; a sea point in open
  view is kept and sits at sea level.
- `restyle.test.js` passes for `sea` in map and camera views (fixture given a
  sea, as for Coastline).
- A PROBE-guarded False Bay render (like `probeCoastline.test.js`) with ridge
  lines + coastline + sea at a few styles, looked at by eye, then in the app.

## Left to the builder

- Exact wave curves, curl shape, bead spacing, motif drawings and default
  values — tuned by eye on False Bay renders.
- How the sea flag travels from the technique to the projection (a field on
  the group or the drape).
- Whether the camera view's sea needs its own placement path or can share the
  map one.
- How the layer editor groups the motif counts.
