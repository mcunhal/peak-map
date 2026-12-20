# Sea monsters from a kit of parts on a spine: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to carry out this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the generated sea monsters with seeded monsters assembled from
parts built on spines. Each part has three detail rungs, and a monster can have
a surrounding effect (fog, whirlpool, ripples or splash).

**Architecture:**
- `spine.js` turns a centre curve and a width profile into outlines, frames and
  waterline cuts.
- `texture.js` lays scales, suckers, hatching and ribs out in a spine's frame.
- `monsterParts.js` builds each part as rungs.
- `monsters.js` holds the recipes and the ladder that adds rungs through the
  existing `drawer`.
- `surround.js` draws the effects.
- The sea layer passes the surround setting in and clears waves with the
  monster's own solids.

**Tech stack:** plain ES modules, vitest, and the existing sea kit
(`draw.js`, `blob.js`, `clip.js`).

**Spec:** `docs/superpowers/specs/2026-12-20-monster-kit-design.md`. Read its
"Calls made after the builder check" section too: it is binding.

## Global constraints

- Everything is in mm. The anchor (0, 0) is on the waterline, y points down,
  and the monster faces left; when `facesRight`, apply `mirror` at the end.
- `fits(spacing, pen)` is `spacing >= 2 * pen`. `drawer(pen).add(...group)`
  adds all or none. `blots(strokes, pen)` must be empty at 0.3, 0.5, 0.8 and
  1.0 mm, at every size.
- Randoms are drawn upfront, per part, from its own sub-seed
  (`rng(seed * 101 + partIndex * 7919)`). A thicker pen or a smaller size only
  removes parts or rungs; it never changes a choice.
- Size is the monster's width, the surround included. Height is at most
  1.4 × size.
- `monsterStrokes(seed, size, pen = 0.3, { surround = 'random' } = {})` returns
  `{ recipe, facesRight, surround, drawn: Set<string>, rungs: Map<string, number>, strokes, solids, bodyWidth, hatchCentre }` (the last two for tests: the body's width without the surround, and the mean hatch point relative to the body's mean point, or null).
- One monster at 40 mm with a 0.3 mm pen takes under 30 ms on average.
- Light comes from the upper left of the sheet: hatching goes on the side away
  from it, worked out before mirroring.
- Test command for the whole suite: `./node_modules/.bin/vitest run src`.

## Review focus

1. **A 3–5 mm monster with a 1.0 mm pen** (the size slider goes down to 3).
   Nothing throws, `blots` is empty, and an empty drawing is allowed only
   below 6 mm. Test in Task 4.
2. **A right-facing monster's hatching** lands on the side away from the
   upper-left light. Test in Task 4.
3. **A saved sea layer without `seaMonsterSurround`** reads it as `random`.
   Test in Task 5.
4. **A tail coil tighter than its own width** (the tail recipe at small sizes)
   does not fold its inner edge into a knot. The clamp is tested in Task 1, and
   the recipe's blots in Task 4.
5. **Fog wider than the patch of water**: the placement box includes the fog,
   so a fog monster is never placed overlapping the coast. Test in Task 5.

---

### Task 1: Spine geometry, and the whirlpool moved to its own module

**Files:**
- Create: `src/core/sea/spine.js`, `src/core/sea/spine.test.js`,
  `src/core/sea/whirl.js`.
- Modify: `src/core/sea/motifs.js`. Move `whirlpoolBox` into `whirl.js`, then
  import and re-export it from `motifs.js` so current callers keep working.

**Interfaces:**
- Produces:
  - `spine(points: number[] /* flat x,y */, width: (t) => number, { caps = ['round', 'point'] } = {})`
    → `{ center, left, right, outline, length, at(t, u), frame(t) }`:
    - `center` is evenly resampled;
    - `outline` is a closed flat ring;
    - `at` gives `[x, y]` for t ∈ [0, 1] and u ∈ [-1, 1], where u = 1 is the
      left edge (the left of the direction of travel);
    - `frame(t)` gives `{ p: [x, y], tangent: [x, y], normal: [x, y] }`.
  - `cutAtWater(stroke: number[])` → `number[][]`: the pieces above y = 0, with
    no stroke along the waterline.
  - `waterSolid(outline: number[])` → `number[] | null`: the part of the outline
    above water, closed along y = 0.
  - `whirlpoolBox(options)`: unchanged signature and output.

