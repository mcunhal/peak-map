# Share link and plotted QR code — design

Date: 2026-12-20. Status: phase 1 built; updated 2026-12-20 to match the build (phases 2-3 as designed).

## Goal

Someone holding a plotted map scans a QR code drawn on it and lands on that
map in peak-map: same place, view, camera, layers, techniques, options, pens,
paper and lettering. The link format is versioned so the app can keep changing
and old paper keeps working.

The same link also works without paper, from a "Copy link" button.

## What already exists

- **Location and view.** `map` is created with `hash: true`
  (`src/main.js` `init`), so the URL hash already carries
  `zoom/lat/lng/bearing/pitch`. A link's pitch is turned into `lookDown` on load
  (`linkPitch`, same function).
- **Every setting has a whitelist.** `SAVED_KEYS` in `src/persist.js` is
  built from `renderInputs.js`, and `persist.test.js` fails when a new input is
  in neither list. `snapshotSettings` / `restoreSettings` write and read it,
  and restoring is forgiving: a missing key keeps its default, an unknown or
  wrongly typed one is ignored, and a layer whose technique is gone is dropped.
- **Renders are deterministic.** There is no `Math.random` in `src`; there are
  no seeds to carry. The same settings on the same build draw the same lines.
- **A corner symbol that clears paper.** The compass (`core/compass.js`:
  `compassForPage`, `compassCutout`) already sits in a corner and clears the
  paper under it. The QR code follows the same pattern.

## Measured payload sizes

Measured on 2026-12-20 with the real `appState` and `PRESETS`, a placeholder
map view, and `b=2e5a99c8` (QR byte-mode capacity at error correction M):

| Encoding | default | engraving-3d | topographic-3d | swiss | busy* |
|---|---|---|---|---|---|
| Diff from defaults, JSON, deflate + base64url | v5 | v18 (89×89) | v19 (93×93) | v20 (97×97) | v22 (105×105) |
| Same, each layer diffed against its technique's defaults | v7 | v14 (73×73) | v15 (77×77) | v15 (77×77) | v16 (81×81) |

\* busy = engraving-3d + contours, hachures and streamlines layers + four tweaks.

What we learned:

1. **Layers dominate.** A plain diff treats `layers` as one array, so changing
   one option sends every layer whole. Diffing each layer against
   `defaultLayerOptions(technique)` and the default pen roughly halves the size.
2. **Diffing against the starting preset doesn't help.** The `presetId` plus a
   diff from it was no smaller (v17–v20), for the same array reason.
3. **JSON key names are most of what's left.** Deflate gains little on a
   300-byte string. The next step is a positional key table (below).

**Built, measured 2026-12-20** (origin `maps.ai-forged.uk`, positional key
tables, ECC M): engraving-3d 193 characters, topographic-3d 214, swiss 210,
stipple-accent 181, "busy" 205. **Size target: v11 (61×61, 251 characters).**
Every preset fits v11; "busy" has a budget of 412 (v15). v10 (213 bytes at ECC M)
holds four of the five measured links; topographic-3d at 214 is one byte over,
so the target is v11 (251), which leaves about 37 bytes of headroom.
At 40 mm wide v11 is a 0.66 mm module.

**The whole map goes in the QR code; there is no server-side ID.** Decided
2026-12-20: no short links and nothing stored on the server. The site stays
static-only (`wrangler.jsonc`), and a printed map never depends on a store
outliving it. So the encoding is what has to fit, and getting the size down
is this design's main engineering problem, not something to work around.

## Link format

```
https://maps.ai-forged.uk/#map=12.34/40.3312/-7.6021/123.4/45&v=1&b=2e5a99c8&s=<payload>
```

| Param | Meaning |
|---|---|
| `map` | MapLibre's view, unchanged in meaning. |
| `v` | **Link schema version.** Tells the app how to read `s`. Integer, starts at 1. |
| `b` | **Build ID**: the git short hash of the deploy that made the link. Information only in phase 1. |
| `s` | The settings payload (below). |
| `t` | Present (`t=1`) when the map had GPX tracks, which the link doesn't carry. |

