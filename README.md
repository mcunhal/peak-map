# Peak Map — plotter edition

Turn any region of the world into topographic line art, sized for a sheet of
paper and ready for a pen plotter.

**Live: [maps.ai-forged.uk](https://maps.ai-forged.uk)**
· mirror: [peak-map.cunhalmiguel.workers.dev](https://peak-map.cunhalmiguel.workers.dev)

A fork of [anvaka/peak-map](https://github.com/anvaka/peak-map), whose hidden-line
ridgeline renderer is still at the heart of it. Everything else has been rebuilt
around plotting: real millimetres, fifteen algorithms, GPX routes on their own pens,
and a plot-path optimizer.

No API key is needed. Elevation comes from
[AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), which are open
data, and the whole pipeline runs in your browser.

---

## What it does

Frame a region on the map, choose an algorithm, pick a paper size, and export
**layered SVG in millimetres** — one layer per pen, ready for Inkscape, AxiDraw,
vpype, or anything else that reads SVG.

- **Fifteen ways to draw terrain**, from Joy Division ridge lines to contours,
  streamlines, engraved-map hachures, cross-hatched shadow, rock and scree,
  tone shading, and rivers and lakes found from the elevation itself.
- **Four ready-made looks** to start from: Engraving 3D, Topographic 3D, Swiss
  and Stipple accent.
- **Stack layers on one sheet**, each its own technique with its own settings,
  pen and SVG layer, and optionally draped over the relief with hidden-line
  removal. Limit any layer to an elevation band, a slope range or an area you
  draw.
- **GPX routes** as separate pen layers, riding the terrain surface and going
  dotted where they pass behind a ridge.
- **A plot-path optimizer** that typically cuts pen-up travel by over 90%, with
  before-and-after numbers and an estimated plot time.
- **One camera**, from straight down to low over the hills with the skyline on
  the sheet: the map's zoom frames the sheet, a normal lens is held for you (or
  set the camera altitude yourself), and the light follows the view.
- **Lettering plotted as strokes**, in single-line Hershey fonts, on paper
  cleared of terrain.
- **Plotted in pen order**, light pens first, with a pen-by-pen plan and time
  estimate in the file, and a printable A4 test sheet that calibrates the
  estimate to your own plotter.
- **A compass rose** drawn as strokes, in every view, on paper cleared of
  terrain so it stays readable.
- **Symbols at coordinates** — summit triangles, flags, pins and more — standing
  on the terrain, with labels.
- **Lettering that fills itself in** with the view's coordinates, heights,
  camera and scale.

---

## Using it

Open the site, pan and zoom to the region you want, and press **Draw this
region**. The pink outline on the map is your sheet: what it covers is what gets
drawn, and its heavy side is the bottom of the paper. Tilted, it is the ground
the camera puts on the sheet, taken as level at the centre point (hills reach a
little outside it); a dashed far side means the sheet reaches past the Max
distance. **Customize…** opens everything else.

### The panel

The panel is a row of six stages, down the left on a desktop and as tabs on a
phone, in the order you would work: **Area** (elevation data and detail),
**Terrain** (the camera, the light, how the relief is lifted), **Layers** (what
is drawn), **Overlays** (GPX routes, lettering, symbols, compass), **Sheet**
(paper, pen and plotter) and **Output** (optimization and export).

The **search box** at the top finds a setting by what it does: type "interval"
or "margin", pick a result with the arrow keys and Enter, and the panel opens
the right stage, scrolls to the setting and flashes it. It finds the options of
each layer too, and says which layer.

On a phone, two fingers turn the map and two fingers dragged up or down tilt it.

Every setting has an **(i)** beside it that explains what it does, in the
panel at the foot of the settings.

### Presets

**Start from** sets up a whole look in one step: which algorithms, a pen for
each, and the view. Change anything afterwards; the region, paper and text
are left as they are.

| Preset | Pens | View |
|---|---|---|
| **Engraving 3D** | 0.3 grey shading, 0.4 black ridge lines, 1.0 black skyline | 20° down, low enough for sky above the hills |
| **Topographic 3D** | 0.3 grey shading, 0.4 brown contours with heavier index contours | 50° down |
| **Swiss (flat)** | 0.3 grey shading with rock and scree, 0.4 blue rivers and lakes, 0.4 brown contours | straight down |
| **Stipple accent** | 0.4 grey dots, 0.4 blue rivers, 0.4 black contours | straight down; slow, every dot is a pen lift |

The tilted presets use the 45° lens of **Match the zoom**. Every preset joins or drops strokes shorter than 1 mm, which would
otherwise print as blots.

### The view

**Look down** is the angle below level, from 90 (straight down, a map) to 1
(level, the horizon across the sheet). The map tilts with it. Below 90 the
sheet is drawn through a real camera aimed at the map centre:

- the map's **zoom** sets the framing, how much ground the sheet spans at the
  map centre;
- **Camera altitude** sets only how strong the perspective is. **Match the
  zoom**, the default, keeps the camera where a 45° lens frames the sheet at any
  zoom. Untick it to choose: low and close through a wide lens, or high and far
  through a long one. The panel says when the lens hits its limits;
- **Exaggeration**, **Max distance**, **Distant detail**, **Depth bands** and
  **Skyline** shape what the camera sees.

The two halves meet without a seam: the relief lift of the flat map fades out
as the real perspective takes over, from full at 90° to none at 30°.

### Terrain

| | |
|---|---|
| **Algorithm** | How terrain becomes lines. See the table below. |
| **Elevation data** | AWS Terrarium by default. Mapbox Terrain-RGB if you supply a token. |
| **Detail** | How finely the terrain is sampled, 200–1600. Higher resolves finer ridges and costs more time. Every size below is in millimetres, so this changes how much resolves, not how the map looks. |

### The algorithms

| Algorithm | What it draws |
|---|---|
| [Ridge lines](docs/algorithms/ridgeline.md) | Horizontal scanlines lifted by elevation, with hidden-line removal. The Joy Division look. |
| [Contour lines](docs/algorithms/contours.md) | Isolines at fixed elevation intervals. The classic topographic map. |
| [Contours, one pen per level](docs/algorithms/contours-by-level.md) | The same, split by elevation, so index contours can be heavier. |
| [Illuminated contours (Tanaka)](docs/algorithms/tanaka.md) | Contours weighted by the light, so flat isolines read as relief. |
| [Streamlines](docs/algorithms/streamlines.md) | Evenly spaced strokes running downhill. Reads as drainage and spurs. |
| [Streamlines along the hillside](docs/algorithms/streamlines-contour.md) | The same spacing, following the contour direction instead. |
| [Curvature streamlines](docs/algorithms/curvature.md) | Evenly spaced strokes that follow how the ground bends: across the form they hoop round ridges, along it they comb down ridges and valleys. |
| [Ridge and valley lines](docs/algorithms/ridges-valleys.md) | The crests and valley floors, each traced as one line. Ridges and valleys each have a pen. |
| [Hachures](docs/algorithms/hachures.md) | Short downslope strokes, longer and denser where steeper, blank where level. |
| [Hachures, banded (Lehmann)](docs/algorithms/hachures-lehmann.md) | Engraved-map hachures: rows of strokes between auxiliary contours, short on steep ground, long on gentle. |
| [Rock and scree](docs/algorithms/rock-scree.md) | Swiss-survey rock: short strokes down the cliffs, longer on steeper rock, and scree dots below. Rock and scree each have a pen. |
| [Rivers and lakes](docs/algorithms/drainage.md) | The drainage network, found by letting water run downhill, with level water outlined as lakes. |
| [Cast shadow](docs/algorithms/cast-shadow.md) | Hatching where the sun does not reach, and a line along the edge of the shadow. A ridge throws its shadow across the valley. |
| [Engraving cross-hatch](docs/algorithms/cross-hatch.md) | Shadow built up in up to four directions of hatching, deeper shadow with more layers, each with its own pen. |
| [Hillshade hatching](docs/algorithms/hillshade-hatching.md) | Ink only where the ground is in shadow: rules or dots whose density follows the tone. |

Every parameter of every algorithm, illustrated: **[docs/algorithms](docs/algorithms/README.md)**.

Ridge lines are the fastest and the most forgiving. Contours are the most
plotter-native: closed loops, no overdraw. The two kinds of hachures and the
shading are the ones that render *tone*; streamlines deliberately keep an even
density, so they show direction rather than height.

### Light

The shading, Tanaka contours and banded hachures share one light. By default
it **follows the view**: from the top left of the sheet looking straight down,
as printed relief maps are lit, swinging round behind your left shoulder as
the view tilts, so the faces you are looking at are the lit ones. Untick it to
fix the sun at a **compass bearing** instead, which stays on the same slopes
however the map is turned.

### Paper

Size, orientation and margins, all in millimetres.

The sheet is drawn slightly past its own bottom edge and then cut off there. The
relief lifts a line up the page, so a peak sitting on the near edge is raised
clear of it, and without the over-plot the paper beneath it comes out blank —
around two centimetres of it on an A3 of Serra da Estrela. Ground nearer than the
sheet is sampled and drawn to fill that in. It follows **Relief height**, which
is exactly the furthest a line can rise, so there is nothing to set.

**Paper opacity** is preview-only — turn it down to see your lines against the live map, which is the
quickest way to check they landed where you meant. The exported file is governed
by the separate **Sheet background** setting.

### GPX routes

Add one or more `.gpx` files. Each gets its own pen colour, width and SVG layer.

Where a route passes behind a ridge you can **hide** it, leave it **always
visible**, or draw it **as dots** — the cartographic convention for an occluded
line. Dots are real geometry at a pitch you set, never `stroke-dasharray`, which
plotter toolchains handle inconsistently.

### Text

**Add title** and **add text** put lettering on the sheet, drawn as strokes in
single-line Hershey fonts (sans, serif, script), so it plots as cleanly as the
terrain. Each item has its own size (the height of a capital, in mm), place
on the sheet, nudge, rotation and pen. **Clear** removes the drawing under it,
padded so a block of text reads as one.

**Place on the sheet** (or **add on the sheet**) waits for a click on the drawn
sheet and puts the text there, so there are no coordinates to type; Escape
cancels. The anchor then says which part of the text sits on the spot. In a
tilted view the lettering is foreshortened by the look-down angle, like the
compass; **tilt** overrides that per item (90 is flat, as printed on the page).
The heading never turns it.

Words in braces are filled in from the view that is drawn; **insert variable**
lists them.

| Variable | Gives |
|---|---|
| `{lat}` `{lon}` | the centre, as `40.3300° N`; `{lat:dms}` for degrees, minutes, seconds |
| `{elevation}` `{min}` `{max}` | ground height at the centre, lowest and highest drawn, m |
| `{altitude}` `{distance}` `{lens}` | camera height (m), distance to the centre (km), field of view (°); tilted views only |
| `{lookdown}` `{heading}` | degrees below level; direction at the top of the sheet |
| `{width}` `{scale}` | ground across the sheet at the centre (km); scale there |
| `{title}` `{date}` | the map name; today |

So `{lat} {lon} · {altitude} m` captions a sheet with where it is and where it
was seen from. A value the view does not have is written as a dash.

### Symbols

**Add at map centre**, **click on the map**, or paste coordinates (decimal, or
degrees, minutes and seconds). Choose a cross, circle, dot, summit triangle,
square, star, flag or pin, its size and pen, and a label if wanted; in a label
`{lat}`, `{lon}` and `{ele}` mean that place. A symbol stands upright on the
ground, with the drawing cleared beneath it. Where nearer ground hides the place
it is left out, and the panel says so, unless **always show** is ticked.

### Compass

A rose in a corner of the sheet, its N pointing to where north falls. Tilted
views flatten it with the ground, though never so far that it cannot be read.

### Plot optimization

Five passes, in the order vpype recommends:

| Pass | What it does |
|---|---|
| **dedup** | Removes strokes drawn twice. The big win for contours and hatching. |
| **merge** | Joins strokes whose ends meet, removing a pen lift. |
| **sort** | Reorders the draw so the pen travels less between strokes. |
| **reloop** | Moves the seams of closed loops so they do not line up. |
| **simplify** | Drops points finer than the plotter can resolve. |

Tolerances are in millimetres. The panel shows pen-down length, pen-up travel,
pen lifts and estimated time, and how much the optimizer saved. On a typical
sheet that is **over 90% less pen-up travel and around 70% fewer points, with the
drawing itself unchanged**.

An equivalent `vpype` command line is printed alongside, if you want to go
further than this app does.

### Heavier lines

Algorithms that vary line weight (Tanaka, contours by level, banded hachures,
rivers) can express it two ways, and they are not equivalent:

- **Drawing them again** — one pen, heavier lines get extra passes. Costs plotting
  time. This is the default, because a sheet that plots unattended with one pen is
  the case that has to work.
- **A wider pen** — each layer gets its own width, which means physically swapping
  pens between layers. Free, if you are willing to stand over it.

On one A3 sheet of Tanaka contours: passes gave 77.5 m drawn in 64 minutes,
pen widths gave 31.8 m in 51 minutes, with identical pen lifts.

### Pen and paper

The time estimate is only as good as the plotter numbers behind it, and how
fine a line comes out clean depends on the pen and the paper. **Download A4
test sheet** gives a sheet of spacing ladders, dot grids, short strokes,
repeated passes and circles, plus three timing blocks: one mostly drawing,
one mostly travel, one mostly pen lifts. Plot it, time the three blocks, and
**fit** solves your plotter's draw speed, travel speed and pen-lift time from
them. **Profiles** keep the results per pen and paper, in this browser.

**Short strokes** sets the shortest stroke worth plotting and what to do with
shorter ones (join them to a neighbour, drop them, or lengthen them). The
panel warns when more than 5% of strokes are under that length.

---

## The layer stack

What is drawn is a list of **layers**, on the **Layers** stage, plotted in the
order listed (top first). Each layer is one technique with its own settings and
its own pen, and its own SVG layer in the file.

- **Add** a layer with **Add layer**: a sheet of tiles, grouped by kind, one per
  technique. You can have several layers of one technique, say contours every 50
  m in brown under contours every 10 m in grey.
- **Duplicate** a layer to start from its settings; the copy is named "... copy"
  and shares nothing with the original.
- **Reorder** by dragging a layer by its handle; the plot order, and so the
  order in the SVG, follows.
- **Toggle** a layer off with its checkbox to leave it out without losing its settings.
- **Pens** are per layer: colour and width, so changing a pen only restyles the
  last render without waiting for a new one.

The paper, light, ground smoothing and height scale belong to the sheet and are
shared by every layer; a layer's own settings are the ones its technique has.

### Masks

A layer can be limited to part of the sheet. Open the layer and set its **mask**
to *include* or *exclude* (draw only inside, or everywhere but inside) any of:

- an **elevation** range in metres;
- a **slope** range in degrees;
- **drawn areas**: press the draw button, click the corners on the map, and close the shape
  by double-clicking or clicking its first corner. Escape cancels.

Where several are set, the mask is where all of them hold. A mask only takes
lines away: the lines that remain are the ones the layer would have drawn
anyway. The skyline is never masked, and with **Drape onto the relief** the
relief layer (the first ridge-line layer) is drawn whole.

### Draping

By default layers are stacked flat, each in plan view. **Drape onto the relief**
changes that: the flat drawings are lifted onto the same displaced surface the
ridge lines are drawn on, and cut where the ground hides them, so a contour wraps
over the near face of a ridge and stops at its edge instead of running across it.

Drape turns itself on when ridge lines and another algorithm are first
selected together, since they cannot line up otherwise; untick it and it
stays off. The camera view always drapes, since the camera sees the ground
itself.

Draping works without ridge lines too. The relief is still built and still hides
what is behind it — it just is not drawn, which gives contours alone with true
hidden-line removal.

Which contours survive depends on the terrain, not on the line-count slider:
changing the density of the ridge lines does not change the drape.

---

## Framing in 3D

The switch above the preview has two modes.

- **Frame** shows the terrain in 3D through exactly the camera the drawing will
  use, with a quick draft of your layers on it, and moves live. Drag to turn and
  tilt; scroll (or pinch) to take in more or less ground; shift-drag changes the
  altitude when the camera is not on automatic. On a phone, drag with one finger
  to turn and tilt, pinch to frame, and drag with two fingers to tilt.
- **True preview** is the real drawing. Leaving Frame moves the map to what you
  framed and draws it once.

**Flying the camera.** By default the camera is aimed at the map centre, and
the map's zoom decides how much it frames. Switch **Camera** to **Fly** in the
Terrain stage to set it directly: where it is, its altitude above sea level, its
heading and look-down, and its lens in millimetres (24 is wide, 200 is a long
lens). Switching places it from the current map view, so the picture does not
move. In Frame, drag to look around, right-drag (two fingers on a phone) to move
over the ground, scroll (or pinch) to fly forward, and shift-scroll to climb;
the lens buttons and sliders are at the bottom left. Shift-scroll over the map
climbs too, and the altitude slider in the panel runs from sea level to
36,000 km, high enough to see the whole Earth (up there the drawing is a flat
world map, not a globe, and Frame's draft is only rough above a few hundred km).
The camera never goes below 10 m above the ground under it: fly into a hill and
it rises over it.

**Finding a place.** The search box at the top left of the map looks a place up
on OpenStreetMap (Nominatim) and moves the map there. A fly camera comes along,
standing where it stood from the map centre.

"Draft" means the Frame picture is an approximation. Contours, hachures and the
other plan techniques are drawn on the ground; ridge lines show as evenly spaced
stripes; pen widths show only as darker or lighter lines. Tick **Overlay draft**
in True preview to lay the draft over the drawing and compare. Export always
writes the true drawing, and runs a True preview first if the settings changed.

---

## Exporting and plotting

**Plot-ready SVG** gives you a sheet declared in millimetres with a numerically
identical viewBox, so one user unit is one millimetre and the paper comes out the
size it says. Each pen is an Inkscape layer group that also carries plain `id` and
`stroke`, so tools that ignore the Inkscape namespace still see it. Nothing is
ever filled and no dash arrays are emitted.

The layers come in **plotting order**: light pens before dark, fine before
broad, the broadest (0.8 mm and up) last, and layers sharing a pen together, so
a dark line is never smudged by a lighter pen drawn over it and each pen goes
in once. **Pens, in order** in the panel lists the steps with a time for each,
**plan (.txt)** saves it to print beside the plotter, and the same plan is in
the SVG's description.

Open it in Inkscape and plot layer by layer, or hand it to vpype.

**Preview image (.png)** saves what is on screen, which is useful for sharing but
is not the plot.

---

## Running it yourself

```bash
npm install
npm run dev            # http://localhost:5173
npm test               # 480 tests, offline
npm run build
```

Optional, for the Mapbox elevation source only — the app is fully usable without it:

```bash
cp .env.example .env   # then set VITE_MAPBOX_TOKEN
```

### Deploying

It is a static site with no server-side code, hosted as a Cloudflare Worker with
static assets. Requests to static assets are free and unlimited, and with no
Worker script there is nothing that can bill a request.

```bash
npm run deploy
```

Edit `wrangler.jsonc` to change the domain.

---

## Attribution and fair use

Elevation is AWS Terrain Tiles (SRTM, NED and others) via the AWS Open Data
programme, which has no usage restriction worth worrying about.

The **basemap** is OpenTopoMap and the **place search** is Nominatim. Both are
free and both have usage policies that discourage heavy or commercial traffic.
That is fine for personal use; if this ever gets real visitors, swap them for a
keyed provider. Only the basemap and search are affected — the elevation side
scales freely.

MIT, as upstream.