- [ ] **Step 1: Write the failing tests in `spine.test.js`.**
  - `'the outline is as wide as the width says'`: for a straight centre
    `[0,0, 20,0]` with `width = (t) => 4 - 3 * t`, at t ∈ {0.1, 0.5, 0.9}, the
    distance between `at(t, 1)` and `at(t, -1)` is within 1% of `width(t)`.
  - `'at(t, 0) is on the centre curve'`: on a quarter-circle centre, the point
    `at(t, 0)` is within 0.01 mm of the polyline.
  - `'a tight bend does not fold the inner edge'`: on a centre that turns
    through 180° with a radius of 2 mm and a width of 3 mm, the `right` edge
    has no two non-adjacent segments that cross. Check with a segment-crossing
    helper in the test.
  - `'the waterline cut keeps only what is above the water'`: cut a ring
    spanning y from -5 to 3. Every point has y ≤ 1e-9, and no piece has two
    consecutive points both at y = 0 (nothing runs along the waterline).
  - `'the water solid is closed'`: the first point equals the last, and every
    point has y ≤ 1e-9.
  - `'the whirlpool still draws from motifs.js'`:
    `motifStrokes('whirlpool', 10, { seed: 3 })` deep-equals the output before
    the move. Record it first, then compare.
- [ ] **Step 2: Run the tests and check they fail.**
  `./node_modules/.bin/vitest run src/core/sea/spine.test.js`. Expected: they
  fail because `./spine` cannot be resolved.
- [ ] **Step 3: Implement `spine.js`.**
  - Resample the centre to a step of `min(0.25, length / 200)` mm.
  - Offset along vertex normals, averaged.
  - **The clamp:** on the inside of a bend, limit the half-width to 0.9 × the
    local radius of curvature (from three consecutive points), so the inner
    edge never folds back.
  - Caps: `'round'` is a half circle; `'point'` meets at the centre end point.
  - Then move `whirlpoolBox` into `whirl.js`.
- [ ] **Step 4: Run the tests and check they pass.**
  `./node_modules/.bin/vitest run src/core/sea`. Expected: all pass, the
  existing sea tests included.
- [ ] **Step 5: Commit.** `feat(sea): spine geometry for monster parts; the whirlpool in its own module`

### Task 2: Texture in a spine's frame

**Files:**
- Create: `src/core/sea/texture.js`, `src/core/sea/texture.test.js`.

**Interfaces:**
- Consumes `spine(...)` from Task 1.
- Produces these functions. Each returns `number[][][]`, a list of stroke
  groups, each group being one `drawer.add` unit:
  - `scaleRows(sp, { from, to, rows, pen })`: offset rows of small arcs. A
    scale's width is the local body width / (rows + 1). A scale is produced
    only where `fits(scaleWidth / 2, pen)`.
  - `suckers(sp, { side, from, to, pen })`: circles along one edge, inset by
    one pen. Their radius is 0.18 × the local width, and they stop where
    `!fits(radius, pen)`.
  - `hatch(sp, { side, from, to, pen })`: short strokes across the edge,
    reaching 0.35 of the half-width inward and spaced 2 × pen apart.
  - `ribs(root: [x, y], tips: [x, y][], pen)`: one line from the root to each
    tip. Neighbouring tips must be at least 2 × pen apart, or every other rib
    is dropped until they are.

- [ ] **Step 1: Write the failing tests in `texture.test.js`.** Use a straight
  spine, 30 mm long and 6 mm wide, built with Task 1's `spine`.
  - `'texture stays inside the body'`: every point of every group from
    `scaleRows`, `suckers` and `hatch` lies within the outline plus a tolerance
    of one pen. Use the point-in-polygon helper from `clip.js` if one exists;
    otherwise write it in the test.
  - `'texture never blots'`: for each function and each pen in
    [0.3, 0.5, 0.8, 1], `blots(groups.flat(), pen)` is empty.
  - `'more texture on a bigger body'`: the stroke count at width 12 is greater
    than the count at width 6, at a 0.3 pen.
  - `'none when the pen is too thick'`: `scaleRows` on a 1 mm wide spine with a
    1.0 mm pen returns `[]`.
  - `'ribs fan out without crowding'`: 9 tips spread over 2 mm with a 0.5 mm
    pen leave every pair of rib tips at least 1 mm apart.
- [ ] **Step 2: Run the tests and check they fail.**
  `./node_modules/.bin/vitest run src/core/sea/texture.test.js`. Expected: they
  fail because the module cannot be resolved.
- [ ] **Step 3: Implement `texture.js`, laying everything out in
  `sp.at(t, u)`.**
- [ ] **Step 4: Run the tests and check they pass** (same command). Expected: all
  pass.
