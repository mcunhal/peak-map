# Portugal LiDAR (removed 2026-12-13, kept for revival)

The Portugal LiDAR feature was removed after
[the 2026-12-13 review](../review/2026-12-13-portugal-lidar-review.md). From the
page it could not be used at all. The render path behind it worked, and drew
detail the global tiles cannot, but only on sheets under about 3 km across. The
user wants it back at some point. This file is everything needed to do that
without paying for the research twice.

## Getting the code back

All of it is in the tag **`lidar-last`** (commit `8fdfe3d`), the last commit
that had it. The tag is local until pushed (`git push origin lidar-last`).

```bash
git checkout lidar-last -- \
  src/dem/ptLidarGrid.js src/dem/ptLidarGrid.test.js \
  src/dem/ptLidarCatalog.js src/dem/ptLidarCatalog.test.js \
  src/dem/ptLidarRaster.js src/dem/ptLidarRaster.test.js \
  src/dem/rasterMosaic.js src/dem/rasterMosaic.test.js \
  src/dem/lidarCache.js src/dem/lidarCache.test.js \
  src/dem/resolution.js \
  src/components/LidarPanel.vue \
  scripts/fetchLidar.mjs scripts/dgtAuth.mjs scripts/dgtAuth.test.js \
  scripts/lidarRegions.mjs scripts/emitLidar.test.js
npm install geotiff@^3.0.5
```

These modules are self-contained and worth restoring as they are: the grid and
projection, the catalogue client, the GeoTIFF reader, the gap-tolerant mosaic,
and the fetch script with its Keycloak login. Together they come to about 85
tests.

The wiring was removed and must be re-done by hand against whatever the code
looks like by then. To see what it was, run
`git show lidar-last:<file>` on each of these:

- `src/worker/render.worker.js`: a `lidarTiles` request field. When it is
  non-empty, LiDAR replaces the tiled source instead of mixing with it, because
  mixing would seam. The worker decodes with a dynamic `import('geotiff')`,
  builds the field with `buildHeightFieldFromRasters`, and returns
  `lidarCoverage`. `attributionFor` adds `ATTRIBUTION.text` to the export,
  which CC-BY requires. This was done in both the map and the horizon branches.
- `vite.config.js`: `worker.format = 'es'`, so the worker can code-split and
  the 221 KB decoder loads only when LiDAR is used. The setting stayed after
  removal, since ES workers cost nothing.
- `src/main.js`: `buildRequest` sends `lidarTiles`, the debug dump reduces the
  bytes to a count, and `renderInfo` carries `lidarCoverage`.
- `src/appState.js`: the `lidar*` keys, plus `loadCacheUrl`/`rememberCacheUrl`
  storing the cache URL in `localStorage` under `peak-map.lidarCacheUrl` and
  deliberately keeping it out of the URL hash.
- `src/App.vue`: `<lidar-panel>`. `lidarEnabled`/`lidarLoaded` were in the list
  of render inputs. That list has since moved to `GEOMETRY_INPUTS` in
  `src/renderInputs.js`, so put them back there.
- Draft renders (phase 1 engine work, added while LiDAR was still in the tree):
  `buildRequest` skipped `draftDetail` whenever LiDAR tiles were loaded, because
  those tiles are the ground at full resolution. To restore that, recover it
  from master's history at the remove-lidar merge.
- `.env.example`: `VITE_LIDAR_CACHE_URL`, `DGT_USERNAME`, `DGT_PASSWORD`.
- `package.json`: the `lidar:list` and `lidar:fetch` scripts.
- `README.md`: the "High-resolution elevation (Portugal)" section and the
  licence note.

## Fix these first: why nobody could use it

The review found these, and reviving the old panel as it was brings them back:

1. **The panel read the wrong bounds.** It took `appState.bounds.west/...`,
   but `appState.bounds` is the Nominatim place-search result
   (`boundingbox: [s, n, w, e]`, as strings), and it is `null` when the sheet
   is framed by panning. Take the tiles from the sheet's own corners, the
   same `sheet.corners` the render uses, including the over-plot band.
2. **The page cannot call the DGT catalogue search.** CORS blocks it: the
   preflight sends no `Access-Control-Allow-Origin`. Name the tiles offline
   with `tilesForSheet` (pure formula). Have `fetchLidar.mjs` write an
   `index.json` into the cache that maps grid name to full item id, since the
   id carries a campaign date the page cannot guess. Cache keys must stay the
   full id (see below).
