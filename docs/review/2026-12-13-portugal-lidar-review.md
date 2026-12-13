# Portugal LiDAR: review

2026-12-13. Branch `plot-quality-and-horizon`. Asked: keep it, fix it, or take
it out. The user reports that it "isn't really being used".

## Short answer

**Nobody can use it from the page, and nobody ever could.** The panel has two
independent breaks, and each one alone stops the feature before a single tile
loads. The render path behind the panel works, and at close range it does draw
detail the standard tiles cannot. But that range is narrow: sheets under about
3 km across, in Portugal only.

**Recommendation: take it out (option A),** and keep the research as a short
note so it can be rebuilt if a real need turns up. If the user does plot
Portuguese close-ups, the cheapest useful alternative is option B (local-only
fix, about a day). Option C (B plus R2 hosting) is the only way the public site
ever gets LiDAR. It is cheap in money and expensive in upkeep.

## What I did

- Read AGENTS.md ("what is built", "next", the DGT notes) and the code in
  `src/dem/`, `LidarPanel.vue`, the worker branch and `main.js`.
- Ran the dev server, framed a ~2.1 km A3-landscape sheet on Torre, and tried
  the panel as a user would. The local subset in `.cache/lidar` (1,157 files,
  1.2 GB, 1,154 of them `MDT-2m`) was served through a throwaway CORS static
  server on `127.0.0.1:8765`.
- When the panel failed, I injected the 20 tiles that sheet needs straight into
  `appState.lidarLoaded`, using `loadFromCache` against that server, and timed
  the renders.
- The five LiDAR unit test files pass: 85 tests. None of them covers the panel
  or how it connects to `appState`, which is where both breaks are.

## What works

- **The render.** With 20 `MDT-2m` tiles (20 MB) in hand, the worker decodes
  them, mosaics them onto the rotated sheet region and reports coverage 1.0.
  Elevation range 1597–1993 m, which matches Terrarium's 1602–1991 m.
- **It draws more.** At 2.1 km across (5.4 m per mm on 390 mm of paper), the
  LiDAR sheet shows the summit buildings, the road cut and the Cântaro Magro
  rock. The Terrarium sheet is smooth there. Screenshots are in the session
  notes folder, not in the repo: `lidar-review-torre-lidar-2m.jpg` and
  `lidar-review-torre-terrarium.jpg`.
- **The groundwork is sound.** The grid formula, the TM06 projection, the
  mosaic, the attribution in the export and `scripts/fetchLidar.mjs` all do
  what AGENTS.md says. The 61 GB mirror on `E:\Dev\lidar` (11,531 files) was
  filled by that script.

## What doesn't

1. **The Find button never gets a usable sheet.** `LidarPanel` reads
   `appState.bounds.west/south/east/north`. But `appState.bounds` is only set
   by `setBounds`, the Nominatim place search (`FindBounds.vue`), and it holds
   a Nominatim result: `boundingbox: [s, n, w, e]` as strings, with no `west`.
   It is not the sheet either way.
   - Framed by panning: `bounds` is `null`. The button is disabled and the hint
     says "Frame a sheet first." with a sheet on screen.
   - Framed by place search: the button enables, but the ground width is `NaN`,
     so the hint still says "Frame a sheet first." and the search bbox is
     `[undefined, …]`.

   This has been true since the panel landed in `fe6c13b` (2026-08-30). Even
   with the shape fixed, `bounds` is the named region and not the drawn sheet.
   AGENTS.md already flags that for the over-plot band.
2. **The catalogue search is blocked by CORS.** `searchTiles` POSTs to
   `cdd.dgterritorio.gov.pt/dgt-be/v1/search` from the page. The preflight
   answers 204 with no `Access-Control-Allow-Origin`, as AGENTS.md itself
   records for `/dgt-be/v1`. Confirmed in the browser: "Catalogue lookup
   failed: Failed to fetch", and the console shows the CORS rejection. Every
   later step depends on this list: the cache lookup, the "get from DGT" links,
   and dropping files ("Find the tiles for this sheet first…"). So with break 1
   fixed, the panel still stops here.
3. **No cache to point at.** `VITE_LIDAR_CACHE_URL` is empty in `.env`, and
   nothing serves `.cache/lidar` or `E:\Dev\lidar`. The production site is
   https, so a LAN cache needs https as well (the panel warns about this
   correctly). R2 was never switched on.
4. **It decodes every tile on every render.** The worker's LiDAR branch skips
   `memoField`, and `buildRequest` copies every tile's bytes to the worker each
   time. Nothing is transferred or kept between renders. Measured on 20 `2m`
   tiles: first render 1.1 s, then 0.50 s each, against 0.12 s for Terrarium.
   Every setting change pays it, and so does closing the settings panel. A
   `50cm` sheet is 16× the bytes per tile, so expect several seconds per slider
   nudge.
