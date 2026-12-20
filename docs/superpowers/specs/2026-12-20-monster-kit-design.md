# Sea monsters from a kit of parts on a spine

Status: proposed, 2026-12-20. It follows [the generated boats and monsters
design](2026-12-19-generated-boats-monsters-design.md) and replaces only the
monster generator. The rest of that design stands: boat and monster settings,
seeds, placement, the pen rules and clearing.

## Intent

The generated sea monsters are thin outlines: humps, a swan neck with a small
loop head, and line tentacles. They read as "something in the water", not as the
creatures of old charts. The user's references show what is missing:

- a maned, horned beast with a scaly back and clawed flippers on the water;
- a Renaissance dolphin-serpent with a big toothed head and a coiled tail
  ending in a fan fin;
- engraved icons of coiled, scaled tails with frilled fan fins, and thick
  tapering tentacles that curl and carry suckers.

The references are examples, not targets. The user wants monsters that are:

- **composable and random**: built from parts and recipes chosen by the seed,
  so no two seeds look alike;
- **recognisable when small**: still clearly a sea monster at a few millimetres
  with a thick pen;
- **richer when big**: more detail appears as the monster gets larger or the pen
  thinner, and that detail is really there to have.

The user added two features in conversation:

- a **narwhal horn** as a part;
- an **area effect** around a monster as a modifier: fog spreading round it, a
  whirlpool under it, or another effect of that kind.

The user also asked for boats that gain detail as they grow. That shares this
design's detail ladder, but it is **a later, separate piece of work**: the order
agreed is monsters first, then boats. It is out of scope here.

## Goals

- **The kit.** Every part (body, neck, tail, tentacle, fin, limb, horn) is built
  on a spine: a centre curve with a width along it. Outlines, tapers and coils
  come from the spine. Texture (scale rows, suckers, hatching) is laid out in the
  spine's own along/across coordinates, so it bends with the body.