- [ ] **Step 5: Commit.** `feat(sea): scales, suckers, hatching and fin ribs laid out along a spine`

### Task 3: The parts

**Files:**
- Create: `src/core/sea/monsterParts.js`, `src/core/sea/monsterParts.test.js`.

**Interfaces:**
- Consumes `spine`, `cutAtWater` and `waterSolid` (Task 1), and the
  `texture.js` functions (Task 2).
- Produces `PARTS`, an object of builders. Every builder has the signature
  `(random: () => number, place: { at: [x, y], dir: number /* radians, 0 = -x */, scale: number /* mm */ }, pen: number)`
  and returns
  `{ name: string, rungs: [number[][][], number[][][], number[][][]], solid: number[] | null, front: boolean }`.
  Each rung is a list of stroke groups. A part's rung 0 must not be empty when
  `scale >= 6 * pen`; when the body is too narrow for two edges it is the
  centre line (spec, "too thick for two edges").
- The builders:
  - heads: `head.serpent`, `head.dolphin`, `head.beast`;
  - ornaments: `horns.curved`, `horns.narwhal`;
  - crests: `crest.spikes`, `crest.hair`, `crest.mane`;
  - fins: `fin.fan`, `fin.frill`, `fin.fluke`;
  - `limb.flipper`, `tentacle`;
  - bodies: `body.hump`, `body.coil`, `body.neck`.
- What belongs in each rung:

  | Part | Rung 1 | Rung 2 |
  |------|--------|--------|
  | Heads | eye, nostril, jaw line, teeth when the mouth is open | brow and cheek hatching |
  | Narwhal horn | the spiral groove | — |
  | Fan fin | the ribs | web lines between the ribs |
  | Flipper | 3–5 claws | knuckle lines |
  | Tentacle | suckers | hatching |
  | Bodies | belly line | scale rows and hatching |

- [ ] **Step 1: Write the failing tests in `monsterParts.test.js`.**
  - `'every part draws its silhouette'`: for each builder, over 30 seeds at
    `scale: 20` and a 0.3 pen, `rungs[0]` is not empty.
  - `'every part carries its detail when big'`: at `scale: 30` and a 0.3 pen,
    `rungs[1]` is not empty for at least 80% of seeds. That holds for every
    builder except `body.hump` and `fin.frill`, whose rung 1 is allowed to be
    empty.
  - `'parts do not blot on their own'`: for each builder × pens
    [0.3, 0.5, 0.8, 1] × scales [6, 12, 25] × 20 seeds, the rungs added in
    order through one `drawer(pen)` give `blots(drawer.strokes, pen)` empty.
  - `'deterministic'`: the same random seed gives deep-equal output.
  - `'narwhal horn is long and straight'`: the horn's rung 0 spans at least
    0.8 × scale end to end, and its centre deviates from a straight line by
    less than 0.05 × scale.
- [ ] **Step 2: Run the tests and check they fail.**
  `./node_modules/.bin/vitest run src/core/sea/monsterParts.test.js`.
  Expected: they fail because the module cannot be resolved.
- [ ] **Step 3: Implement the builders.** Each builder draws all its randoms
  first, then builds spines, then fills its rungs from texture and its own
  lines. Proportions are the builder's call: judge them on the contact sheet
  (`PROBE=1 ./node_modules/.bin/vitest run scripts/motifSheet.test.js`), after
  adding a temporary parts row to the sheet.
- [ ] **Step 4: Run the tests and check they pass** (same command). Expected: all
  pass.
- [ ] **Step 5: Commit.** `feat(sea): heads, horns, crests, fins, flippers, tentacles and bodies as laddered parts`

### Task 4: Recipes and the ladder (the new `monsterStrokes`)

**Files:**
- Rewrite: `src/core/sea/monsters.js`, `src/core/sea/monsters.test.js`.
- Modify: `src/core/sea/motifs.js:107`. Pass `pen` and `surround`, and keep
  `.strokes`.

**Interfaces:**
- Consumes `PARTS` (Task 3), `drawer`, `mirror` and `rng`.
- Produces:
  - `RECIPES = ['serpent', 'dolphin', 'beast', 'kraken', 'tail']`;
  - `TELLING = { serpent: 'head', dolphin: 'head', beast: 'head', kraken: 'tentacle', tail: 'coil' }`;
  - the `monsterStrokes` signature from the Global constraints. `drawn` holds
    part *names* (`head`, `narwhal`, `fan`, `coil`, ...). `rungs` maps a part
    name to the highest rung drawn.
  - Until Task 5, `surround` is resolved but not drawn. The body scale already
    follows the surround's spread, as Task 5 defines it.