**Moving MapLibre to a named hash.** With `hash: true` MapLibre owns the whole
fragment and rewrites it on every move, which would wipe `v`/`b`/`s`. With
`hash: 'map'` it reads and writes only its own `map=` parameter and keeps the
others. Old links in the bare format (`#12.34/40.33/-7.60/0/45`) are rewritten
to `#map=…` before the map is created, so they keep working. `linkPitch`'s
regex moves to read from `map=`.

The fragment is never sent to the server, so the map name, lettering and marker
labels in it don't appear in Cloudflare's logs. They are still readable by
anyone with the link; the panel says so beside the button.

When `s` is present it **wins over local storage** for that load (the person
asked for that map). Saving to local storage then continues as normal. The
link parameters other than `map` are removed from the address bar after
loading, so a later "Copy link" reflects later edits rather than the original
link.

## Payload (`s`)

`s = base64url(deflateRaw(bytes))`, where `bytes` is the JSON below, compressed
with `fflate` (synchronous). Not `CompressionStream`: that is async, and the
link is restored at the top of `main.js`, before the first render.

### What goes in

All of `SAVED_KEYS` **except**:

| Left out | Why |
|---|---|
| `trackFiles` | Up to megabytes. Flagged with `t=1`; on open, the panel says "This map had GPX tracks; they're not in the link." |
| `settingsOpen`, `panelStage`, `showLess`, `showThemeDetails` | Panel state, not the picture. |
| `nextLayerId` | Recomputed by `restoreSettings` already. |
| `presetId` | Names where the person started, not what the picture is. |
| `selectedBoundShortName` | Comes back with the boundary lookup; storing it invites a stale pair with `bounds`. |
| `timingT1`, `timingT2`, `timingT3`, `timingFit`, `penProfileName` | The plotter's calibration and pen profile belong to the machine in front of the person, not to the picture. |
| `drawSpeed`, `travelSpeed`, `penLiftTime` | The machine's speeds: they change the time estimate and nothing drawn. |
| `bounds` (as stored) | A Nominatim result with `polygon_geojson`, which can be hundreds of KB. Encoded as a reference instead (below). |

**Opening applies a link over the saved settings, not instead of them.** The
settings saved in this browser are restored first and the link goes over them,
so everything left out above stays the opener's and the first autosave cannot
overwrite it with the sender's. GPX tracks are not in a link, so the opener's are
cleared to match the sender's map; the saved settings, tracks included, are first
copied raw to `peak-map.settings.beforeLink.v1`. A link this build refuses (newer,
unreadable) keeps its hash, so reloading into a newer build still opens it.
Pasting a link into an open tab reloads the page.

**A link's values are validated before they are restored** (`shareLink/validate.js`);
a refused value keeps the schema's default and the rest of the link applies:

- numbers must be finite;
- every colour (layer pens, skyline pen, terrain, compass and paper colours, text
  and symbol colours) must be `#rgb` or `#rrggbb`, so a `url(...)` never reaches a
  style;
- text items, symbols and layer masks are shape-checked and bad elements dropped;
- **no amount is bounded** (decided 2026-12-20): not by the sliders, not by the
  panel's inputs, not how many layers, symbols or mask points there are. A sheet
  printed with a huge line count, or with a value typed past the slider, was meant
  to be that way, and its link must reopen it as it was. The payload's own size
  caps (20,000 characters in, 256 KB inflated) bound how big a decoded link can be.

**Boundaries go by reference.** `bounds` becomes `{osm: "R123456"}`
(`osm_type` initial + `osm_id`) and is fetched again on open via Nominatim's
`lookup?osm_ids=…&polygon_geojson=1`, without moving the view. A stale lookup
(the person picked another place meanwhile) never overrides the newer pick. If the fetch fails, or OSM has since
edited the boundary, the map opens with what it gets, plus a notice. Maps
without a boundary pay nothing.

