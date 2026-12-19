/**
 * A compass rose, as strokes.
 *
 * Everything a plotter draws has to be geometry. A north arrow set as a text
 * glyph would be a font reference the machine cannot follow, so the rose,
 * including its N, is built from lines and arcs in millimetres like everything
 * else, and goes through the same optimizer.
 *
 * It is drawn on the page rather than in the field, because it belongs to the
 * sheet: it should be the same size whatever the map's scale.
 */
import { convexHull, subtractPolygon, pointInPolygon } from './clip';

/**
 * The rose in its own frame: centred on the origin, radius 1, north towards -y.
 *
 * Built once here and then mapped, rather than drawn straight onto the page, so
 * the same geometry can be laid flat or laid on the ground.
 */
export function roseGeometry({ ring = true, ticks = true, segments = 72 } = {}) {
  const out = [];

  if (ring) {
    const circle = [];
    for (let i = 0; i <= segments; ++i) {
      const a = (i / segments) * Math.PI * 2;
      circle.push(Math.cos(a), Math.sin(a));
    }
    out.push(circle);
  }

  // The needle: a narrow kite pointing north, as one closed stroke.
  out.push([0, -0.78, 0.22, 0, 0, 0.5, -0.22, 0, 0, -0.78]);
  // A line down the middle, which is what separates the lit half of a rose from
  // the shaded one without needing any fill.
  out.push([0, -0.78, 0, 0.5]);

  if (ticks) {
    for (const angle of [90, 180, 270]) {
      const a = (angle * Math.PI) / 180;
      const dx = Math.sin(a);
      const dy = -Math.cos(a);
      out.push([dx * 0.82, dy * 0.82, dx * 0.98, dy * 0.98]);
    }
  }

  // The letter N, as three strokes, held clear of the ring.
  const h = 0.42;
  const w = h * 0.62;
  const cy = -1.28;
  out.push([-w / 2, cy + h / 2, -w / 2, cy - h / 2]);
  out.push([-w / 2, cy - h / 2, w / 2, cy + h / 2]);
  out.push([w / 2, cy + h / 2, w / 2, cy - h / 2]);

  return out;
}

/**
 * The rose's keep-out shape, in the same frame the rose is built in.
 *
 * A rose drawn over ridge lines is unreadable, so the terrain is cut away
 * beneath it. The shape is the convex hull of everything the rose occupies
 * rather than a circle: the ring has radius 1, but the N stands clear above it
 * and reaches 1.49, so a disc large enough to cover the letter would blank a
 * needless amount of paper on the other three sides.
 *
 * Taking the hull of the geometry rather than writing the outline out by hand
 * means a future change to the rose cannot leave part of it sitting on terrain.
 *
 * @param {number} [margin] - clearance in the rose's own units, where the ring
 *   has radius 1. The caller converts from millimetres.
 * @returns {number[]} a convex polygon, flat [x0, y0, x1, y1, ...]
 */
export function roseFootprint({ margin = 0.12, segments = 48 } = {}) {
  const points = [];

  // Every vertex of the rose, pushed out from the origin by the margin. The
  // ring dominates in most directions; the N is what makes the shape not round.
  for (const line of roseGeometry({ segments })) {
    for (let i = 0; i < line.length; i += 2) {
      const x = line[i];
      const y = line[i + 1];
      const length = Math.hypot(x, y);
      if (length < 1e-9) {
        points.push(x, y);
        continue;
      }
      points.push(x + (x / length) * margin, y + (y / length) * margin);
    }
  }

  return convexHull(points);
}

/** Map every point of the rose through a transform. */
function mapRose(geometry, transform) {
  return geometry.map((line) => {
    const out = new Array(line.length);
    for (let i = 0; i < line.length; i += 2) {
      const [x, y] = transform(line[i], line[i + 1]);
      out[i] = x;
      out[i + 1] = y;
    }
    return out;
  });
}

/**
 * Build a compass rose flat on the page.
 *
 * @param {object} options
 * @param {number} options.cx - centre, in millimetres on the page
 * @param {number} options.cy
 * @param {number} [options.radius] - millimetres
 * @param {number} [options.northAngle] - which way north lies on the sheet, in
 *   degrees clockwise from up the page.
 * @param {boolean} [options.ring] - draw the outer circle
 * @param {boolean} [options.ticks] - draw the minor points
 * @returns {Array} polylines in millimetres
 */