- **The ladder:** for each rung 0, 1, 2 in turn, add every part's group for
  that rung, front parts first. A front part's `solid` is subtracted (with
  `subtractPolygon`) from the strokes of the parts behind it before they are
  added. `solids` is every part's `waterSolid` that is not null, mirrored with
  the strokes.

- [ ] **Step 1: Write the failing tests in `monsters.test.js`, replacing the
  old file.**
  - `'deterministic'`.
  - `'every recipe and part turns up'`: over seeds 1–400 at 25 mm and a 0.3 pen,
    every recipe in `RECIPES` turns up, and every name in `head`, `narwhal`,
    `horns`, `spikes`, `hair`, `mane`, `fan`, `frill`, `fluke`, `flipper`,
    `tentacle`, `coil` and `hump` appears in some `drawn`.
  - `'never a blot'`: across the 4 pens × sizes [6, 10, 16, 25, 40] × seeds
    1–100, `blots(strokes, pen)` is empty.
  - `'recognisable small'`: at 6 mm and a 1.0 pen, over seeds 1–200, every
    result has strokes, a min y below -0.3 × 6, and
    `drawn.has(TELLING[recipe])`.
  - `'tiny monsters do not break'` (Review focus 1): sizes 3, 4 and 5 at a 1.0
    pen, seeds 1–50. Nothing throws, and `blots` is empty.
  - `'more detail when bigger'`: at a 0.3 pen, some part has rung 2 for at
    least 70% of seeds at 25 mm, and for none at 6 mm.
  - `'points never fall as it grows'`: for seeds 1–30 at a 0.3 pen, the point
    count is non-decreasing over sizes [8, 12, 16, 25, 40].
  - `'a thicker pen only removes'`: for seeds 1–100 at 16 mm, `drawn` at 1.0 is
    a subset of `drawn` at 0.3, and the recipe is the same.
  - `'the ladder holds'`: in every result, each part in `rungs` with a rung of
    1 or 2 is also in `drawn`. This is built in, so the test checks that
    `rungs` and `drawn` agree.
  - `'facing right keeps closed solids'`: every solid's first point equals its
    last, in mirrored results too.
  - `'shade on the side away from the light'` (Review focus 2): find a seed
    whose result has hatching (check `rungs` for rung 2). Take its mean hatch
    point relative to the body's mean point. For a left-facing and a
    right-facing seed alike, that point lies to the right and/or below,
    meaning `dx + dy > 0` on the sheet. Expose
    `monsterStrokes(...).hatchCentre` for the test.
  - `'fast enough'`: 50 seeds at 40 mm and a 0.3 pen take under 30 ms on
    average. Time it with `performance.now()`.
- [ ] **Step 2: Run the tests and check they fail.**
  `./node_modules/.bin/vitest run src/core/sea/monsters.test.js`. Expected: they
  fail on the missing `RECIPES` export.
- [ ] **Step 3: Implement the recipes and the ladder** as the spec's recipe list
  describes. Recipe weights come out near even, with kraken and tail at about
  0.7 of the others.
- [ ] **Step 4: Run all sea tests and check they pass.**
  `./node_modules/.bin/vitest run src/core/sea src/core/algorithms/sea.test.js`.
  Expected: all pass.
- [ ] **Step 5: Commit.** `feat(sea): monsters assembled from recipes, detail by rung`

### Task 5: Surroundings, and the setting

**Files:**
- Create: `src/core/sea/surround.js`.
- Modify:
  - `src/core/sea/monsters.js`: draw the surround;
  - `src/core/algorithms/sea.js`: the motif requests pass `surround`, carry
    `solids`, and clear with them;
  - `src/core/algorithms/index.js`: the option and its default;
  - `src/core/composite.js:152`: the key list;
  - `src/paramInfo.js`: the help entry.
- Test: add to `src/core/sea/monsters.test.js`,
  `src/core/algorithms/sea.test.js` and `src/persist.test.js`.

**Interfaces:**
- Produces:
  - `SURROUNDS = ['random', 'none', 'fog', 'whirlpool', 'ripples', 'splash']`;
  - `SPREAD = { none: 1, fog: 1.6, whirlpool: 1.4, ripples: 1.3, splash: 1.15 }`:
    the body takes size / SPREAD of the width;
  - `random` picks with weights `{ none: 35, fog: 25, whirlpool: 15, ripples: 15, splash: 10 }`;
  - `surroundStrokes(kind, random, { width, base: [x0, x1] }, pen)` →
    `{ groups, solid, front }`. Fog is in front, whirlpool behind, and ripples
    and splash are around the body.
  - The option:
    `{ key: 'seaMonsterSurround', stateKey: 'seaMonsterSurround', default: 'random', units: null, kind: 'choice', choices: SURROUNDS }`.
  - Motif requests carry `solids`. `finishSea` clears with
    `[...motif.solids]` when the motif has them, and with `solidsOf` otherwise.

