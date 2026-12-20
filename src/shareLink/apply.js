import { restoreSettings, backupSavedBeforeLink } from '../persist';
import { CURRENT_SCHEMA } from './migrations';

/**
 * Put an opened link's settings over what is already restored from this browser.
 *
 * The saved settings come first and the link goes over them, so everything a
 * link does not carry (the plotter's calibration and pen profile, the machine's
 * speeds, panel state) stays the opener's, and the first autosave does not
 * overwrite it with the sender's. What a link does carry must match the sender's
 * map: GPX tracks are not in a link, so the opener's are cleared (after a copy
 * of the saved settings, tracks included, is kept in `BACKUP_KEY`), and the
 * boundary outline and preset the opener had are cleared too, since neither
 * describes the opened map.
 */
export function applyLinkSettings(state, settings) {
  backupSavedBeforeLink();
  restoreSettings(state, { version: CURRENT_SCHEMA, settings });
  state.trackFiles = [];
  state.selectedBoundShortName = null;
  state.presetId = '';
}