export function compassRose({
  cx,
  cy,
  radius = 12,
  northAngle = 0,
  ring = true,
  ticks = true,
} = {}) {
  if (!(radius > 0)) throw new Error('Compass radius must be positive');

  // Page y grows downwards, so a clockwise angle from up-the-page is already the
  // sign convention the page uses.
  const rotation = (northAngle * Math.PI) / 180;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);

  return mapRose(roseGeometry({ ring, ticks }), (x, y) => [
    cx + radius * (x * cos - y * sin),
    cy + radius * (x * sin + y * cos),
  ]);
}

/**
 * Build a compass rose lying on the ground.
 *
 * A rose is a circle drawn on the map, not a badge stuck to the paper, so it is
 * only a circle when the map is seen from directly above. Tilt the view and it
 * becomes an ellipse, exactly as the terrain around it is foreshortened. Drawing
 * a projected needle inside an unprojected circle would be neither one thing nor
 * the other.
 *
 * This is also why no separate north angle is needed here: north falls out of
 * the projection, at the point where the rose actually sits.
 *
 * @param {Function} toPage - maps the rose's own frame (origin at its centre,
 *   radius 1, north towards -y) to millimetres on the page
 */
export function compassOnGround(toPage, { ring = true, ticks = true } = {}) {
  return mapRose(roseGeometry({ ring, ticks }), toPage);
}

/**
 * Place a rose in a page corner, inside the margins.
 *
 * @param {object} page - from createPage
 * @param {object} [options] - passed on to compassRose, minus the position
 * @param {number} [options.radius]
 * @param {number|Function} [options.northAngle] - degrees, or a function of the
 *   rose's own page position, since on a tilted sheet north depends on where you
 *   are standing
 * @param {number} [options.inset] - millimetres in from the drawable corner
 * @param {'bottom-right'|'bottom-left'|'top-right'|'top-left'} [options.corner]
 */
export function compassForPage(page, options = {}) {
  const { transform, ring, ticks } = placeRose(page, options);
  return mapRose(roseGeometry({ ring, ticks }), transform);
}

/**
 * The rose's keep-out shape, on the page.
 *
 * Mapped through exactly the transform the rose itself is drawn with, so on a
 * tilted sheet the cut-out is the same projected shape the rose is rather than a
 * circle laid over an ellipse.
 *
 * @param {object} page - from createPage
 * @param {object} [options] - as compassForPage, plus:
 * @param {number} [options.margin] - clearance around the rose, in millimetres
 * @returns {number[]} a convex polygon in page millimetres
 */
export function compassCutout(page, options = {}) {
  const { radius = 12, margin = 1.5 } = options;
  const { transform } = placeRose(page, options);

  // The rose's own frame has the ring at radius 1, so a millimetre clearance is
  // that fraction of the radius asked for.
  const footprint = roseFootprint({ margin: margin / radius });

  const out = new Array(footprint.length);
  for (let i = 0; i < footprint.length; i += 2) {
    const [x, y] = transform(footprint[i], footprint[i + 1]);
    out[i] = x;
    out[i + 1] = y;
  }
  return out;
}

/**
 * Where the rose sits and how its own frame reaches the page.
 *
 * Shared by the rose and its cut-out, because the two must agree exactly: a
 * cut-out placed by a second copy of this arithmetic would drift the moment
 * either changed.
 */
function placeRose(page, options = {}) {
  const { radius = 12, inset = 4, corner = 'bottom-right', ...rest } = options;
  const { drawable } = page;

  // Room for the ring and the label above it.
  const padX = radius + inset;
  const padY = radius + inset;

  const right = drawable.x + drawable.width - padX;
  const left = drawable.x + padX;
  const bottom = drawable.y + drawable.height - padY;
  const top = drawable.y + padY + radius * 0.5;

  const positions = {
    'bottom-right': [right, bottom],
    'bottom-left': [left, bottom],
    'top-right': [right, top],
    'top-left': [left, top],
  };
  const position = positions[corner];
  if (!position) throw new Error(`Unknown compass corner "${corner}"`);

  const { ring = true, ticks = true } = rest;

  // Given a way to lay the rose on the ground, use it: that is the honest
  // geometry, and it reduces to a plain circle when the view is top-down,
  // because ground-to-page is then a similarity.
  if (typeof rest.project === 'function') {
    const toPage = rest.project(position[0], position[1], radius);
    if (toPage) return { transform: toPage, ring, ticks };
  }

  if (!(radius > 0)) throw new Error('Compass radius must be positive');

  const northAngle =
    typeof rest.northAngle === 'function'
      ? rest.northAngle(position[0], position[1])
      : (rest.northAngle ?? 0);

  // Page y grows downwards, so a clockwise angle from up-the-page is already the
  // sign convention the page uses.
  const rotation = (northAngle * Math.PI) / 180;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);

  return {
    transform: (x, y) => [
      position[0] + radius * (x * cos - y * sin),
      position[1] + radius * (x * sin + y * cos),
    ],
    ring,
    ticks,
  };
}

