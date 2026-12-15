/**
 * The worker's camera, as matrices.
 *
 * The Frame view must draw with exactly the camera `rasteriseHorizon` draws
 * with, or it is a different picture. This module re-derives that camera
 * (`project` in `core/horizon.js`) as a view and a projection matrix, and as a
 * `toPage` that is `project` converted to millimetres.
 *
 * Conventions, all matching the worker's:
 *
 *  - Local frame: metres, origin at the TARGET (`targetLng`/`targetLat`), x
 *    east, y north, z the absolute elevation in metres (not relative to the
 *    target). Equirectangular, with the same metres-per-degree constants as
 *    `horizonRegion.js`, and the cosine of the camera FOOT's latitude (the worker's region scales by it).
 *  - Height: `frameHeight(z, d2, ...)` is `project`'s height line. `d2` is the
 *    squared horizontal distance from the camera's FOOT (the point under the
 *    camera), `ahead^2 + across^2`, not from the pivot and not from the target.
 *  - Pixels: `project` returns buffer pixel indices u, v (pixel centres on
 *    integers, hence its `- 0.5`). `toMm` is `drawable.x + (u + 0.5) / pxPerMm`.
 *    The buffer is `round(width * pxPerMm)` by `round(height * pxPerMm)`
 *    pixels, so the frame spans `bw / pxPerMm` mm, not exactly `drawable.width`;
 *    the matrices map NDC onto that span.
 *  - Lift: the map view's Relief height carried into tilted views. It moves the
 *    point up the page by `lift * (z - liftBase)` mm using the RAW terrain z
 *    (before exaggeration and curvature). It is a screen-space offset applied
 *    after the perspective divide, so it is not in `projection`; use
 *    `liftNdc(z)` and add it to NDC y (in a shader, times w).
 *  - `toPage(x, y, z)` takes the RAW terrain z, applies `frameHeight` and the
 *    lift itself, and returns [mmX, mmY] (y down) or null behind the camera.
 */
import { MAX_PITCH } from '../dem/horizonRegion';
import { EARTH_RADIUS, REFRACTION } from '../core/horizon';

const METRES_PER_DEGREE_LAT = 110574;
const METRES_PER_DEGREE_LNG = 111320;
const DEG = Math.PI / 180;
const NEAR = 1;

const lngScale = (origin) => METRES_PER_DEGREE_LNG * Math.cos((origin.scaleLat ?? origin.lat) * DEG);

/**
 * Degrees to local metres around `origin` ({lng, lat, scaleLat?}). Longitude
 * is scaled by the cosine of `scaleLat` (default `lat`). `frameCamera`'s origin
 * sets it to the camera's foot, the latitude the worker's region scales by, so
 * ground placed by either lands in the same spot.
 */
export function lngLatToLocal(lng, lat, origin) {
  return [
    (lng - origin.lng) * lngScale(origin),
    (lat - origin.lat) * METRES_PER_DEGREE_LAT,
  ];
}

/** Local metres around `origin` back to degrees. */
export function localToLngLat(x, y, origin) {
  return {
    lng: origin.lng + x / lngScale(origin),
    lat: origin.lat + y / METRES_PER_DEGREE_LAT,
  };
}

/** The curvature drop per squared metre of distance, as `rasteriseHorizon` has it. */
export function curvatureDrop(curvature) {
  const c = Number.isFinite(curvature) ? Math.min(1, Math.max(0, curvature)) : 0;
  return (c * (1 - REFRACTION)) / (2 * EARTH_RADIUS);
}

/** `project`'s height: exaggerated about `ground`, then dropped by the curvature. */
export function frameHeight(z, d2, { ground, exaggeration, drop }) {
  return ground + (z - ground) * exaggeration - d2 * drop;
}

/**
 * @param {object} p
 * @param {object} p.camera   - `cameraSettings()`'s shape (lng/lat is the foot)
 * @param {number} p.ground   - the exaggeration base (`rasteriseHorizon`'s `ground`)
 * @param {number} [p.eye]    - the eye's elevation, absolute (a camera set above sea
 *   level); without it the eye is `ground + camera.altitude`
 * @param {object} p.drawable - {x, y, width, height} in mm
 * @param {number} [p.pxPerMm]
 * @param {number} [p.curvature]    - 0..1
 * @param {number} [p.exaggeration]
 * @param {number} [p.lift]         - mm per metre (the worker's liftMmPerMetre)
 * @param {number} [p.liftBase]     - metres
 * (`aspect` is accepted and ignored: the buffer's own width/height is exact.)
 */
