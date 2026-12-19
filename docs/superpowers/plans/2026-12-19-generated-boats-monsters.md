# Generated boats, periscopes and sea monsters — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the three fixed boats with seed-generated vessels in the style of shipdraw. Add a
periscope and seed-generated sea monsters. Every motif's detail is limited by the width of the
Motifs pen.

**Architecture:** There are two new pure generators, `src/core/sea/ships.js` and
`src/core/sea/monsters.js`, plus a shared `src/core/sea/draw.js` for curve helpers, the RNG and the
detail rule. Each returns strokes in mm, anchored on the waterline. `motifStrokes` dispatches to
them. `finishSea` deals out the seeds and passes the pen widths, which reach it as options from
`composite.js` and `horizon.js`. Placement and clearing are unchanged, except that clearing uses the
real pen widths.

**Tech Stack:** Plain JS (ES modules), Vitest, Vue 2 for the one new input kind.

**Spec:** `docs/superpowers/specs/2026-12-19-generated-boats-monsters-design.md`

## Global Constraints

- Read AGENTS.md first. Run the tests with `./node_modules/.bin/vitest run src`.
- **Pens:** the widths under test are 0.3, 0.5, 0.8 and 1.0 mm.
- **Detail rule:** a detail with a stroke-to-stroke spacing `g` is drawn only if `g >= 2 * pen`.
- **Anti-blob invariant:** within one motif, no two strokes that do not touch or cross come closer
  than `pen`, centre line to centre line.
- **Seeds:** comma-separated. A number token is used as is. Any other token is hashed (FNV-1a of the
  trimmed text). The count is dealt as `seeds[i % n]`. An empty list gives `seaSeed * 7919 + i * 31 + k`,
  where `k` is a fixed constant per group.
- **Determinism:** the same seed, size and pen give identical strokes.
- **Facing:** a boat may face left or right, decided by its seed.
- **Not drawn:** no hatching, people, gulls, flags, smoke or wobble.
- **Unchanged:** the shark, whale and whirlpool drawings stay as they are.
- **Credit:** credit shipdraw (MIT, niklasprobul) in the header of `ships.js`.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A 6 mm boat with a 1.0 mm pen.** It must still be a recognisable hull plus at most one mast,
   not a blob or nothing. This is tested in Task 2.
2. **A seed token like ` Victory ` or `12,,  7,`.** Whitespace and empty tokens are ignored, text is
   hashed, and nothing throws. This is tested in Task 4.
3. **An old saved setup with `seaSailboats: 2, seaSteamships: 1`.** It becomes `seaBoats: 3`, and
   the old keys are dropped. This is tested in Task 4.
4. **Changing only the Motifs pen width.** This re-renders the sea, because the geometry key changes.
   This is tested in Task 5.
5. **A facing-right boat.** It is mirrored, so its solids (for clearing) are still closed rings
   anchored on the waterline. This is tested in Task 2.

---

### Task 1: Shared drawing kit and the blob checker

**Files:**
- Create: `src/core/sea/draw.js`
- Create: `src/core/sea/blob.js` (the test helper, also used by the probes)
- Modify: `src/core/sea/motifs.js`, which now imports `quad`, `cubic`, `circle` and `join` from
  `draw.js`
- Test: `src/core/sea/draw.test.js`

**Interfaces:**
- **Produces** `draw.js`:
  - `rng(seed: number): () => number`: the existing mulberry-style generator, moved here.
  - `seedOf(token: string|number): number`: a number as given; text through FNV-1a.
  - `pick(random, weights: Record<string, number>): string`
  - `between(random, lo, hi)` and `tri(random, lo, mode, hi)`.
  - `quad`, `cubic`, `circle`, `join` and `line`: the same as today, but in any units.
  - `fits(spacingMm: number, pen: number): boolean`, which is `spacingMm >= 2 * pen`.
  - `mirror(strokes: number[][]): number[][]`, which flips x.
- **Produces** `blob.js`:
  - `closestApart(strokes: number[][]): number`: the minimum centre-line distance between two
    strokes that neither touch (within 1e-6) nor cross. It is `Infinity` when there are none.