### How it's encoded

1. **Diff against defaults.** A top-level key is written only if it differs
   from the fresh `appState` default. Objects are diffed per key, and arrays
   whole (except `layers`).
2. **Layers diff one by one.** Each layer becomes
   `{t: technique, o: options≠technique defaults, p: pens≠default pen, e: 0 if disabled, m: mask if any, n: name if not the technique's}`.
   Layer IDs are not sent; they're reassigned `L1…Ln` in order on open.
3. **A positional key table per schema version.** Keys are replaced by their
   index in a frozen table `LINK_KEYS_V1` (an array of the `SAVED_KEYS` names
   at the time v1 ships, in a fixed order). Option names inside layers use a
   per-technique table built the same way and frozen alongside. This removes
   most of the remaining bytes. Tables are frozen in `src/shareLink/schema/v<n>.json`
   (`scripts/freezeLinkSchema.mjs`). Layer `optionKeys` include the sheet
   pen-default keys (spacing, dotSpacing, dotLength), but `optionDefaults` omits
   them: absent means inherit the sheet value. Tables are **append-only within a schema
   version**: a new setting is appended, and an old link simply doesn't contain
   it. Removing or renaming a key, or changing what a value means, is a new
   schema version.

The size target above is checked by a test (see Testing), not assumed.

## Versioning

Two independent versions with different jobs:

### 1. Schema version `v`: can we read it?

`src/shareLink/schema/` holds one module per version:
`v1.js` exports `{ keys, layerOptionKeys, decode(bytes) → settings }`.

**Old links are upgraded, never rejected.** `decode` for version *n* produces
a settings object in version *n*'s shape, and migrations upgrade it one step at
a time to the current shape:

```
v1.decode → migrate1to2 → migrate2to3 → … → restoreSettings(state, current)
```

A migration is a pure function over plain settings objects, tested against a
frozen fixture link from that version. Once released, an old version's
`decode` and its migration are never edited.

**Local storage uses the same chain.** Today `restoreSettings` throws away any
blob whose `version !== VERSION`. That changes to running the blob through the
same migrations (local storage `VERSION` 1 = link schema 1 at launch), so a
format change that would break a printed link also doesn't wipe everyone's
saved settings.

When to bump `v`: a key removed or renamed, a value's meaning or units
changed, a technique renamed or merged, or a default changed **that old links
relied on**. The last one is the trap: links store differences from defaults,
so **changing a default silently changes every old link that didn't set it.**
Either the migration writes the old default in explicitly, or the bump does
it. A test enforces this (see Testing).

### 2. Build ID `b`: is it the same picture?

Settings are not pictures: a technique whose algorithm improves draws different
lines from the same options. `b` records which renderer drew the original.

- `vite.config.js` `define`s `__BUILD_ID__` from `git rev-parse --short HEAD`
  (`src/buildId.js`). The `-dirty` suffix appears exactly when
  `scripts/requireCleanTree.mjs` would block; the rule is shared in
  `scripts/treeState.mjs`, which ignores untracked `.claude/`, `review-out/`,
  `.superpowers/` and Vite's `vite.config.js.timestamp-*.mjs`. `npm run deploy`
  refuses a dirty tree, so a printed link always names a real commit.
- **Phase 1 (this spec):** links open in the current build. When `b` differs
  from `__BUILD_ID__` a notice bar shows: "Made with an older version of
  peak-map; it may draw slightly differently." The bar sits in the left column's
  flow under the control row, because a link opens with the settings panel
  closed; the place search is offset by `--notice-h`. That's an honest notice, not an
  exact match.
