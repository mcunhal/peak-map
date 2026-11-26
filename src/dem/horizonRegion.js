/**
 * The ground seen by a camera over the land: from a low aircraft looking at the
 * horizon, through a steep look down from high up, to nearly straight down.
 *
 * Every other view in this app is the map seen from above: a sheet is a
 * quadrilateral of ground, and relief is lifted off it. A view from an aircraft
 * is not a quadrilateral of anything. Its ground can run from under the camera
 * to tens of kilometres out, and what matters on paper is how far away it is.
 *
 * So this region samples the ground in the camera's own terms. Take the plane
 * of each column of the drawing: it passes through the camera, and meets level
 * ground in a line. Pitched down by `pitch`, all those lines pass through one
 * point, the *pivot*, `altitude x tan(pitch)` behind the point under the
 * camera. (Level, the pivot is under the camera and the lines are the familiar
 * rays of a perspective; looking straight down it is infinitely far behind, and
 * the lines are parallel, as on a map.) So:
 *
 *   column  one of those lines: across = slope x (distance from the pivot),
 *           with the slope spaced evenly so each column lands on one vertical
 *           line of the drawing, for level ground
 *   row     the distance ahead of the pivot, spaced geometrically from far at
 *           row 0 to near at the last row. Equal steps in the log give the far
 *           ground as many rows as the near ground relative to its size; seen
 *           from straight above, where the range is narrow, they are nearly even.
 *
 * Rows are therefore lines of constant distance straight ahead, at every pitch:
 * level, they are the horizon view's ridge lines; looking straight down, they
 * are the classic map view's profiles.
 *
 * It answers the same questions `createRegion` does (`sampleToLngLat` and its
 * inverse, a bbox for choosing tiles), so the tile loader, the LiDAR mosaic and
 * GPX placement all work on it unchanged.
 *
 * The geometry is a local tangent plane at the camera. Over 60km that is good to
 * a few metres in position. Curvature of the Earth matters for *height* at that
 * range — 280m at 60km — and is applied by the renderer, not here.
 */
const METRES_PER_DEGREE_LAT = 110574;
const METRES_PER_DEGREE_LNG = 111320;
const DEG = Math.PI / 180;

/** The steepest look down offered: straight down has no "ahead" to order rows by. */
export const MAX_PITCH = 85;

/**
 * How far the ground may plausibly rise above, or fall below, the camera's foot
 * before exaggeration, in metres. The extent has to be fixed before any
 * elevation is loaded, and ground that is not sampled is blank paper.
 */
const RELIEF = 1000;

/**
 * Where the camera's view meets level ground at its own foot.
 *
 * @param {object} view
 * @param {number} view.altitude    - metres above the ground under the camera
 * @param {number} view.fov         - horizontal field of view, degrees
 * @param {number} view.pitch       - degrees below level, 0 to MAX_PITCH
 * @param {number} view.aspect      - drawable width / height
 * @param {number} view.maxDistance - metres ahead to stop at, at most
 * @returns {{pivot, nearPivot, farPivot, nearDistance, farDistance, slopeMax}}
 *   distances ahead of the camera's foot, and from the pivot, in metres
 */