- [ ] Write the tests:
  - `fits(0.6, 0.3) === true` and `fits(0.59, 0.3) === false`;
  - `seedOf('12') === 12`;
  - `seedOf('Victory') === seedOf(' Victory ')`, and it differs from `seedOf('Victori')`;
  - `closestApart([[0,0,10,0],[0,0.4,10,0.4]])` is about 0.4;
  - two crossing segments give `Infinity`;
  - `mirror` negates x only.
- [ ] Run them and confirm they fail. Implement. Run them and confirm they pass.
- [ ] Run the full suite to confirm that `motifs.js` still passes with the moved helpers.
- [ ] Commit: `refactor(sea): shared drawing kit and blob check for motifs`.

### Task 2: Ship generator

**Files:**
- Create: `src/core/sea/ships.js`
- Test: `src/core/sea/ships.test.js`

**Interfaces:**
- **Consumes:** `draw.js`.
- **Produces:**
  - `SHIP_KINDS`, which has the weights from the spec.
  - `shipStrokes(seed: number, size: number, pen: number): { kind: string, strokes: number[][] }`.
  - The strokes are in mm, the anchor is (0, 0) on the waterline (y down is +), and the width is
    about `size`.

**Approach:**
1. Pick the kind from the seed.
2. Draw the hull. Its length is `size`, its freeboard is 7–12 % of the length, and the sheer has a
   bow rise and a stern rise. The bow and stern are cubic curves with nudged handles. The hull is one
   closed stroke, and its keel line sits slightly below 0.
3. Build the kind:
   - rowboat: an oar pair;
   - sloop: 1 mast, a gaff or triangular main and a jib;
   - schooner: 2 masts, fore-and-aft sails and 1–2 jibs;
   - brig: 2 masts with 2–3 tiers of square sails;
   - ship: 3 masts with 2–4 tiers;
   - galleon: 3 masts plus raised castles;
   - steamer: 1–4 raked funnels and 1–3 deckhouses;
   - tug: a big wheelhouse and 1 fat funnel;
   - paddle steamer: a paddle-box arc and 1–2 funnels;
   - submarine: a low long hull, a conning tower and a periscope mast.

   Square sail tiers shrink by 0.72 each, and sails have a belly.
4. Add the extras, only where `fits(spacing, pen)`:
   - portholes (diameter spacing);
   - a deck rail (rail height);
   - sail seams (seam spacing);
   - stays and shrouds (their gap to the mast);
   - stern windows.
5. Reduce the structure. While the spacing of the tiers (or masts, or funnels) fails `fits`, drop a
   tier, mast or funnel. If even the simplest form of the kind fails (for example, a hull taller
   than `2*pen` is needed for an inner deck line), fall back down the ladder:
   ship → brig → sloop → rowboat; steamer, tug or paddle steamer → tug; submarine stays a submarine
   with its tower only. If the hull is shorter than `6 * pen`, draw only the hull outline and one
   mast or tower line.
6. Mirror the drawing if the seed says it faces right.

**Steps:**
- [ ] Write the tests:
  - **'is the same drawing for the same seed, size and pen'.**
  - **'draws every kind over the seeds'.** Seeds 1–400 include every key of `SHIP_KINDS`.
  - **'never blobs at 0.3, 0.5, 0.8 or 1.0 mm'.** For each pen, sizes [6, 10, 20, 30] and seeds
    1–150: `closestApart(strokes) >= pen - 1e-9`.
  - **'drops detail before structure as the pen thickens'.** The point count of seed 5 at size 15
    doesn't increase from pen 0.3 to 0.5, 0.8 and 1.0. At 0.3 it is strictly greater than at 1.0.
  - **'a 6 mm boat with a 1.0 mm pen is still a hull'.** There is at least one closed stroke, and
    its span is at least 5 mm.
  - **'sits on the waterline'.** The hull's top stroke points have y < 0, and there are points with
    y ≥ 0.
  - **'a right-facing boat is a mirror and still closed'.** Find a seed whose `kind` faces right.
    `solidsOf(strokes, size)` is non-empty, and every solid ring is closed.