- **Phase 2 (designed, not committed to):** exact reproduction by archiving
  builds. Each deploy also writes its `index.html` to `/b/<build>/`. Vite's
  assets already have content-hashed names, so unchanged chunks are shared, and
  a deploy merges the previous archive's assets into `dist/` before upload.
  Measured: one build is about 2.5 MB without source maps (`.map` files would
  not be archived). Workers' static-asset limits (20,000 files on free) allow
  hundreds of builds. The archive lives in R2 or on disk, outside git, and is
  pulled before each deploy. An archived build opens with a bar: "This is the
  version that drew your map. [Open in the latest]". Nothing in phase 1 blocks
  this; `b` is already in every link.

**Not reproducible either way:** the elevation tiles (AWS Terrain Tiles,
`dem/sources.js`) and OSM boundaries are third-party data. They rarely change,
but if they do, the map changes with them.

## The QR code on the sheet

**It belongs in peak-map.** It changes the picture, so it passes the plotter
split's rule (`2026-12-16-map-plotter-split-design.md`).

**It's optional, and off by default.** It's one more thing that can go on the
sheet, like the compass, a title or a symbol, and it lives with them in the
Overlays stage (`components/stages/OverlaysStage.vue`). A map without it is
unchanged.

### Settings

New render inputs in `GEOMETRY_INPUTS`: `showQr` (default `false`), `qrCorner`
(as `compassCorners`, but it can't share the compass's corner), `qrSize` (mm,
default 30), `qrPen` (`{color, width}`, default black 0.4), `qrCaption` (bool:
a short line of lettering under it, e.g. the map name + "scan to open").

These are themselves part of the link, so a reproduced map has its QR code
where the original did. This isn't circular: what the QR encodes depends on the
settings, and its own settings only decide where it goes.

### Drawing

- **Encoder (as built):** the `qrcode` npm package (MIT), whose
  `QRCode.create(url, {errorCorrectionLevel: 'M'})` gives the module matrix
  and the smallest version; `shareLink/qrCode.js` wraps it. Nayuki's
  `qrcodegen` was the plan, but it isn't published on npm and vendoring it
  meant downloading a file by hand; `qrcode` is only used in the main thread.
  `jsqr` (dev only) reads the plotted strokes back in the tests.
- **Always flat on the page.** It's never projected onto the ground (unlike
  `compassOnGround`); a code in perspective won't scan.
- **Quiet zone:** 4 modules, cleared of terrain lines with the same cutout
  mechanism as the compass, with the paper margin (`letteringGap`) around it.
- **Filling modules:** for each module row, merge runs of consecutive dark
  modules and draw each run as `ceil(module / penWidth)` parallel passes,
  joined end to end in a zigzag, so a run is one stroke with no pen lifts.
  Every pass is inset by half the pen, so the ink stays inside the module.
  `qrSize` is the side **with** the quiet zone (the paper the code takes),
  flush with the drawable corner. A pen wider than a module can't draw the
  code (the ink fills the light modules); the panel says so.
- **Corner:** the compass's corner is disabled in the picker; a saved clash
  gives way to the compass (`qrCornerOf`).
- **Caption:** "scan to open", centred in the bottom of the quiet zone, cap
  height a sixteenth of the side, inside the cut-out.
- **Redraws:** while the code is on, App.vue watches the link's settings
  (`linkSettingsKey`), so a pen colour, which normally only restyles, redraws
  the code too. The view in the code is worked out from the map
  (`mapParamOf`), not read from the address bar, which lags by a throttle.
- **Plotter hints:** its own SVG layer, with `layer.dots` (never merge,
  retrace or drop as short) and `noMerge`. Without `dots`, a preset's
  `minStrokeLength: 1` would delete every single-module stroke shorter than
  1 mm and break the code.
- **Payload size feedback:** the panel shows the QR version and module size in
  mm. Above the target (v11), it warns and suggests a bigger `qrSize`. There's
  also a **hard cap: v15 (77×77)**. Above it the QR is not drawn, because a
  code that won't scan is worse than none. The panel then says what is using
  the room (e.g. "lettering: 180 bytes, 6 layers: 210 bytes"), so the person
  can shorten it. Settings are never dropped to make it fit: a QR code that
  opens a different map is wrong. Only user-written content (lettering, labels,
  many layers) should ever reach the cap. The size test keeps every preset
  under the target.