5. **The page never says LiDAR is in use.** The preview caption still reads
   "data © OpenStreetMap © Mapbox" while LiDAR is drawn. The exported SVG does
   carry the DGT CC-BY line, which is the part the licence requires.

AGENTS.md says "Portuguese LiDAR is built and in use". That is wrong, and it
should change whichever option is picked.

## Why it isn't used

- **Friction.** Breaks 1 and 2 stop it outright. Even working as designed, the
  route was: tick LiDAR, set a cache URL, find tiles, follow each DGT link,
  sign in, download, then drop the files on the panel, once per sheet. Tile
  lists run from 20 (2 km) to hundreds (the limit is 400).
- **Hosting.** The page cannot fetch from DGT: there is no CORS, and Keycloak
  only allows DGT's own redirect. So tiles must come from a mirror. The home
  tunnel is ruled out by the CDN terms, LAN-only means the public page cannot
  reach it, and R2 has not been switched on. As things stand, only someone with
  the repo and a terminal can feed it tiles.
- **Value at the scales people plot.** Terrarium over Portugal is about 30 m
  data. That stair-steps only below about 3 km across on A3 (AGENTS.md, "Below
  about 3km across…"). Above roughly 4 km, LiDAR is invisible on paper. The
  sheets this app is built around (ranges, the horizon view, the Erzberg
  roadmap) are 10–50 km across. LiDAR helps a small corner of use: Portuguese
  close-ups under about 1:10,000.

## Options and costs

**A. Take it out.** *Recommended.*
- Delete `ptLidarGrid`, `ptLidarCatalog`, `ptLidarRaster`, `rasterMosaic`,
  `lidarCache`, `resolution` and their tests (~755 + 765 lines), and
  `LidarPanel.vue` (327). Delete `scripts/fetchLidar.mjs`, `dgtAuth.mjs`,
  `lidarRegions.mjs` and `emitLidar.test.js`, plus the worker's two LiDAR
  branches and `attributionFor`'s LiDAR case, the `lidar*` state in `appState`
  and `App.vue`, the `geotiff` dependency, the `worker.format = 'es'`
  justification (check nothing else needs ES workers before dropping it), the
  `lidar:*` npm scripts and the `.env.example` entries.
- Move the AGENTS.md LiDAR sections into one `docs/` note: the DGT route, the
  grid formula, the licence trap, the CORS and Keycloak dead ends and the R2
  costing. That is what took the time, and it stays useful.
- Tag the last commit with LiDAR (for example `lidar-last`) so it can be
  restored in one step.
- Effort: about half a day. Money: none. Clears the "LiDAR is frozen" caveat
  from every phase of the Erzberg roadmap. `.cache/lidar` (1.2 GB) and
  `E:\Dev\lidar` (61 GB) can be kept or deleted; that is the user's call.

**B. Fix it for local use only.** About a day.
- Take tiles from the sheet's own corners, not `appState.bounds`.
- Name tiles offline with `tilesForSheet` (a formula, no CORS), and drop the
  catalogue call from the page. The cache needs a small `index.json` written
  by `fetchLidar.mjs` that maps grid name to the full item id, because the page
  cannot guess the campaign date in the id.
- Decode once: keep decoded rasters in the worker, keyed by `cacheKey`, send
  the bytes once with a transfer, and memoise the field like the tiled path.
- Add a dev-script serving `E:\Dev\lidar` on localhost with CORS.
- Result: works in `npm run dev` on this machine. The public site is
  unchanged.

**C. B plus R2.** One to two days, plus a running cost.
- Upload whatever coverage is wanted. AGENTS.md's costing: 61 GB is about
  $0.77 a month, and reads stay inside the free tier. A lazily filled subset
  would cost less, but lazy filling needs something server-side to do the
  filling, which is more work again.
- Needs the user's go-ahead to spend money and to upload. Neither was done
  here.
- This is the only option that makes the public site useful in Portugal, and
  only for close-ups.

**What would change the verdict:** the nDSM idea in "Portugal LiDAR: next",
outlining buildings and tree canopy from `MDS − MDT`. That is something
Terrarium cannot do at any scale. If the user wants that, choose B now and
build on it. Otherwise A.

## Outcome

The user chose option A on 2026-12-13. LiDAR is removed, the code is tagged
`lidar-last`, and everything learned is in
[docs/archive/portugal-lidar.md](../archive/portugal-lidar.md).