export function viewExtent({ altitude, fov = 60, pitch = 0, aspect = 1.5, maxDistance = 40000, exaggeration = 1 }) {
  const theta = Math.min(MAX_PITCH, Math.max(0, pitch)) * DEG;
  const sin = Math.sin(theta);
  const cos = Math.cos(theta);
  const tan = Math.tan(theta);
  const halfTan = Math.tan((fov * DEG) / 2);
  // Half the drawing's height, in the same units: the focal length is half the
  // width over halfTan.
  const halfTall = halfTan / aspect;
  const pivot = altitude * tan;
  // Exaggeration stretches the relief about the camera's foot, so it moves the
  // ground the camera can see as much as real relief does.
  const relief = RELIEF * Math.max(1, exaggeration);
  const rise = Math.min(0.8 * altitude, relief / 2);
  const drop = relief;

  /**
   * Distance from the pivot where an image edge's ray meets level ground
   * `level` metres above the camera's foot; t is the edge's offset below the
   * middle of the drawing, in the focal length's units.
   */
  const meets = (t, level) => ((altitude - level) * (cos - t * sin)) / (sin + t * cos) + pivot;

  // The bottom edge meets the ground nearest. Ground that rises towards the
  // camera meets it nearer still, so start before both.
  const nearPivot = Math.max(20, Math.min(0.5 * meets(halfTall, 0), 0.9 * meets(halfTall, rise)));

  // Looking down steeply enough, the top edge meets the ground too, and nothing
  // much beyond that can show, except ground lower than the camera's foot.
  let farDistance = maxDistance;
  const topDown = sin - halfTall * cos;
  if (topDown > 0.02) {
    farDistance = Math.min(maxDistance, (meets(-halfTall, -drop) - pivot) * 1.1 + 500);
  }
  const farPivot = Math.max(farDistance + pivot, nearPivot * 4);

  // A pitched column plane leans, so ground lower than the camera's foot at the
  // edge of the drawing falls outside the line it makes on level ground: at
  // `drop` below it, by drop x tan(pitch) / (its distance from the pivot), and
  // most where that distance is least.
  const lowNear = Math.max(nearPivot, meets(halfTall, -drop));
  const slopeMax = halfTan * cos * (1 + (drop * tan) / lowNear);

  return {
    pivot,
    nearPivot,
    farPivot,
    nearDistance: nearPivot - pivot,
    farDistance: farPivot - pivot,
    slopeMax,
  };
}

/**
 * @param {object} camera
 * @param {number} camera.lng
 * @param {number} camera.lat
 * @param {number} [camera.heading]     - degrees clockwise from north
 * @param {number} [camera.fov]         - horizontal field of view, degrees
 * @param {number} [camera.pitch]       - degrees below level
 * @param {number} [camera.altitude]    - metres above the ground under the camera
 * @param {number} [camera.aspect]      - drawable width / height
 * @param {number} [camera.maxDistance] - metres ahead
 * @param {number} [camera.nearDistance] - override: metres ahead where the ground starts
 * @param {number} [camera.farDistance]  - override: metres ahead where it stops
 */