The encoded URL is the link as of the **render**, built in the main thread
before the request goes to the worker (the worker gets the module matrix, not
the URL).

### Panel

A "QR code" section in the Overlays stage, after Compass and alongside Text
and Symbols:
- A checkbox, "QR code linking to this map" (off by default), with corner,
  size and caption, all disabled while it's off, as the compass's are.
- "Copy link" (works with or without the QR on the sheet).
- A one-line note: "The link holds the map's name, lettering and settings —
  not your GPX tracks."

## Code layout

```
src/shareLink/
  encode.js        settings → {v, b, s, t}; diffing and the key tables
  decode.js        link params → current settings (via schema/ + migrations)
  schema/v1.js     frozen key tables + decode for v1
  migrations.js    [migrate1to2, …], shared with persist.js
  hash.js          read/write fragment params; the bare → map= rewrite
  *.test.js
src/core/qr.js     module matrix → strokes, cutout; mirrors compass.js
src/lib/qrcodegen.js
```

`persist.js` keeps the local storage side and calls `migrations.js`.
`main.js` changes are confined to `init` (named hash and link load) and
`renderRequest` (QR matrix in the request).

## Testing

- **Round trip, every preset and golden request.** For each `PRESETS` entry and
  each `src/__fixtures__/requests` case: encode → decode → `restoreSettings`
  into a fresh state, and the **render request** it produces equals the
  original's (`renderRequest.js`). Equal render requests are the real
  definition of "same map", and that's checked instead of the settings.
- **Size budget.** The same cases plus the "busy" case from the table above
  must encode within the budget (v11 for presets, v15 for "busy"). It is a
  budget: when it fails, the encoding (or the target)
  is what gets discussed, not a quietly bigger QR.
- **Frozen links.** `src/shareLink/__fixtures__/v1-*.txt` keeps real links from
  each schema version. They must decode and render forever. A new schema
  version adds fixtures; old ones are never edited.
- **Frozen defaults per version.** Each schema version freezes its own defaults
  (`schema/v<n>.json`), so changing an app default never changes an old link.
  The schema test fails when the app gains a setting or option the file lacks
  (fix: `freezeLinkSchema.mjs --append`). Fixtures are written by
  `scripts/writeLinkFixtures.mjs`, which refuses to overwrite.
- **Key table coverage.** Like `persist.test.js`: every link-eligible
  `SAVED_KEYS` entry and every technique option is in the current table, so a
  new setting can't be silently left out of links.
- **QR decodes.** Rasterise the plotted QR layer (strokes at pen width, as the
  paper would show them) and decode it with `jsqr` (dev dependency only); the
  decoded text must equal the link.
- **Old bare hashes.** `#12/40/-7/0/45` still opens at that view and
  `lookDown`.

## Phases

1. **Link without QR:** named hash, encode/decode, schema v1, shared
   migrations, build ID, "Copy link", older-build notice, boundary by
   reference. Tests above except QR.
2. **QR on the sheet:** `core/qr.js`, the settings and panel, plotter hints,
   decode test. Plot one on paper and scan it with two phones before calling it
   done.
3. **(Optional) Build archive** for exact reproduction, as described under
   Versioning.

## Open questions

1. **Phase 3 or not.** Worth it only if exact reproduction matters more than
   "same settings, current renderer". Can be decided after phase 2 without any
   format change.
2. **Caption wording and language.** "Scan to open this map" vs. nothing.

## Decided

- **No server-side IDs or short links** (2026-12-20). The QR code carries the
  whole map; the encoding must fit. See "Measured payload sizes".
- **The QR code is optional and off by default**, an overlay like the
  compass, titles and symbols.