- [ ] Run them and confirm they fail. Implement. Run them and confirm they pass.
- [ ] Commit: `feat(sea): seed-generated ships in the manner of shipdraw`.

### Task 3: Sea monsters and the periscope

**Files:**
- Create: `src/core/sea/monsters.js`
- Modify: `src/core/sea/motifs.js`, which adds the `'periscope'` drawing, generated from `size` and
  `pen`
- Test: `src/core/sea/monsters.test.js`

**Interfaces:**
- **Produces:**
  - `monsterStrokes(seed, size, pen): { plan: string[], strokes: number[][] }`. `plan` is a subset
    of `['humps', 'neck', 'tentacles']` and is never empty.
  - Parts are each optional, by seed and by `fits`: head (jaw, eye, horns or crest), frills
    (hair or fin) along the neck, and scale arcs on the humps.
  - Humps are arcs that rise out of the water and return to it, so `solidsOf` closes them.
  - Tentacles are tapered as a closed outline when `fits(width, pen)`, and as a single curling
    stroke otherwise.

**Steps:**
- [ ] Write the tests:
  - deterministic output;
  - seeds 1–300 produce every plan part, and heads with and without horns;
  - the anti-blob check at the four pens, for sizes [8, 12, 25] and seeds 1–150;
  - scales disappear before humps as the pen thickens: seed with scales at 0.3, none at 1.0, humps
    still present;
  - a periscope at sizes 3–10 for all four pens passes the anti-blob check and has strokes above
    the waterline.
- [ ] Run them and confirm they fail. Implement. Run them and confirm they pass.
- [ ] Commit: `feat(sea): generated sea monsters and a periscope`.

### Task 4: Settings, seed dealing and migration

**Files:**
- Modify:
  - `src/core/sea/motifs.js`:
    - `MOTIF_KINDS` becomes `['boat', 'periscope', 'monster', 'shark', 'whirlpool', 'whale']`;
    - `motifStrokes(kind, size, { seed, pen, ...whirl })` dispatches `boat` to `shipStrokes` and
      `monster` to `monsterStrokes`;
    - `boxOf` is derived from the strokes' bounds plus the margin for the generated kinds.
  - `src/core/algorithms/sea.js`:
    - `SEA_MOTIF_OPTIONS` gains optional `seeds` keys;
    - add `dealSeeds(text, count, base, k): number[]`;
    - add `migrateSeaOptions(bag): bag`;
    - `finishSea` passes `pen: options.seaMotifPen ?? 0.3` and the dealt seed per placed motif.
  - `src/core/algorithms/index.js`: options and defaults.
  - `src/core/composite.js:148-154`: the sea key list.
  - `src/core/optionRanges.js` and `src/paramInfo.js`: help text for each new key.
  - `src/layers.js` `parseOptionInput`: the kind `'text'` returns the trimmed string.
  - `src/components/layers/LayerEditor.vue`: a text input for `kind === 'text'`.
  - `src/persist.js` `readLayers`: call `migrateSeaOptions` on sea layers.
- Test: `src/core/sea/sea.test.js` and `src/persist.test.js`.

**Option keys** (they replace the sailboat, rowboat and steamship keys):

| Key | Default | Range or kind |
| --- | --- | --- |
| `seaBoats` | 3 | [0, 20, 1] |
| `seaBoatSize` | 10 mm | [3, 30, 0.5] |
| `seaBoatSeeds` | `''` | kind `'text'` |
| `seaPeriscopes` | 0 | [0, 20, 1] |
| `seaPeriscopeSize` | 5 mm | [2, 15, 0.5] |
| `seaMonsters` | 0 | [0, 20, 1] |
| `seaMonsterSize` | 12 mm | [3, 40, 0.5] |
| `seaMonsterSeeds` | `''` | kind `'text'` |

Add `seaBoatSeeds` and `seaMonsterSeeds` to the optionRanges "no scale" list.