- **Recipes (body plans)** chosen by the seed, each with several random part
  choices:
  - **serpent**: two to four humps of a tapering body breaking the water, a neck
    and head at the front, and the tail tip out of the water at the back, often
    with a fan fin;
  - **dolphin-serpent**: a big head and front body out of the water, the body
    diving and coming up again behind as a coiled tail with a fan fin;
  - **beast**: a maned head and shoulders, with forelimbs resting on the water
    and a scaly back behind;
  - **kraken**: three to six tapering tentacles of different heights, curling at
    the tips, sometimes with a dome and eye between them;
  - **tail**: a single coiled tail loop rising from the water, ending in a fan or
    frilled fin (the icons' design).
- **Parts**, each with random proportions:
  - **heads**, three kinds:
    - *serpent or dragon*: long snout, jaw shut or open with teeth, brow over the
      eye, nostril;
    - *dolphin*: bulging brow, short thick snout, curled lip, big open mouth
      with teeth;
    - *beast*: round face, ears, mane.
  - **head ornaments**: a pair of curved horns, a single narwhal horn (long,
    straight, tapering, with a spiral groove at higher detail), or none; a crest
    of spikes, flowing hair or mane strands, or none.
  - **fins**:
    - *fan*: ribs from a root with a web, edge scalloped between the ribs;
    - *frill*: a row of spines along the back with webbing between;
    - *fluke*: a two-lobed tail tip.
  - **limbs**: a clawed flipper or paw lying on the water, with three to five
    claws.
  - **tentacles**: tapering spines that curl at the tip, with suckers on the
    inner side.
- **A three-rung detail ladder**, applied per part:
  - **rung 0, silhouette**: the part's outline from its spine. This alone must
    read as a monster.
  - **rung 1, signature**: the features that say *what* it is. Eye, jaw and
    teeth, nostril, horns, the fin's ribs, claws, the mane's strands, suckers,
    the narwhal horn's spiral.
  - **rung 2, texture**:
    - rows of scales in the spine's frame (two or three rows, more as it grows);
    - short hatching strokes for shade on the side away from the light, which is
      always one fixed side;
    - lines along the belly;
    - the fin's web lines.

  The rungs are drawn in order across the whole monster: every part's rung 0,
  then rung 1, then rung 2. So detail on one part never takes room another part
  needs for its silhouette. Every rung is drawn only where it fits the pen.
- **Area effects**, chosen by a new setting, are drawn as part of the monster:
  - **fog**: an engraved cloud bank lying on the water round the monster's base,
    1.3 to 1.8 times its width. It is a billowing scalloped outline, with inner
    curl lines from rung 1. It is in front of the body, so it hides the parts it
    covers, and the waves are cleared under it.
  - **whirlpool**: the existing whirlpool generator, flattened and laid round
    the monster's base, 1.2 to 1.6 times its width, hidden where the body is in
    front.
  - **ripples**: two to four broken rings round where the body meets the water.
  - **splash**: arcs of splash and drops where the body breaks the water.
- **One "wraps round" rule.** A part in front hides what is behind it, the way
  ship sails do now (subtractPolygon on the strokes behind, using the front
  part's closed outline). Heads and limbs are in front of the body; fog is in
  front of everything; a whirlpool is behind everything.

## Non-goals

- Boats with more detail. That is the next piece of work, on the same ladder.
- Tracing or copying any reference drawing. The look is inspired by the
  references, nothing is traced. The stock icon set in particular is only a
  mood. Olaus Magnus's Carta Marina (1539, public domain) is the tradition to
  draw on.
- Full engraving shading (crosshatching over whole bodies). Hatching is kept to
  short strokes on the shade side.
- New settings beyond the area effect.

## Anti-goals (failure even if it works)

- **A blob.** Any two strokes of a monster that do not touch must stay at least
  one pen apart, centre to centre. The existing joint rule is the only
  exception. This holds at 0.3, 0.5, 0.8 and 1.0 mm, at every size.
- **Unreadable small monsters.** At 6 mm with a 1 mm pen, every recipe must
  still be a shape rising out of the water with something telling: a head, a
  tail fin, or a tentacle curl. A wave-like squiggle is a failure.
- **Sameness.** If fifty seeds read as five monsters, it has failed.
- **A thicker pen that reshuffles the monster.** A thicker pen or a smaller size
  only *removes* parts and rungs; it never changes a seed's choices.

## Constraints

- **Pure modules in `src/core/sea/`, in mm.** The anchor (0, 0) is on the
  waterline, y points down, and the monster faces left (`mirror` when
  `facesRight`). Same shape as `ships.js`.
- **The interface stays as it is**: `monsterStrokes(seed, size, pen = 0.3)` →
  `{ strokes, ... }`, called by `motifStrokes('monster', …)` and placed by its
  own stroke bounds through `finishSea`.
- **Size is the monster's width**, the area effect included. Its height may
  reach 1.4 × size, as now. A taller head or neck is scaled down to fit.
- **The pen rules** from blob.js:
  - `fits(spacing, pen)` is `spacing >= 2 * pen`;
  - `drawer(pen)` adds a group all or none;
  - `blots(strokes, pen)` must be empty.
- **Randoms are drawn upfront, per part from its own sub-seed.** One part's
  draws never shift another's, and the pen never changes what is drawn.
- **Clearing works as it does now.** Closed outlines and fog banks are solids
  (`solidsOf`), and waves are cleared under them.
- **Speed**: generating one monster at 40 mm with a 0.3 mm pen stays under 30 ms
  on this machine. It is called on every render.
- **AGENTS.md**: the paragraph on generated motifs gains the spine, the rungs
  and the area effects.

## Approaches considered

1. **A kit of parts on a spine. Chosen by the user.** Every part is a centre
   curve with a width profile:
   - the outline comes from offsetting the curve by the width;
   - texture is placed in the (along, across) frame;
   - recipes assemble parts.

   Tapers and coils come free, texture follows the body, and new parts are cheap.
   It costs a geometry core (offset outlines, frames, caps, waterline cuts)
   before anything looks better.
2. **Extend today's monsters.js part by part.** Quicker to start, but each part
   is placed by hand and texture cannot follow a curve, so it hits a ceiling
   fast.
3. **Trace a few fixed drawings in several variants.** Closest to the engraved
   look, but not generative, and tracing the references would copy them. Ruled
   out.

## Decided with the user

- The kit of parts on a spine (approach 1).
- Composable and seeded; recognisable small; real detail when big.
- A narwhal horn among the parts.
- An area effect as a modifier: fog, whirlpool, or another of that kind.
- Monsters first, boats after on the same ladder.

## The how, as far as it is decided

### Spine (`src/core/sea/spine.js`, new)

`spine(points, width)`:
- `points`: a polyline, the centre curve, resampled evenly.
- `width(t)`: the full width at t ∈ [0, 1] along the curve.

Returns:
- `left` and `right`: the two offset edges;
- `outline`: a closed ring with rounded or pointed caps, chosen per part;
- `at(t, u)`: the point at fraction t along the curve, u ∈ [-1, 1] across it;
- `frame(t)`: the point, tangent and normal at t.

Where the width turns tighter than the curve's radius on the inside of a bend,
the offset clamps rather than folding over.

**The waterline cut.** `cutAtWater(part)` keeps the part above y = 0. The cut is
left open: no stroke runs along the waterline. The part's above-water outline,
closed along the water, is kept as its solid.

### Texture in the frame

All texture is laid out in `at(t, u)` coordinates:
- `scaleRows(spine, from, to, rows, size)`: offset rows of small arcs;
- `suckers(spine, side, step)`: small circles or arcs along one edge, shrinking
  with the width;
- `hatch(spine, side, density)`: short strokes across the shade-side edge;
- `ribs(root, tips)`: lines for the fan fin.

Each texture element is a group for `drawer`, and only those that fit go in.
Spacing comes from the local width, so scales get smaller where the body
narrows and stop where they no longer fit.

### Parts and recipes

- `src/core/sea/monsterParts.js` holds the part builders:
  - each takes its sub-seeded randoms and a placement (root point, direction,
    scale);
  - each returns `{ rungs: [r0, r1, r2], solid, front }`, where each rung is a
    list of stroke groups.
- `monsters.js` holds the recipes:
  - each chooses parts and lays them out in the size box;
  - then it hands the rungs to the drawer in ladder order (all rung 0, all
    rung 1, all rung 2), front parts before back ones within a rung, so
    occlusion is settled before anything behind is added.

Recipe weights are the builder's call. They should come out near even, with
kraken and tail a little rarer.

### Area effect

- A new sea option, `seaMonsterSurround`, kind `choice`, with the choices
  `random`, `none`, `fog`, `whirlpool`, `ripples` and `splash`. The default is
  `random`.
- `random` lets the seed choose, at about none 35%, fog 25%, whirlpool 15%,
  ripples 15% and splash 10%.
- The effect is passed to `monsterStrokes` as a fourth argument,
  `{ surround }`, from `finishSea`.
- The effect's strokes go through the same drawer and pen rules. They are part
  of the monster's strokes, box and solids, so placement keeps other motifs clear
  of it and the waves are cleared under fog.
- paramInfo help and the settings index get the new key, like the other sea
  options.

### Tests (in `src/core/sea/`)

- **spine**:
  - the outline's width matches `width(t)` within 1%;
  - `at(t, 0)` is on the centre curve;
  - a tight bend does not fold the inner edge (no self-crossing);
  - the waterline cut leaves nothing below y = 0 and no stroke along it.
- **monsters**:
  - deterministic;
  - over seeds 1–400 at 25 mm, every recipe, every head, ornament (narwhal horn
    included), fin, limb and surround appears;
  - `blots` is empty at the 4 pens × sizes [6, 10, 16, 25, 40] × 100 seeds;
  - **recognisable small**: at 6 mm with a 1 mm pen, every recipe draws
    something, rises above 0.3 × size, and includes its recipe's telling part
    (reported in `drawn`);
  - **more detail when bigger**: at a 0.3 mm pen, rung 2 is drawn for most seeds
    at 25 mm and for none at 6 mm;
  - for one seed, the points drawn never go down as the size grows;
  - **a thicker pen only removes**: the parts drawn at 1.0 are a subset of those
    at 0.3;
  - **the ladder**: no part's rung 1 or 2 is drawn without its rung 0;
  - **fog**: a fog bank's waves are cleared inside it, and the body behind it is
    hidden;
  - a facing-right monster still has closed solids;
  - speed: 40 mm with a 0.3 mm pen in under 30 ms on average over 50 seeds.
- **The contact sheet** (`scripts/motifSheet.test.js`) gains a monster section
  of about 24 seeds at 6, 12, 25 and 40 mm, one sheet per pen. The user judges
  the look there.

## Calls made after the builder check (the designer's, not the user's)

- **Too thick for two edges.** A part whose width does not fit the pen is drawn
  as its centre line, as today's thin necks and tentacles are. That still counts
  as the part's rung 0, under the same name in `drawn`. The spine therefore has
  a line-only mode. "A thicker pen only removes" is about part names: a part may
  go from outlined to a line, but never appears at 1.0 when it is absent at 0.3.
- **Solids are returned, not guessed.** `monsterStrokes` returns `solids` (closed
  rings, mm, anchor-relative, mirrored with the strokes): every part's
  above-water outline closed along the water, and the fog bank. `finishSea`
  carries them with the motif, as it carries `strokes`, and clears with
  `motif.solids` when present, else with `solidsOf` as now. Occlusion cuts
  strokes, never solids.
- **The surround is part of the seed's choices, so the body's scale follows the
  chosen surround, not whether it was drawn.** With fog, the body takes size /
  fog-spread of the width, and if the pen refuses the fog, the body stays at
  that scale. For `none`, the body takes the full width. A surround set in the
  settings overrides the seed's choice, and the scale follows it in the same way.
- **The telling part of each recipe** (`drawn` names, checked at 6 mm with a
  1 mm pen):
  - serpent: `head`;
  - dolphin-serpent: `head`;
  - beast: `head`;
  - kraken: `tentacle`;
  - tail: `coil`.

  The coverage test (every recipe, head, ornament, fin, limb and surround over
  seeds 1-400 at 25 mm) uses a 0.3 mm pen.
- **The whirlpool surround** draws from the monster's seed, not from the sea's
  whirlpool settings, which stay with the whirlpool motif. `whirlpoolBox` moves
  out of motifs.js into its own module (`whirl.js`), so monsters.js can use it
  without a circular import.
- **Seeds and fields are free to change.** The current monster generator has
  not been pushed or deployed, so no saved seed draws a known monster yet.
  `MONSTER_PARTS`, `plan` and `horns` are used only by monsters.js and its
  tests, and are replaced.
- **Light comes from the upper left of the sheet.** The shade side is worked
  out in sheet terms before mirroring: a right-facing monster hatches the
  mirrored side, so hatching still lands on the side away from the light.

## Left to the builder

- The proportions, curves and random ranges of every part, and the recipe
  weights.
- How the spine offset handles caps, and how it clamps inside a tight bend.
- How fog billows are drawn, within the description above.
- Whether `monsterParts.js` stays one file or splits by part family (heads,
  fins, limbs).
- What else `monsterStrokes` returns besides `strokes` and `drawn`, for the
  tests.
