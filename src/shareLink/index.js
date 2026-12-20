/**
 * The share link as the app uses it: build one from the current settings, and
 * read one back at startup. The byte-level work lives in `hash.js` (the page
 * address) and `codec.js` (the payload); this joins them and decides what the
 * person is told when a link is not what this build would have made.
 */
import { BUILD_ID } from '../buildId';
import v1 from './schema/v1.json';
import { encodeSettings, decodeSettings, boundsRef, LinkError, NewerLinkError } from './codec';
import { validateSettings } from './validate';
import { CURRENT_SCHEMA, migrate } from './migrations';
import { readHash, writeHash } from './hash';

/** Every schema ever frozen, by version. A new version adds an entry and never edits one. */
const SCHEMAS = { 1: v1 };

export const NOTICES = {
  unreadable: "This link couldn't be read; showing your last map instead.",
  newer: 'This link was made by a newer version of peak-map. Reload the page to get it.',
  olderBuild: 'Made with an older version of peak-map; it may draw slightly differently.',
  tracks: "This map had GPX tracks; they're not in the link.",
  boundary: "The map's area outline couldn't be loaded.",
};

export function schemaFor(version) {
  const schema = Object.prototype.hasOwnProperty.call(SCHEMAS, version) ? SCHEMAS[version] : null;
  if (!schema) throw new LinkError(`No link schema for version ${version}`);
  return schema;
}

/** The settings part of a link alone: equal for two states exactly when their links' settings are. */
export function linkSettingsKey(settings) {
  return encodeSettings(settings, schemaFor(CURRENT_SCHEMA));
}

/** The full URL that opens this map: place and view, then the settings written at the current schema. */
export function linkFor({ origin, mapParam, settings, buildId }) {
  const hash = writeHash({
    map: mapParam,
    v: CURRENT_SCHEMA,
    b: buildId,
    s: encodeSettings(settings, schemaFor(CURRENT_SCHEMA)),
    t: Array.isArray(settings.trackFiles) && settings.trackFiles.length > 0,
  });
  return `${origin}/${hash}`;
}

/**
 * Whether the outline a link asked for may still be applied: only while the
 * boundary is what it was when the lookup began. A person who picks a place
 * while the lookup is in flight has chosen something newer, and the link's
 * outline (or its failure) must not override or comment on it.
 */
export function lookupStillCurrent(started, now) {
  return started.bounds === now.bounds && started.selectedBoundShortName === now.selectedBoundShortName;
}

/** The outline in a Nominatim lookup response, or null when it holds none. */
export function outlineFrom(data) {
  const found = Array.isArray(data) ? data[0] : null;
  return found && found.boundingbox ? found : null;
}

const UNREADABLE = { settings: null, notices: [NOTICES.unreadable], boundsRef: null };

/**
 * What a page address's link says, or null when it carries none. Never throws:
 * a link comes from outside, so whatever is wrong with it becomes a notice and
 * the person keeps their last map.
 */
export function openLink(hash) {
  try {
    const link = readHash(hash);
    if (!link.s) return null;
    if (!Number.isInteger(link.v) || link.v < 1) return { ...UNREADABLE, notices: [...UNREADABLE.notices] };
    if (link.v > CURRENT_SCHEMA) return { settings: null, notices: [NOTICES.newer], boundsRef: null };

    // Validated at the version that wrote it: the rules read that version's shape and defaults.
    const schema = schemaFor(link.v);
    const decoded = migrate(validateSettings(decodeSettings(link.s, schema), schema), link.v);
    // The outline is fetched after load; its reference travels beside the settings.
    const ref = boundsRef(decoded.bounds);
    const settings = { ...decoded, bounds: null };
    const notices = [];
    if (link.b !== BUILD_ID) notices.push(NOTICES.olderBuild);
    if (link.t) notices.push(NOTICES.tracks);
    return { settings, notices, boundsRef: ref };
  } catch (error) {
    // An index past a frozen table is a newer build's link, not a damaged one.
    if (error instanceof NewerLinkError) return { settings: null, notices: [NOTICES.newer], boundsRef: null };
    return { ...UNREADABLE, notices: [...UNREADABLE.notices] };
  }
}