export function createHorizonRegion({
  lng,
  lat,
  heading = 0,
  fov = 60,
  pitch = 0,
  altitude = 300,
  aspect = 1.5,
  maxDistance = 40000,
  nearDistance = null,
  farDistance = null,
  exaggeration = 1,
}) {
  if (!(fov > 1 && fov < 170)) throw new Error('Field of view must be between 1 and 170 degrees');
  const extent = viewExtent({ altitude, fov, pitch, aspect, maxDistance, exaggeration });
  const pivot = extent.pivot;
  const nearPivot = nearDistance === null ? extent.nearPivot : nearDistance + pivot;
  const farPivot = farDistance === null ? extent.farPivot : farDistance + pivot;
  if (!(nearPivot > 0) || !(farPivot > nearPivot)) {
    throw new Error('A horizon view needs its near edge in front of its far edge');
  }
  const slopeMax = extent.slopeMax;

  const h = heading * DEG;
  // Unit vectors in (east, north) metres.
  const forward = [Math.sin(h), Math.cos(h)];
  const right = [Math.cos(h), -Math.sin(h)];
  const halfTan = Math.tan((fov * DEG) / 2);
  const metresPerLng = METRES_PER_DEGREE_LNG * Math.cos(lat * DEG);
  const logRatio = Math.log(nearPivot / farPivot);

  const toLngLatMetres = (east, north) => ({
    lng: lng + east / metresPerLng,
    lat: lat + north / METRES_PER_DEGREE_LAT,
  });
  const fromAheadAcross = (ahead, across) =>
    toLngLatMetres(forward[0] * ahead + right[0] * across, forward[1] * ahead + right[1] * across);

  /** Distance from the pivot of a (continuous) sample row, in metres. */
  const pivotAt = (fieldHeight, y) => farPivot * Math.exp(((y + 0.5) / fieldHeight) * logRatio);
  /** Distance ahead of the camera's foot of a sample row, in metres; negative behind it. */
  const depthAt = (fieldHeight, y) => pivotAt(fieldHeight, y) - pivot;
  /** Across = slope x distance from the pivot, for a (continuous) sample column. */
  const slopeAt = (fieldWidth, x) => (((x + 0.5) / fieldWidth) * 2 - 1) * slopeMax;
  const rowOfPivot = (fieldHeight, e) => (Math.log(e / farPivot) / logRatio) * fieldHeight - 0.5;

  /** Ground position of a sample, as metres ahead of and right of the camera's foot. */
  const groundAt = (fieldWidth, fieldHeight, x, y) => {
    const e = pivotAt(fieldHeight, y);
    return [e - pivot, e * slopeAt(fieldWidth, x)];
  };

  // Tiles have to cover the whole footprint: both near corners and both far ones.
  const wedge = [
    [nearPivot - pivot, -nearPivot * slopeMax],
    [nearPivot - pivot, nearPivot * slopeMax],
    [farPivot - pivot, -farPivot * slopeMax],
    [farPivot - pivot, farPivot * slopeMax],
  ].map(([ahead, across]) => fromAheadAcross(ahead, across));
  const bbox = {
    west: Math.min(...wedge.map((p) => p.lng)),
    east: Math.max(...wedge.map((p) => p.lng)),
    south: Math.min(...wedge.map((p) => p.lat)),
    north: Math.max(...wedge.map((p) => p.lat)),
  };

  return {
    horizon: true,
    perspective: true,
    bbox,
    camera: {
      lng,
      lat,
      heading,
      fov,
      pitch: Math.min(MAX_PITCH, Math.max(0, pitch)),
      altitude,
      pivot,
      nearPivot,
      farPivot,
      nearDistance: nearPivot - pivot,
      farDistance: farPivot - pivot,
      // Whether the far edge is the view's limit or only where the ground stops
      // being visible: the first is a horizon, the second is not.
      farIsLimit: farDistance !== null || extent.farDistance >= maxDistance - 1e-6,
    },
    /** The ground outline, near-left, near-right, far-right, far-left: for drawing on a map. */
    outline: [wedge[0], wedge[1], wedge[3], wedge[2]],
    halfTan,
    slopeMax,
    pivotAt,
    depthAt,
    slopeAt,
    rowOfPivot,
    /** Ground point ahead/across of a sample, in metres from the camera's foot. */
    groundAt,

    /** Field row of a distance ahead in metres, as a continuous sample index. */
    rowOfDepth(fieldHeight, depth) {
      return rowOfPivot(fieldHeight, depth + pivot);
    },

    sampleToLngLat(fieldWidth, fieldHeight, x, y) {
      const [ahead, across] = groundAt(fieldWidth, fieldHeight, x, y);
      return fromAheadAcross(ahead, across);
    },

    /** Behind the pivot there is no sample: returns NaN. */
    sampleFromLngLat(fieldWidth, fieldHeight, pointLng, pointLat) {
      const east = (pointLng - lng) * metresPerLng;
      const north = (pointLat - lat) * METRES_PER_DEGREE_LAT;
      const ahead = east * forward[0] + north * forward[1];
      const e = ahead + pivot;
      if (!(e > 0)) return { x: NaN, y: NaN };
      const across = east * right[0] + north * right[1];
      const slope = across / e;
      return {
        x: ((slope / slopeMax + 1) / 2) * fieldWidth - 0.5,
        y: rowOfPivot(fieldHeight, e),
      };
    },

    // The outer-boundary pair, half a sample from the centres, as createRegion has.
    toLngLat(fieldWidth, fieldHeight, x, y) {
      return this.sampleToLngLat(fieldWidth, fieldHeight, x - 0.5, y - 0.5);
    },

    fromLngLat(fieldWidth, fieldHeight, pointLng, pointLat) {
      const p = this.sampleFromLngLat(fieldWidth, fieldHeight, pointLng, pointLat);
      return { x: p.x + 0.5, y: p.y + 0.5 };
    },
  };
}