**Steps:**
- [ ] Write the tests:
  - **Dealing.** `dealSeeds('3,8', 4, …)` returns `[3, 8, 3, 8]`. `dealSeeds('3,8', 5, …)` holds
    three 3s and two 8s.
  - **Messy input.** `dealSeeds(' 12,, 7, ', 2, …)` returns `[12, 7]`. `dealSeeds('Victory', 2, …)`
    gives two equal values.
  - **Empty list.** `dealSeeds('', 3, base, k)` gives three distinct values.
  - **Migration.** `migrateSeaOptions({seaSailboats: 2, seaSteamships: 1, seaSailboatSize: 8, seaSteamshipSize: 12})`
    returns `seaBoats` 3 and `seaBoatSize` 12, and the old keys are gone. A bag that already has
    `seaBoats` is unchanged.
  - **Persistence.** A saved v-current settings object with a sea layer using the old keys restores
    with `seaBoats`.
  - **finishSea.** Two boats with seeds `'4'` give two identical drawings (comparing the motif's
    strokes relative to its anchor).
  - Update the existing sea tests that name `sailboat` or `steamship`. The paramInfo and
    optionRanges guard tests must pass for the new keys.
- [ ] Run them and confirm they fail. Implement. Run them and confirm they pass.
- [ ] Commit: `feat(sea): one boat setting with seeds, monsters and periscopes in the layer`.

### Task 5: Real pen widths into the generators and the clearing

**Files:**
- Modify:
  - `src/core/composite.js` `optionsFor`, for the sea: set `options.seaMotifPen` and
    `options.seaWavePen` from `layer.penFor('sea-motifs').width` and `layer.penFor('sea').width`.
  - `src/core/horizon.js`: the same, where it calls `definition.finish`.
  - `src/core/sea/motifs.js` `clearMotifs`: the clearing distance becomes
    `gap + (motifPen + wavePen) / 2`. The option is renamed to `{ motifPen, wavePen }`, both
    defaulting to 0.3.
  - `src/core/layerKey.js` `layerGeometryKey`: a layer whose `technique === 'sea'` always keeps its
    pen widths in the key.
- Test: `src/core/layerKey.test.js`, `src/core/sea/sea.test.js` and `src/core/composite.test.js`.

**Steps:**
- [ ] Write the tests:
  - The geometry keys of two sea layers that differ only in their sea-motifs pen width differ. For
    a ridgeline layer without lettering they are still equal.
  - `clearMotifs` with `motifPen: 1, wavePen: 0.5` clears no wave within `0.5 + 0.75` of a stroke.
  - In the composite, a sea layer with a 1.0 mm motifs pen draws fewer motif points than the same
    layer with 0.3.
- [ ] Run them and confirm they fail. Implement. Run them and confirm they pass.
- [ ] Commit: `feat(sea): motifs and their clearing follow the real pen widths`.

### Task 6: Renders at each pen, docs, and the full check

**Files:**
- Modify:
  - `scripts/probeSea.test.js`: add `MOTIF_PEN` (default 0.3) and `SEA_SEEDS` env. The SVG stroke
    width of the motif group is the pen width. The output file name is suffixed with the pen.
  - `AGENTS.md`: a paragraph on the generated motifs, the `fits` rule and the anti-blob invariant.
- Create: `scripts/motifSheet.test.js` (`PROBE=1` gated). It renders a contact sheet of the motifs
  at sizes 8, 15 and 25 mm, for seeds 1–12 of boats and 1–6 of monsters plus a periscope, once for
  each pen 0.3, 0.5, 0.8 and 1.0, drawn at that stroke width. Rasterise with headless Chrome, as the
  earlier probes did.

**Steps:**
- [ ] Generate the four contact sheets and one map render at 0.3 and at 1.0.
- [ ] Look at them, and fix any blob or unrecognisable shape: back to Task 2 or 3 with a failing test
  first.
- [ ] Run `./node_modules/.bin/vitest run src` and expect all tests to pass. Run `npm run build` and
  expect it to succeed.
- [ ] Commit: `docs(sea): generated motifs, pen-aware detail; contact-sheet probe`.
- [ ] Send the contact sheets to the user.
