/**
 * Where the light comes from, and when planar layers hang on the relief.
 *
 * Every pipeline takes its azimuth measured clockwise from the top of the
 * sheet: north on a north-up map, straight ahead in a tilted view. These turn
 * what the settings say into that.
 */
import { liftWeight } from './dem/horizonRegion';

/** Light from the top left: the cartographic convention, seen from above. */
const FROM_ABOVE = 315;
/** Light from behind the left shoulder: what reads as form in a tilted view. */
const FROM_BEHIND = 225;

/**
 * The azimuth on the sheet of a light that follows the view.
 *
 * Straight down, the top left, as every printed relief map is lit, since the
 * eye reads shading lit from below as hollows. Tilted, the top of the sheet is
 * straight ahead, so the top left would light the faces turned away; the light
 * moves round behind the viewer's left shoulder. It turns on the same curve the
 * relief lift fades by (full at 90°, none at 30°), so the two pipelines agree at
 * the switch between them and the shading does not jump.
 *
 * @param {number} lookDown - degrees below level, 1..90
 */
export function viewLightAzimuth(lookDown) {
  return FROM_BEHIND + (FROM_ABOVE - FROM_BEHIND) * liftWeight(lookDown);
}

/**
 * The azimuth to draw with, clockwise from the top of the sheet.
 *
 * @param {object} light
 * @param {boolean} light.followsView - true: viewLightAzimuth; false: `bearing` is fixed
 * @param {number} light.bearing - a fixed light, as a compass bearing from true north
 * @param {number} light.lookDown
 * @param {number} light.mapBearing - the direction at the top of the sheet, from true north
 */
export function sheetAzimuth({ followsView, bearing, lookDown, mapBearing = 0 }) {
  const azimuth = followsView ? viewLightAzimuth(lookDown) : Number(bearing) - Number(mapBearing || 0);
  return ((azimuth % 360) + 360) % 360;
}

/**
 * Whether drape should be on after the algorithm selection changes.
 *
 * Ridge lines are lifted and planar layers lie flat unless draped, so ticking
 * the two together without drape draws a planar layer that cannot line up with
 * the relief above it. Drape turns on when that combination forms. It is only
 * ever turned on, and only on the change that forms it: untick it afterwards and
 * it stays unticked.
 *
 * @param {string[]} before - algorithm ids
 * @param {string[]} after
 * @param {boolean} drape - as it is now
 * @param {(id: string) => boolean} isPlanar
 */
export function drapeAfterSelection(before, after, drape, isPlanar) {
  if (drape) return true;
  const combined = (ids) => ids.includes('ridgeline') && ids.some((id) => id !== 'ridgeline' && isPlanar(id));
  return combined(after) && !combined(before);
}