3. **It decoded every tile on every render.** The LiDAR branch skipped
   `memoField`, and the bytes were structured-cloned to the worker on each
   request. Keep decoded rasters in the worker, keyed by `cacheKey`, send the
   bytes once as a transfer, and memoise the field the way the tiled path
   does. Measured on 20 2m tiles: 0.5 s per render, against 0.12 s for
   Terrarium. A 50cm tile is 16 times the bytes.
4. **Nothing served the tiles.** See hosting below.

## Is it worth bringing back?

- **Scale.** Terrarium over Portugal is about 30 m data. It stair-steps below
  about 3 km across on A3, and LiDAR is invisible on paper above about 4 km.
  So this pays only for Portuguese close-ups (about 1:10,000 and larger). On
  a 2.1 km sheet of Torre it visibly drew the summit buildings, the road cut
  and Cântaro Magro, where Terrarium was smooth.
- **What would make it clearly worth it:** drawing buildings and canopy from
  `nDSM = MDS - MDT` (see "Next" below). Terrarium cannot do that at any
  scale.

## The data and where it lives

- Local mirror: `E:\Dev\lidar`, about 61 GB, 11,531 files (mostly
  `MDT-2m`, some `MDS-50cm`). It was filled by `fetchLidar.mjs` with the
  regions in `lidarRegions.mjs`.
- Repo-local subset: `.cache/lidar`, 1.2 GB and gitignored. It includes the
  full 2m coverage of Torre.

---

The rest of this file is the AGENTS.md text as it stood at `lidar-last`, moved
here intact.

## Why national LiDAR, and why not other DEMs

- **OpenTopography and Copernicus GLO-30. Measured, and not worth building.**
  COP30 is more accurate than SRTM, by roughly one to five metres. On an A3 sheet
  of Serra da Estrela the relief maps 1742m of elevation onto 26mm of paper, which
  is 15 microns per metre of height, so that whole accuracy gain is 0.015 to
  0.075mm: under a third of a 0.25mm pen. Measured high-frequency detail in the
  current data averages 2.1m, which is 0.031mm on paper. None of it is drawable.

  It would not help where data *is* the limit either. Below about 3km across, a
  30m sample covers more than a third of a millimetre of paper and stair-steps,
  but COP30 is also 30m.

  Terrarium is not plain SRTM, and is already better than COP30 in places: 3DEP at
  10m over the United States, ArcticDEM at 5m above 60 degrees north, EUDEM plus
  national data across Europe, UK at 2m.

  What would actually improve close-up maps is national LiDAR: Spain publishes
  MDT02 at 2m (PNOA, free for non-commercial use via CNIG) and Portugal publishes
  0.5m and 2m DTM under CC BY 4.0 via DGT. That is 15 to 60 times finer, and it is
  the only thing that changes what a pen can draw at small scales.

## The DGT route, and the dead ends