export function frameCamera({
  camera,
  ground,
  eye: absoluteEye = null,
  drawable,
  pxPerMm = 4,
  curvature = 0,
  exaggeration = 1,
  lift = 0,
  liftBase = 0,
}) {
  const origin = {
    lng: camera.targetLng ?? camera.lng,
    lat: camera.targetLat ?? camera.lat,
    scaleLat: camera.lat,
  };
  const pitch = Math.min(MAX_PITCH, Math.max(0, camera.pitch));
  const h = (camera.heading || 0) * DEG;
  const sinH = Math.sin(h);
  const cosH = Math.cos(h);
  const sin = Math.sin(pitch * DEG);
  const cos = Math.cos(pitch * DEG);
  const halfTan = Math.tan((camera.fov * DEG) / 2);

  const bw = Math.max(2, Math.round(drawable.width * pxPerMm));
  const bh = Math.max(2, Math.round(drawable.height * pxPerMm));
  const focal = bw / 2 / halfTan; // pixels
  const spanX = bw / pxPerMm; // mm
  const spanY = bh / pxPerMm;
  const drop = curvatureDrop(curvature);
  const eyeZ = Number.isFinite(absoluteEye) ? absoluteEye : ground + camera.altitude;
  const foot = lngLatToLocal(camera.lng, camera.lat, origin);
  const eye = [foot[0], foot[1], eyeZ];
  const far = ((camera.maxDistance || 40000) + camera.altitude) * 1.5;

  // Camera axes in the local frame: forward, right, up.
  const f = [sinH * cos, cosH * cos, -sin];
  const r = [cosH, -sinH, 0];
  const u = [sinH * sin, cosH * sin, cos];

  const view = new Float64Array([
    r[0], u[0], -f[0], 0,
    r[1], u[1], -f[1], 0,
    r[2], u[2], -f[2], 0,
    -(r[0] * eye[0] + r[1] * eye[1] + r[2] * eye[2]),
    -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]),
    f[0] * eye[0] + f[1] * eye[1] + f[2] * eye[2],
    1,
  ]);
  const sx = 1 / halfTan;
  const sy = focal / (bh / 2);
  const projection = new Float64Array([
    sx, 0, 0, 0,
    0, sy, 0, 0,
    0, 0, -(far + NEAR) / (far - NEAR), -1,
    0, 0, (-2 * far * NEAR) / (far - NEAR), 0,
  ]);

  /** Squared horizontal distance from the foot: `frameHeight`'s `d2`. */
  const d2 = (x, y) => (x - foot[0]) ** 2 + (y - foot[1]) ** 2;
  /** The lift as an NDC y offset for raw terrain height z. */
  const liftNdc = (z) => (lift ? (2 * lift * (z - liftBase)) / spanY : 0);

  const toPage = (x, y, z) => {
    const dx = x - foot[0];
    const dy = y - foot[1];
    const ahead = dx * sinH + dy * cosH;
    const across = dx * cosH - dy * sinH;
    const height = frameHeight(z, ahead * ahead + across * across, { ground, exaggeration, drop });
    const dz = height - eyeZ;
    const zc = ahead * cos - dz * sin;
    if (!(zc > NEAR)) return null;
    const yc = ahead * sin + dz * cos;
    return [
      drawable.x + (bw / 2 + (focal * across) / zc) / pxPerMm,
      drawable.y + (bh / 2 - (focal * yc) / zc) / pxPerMm - (lift ? lift * (z - liftBase) : 0),
    ];
  };

  return {
    eye,
    foot,
    origin,
    view,
    projection,
    drop,
    ground,
    exaggeration,
    d2,
    liftNdc,
    toPage,
    /** NDC x/y in [-1, 1] to page mm (before the lift). */
    ndcToPage: (nx, ny) => [drawable.x + ((nx + 1) / 2) * spanX, drawable.y + ((1 - ny) / 2) * spanY],
    pageSpan: [spanX, spanY],
  };
}
