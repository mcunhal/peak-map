# Share Link (phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A link (and later a QR code) that opens exactly the map that was made: view, camera, layers, options, pens, paper, lettering. It's versioned so old links keep opening as the app changes.

**Architecture:** The settings travel in the URL fragment next to MapLibre's own `map=` view. They're diffed against defaults **frozen per schema version**, keyed by position in a frozen key table, deflated and base64url-encoded. Decoding rebuilds that version's full settings, runs them through upgrade steps (migrations) to the current shape, then through the existing forgiving `restoreSettings`. Phase 1 is the link and "Copy link"; the plotted QR is phase 2, a later plan.

**Tech Stack:** Vue 2 + Vite, MapLibre GL 4.7 (`hash: 'map'`), vitest, `fflate` (new, sync deflate).

**Spec:** `docs/superpowers/specs/2026-12-20-share-link-qr-design.md`

## Global Constraints

- No server-side code, IDs or storage. `wrangler.jsonc` stays assets-only.
- Link shape: `https://maps.ai-forged.uk/#map=<z/lat/lng/bearing/pitch>&v=<int>&b=<build>&s=<payload>[&t=1]`.
- `s` = base64url (no padding) of deflate-raw of UTF-8 JSON. Use `fflate`'s `deflateSync`/`inflateSync`, not `CompressionStream`: a link is restored synchronously at the top of `main.js`, before the first render.
- Schema version starts at `1`. Local storage `VERSION` stays `1` and shares the migration chain.
- **Size target: a preset with tweaks fits QR v11 (61×61) at ECC M, i.e. a whole URL ≤ 251 bytes.** Hard cap for phase 2 is v15 (412 bytes). Measured on 2026-12-20 with positional keys: engraving-3d 213, topographic-3d 235, swiss 222, stipple-accent 202, busy 262 bytes of URL.
- Settings are never dropped to make a link shorter.
- Released schema files (`src/shareLink/schema/v<n>.json`), their decoders and migrations are never edited, only appended to (key tables) or superseded.
- `./node_modules/.bin/vitest`, not `npx vitest` (AGENTS.md).
- Comments in this repo explain *why*, in full sentences, as the surrounding code does.

## Review Focus

1. **A truncated or corrupted `s`** (a messenger cut the URL, a misread QR): the map opens with the browser's saved settings and a notice, never a blank page or an exception. → Task 4 `decodeLink` test, Task 6 load path.
2. **A link from a newer schema than the app** (an old cached app): the notice says to reload, and the link is not half-applied. → Task 4 test.
3. **Non-ASCII lettering** (`"Serra da Estrêla"`, `"Cântaros ⛰"`) in `mapName` and `textItems` survives the round trip. → Task 4 test.
4. **A value the app no longer offers** (an unknown `paper`, an unavailable `demSource`) is skipped by `restoreSettings` and the rest still applies. → Task 4 test.
5. **Old bare-hash links** (`#12/40.33/-7.6/0/45`, pitch included) still open at that view and set `lookDown`. → Task 2 test.

---

### Task 1: Build ID

**Files:**
- Modify: `vite.config.js` (add `define`)
- Create: `src/buildId.js`, `src/buildId.test.js`, `scripts/requireCleanTree.mjs`
- Modify: `package.json` (`deploy` script)

**Interfaces:**
- Produces: `BUILD_ID: string` from `src/buildId.js`. The git short hash (7 chars) of `HEAD`, with `-dirty` when the tree has uncommitted changes, or `'dev'` when git is unavailable.

- [ ] **Step 1: Write the failing test** in `src/buildId.test.js`:

```js
import { BUILD_ID } from './buildId';
it('is a short commit hash, optionally dirty, or dev', () => {
  expect(BUILD_ID).toMatch(/^([0-9a-f]{7}(-dirty)?|dev)$/);
});
```

