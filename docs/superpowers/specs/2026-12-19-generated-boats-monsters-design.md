# Generated boats, periscopes and sea monsters — design

Extends the sea layer (`2026-12-19-sea-layer-design.md`).

## Intent

The three hand-drawn boats (sailboat, rowboat, steamship) look the same every time. The user wants
boats generated the way [shipdraw](https://github.com/niklasprobul/shipdraw) generates them: a seed
decides everything, including what kind of vessel it is. A sea looks like a harbour of different
ships, not three stamps. Sea monsters are generated the same way. Every drawing must still plot
cleanly with any pen the user owns: 0.3, 0.5, 0.8 and 1.0 mm.

## Goals

- **Boats.** One group of settings: count, size and seeds. The seeds are a comma-separated list.
  - The count is dealt round the seeds: boat *i* gets seed *i mod n*. So 4 boats with seeds `3,8`
    gives 2 of each, and 5 gives 3 and 2.
  - With the list empty, every boat gets its own seed, derived from the sea seed and its index.
  - The seed decides the kind, the proportions, the rig, the extras and the facing (left or right).
- **Boat kinds,** with weights:

  | Kind | Weight |
  | --- | --- |
  | rowboat | 1.5 |
  | sloop | 2 |
  | schooner | 2 |
  | brig | 1.5 |
  | full-rigged ship | 2 |
  | galleon | 1 |
  | steamer | 2 |
  | tug | 1 |
  | paddle steamer | 0.8 |
  | surfaced submarine | 0.8 |

- **Periscope.** Its own motif kind with count and size: a tube, a head with a lens, and a V of wake.
- **Sea monsters.** Their own count, size and seeds, dealt out like the boats.
  - The seed picks a body plan from: serpent humps breaking the water, a long neck and head, and
    tentacles. A monster may combine them.
  - It also picks the parts: the head (jaw, eye, horns or crest), hair or fin frills along the neck,
    and rows of scale arcs on the humps.
- **Pen-aware detail.** The generators are given the width of the Motifs pen.
  - Every detail knows its smallest stroke-to-stroke spacing in mm, such as a porthole's diameter,
    the seam spacing or a scale's size.
  - A detail is drawn only if that spacing is at least **2 × pen width**, which leaves one pen width
    of clear paper between inks.
  - The structure scales down too. Sail tiers, masts and funnels are reduced until their spacing
    fits. A boat too small for its kind's simplest form becomes a simpler kind.
- **Tested at 0.3, 0.5, 0.8 and 1.0 mm.**
  - At each width, over many seeds and sizes, no two strokes of one motif that don't touch come
    closer than one pen width, centre to centre. Closer than that, the inks overlap into a blob.
  - The renders are made at each width, drawn at that stroke width, and shown to the user.
- **Clearing.** The clearing round motifs uses the real widths: the waves pen and the Motifs pen,
  instead of the 0.3 mm assumed today.

## Non-goals

- No hatching or shading, no people, gulls, flags or smoke, and no hand-drawn wobble. At 6–30 mm
  these are noise.
- The shark, whale and whirlpool are not reworked. They keep their fixed drawings.

## Anti-goals

- A motif that plots as a blob with a thick pen.
- Boats that all look alike.
- A seed whose drawing changes when another setting changes, other than its size and the pen.

## Approaches

1. **(chosen) The seed picks everything, as in shipdraw.** This is the user's choice: "totally
   random".
2. The user picks the kind and the seed varies it. Rejected by the user.
3. Fixed drawings with random variations. This doesn't give the variety asked for.

## Decided by the user

- Shipdraw-like generation from a seed, with the kind decided by the seed.
- Comma-separated seeds per group, the count dealt across them, and an empty list meaning a seed per
  motif.
- A submarine, a periscope and generated monsters.
- Detail limited by the pen's thickness, tested at 0.5, 0.8 and 1.0 mm (and the 0.3 default).

## My calls (correctable)

- **Seed tokens.** A number is used as given. Any other text (for example `Victory`) is hashed, as
  shipdraw hashes ship names.
- **Defaults.**

  | Setting | Default |
  | --- | --- |
  | boats | 3 at 10 mm |
  | periscopes | 0 at 5 mm |
  | monsters | 0 at 12 mm |

- **Saved setups.** Their sailboat, rowboat and steamship counts are added into the boat count, and
  the largest of their sizes is used.
- **Re-rendering.** The sea layer's pen widths become part of its geometry, so changing a pen
  re-renders it.
- **Credit.** Our own simplified implementation of shipdraw's approach (MIT), credited in the source.