- [ ] **Step 1: Write the failing tests.**
  - `'every surround turns up'` (`monsters.test.js`): over seeds 1–400 at 25 mm
    with `random`, every kind except `random` is the resolved `surround` at
    least once, and every kind except `none` is in `drawn` at least once.
  - `'a chosen surround wins'`: with `{ surround: 'fog' }`, every seed resolves
    to fog.
  - `'the body makes room for its surround'`: for one seed at 20 mm, the
    body's width with fog is at most 20 / 1.6 + 0.5. The body is everything
    except the fog groups; expose `bodyWidth` for the test. With fog the whole
    width stays ≤ 20.05.
  - `'the scale follows the choice, not the pen'`: one seed with fog at 8 mm.
    Its `bodyWidth` at a 1.0 pen equals its `bodyWidth` at a 0.3 pen within
    0.01, even when fog is not in `drawn` at 1.0.
  - `'surrounds never blot'`: each surround × the 4 pens × sizes [8, 16, 30] ×
    30 seeds gives `blots` empty.
  - `'fog hides the body and the waves'` (`algorithms/sea.test.js`): the sheet
    is flat water. Draw one fog monster through `buildTerrainLayers` with
    `seaMonsters: 1, seaMonsterSurround: 'fog', seaBoats: 0, seaSharks: 0, seaWhirlpools: 0`.
    No wave point lies inside the monster's fog solid.
  - `'fog stays off the land'` (Review focus 5): use the island field from the
    existing "a masked sea" test, with 3 fog monsters at 25 mm. No point of any
    motif stroke falls on land, so no motif point maps to a field cell with
    data.
  - `'an old sea layer reads its surround as random'` (`persist.test.js`,
    Review focus 3): a saved sea layer without the key reads back with
    `seaMonsterSurround: 'random'`.
- [ ] **Step 2: Run the tests and check they fail.**
  `./node_modules/.bin/vitest run src/core/sea src/core/algorithms/sea.test.js src/persist.test.js`.
  Expected: the new tests fail.
- [ ] **Step 3: Implement `surround.js`.**
  - fog: billows of overlapping arcs along a low bank, inner curls at rung 1;
  - whirlpool: `whirlpoolBox` scaled to the width and flattened;
  - ripples: two to four broken flattened rings;
  - splash: arcs and drops at the base.

  Then wire the surround through `monsters.js` and `sea.js`, and add the option,
  the key list entry and the help entry. paramInfo's existing test requires the
  help entry. `optionRanges` needs nothing, since the option is a choice.
- [ ] **Step 4: Run the whole suite and check it passes.**
  `./node_modules/.bin/vitest run src`. Expected: all pass.
- [ ] **Step 5: Commit.** `feat(sea): fog, whirlpools, ripples and splash round a monster`

### Task 6: The contact sheet, AGENTS.md and a final check

**Files:**
- Modify: `scripts/motifSheet.test.js`, `AGENTS.md` (the paragraph "Boats and
  sea monsters are generated for the pen that draws them").

- [ ] **Step 1: Contact sheet.** The monster section shows seeds 1–24 at 6, 12,
  25 and 40 mm, and adds one row per surround at 25 mm. `MONSTER_SEEDS` "a-b"
  overrides the seeds. Remove the temporary parts row from Task 3.
- [ ] **Step 2: AGENTS.md.** Add sentences on:
  - the spine and its clamp;
  - the three rungs and their order;
  - per-part sub-seeds;
  - returned solids;
  - the surround's scale rule.
- [ ] **Step 3: Render the sheets** at pens 0.3, 0.5, 0.8 and 1.0, and a False
  Bay map at 0.3 and 1.0 with `SEA_MONSTERS=4`. That uses `MOTIF_PEN` from the
  sea probe; add `SEA_MONSTER_SEEDS` to the probe. Look at every sheet.
- [ ] **Step 4: Run the suite and the build.**
  `./node_modules/.bin/vitest run src` and `npm run build`. Expected: all tests
  pass, and the build ends with "built in".
- [ ] **Step 5: Commit, then send the sheets to the user.** Commit
  `docs(sea): the monster kit, its rungs and surroundings`, then use
  SendUserFile.
