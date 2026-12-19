/**
 * The small glyph on each technique's tile in the Add layer sheet: the inner
 * markup of a 40 x 28 SVG, drawn by hand, stroked in `currentColor` (the SVG
 * element sets fill none, round caps and the stroke width). One entry per
 * technique id in the registry; `techniqueGlyphs.test.js` fails when a
 * technique has none. The strings are static, so they are safe to render
 * with `v-html`.
 */
export const GLYPH_WIDTH = 40;
export const GLYPH_HEIGHT = 28;

export const TECHNIQUE_GLYPHS = {
  // Four displaced scanlines.
  ridgeline:
    '<path d="M2 5q4.5-4 9 0t9 0t9 0t9 0"/>' +
    '<path d="M2 12q4.5-6 9 0t9 0t9 0t9 0"/>' +
    '<path d="M2 19q4.5-3 9 0t9 0t9 0t9 0"/>' +
    '<path d="M2 25q4.5-5 9 0t9 0t9 0t9 0"/>',

  // Nested closed curves.
  contours:
    '<path d="M4 14C4 6 14 2 22 3C32 4 37 10 35 18C33 25 22 26 14 24C8 22 4 19 4 14Z"/>' +
    '<path d="M11 14C11 10 16 8 22 9C28 10 29 14 27 18C25 21 19 21 16 20C13 19 11 17 11 14Z"/>' +
    '<ellipse cx="20" cy="14.5" rx="3" ry="2"/>',

  // The same, with the index contours heavy.
  'contours-by-level':
    '<path stroke-width="2.2" d="M4 14C4 6 14 2 22 3C32 4 37 10 35 18C33 25 22 26 14 24C8 22 4 19 4 14Z"/>' +
    '<path stroke-width="0.8" d="M11 14C11 10 16 8 22 9C28 10 29 14 27 18C25 21 19 21 16 20C13 19 11 17 11 14Z"/>' +
    '<ellipse stroke-width="2.2" cx="20" cy="14.5" rx="3" ry="2"/>',

  // Arcs of growing weight, as the light falls on them.
  tanaka:
    '<path stroke-width="0.8" d="M3 22C6 12 14 6 26 5"/>' +
    '<path stroke-width="1.4" d="M3 26C8 15 18 9 36 8"/>' +
    '<path stroke-width="2.4" d="M10 26C16 19 25 15 37 15"/>' +
    '<path stroke-width="1.4" d="M20 26C25 22 31 20 37 20"/>',

  // Even flow lines running down the slope.
  streamlines:
    '<path d="M3 3C10 6 14 10 15 15S17 23 19 26"/>' +
    '<path d="M12 3C19 6 23 10 24 15S26 23 28 26"/>' +
    '<path d="M21 3C28 6 32 10 33 15S35 23 37 26"/>' +
    '<path d="M3 13C6 15 8 18 9 23"/>',

  // Even lines along the hillside: concentric arcs.
  'streamlines-contour':
    '<path d="M8 27A6 6 0 0 0 2 21"/>' +
    '<path d="M14 27A12 12 0 0 0 2 15"/>' +
    '<path d="M20 27A18 18 0 0 0 2 9"/>' +
    '<path d="M26 27A24 24 0 0 0 2 3"/>' +
    '<path d="M33 27A31 31 0 0 0 7 1"/>',

  // Hoops wrapping round a ridge that runs across the tile.
  curvature:
    '<path d="M4 24C4 12 12 6 18 6"/>' +
    '<path d="M10 25C10 15 16 10 22 10"/>' +
    '<path d="M16 26C16 18 21 14 27 14"/>' +
    '<path d="M22 26C22 21 26 18 31 18"/>' +
    '<path d="M28 26C28 24 31 22 36 22"/>',

  // A branching crest, heavy, and a valley floor, light, between its arms.
  'ridges-valleys':
    '<path stroke-width="2" d="M3 8C10 6 16 9 22 8S33 4 37 6M22 8C24 14 23 20 26 26"/>' +
    '<path stroke-width="0.8" d="M4 22C10 18 14 18 18 21S22 26 21 27"/>',

  // Short strokes down the slope, longer where it is steeper.
  hachures:
    '<path d="M5 3v5M12 3v7M19 3v9M26 3v6M33 3v4"/>' +
    '<path d="M8 12v6M15 14v8M22 15v10M29 13v7M36 11v5"/>' +
    '<path d="M5 21v3M12 25v2M33 22v4"/>',

  // Rows of strokes between two wavy auxiliary contours.
  'hachures-lehmann':
    '<path stroke-width="0.8" d="M2 6q9-4 18 0t18 0"/>' +
    '<path stroke-width="0.8" d="M2 16q9-4 18 0t18 0"/>' +
    '<path stroke-width="0.8" d="M2 26q9-4 18 0t18 0"/>' +
    '<path d="M6 6.5v8M12 5.5v8M18 5v8M24 4.5v8M30 5.5v8M36 6v8"/>' +
    '<path d="M6 17v7M12 16v7M18 16v7M24 15v7M30 16v7M36 17v7"/>',

  // Strokes down a cliff, and scree dots thinning below it.
  'rock-scree':
    '<path d="M6 3l1 6M11 3l-1 7M16 4l1 6M21 3l0 7M26 4l-1 6M31 3l1 6M36 4l-1 6"/>' +
    '<path stroke-width="2" d="M8 15h.1M15 14h.1M22 16h.1M29 14h.1M35 16h.1M11 19h.1M25 20h.1M33 21h.1M17 24h.1M5 25h.1"/>',

  // A river that branches, and a lake.
  drainage:
    '<path d="M37 3C31 8 25 10 22 15C20 20 14 22 5 25"/>' +
    '<path d="M27 8C22 8 19 9 15 6"/>' +
    '<path d="M22 15C26 18 30 20 36 20"/>' +
    '<path d="M13 21C12 18 8 17 3 17"/>' +
    '<ellipse cx="10" cy="5.5" rx="5" ry="2.7"/>',

  // A bay and a headland traced as one line, with an island off it.
  coastline:
    '<path stroke-width="1.6" d="M3 4C8 6 7 12 12 14S20 12 22 17S28 25 37 24"/>' +
    '<path d="M28 8C31 6 35 8 34 11S29 13 28 8Z"/>',

  // Curling crests across the water, a bead between, and a small sail.
  sea:
    '<path d="M2 24C6 24 8 20 11 20S14 23 12 23S11 21 13 21M18 25C22 25 24 21 27 21S30 24 28 24S27 22 29 22"/>' +
    '<path stroke-width="2" d="M15.5 23.2h0.1M31.5 23.2h0.1"/>' +
    '<path d="M24 16L24 4L30 15ZM22 16L34 16L32 18L24 18Z"/>' +
    '<path stroke-width="0.8" d="M3 29H37"/>',

  // A peak, the shadow it throws outlined to its right, hatched inside.
  'cast-shadow':
    '<path d="M2 26L14 4L22 18"/>' +
    '<path d="M14 4L38 22L22 18"/>' +
    '<path stroke-width="0.8" d="M18 10L20 13M21 9L25 15M24 11L29 17M27 13L33 19M30 15L35 20"/>',

  // One direction of hatching across the tile, a second over its darker half.
  'cross-hatch':
    '<path d="M3 13L13 3M3 21L21 3M5 27L29 3M13 27L37 3M21 27L37 11M29 27L37 19"/>' +
    '<path stroke-width="0.8" d="M19 5L37 23M17 11L33 27M17 19L25 27M23 3L37 17"/>',

  // Diagonal hatching, thinning to the left where the ground is lighter.
  'hillshade-hatching':
    '<path d="M3 19L19 3M3 25L25 3M9 25L31 3M15 25L37 3M21 25L37 9M27 25L37 15M33 25L37 21"/>',
};