- [ ] **Step 2: Run it.** `./node_modules/.bin/vitest run src/buildId.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** In `vite.config.js`, compute the ID with `execSync('git rev-parse --short=7 HEAD')` + `git status --porcelain` (inside try/catch → `'dev'`) and `define: { __BUILD_ID__: JSON.stringify(id) }`. `src/buildId.js`: `export const BUILD_ID = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev';`. Vitest reads `vite.config.js`, so the define applies in tests too.
- [ ] **Step 4: Add the deploy guard.** `scripts/requireCleanTree.mjs` exits 1 with "Commit first: a deployed build ID must name a real commit." when `git status --porcelain` lists anything except untracked files under `.claude/` and `review-out/`. `package.json`: `"deploy": "node scripts/requireCleanTree.mjs && npm run build && wrangler deploy"`. (`deploy:dry` is unchanged.)
- [ ] **Step 5: Run.** The test passes; `node scripts/requireCleanTree.mjs` with a modified tracked file exits 1, and after `git stash` it exits 0.
- [ ] **Step 6: Commit.** `feat(share): build ID baked into the bundle; deploy refuses a dirty tree`

### Task 2: Fragment parameters and the named MapLibre hash

**Files:**
- Create: `src/shareLink/hash.js`, `src/shareLink/hash.test.js`
- Modify: `src/main.js` (`init`: `hash: 'map'`, legacy rewrite, `saved` test, `linkPitch`)

**Interfaces:**
- Produces (all pure, string in → value out):
  - `normalizeLegacyHash(hash: string) → string`: `'#12/40.33/-7.6/0/45'` → `'#map=12/40.33/-7.6/0/45'`; anything already using `key=value` pairs, or empty, is returned unchanged.
  - `readHash(hash: string) → { map: string|null, v: number|null, b: string|null, s: string|null, t: boolean }`
  - `writeHash({ map, v, b, s, t }) → string`: `'#map=…&v=…&b=…&s=…'`, with `t=1` only when true and null fields left out.
  - `withoutLinkParams(hash: string) → string`: keeps `map=` only.
  - `pitchFromHash(hash: string) → number`: the 5th field of `map=`, or 0.

- [ ] **Step 1: Write failing tests** covering: legacy rewrite (5-part and 3-part `#10/40/-7`); idempotent on `#map=…`; `readHash('#map=12/40/-7/0/45&v=1&b=abc1234&s=xyz&t=1')` returns each field; `writeHash` ∘ `readHash` is the identity; `withoutLinkParams` keeps only `map=`; `pitchFromHash('#map=12/40/-7/10/45') === 45`; `pitchFromHash('#12/40/-7/10/45') === 0` (the caller normalises first). Base64url's `-` and `_` survive `readHash` (no `URLSearchParams` `+`→space trap: assert `s` = `'a-b_c'` round trips).
- [ ] **Step 2: Run.** Expected: FAIL, module not found.
- [ ] **Step 3: Implement `hash.js`.** Split on `&` and the first `=` by hand rather than `URLSearchParams`, which turns `+` into space.
- [ ] **Step 4: Wire into `main.js` `init`.** Before creating the map: `const fixed = normalizeLegacyHash(location.hash); if (fixed !== location.hash) history.replaceState(null, '', fixed);`. Then `hash: 'map'`. `saved` uses `readHash(location.hash).map ? null : loadView()`, and `linkPitch = pitchFromHash(location.hash)` replaces the regex. Update the comment above `linkPitch`.
- [ ] **Step 5: Verify in the browser** (`npm run dev`): opening `/#12/40.33/-7.6/0/45` lands on that view tilted, the address becomes `#map=…`, and panning keeps an added `&v=1` in the hash. Check the hash with `location.hash` in the console; the tab is hidden under automation, so don't judge by eye (memory: hidden-tab throttling).
- [ ] **Step 6: Run** `./node_modules/.bin/vitest run src/shareLink`. Expected: PASS.
- [ ] **Step 7: Commit.** `feat(share): named map hash, old bare links rewritten`

### Task 3: Frozen schema v1

**Files:**
- Create: `src/shareLink/linkKeys.js`, `scripts/freezeLinkSchema.mjs`, `src/shareLink/schema/v1.json` (generated, then committed), `src/shareLink/schema.test.js`