- **Portuguese LiDAR** was built, but never usable from the page (see the top of
  this file). It is the one thing that changes what a pen can draw at small
  scales, and it took a while to find the right route, so the dead ends are
  recorded below to stop anyone walking back down them.

  **The route that works.** DGT publishes rasters through a STAC catalogue at
  `https://cdd.dgterritorio.gov.pt/dgt-be/v1`, which is public and needs no
  account to read:

      MDT-50cm, MDT-2m    terrain, bare earth
      MDS-50cm, MDS-2m    surface, including trees and buildings
      LAZ                 the point cloud
      ORTOS-1995..2025    orthophotos
      ACORES-*            the Azores

  `POST /search` with a bbox and a collection returns STAC items whose ids embed
  the tile name (`MDT-50cm-197501-07-2025`). Each carries one asset: a Float32
  GeoTIFF in EPSG:3763, one square kilometre, nodata -999. 50cm tiles are
  2000x2000 and 21.35MB; 2m tiles are 500x500 and about 1.33MB.

  **The tile index is a formula**, in `ptLidarGrid.js`. Tile names look opaque and
  are not: they encode the tile's position on a one-kilometre grid in EPSG:3763.

      col = floor(x / 1000)
      row = floor(y / 1000)
      name = (col + 200) * 1000 + (row + 301)

  Checked against all 91196 tiles in DGT's published index
  (`LiDAR2024_2025_Secciona.gpkg`, plain SQLite) with no mismatches, every tile
  exactly 1000m square. That module also carries the ETRS89 / Portugal TM06
  projection both ways with no dependency: Torre at 40.3217N 7.6136W projects to
  (44154, 72684), naming tile LO-244373, which the service confirms belongs to
  Covilha, Manteigas and Seia — the three municipalities meeting at the summit.
  A real file closed the loop: `MDT-50cm-238372-04-2024_v01.tif` is 2000x2000 at
  exactly 0.500m, extent x 38000..39000 y 71000..72000, precisely what
  `tileBounds` predicts from the name.

  **The minting endpoint is `/dgt-be/v1/download/<sha256>`, and the public search
  hands it to you.** Each asset `href` is that URL, not a bucket path, and no
  account is needed to read it — which is why adding to the cart works logged
  out. Logged out, a GET answers `302 -> /auth/login`; logged in, the same GET
  answers `302 -> <presigned URL>`. *The redirect is the mint.* A HAR of a real
  download appears to contain no minting call because DevTools does not log the
  `<a download>` navigation, only the presigned request it redirects to. That
  absence is misleading and cost an afternoon.

  Presigned URLs last an hour (`X-Amz-Expires: 3600`), sign only `host`, and
  carry no `X-Amz-Security-Token` — so a static MinIO key signs them
  server-side, not temporary credentials held by the browser. Nothing signs
  anything client-side: all nine scripts in that HAR were checked and none
  contains `aws4_request`, `hmac`, or a key.

  **Why a page cannot do this, and a script can.** CORS is a rule browsers impose
  on themselves; the server blocks nothing. `/dgt-be/v1` sends no
  `Access-Control-Allow-Origin` for any origin, so a page cannot call it — its
  preflight answers 204 with allow-credentials and allow-methods but no
  allow-origin, which a browser rejects. `curl`, the QGIS plugin and
  `scripts/fetchLidar.mjs` send no `Origin` and never ask. The object store
  itself does reflect any origin, so a presigned URL *is* fetchable from a page;
  only obtaining one is closed.

  **Per-visitor login does not work, and it was worth checking.** Each person
  using their own account would leak nothing and is how any OAuth app behaves.
  Keycloak refuses it: the client is `aai-oidc-dgt` and its only registered
  redirect is `https://cdd.dgterritorio.gov.pt/auth/callback`. An authorization
  request naming any other origin answers 400. A direct grant answers
  `unauthorized_client`, which is about the client rather than the credentials.
  Only DGT can change this. The QGIS plugin sidesteps it by using DGT's own
  callback and following the redirect itself — legal for a script, impossible for
  a page, which would need to land somewhere it controls.

  **Licence trap: STAC says `proprietary`, and it is wrong.** All five LiDAR
  collections report `license: "proprietary"` and `summaries.access: ["private"]`.
  That is STAC 1.0's placeholder for "not an SPDX id", left unfilled, and
  `access` describes the download gate rather than the terms. Every collection's
  `metadataLink` points at one INSPIRE record
  (`077a8c94-8b46-4a8a-8796-0d7fc4662f0c`), which states *Acesso publico sem
  restricoes* and CC-BY-4.0. **The INSPIRE record governs.** Redistribution is
  permitted with attribution, which is what makes mirroring tiles legal at all.
  Keep `ATTRIBUTION` from `ptLidarCatalog.js` with anything served from a cache.
  Do not trust the STAC field; this repo talked itself out of the correct licence
  once already on the strength of it.

  **The point cloud is the wrong route**, though it works. `portugal3d.dgterritorio.gov.pt`
  is CORS-open, accepts `Range`, and exposes `/info/{id}`, `/laz/meta/{file}`,
  `/laz/{file}`, `/search/position/{lat},{lon}` and `/search/place/{name}`.
  `/continente/LO-235379` gives `LO-235379-04-2024_v01.laz`, 323MB for one tile.
  Against that, the raster for the same ground is twenty times smaller and
  already gridded, so laz-perf, octree traversal and ground classification all
  fall away. The other DGT channels are dead ends outright: WCS is switched off,
  the WMS serves a coloured picture, and the INSPIRE ATOM download is 50m
  hypsometry, coarser than Terrarium.


## What was built

- `ptLidarCatalog.js` names the tiles a sheet needs from the public search and
  chooses the collection: 50cm only below about 600m across, 2m up to 2.3km,
  nothing finer above that, because past three samples per millimetre the pen is
  the limit. A 2m tile is sixteen times smaller, so this choice is most of the
  storage budget.
