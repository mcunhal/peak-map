/**
 * Which saved settings a share link carries.
 *
 * A link stores the picture, not the session. These are saved in the browser
 * (see `persist.js`) but would be wrong or useless in someone else's link, so
 * the link leaves them out.
 */

/**
 * Saved settings a link never carries. `presetId` names where the person
 * started, not what the picture is. `selectedBoundShortName` comes back with the
 * boundary lookup, so storing it would only invite a stale pair with `bounds`.
 * The rest are panel state or uploaded files.
 */
export const LINK_EXCLUDED = [
  'trackFiles', 'settingsOpen', 'panelStage', 'showLess', 'showThemeDetails',
  'nextLayerId', 'presetId', 'selectedBoundShortName',
];

/**
 * The saved keys a link encodes as plain settings. `layers` is left out because
 * the codec writes layers on their own, against each technique's table.
 */
export function linkKeysOf(savedKeys) {
  return savedKeys.filter((key) => key !== 'layers' && !LINK_EXCLUDED.includes(key));
}