**Interfaces:**
- Produces:
  - `LINK_EXCLUDED: string[]` from `linkKeys.js`: `['trackFiles', 'settingsOpen', 'panelStage', 'showLess', 'showThemeDetails', 'nextLayerId', 'presetId', 'selectedBoundShortName']`. `presetId` names where the person started, not the picture. `selectedBoundShortName` comes back with the boundary lookup.
  - `linkKeysOf(savedKeys: string[]) → string[]`: `SAVED_KEYS` minus `LINK_EXCLUDED` minus `'layers'`.
  - `schema/v1.json` shape:
    ```json
    { "version": 1,
      "keys": ["<setting>", "..."],
      "defaults": { "<setting>": "<default value>" },
      "techniques": [{ "name": "contours", "layerName": "Contours", "pens": ["contours"],
                       "optionKeys": ["..."], "optionDefaults": { "...": "..." } }],
      "pen": { "color": "#161616", "width": 0.25 } }
    ```
    Array order is the positional index; order is fixed once released.
  - `scripts/freezeLinkSchema.mjs [--append]`: without a flag, writes the current schema file only if it doesn't exist. `--append` adds keys, techniques and option keys that are missing **to the end** of the current file, with their current defaults, and never reorders or removes anything. Run with `./node_modules/.bin/vite-node`.

- [ ] **Step 1: Write failing tests** in `schema.test.js`:
  - `every link key is in the current schema`: `linkKeysOf(SAVED_KEYS)` ⊆ `v1.keys`. Message on failure: "Run `vite-node scripts/freezeLinkSchema.mjs --append`".
  - `every technique and option is in the current schema`: for each `ALGORITHMS` id, a `techniques` entry exists, and `Object.keys(defaultLayerOptions(id))` ⊆ its `optionKeys`, its `pens` equals `ALGORITHMS[id].pens.map(p => p.slot)`.
  - `no index is reused`: `keys` and each `optionKeys` have no duplicates.
- [ ] **Step 2: Run.** Expected: FAIL (no schema file).
- [ ] **Step 3: Implement `linkKeys.js` and the script; run the script** to generate `v1.json` from `appState` defaults (`bounds` default `null`).
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Commit.** `feat(share): frozen link schema v1 and its generator`

### Task 4: The codec

**Files:**
- Create: `src/shareLink/codec.js`, `src/shareLink/codec.test.js`
- Modify: `package.json` (add `fflate`)

**Interfaces:**
- Consumes: `schema/v1.json` (Task 3), `LINK_EXCLUDED` / `linkKeysOf` (Task 3).
- Produces:
  - `encodeSettings(settings: object, schema) → string` (payload `s`). `settings` is `snapshotSettings(state).settings`.
  - `decodeSettings(s: string, schema) → object`: the **full** settings of that schema version (frozen defaults plus the decoded differences), layers rebuilt with ids `L1…Ln` and `nextLayerId: n + 1`. Throws `LinkError` on any malformed input.
  - `class LinkError extends Error`.
  - `boundsRef(bounds) → string|null`: `'R60199'` from `{osm_type: 'relation', osm_id: 60199}` (N/W/R), or null.