- `rasterMosaic.js` samples a set of projected rasters as one surface, tolerating
  gaps, since a sheet routinely spans tiles that were never flown.
  `ptLidarRaster.js` reads a GeoTIFF and samples it onto a sheet through the same
  region the tiled path uses, so rotation and tilt carry over untouched, and
  reports what fraction of the sheet the tiles actually cover.
- `lidarCache.js` fetches tiles from a configured base URL and matches dropped
  files to the sheet, tolerating the `_v01` suffix filenames carry and ids do
  not. **Cache keys are the full item id, never the grid number**: tiles get
  reflown, and `236380` alone would silently serve superseded data.
- **The cache needs no S3 API.** The client does `GET <base>/<item-id>.tif`,
  anonymous, with CORS. No listing, no auth, no signing, no multipart. MinIO,
  Garage and SeaweedFS are all machinery for an interface this never calls; a
  static file server is the whole requirement. The base is a runtime setting
  (`appState.lidarCacheUrl`, remembered in `localStorage`), with
  `VITE_LIDAR_CACHE_URL` only supplying its default, so one deployed page can be
  pointed at a bucket or at a machine on the LAN without a rebuild.
- `LidarPanel.vue` lists the tiles a sheet needs, links each to DGT for the user
  to fetch signed in, and takes dropped files.
- `scripts/fetchLidar.mjs` fills a local cache, with `scripts/dgtAuth.mjs` doing
  the Keycloak flow. `npm run lidar:list` prints the budget. Credentials come
  from `.env`, gitignored, and never from anything bundled.
- The worker takes `lidarTiles` and decodes with a dynamic `import('geotiff')`.
  That is why `vite.config.js` sets `worker.format = 'es'`: the default IIFE
  cannot code-split, and the 221KB of decoder should not load for everyone.

  Politeness, measured from the QGIS plugin rather than guessed: 0.2s between
  downloads, session revalidation every 10 files, 5s between *retries*. An
  earlier note in this file said 5s between downloads; that was wrong.

## Next (when revived)

- **Draw trees and buildings alongside the terrain.** `nDSM = MDS - MDT` gives
  height above ground; the two products share a grid, a tiling and a projection,
  so it is a per-pixel subtraction with no resampling. Threshold around 2m, run
  the existing marching squares on the mask, and emit building footprints and
  canopy outlines into their own SVG layer with their own pen, exactly as the GPX
  layer works. Buildings and vegetation separate on local planarity: roofs are
  flat, canopy is rough. Costs double the tiles for that ground.
- **Mirroring to R2 is designed but deliberately not switched on.** Egress is
  free and storage is $0.015/GB-month past 10GB (10GB-month free), so all 61GB
  of the local mirror would be $0.77 a month. Reads are Class B with 10 million
  free per month, and a sheet pulls tens of tiles, so they never bill. Fill it
  lazily from real use rather than bulk-scraping the country: the licence permits
  the latter, courtesy does not.

- **Serving the tiles from home through a Cloudflare Tunnel is against the CDN
  terms.** The content restriction moved out of the Self-Serve Subscription
  Agreement into the Application Services service-specific terms, and it lets
  Cloudflare limit the CDN where it is used "to serve video or a disproportionate
  percentage of pictures, audio files, or other large files" — on Free, Pro and
  Business alike. The stated exception is content served through the Developer
  Platform, Images or Stream, which is what makes **R2 the sanctioned route** for
  exactly this. There is no way around it with a tunnel: `cloudflared` always
  egresses through Cloudflare's edge, so a tunnelled hostname is proxied by
  definition — there is no grey-cloud tunnel. Serving from a LAN-only hostname
  that Cloudflare never fronts is fine, because the CDN is not in the path.

## Fetching tiles (from AGENTS.md "Running things")

Portugal LiDAR, which needs a free DGT account in `.env` (see `.env.example`):

```bash
npm run lidar:list                                   # tile counts and storage budget
node scripts/fetchLidar.mjs --region "Sintra" --dry-run
node scripts/fetchLidar.mjs --region "Sintra" --out /path/to/cache
node scripts/fetchLidar.mjs --bbox -9.5,38.75,-9.32,38.85 --resolution 2m
```

Nothing in `src/` ever reads those credentials, and nothing may: the site is
public, so a credential in the bundle is a credential given to every visitor.

## The over-plot gap

From the over-plot notes: the over-plot band may fall outside the fetched
tiles, because `LidarPanel` picked them from `appState.bounds` rather than the
sheet. `rasterMosaic` tolerates the gap, so the bottom band simply does not
fill. Fix 1 above also fixes this.