/** The most a tilted rose is flattened: flatter and the letter cannot be read. */
const MIN_SQUASH = 0.35;

/**
 * How much ground seen `lookDown` degrees below level is flattened away from
 * the viewer: 1 looking straight down, down to a floor of 0.35 near the
 * horizon. Shared by the compass and the lettering so the two tilt together.
 * Not a number (no view to follow) is no flattening.
 */
export function viewSquash(lookDown) {
  if (typeof lookDown !== 'number' || !Number.isFinite(lookDown)) return 1;
  const angle = Math.min(90, Math.max(0, lookDown));
  return Math.max(MIN_SQUASH, Math.sin((angle * Math.PI) / 180));
}

/**
 * The rose for a tilted view: turned so N points where north falls on a view
 * looking along `heading`, and flattened away from the viewer as ground seen
 * at `lookDown` degrees below level is. One shape wherever it stands on the
 * sheet, rather than the true perspective of the ground under that corner,
 * which near the horizon is a sliver and above it is nothing.
 *
 * @returns {(cx, cy, radius) => Function} a `project` for compassForPage
 */
export function viewProjection(heading, lookDown) {
  const turn = (-heading * Math.PI) / 180;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const squash = viewSquash(lookDown);
  return (cx, cy, radius) => (x, y) => [
    cx + radius * (x * cos - y * sin),
    cy + radius * (x * sin + y * cos) * squash,
  ];
}

/**
 * Put the compass on a finished set of layers: clear the paper under it and add
 * it as a layer of its own, so it can be plotted in a different pen or left off
 * the sheet without touching the map.
 *
 * Clean paper because a compass drawn on top of ridge lines is unreadable, and
 * a plotter cannot fill a disc behind it. The cut-out goes through the same
 * placement the rose does, which is what keeps the two agreeing on a tilted
 * sheet where the rose is an ellipse rather than a circle.
 *
 * @param {Array} layers
 * @param {object} page
 * @param {object} compass - {show, radius, corner, color, width, margin}
 * @param {Function} [project] - lays the rose on the ground; flat without it
 */
/**
 * A layer of whole shapes (the sea's boats: `shapeOf` names the shape each
 * stroke belongs to) loses every shape the cutout touches, whole. Cut like any
 * other line, a boat would be left with a bite out of it.
 */
export function withoutShapesUnder(layer, cutout) {
  if (!layer.shapeOf || !cutout) return layer;
  const hit = new Set();
  layer.polylines.forEach((line, i) => {
    for (let j = 0; j < line.length; j += 2) {
      if (pointInPolygon(cutout, line[j], line[j + 1])) { hit.add(layer.shapeOf[i]); break; }
    }
  });
  if (!hit.size) return layer;
  const keep = layer.shapeOf.map((shape) => !hit.has(shape));
  return {
    ...layer,
    polylines: layer.polylines.filter((_, i) => keep[i]),
    shapeOf: layer.shapeOf.filter((_, i) => keep[i]),
  };
}

export function addCompassToLayers(layers, page, compass, project) {
  if (!compass || !compass.show) return layers;
  const placement = { radius: compass.radius, corner: compass.corner, project };
  const polylines = compassForPage(page, placement);
  if (!polylines.length) return layers;
  const cutout = compassCutout(page, {
    ...placement,
    margin: Number.isFinite(compass.margin) ? compass.margin : 1.5,
  });
  return layers
    .map((layer) => {
      const kept = withoutShapesUnder(layer, cutout);
      return { ...kept, polylines: subtractPolygon(kept.polylines, cutout) };
    })
    .concat([
      {
        id: 'compass',
        label: 'compass',
        penColor: compass.color || '#161616',
        penWidth: compass.width ?? 0.35,
        penRef: 'compass',
        polylines,
      },
    ]);
}