The payload JSON, before deflate:
- Top level: `{ <base36 index of key>: value }`, only for keys whose value differs from `schema.defaults` (deep equality; objects diffed per key, arrays whole), plus `L` for layers.
- `bounds` is written as `{ "osm": "R60199" }`. A bounds without `osm_type`/`osm_id` is left out.
- Layer: `[techniqueIndex, options, pens, flags, name, mask]` with trailing default entries dropped. `options` = `{ <base36 option index>: value }` for options ≠ `optionDefaults`. `pens` = an array in the technique's `pens` order of `[colorHexWithoutHash or 0, width or 0]`, where `0` means "the schema's pen value". `flags` = `1` when disabled. `name` only when ≠ `layerName`. `mask` as is.
- A layer whose technique isn't in the schema can't be encoded: throw `LinkError` (Task 3's test makes that unreachable for current techniques).

- [ ] **Step 1: `npm install fflate`**, then write failing tests:
  - `round trip: every golden request` — for each case from `src/__fixtures__/goldenRequests.js` (default + every preset): `restoreSettings(fresh, { version: 1, settings: decodeSettings(encodeSettings(snapshot), v1) })`; `buildRenderRequest(fresh, viewFor(fresh))` deep-equals the original's. (Export a `goldenStates()` helper from `goldenRequests.js` if it only exposes requests today.)
  - `fits the size target` — for each preset, plus "busy" (engraving-3d + `contours`, `hachures`, `streamlines` layers, `heightScale: 31`, `sunAzimuth: 290`, `mapName: 'Serra da Estrela'`): `('https://maps.ai-forged.uk/#map=12.34/40.3312/-7.6021/123.4/45&v=1&b=2e5a99c8&s=' + s).length <= 251` for the presets and `<= 412` for busy.
  - `non-ASCII lettering survives` — `mapName: 'Serra da Estrêla'`, a `textItems` entry with text `'Cântaros ⛰'`.
  - `bounds go by reference` — a Nominatim-shaped bounds (from `src/lib/fakeResponse.json[0]`) encodes to under 40 characters and decodes to `{ osm: 'R60199' }`.
  - `a disabled, renamed, masked layer round trips`.
  - `malformed payloads throw LinkError`: `''`, `'!!!'`, valid base64 of non-deflate bytes, a deflated non-JSON, a truncated valid payload (drop its last 10 chars), a technique index past the table.
  - `an unknown paper is skipped, the rest applies` — decode a payload carrying `paper: 'B0-nonexistent'` and `heightScale: 31`, and `restoreSettings` leaves `paper` at its default with `heightScale === 31`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement `codec.js`.** UTF-8 via `TextEncoder`/`TextDecoder` (`strToU8` from fflate is also fine), `deflateSync(bytes, { level: 9 })`, base64url without padding.
- [ ] **Step 4: Run.** Expected: PASS. Print the measured URL lengths per preset in the size test's failure message, so a regression shows the numbers.
- [ ] **Step 5: Commit.** `feat(share): settings codec against the frozen schema`

### Task 5: Migrations, shared with local storage

**Files:**
- Create: `src/shareLink/migrations.js`, `src/shareLink/migrations.test.js`
- Modify: `src/persist.js` (`restoreSettings`), `src/persist.test.js`

**Interfaces:**
- Produces:
  - `CURRENT_SCHEMA = 1`
  - `MIGRATIONS: Array<(settings) => settings>`: `MIGRATIONS[i]` upgrades version `i + 1` to `i + 2`. Empty at v1.
  - `migrate(settings, from: number, steps = MIGRATIONS) → settings`: applies `steps[from - 1 …]` in order. Throws `LinkError` when `from > steps.length + 1` (newer than the app) or `from < 1`.
- Changes: `restoreSettings(state, saved)` accepts `saved.version` from 1 to `CURRENT_SCHEMA`, migrating older ones first. It still returns false for a newer or missing version. `persist.js` `VERSION` becomes `CURRENT_SCHEMA` (re-exported, so `persist.test.js` imports keep working).

- [ ] **Step 1: Write failing tests:** `migrate` with injected steps `[s => ({ ...s, b: s.a }), s => ({ ...s, c: 1 })]` from 1 gives both changes in order and from 2 only the second; `from` past the end throws `LinkError`; `restoreSettings` with `{ version: 2 }` (newer) returns false and leaves the state untouched.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `./node_modules/.bin/vitest run src/shareLink src/persist.test.js`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(share): one migration chain for links and saved settings`

### Task 6: Open a link; copy a link

**Files:**
- Create: `src/shareLink/index.js`, `src/shareLink/index.test.js`, `src/shareLink/__fixtures__/v1-*.txt`
- Modify: `src/main.js` (startup restore; bounds lookup after load), `src/appState.js` (`linkNotices: []`, `copyLink` hook), `src/App.vue` (notice bar), `src/components/stages/OutputStage.vue` ("Copy link" row)

**Interfaces:**
- Consumes: Tasks 1–5.
- Produces:
  - `schemaFor(version: number) → schema` (a map `{ 1: v1 }`; throws `LinkError` for unknown).
  - `linkFor({ origin, mapParam, settings, buildId }) → string`: the full URL. `t=1` when `settings.trackFiles.length > 0`.
  - `openLink(hash: string) → null | { settings, notices: string[], boundsRef: string|null }`. Returns `null` when the hash has no `s`. When decoding fails it returns `{ settings: null, notices: ["This link couldn't be read; showing your last map instead."] }`. For a newer `v`: `["This link was made by a newer version of peak-map. Reload the page to get it."]`. For `b !== BUILD_ID`: `["Made with an older version of peak-map; it may draw slightly differently."]`. For `t`: `["This map had GPX tracks; they're not in the link."]`. `settings` is migrated to `CURRENT_SCHEMA`, with `bounds` set to `null` (the reference is in `boundsRef`).
  - `appState.linkNotices: string[]` (not saved: add to `persist.test.js`'s "never saves" list).

- [ ] **Step 1: Generate frozen fixtures.** For each preset, write `src/shareLink/__fixtures__/v1-<preset>.txt` holding one line, the link from `linkFor`, plus a `.json` alongside with `{ layers: [techniques in order], heightScale, paper }` from that state. Header comment in a `README.md` in that folder: these are never edited; a new schema version adds files.
- [ ] **Step 2: Write failing tests** in `index.test.js`:
  - every `v1-*.txt` opens: `openLink` gives settings whose layer techniques, `heightScale` and `paper` equal the `.json`, and `restoreSettings` into a fresh state returns true;
  - `linkFor` then `openLink` with the same build gives no notices, with another build gives the older-version notice, and with tracks gives the GPX notice;
  - a truncated link gives `settings: null` and the "couldn't be read" notice;
  - `v=99` gives the newer-version notice and `settings: null`.
- [ ] **Step 3: Run.** Expected: FAIL.
- [ ] **Step 4: Implement `index.js`.**
- [ ] **Step 5: Wire up the startup** (`main.js` near line 36): run `normalizeLegacyHash` first (move it from `init` to here). Then `const link = openLink(location.hash)`. When `link?.settings`, run `restoreSettings(appState, { version: CURRENT_SCHEMA, settings: link.settings })` **instead of** `loadSaved()`; otherwise the saved ones as now. Set `appState.linkNotices = link ? link.notices : []`. After the map's `load`, `history.replaceState(null, '', withoutLinkParams(location.hash))`.
- [ ] **Step 6: Look up the boundary.** When `link.boundsRef`, after load, fetch `https://nominatim.openstreetmap.org/lookup?osm_ids=<ref>&format=json&polygon_geojson=1` with the existing `src/lib/request.js`. Then set `appState.bounds` and `selectedBoundShortName` **without** `setBounds`'s `fitBounds`, so the link's view stands; `mapName` stays the link's. Then `updateMap()`. On failure, push "The map's area outline couldn't be loaded." to `linkNotices`.
- [ ] **Step 7: UI.**
  - `App.vue`: a bar at the top of the settings panel listing `linkNotices`, each with a dismiss ×.
  - `OutputStage.vue` Export section, after "Copy debug info": a row `<a>Copy link</a>` (`'Copied!'` for 2 s, the same clipboard fallback as `copyDebugInfo`), with the description "Opens this map: place, view, layers and settings. Holds the map's name and lettering; not your GPX tracks." The link is `linkFor({ origin: location.origin, mapParam: readHash(location.hash).map, settings: snapshotSettings(appState).settings, buildId: BUILD_ID })`.
- [ ] **Step 8: Verify in the browser.** Apply the Swiss preset, change one option, Copy link. Read the clipboard via the console. Open it in a new tab with local storage cleared (`localStorage.clear()` first): the same layers, options and view load; the address is reduced to `#map=…`; and `JSON.stringify(buildRenderRequest(...))` equals the original tab's (compare via `window.appState` in both; dev only). Try a truncated link: the notice shows and the last map loads.
- [ ] **Step 9: Run the full suite** `npm test`. Expected: all pass.
- [ ] **Step 10: Commit.** `feat(share): open a map from a link; Copy link in Export`

### Task 7: Record the rules

**Files:**
- Modify: `AGENTS.md` (new section), `docs/superpowers/specs/2026-12-20-share-link-qr-design.md`

- [ ] **Step 1: Add an `AGENTS.md` section, "Share links are a format".** Cover:
  - links store only differences from **that schema version's frozen defaults** (`schema/v<n>.json`), so changing an app default never changes an old link;
  - a new setting or option means `freezeLinkSchema.mjs --append` (the schema test tells you);
  - renaming or removing a key, changing a value's meaning or units, or renaming or merging a technique means a new schema version (copy the file to `v<n+1>.json`, add the migration, bump `CURRENT_SCHEMA`, add fixtures);
  - released schema files, fixtures and migrations are never edited;
  - the size test is a budget, and a failure is discussed, never fixed by dropping settings.
- [ ] **Step 2: Update the spec to what was built.** The size target becomes v11 (61×61) with the 2026-12-20 measurements. Compression becomes `fflate` (synchronous restore). The default drift guard is replaced by per-version frozen defaults. `presetId` is added to the left-out list.
- [ ] **Step 3: Commit.** `docs(share): link format rules in AGENTS.md; spec matches the build`
