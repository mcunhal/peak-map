import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { deflateSync, strToU8 } from 'fflate';
import appState from '../appState';
import { restoreSettings, snapshotSettings } from '../persist';
import { CURRENT_SCHEMA } from './migrations';
import { schemaFor, linkFor, openLink, NOTICES, lookupStillCurrent, outlineFrom } from './index';
import { LinkError } from './codec';
import { readHash } from './hash';
import { makeTrackFile } from '../gpx/trackFiles';

const DIR = resolve(dirname(fileURLToPath(import.meta.url)), '__fixtures__');
const b64url = (bytes) => Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fresh = () => JSON.parse(JSON.stringify(appState));
const hashOf = (url) => url.slice(url.indexOf('#'));
const linkOf = (state, buildId) => linkFor({
  origin: 'https://x.test', mapParam: '10/40/-7/0/0', settings: snapshotSettings(state).settings, buildId,
});

describe('frozen fixtures', () => {
  const names = readdirSync(DIR).filter((f) => /^v1-.*\.txt$/.test(f));

  it('exist for every preset, and a busy one', () => {
    expect(names.length).toBeGreaterThanOrEqual(5);
    expect(names).toContain('v1-busy.txt');
  });

  it('the busy one carries every layer field, a boundary and non-ASCII text', () => {
    const facts = JSON.parse(readFileSync(resolve(DIR, 'v1-busy.json'), 'utf8'));
    expect(facts.boundsRef).toBe('R60199');
    expect(facts.settings.mapName).toMatch(/[^\x00-\x7f]/);
    expect(facts.settings.textItems).toHaveLength(1);
    const [lines, shade] = facts.settings.layers;
    expect(lines.name).not.toBe('Contours');
    expect(shade.enabled).toBe(false);
    expect(shade.mask).toBeTruthy();
    expect(shade.options.spacing).toBe(0.9);
  });

  for (const name of names) {
    it(`${name} still opens`, () => {
      const facts = JSON.parse(readFileSync(resolve(DIR, name.replace('.txt', '.json')), 'utf8'));
      const url = readFileSync(resolve(DIR, name), 'utf8').trim();
      const opened = openLink(hashOf(url));
      // A superset check: a later --append may add keys to what a link decodes
      // to, but every key recorded here must still decode to what it was.
      for (const [key, value] of Object.entries(facts.settings)) {
        expect(opened.settings[key], key).toEqual(value);
      }
      expect(opened.boundsRef).toBe(facts.boundsRef);
      expect(restoreSettings(fresh(), { version: CURRENT_SCHEMA, settings: opened.settings })).toBe(true);
    });
  }
});

describe('linkFor and openLink', () => {
  it('note another build', () => {
    const opened = openLink(hashOf(linkOf(fresh(), 'abc1234')));
    expect(opened.notices).toEqual([NOTICES.olderBuild]);
  });

  it('give no notices for this build', async () => {
    const { BUILD_ID } = await import('../buildId');
    const opened = openLink(hashOf(linkOf(fresh(), BUILD_ID)));
    expect(opened.notices).toEqual([]);
    expect(opened.settings.bounds).toBeNull();
  });

  it('notes the GPX tracks that are not in the link', async () => {
    const { BUILD_ID } = await import('../buildId');
    const state = fresh();
    state.trackFiles = [makeTrackFile('a.gpx', [])];
    const url = linkOf(state, BUILD_ID);
    expect(readHash(hashOf(url)).t).toBe(true);
    expect(openLink(hashOf(url)).notices).toEqual([NOTICES.tracks]);
  });

  it('keeps the map parameter and carries the boundary reference apart', () => {
    const state = fresh();
    state.bounds = { osm_type: 'relation', osm_id: 60199, display_name: 'X' };
    const opened = openLink(hashOf(linkOf(state, 'x')));
    expect(opened.boundsRef).toBe('R60199');
    expect(opened.settings.bounds).toBeNull();
  });
});

describe('openLink on bad input', () => {
  it('returns null when there is no payload', () => {
    expect(openLink('')).toBeNull();
    expect(openLink('#map=10/40/-7/0/0')).toBeNull();
  });

  it('a truncated link is unreadable', () => {
    const url = readFileSync(resolve(DIR, readdirSync(DIR).find((f) => f.endsWith('.txt'))), 'utf8').trim();
    const opened = openLink(hashOf(url).slice(0, -40));
    expect(opened).toEqual({ settings: null, notices: [NOTICES.unreadable], boundsRef: null });
  });

  it('a newer version asks for a reload', () => {
    const opened = openLink('#map=1/2/3/0/0&v=99&b=x&s=abc');
    expect(opened.settings).toBeNull();
    expect(opened.notices).toEqual([NOTICES.newer]);
  });

  it('an index past a table at a known version is a newer build, not damage', () => {
    const idx = schemaFor(1).keys.length.toString(36);
    const s = b64url(deflateSync(strToU8(JSON.stringify({ [idx]: 1 })), { level: 9 }));
    expect(openLink(`#map=1/2/3/0/0&v=1&b=x&s=${s}`).notices).toEqual([NOTICES.newer]);
    const t = b64url(deflateSync(strToU8(JSON.stringify({ L: [[999]] })), { level: 9 }));
    expect(openLink(`#map=1/2/3/0/0&v=1&b=x&s=${t}`).notices).toEqual([NOTICES.newer]);
  });

  it('a colour that is not a colour is refused while the rest of the link applies', () => {
    const keys = schemaFor(1).keys;
    const at = (k) => keys.indexOf(k).toString(36);
    const s = b64url(deflateSync(strToU8(JSON.stringify({
      [at('paperColor')]: 'url(https://x)', [at('heightScale')]: 31, [at('detail')]: 1e9,
    })), { level: 9 }));
    const { settings } = openLink(`#map=1/2/3/0/0&v=1&b=x&s=${s}`);
    expect(settings.paperColor).toBe(schemaFor(1).defaults.paperColor);
    // An amount travels as set, however far past the panel's input it is.
    expect(settings.detail).toBe(1e9);
    expect(settings.heightScale).toBe(31);
  });

  it('never throws, whatever the hash', () => {
    for (const hash of ['#s=', '#v=1&s=', '#v=1&s=!!!', '#v=1&s=junk', '#v=abc&s=junk', '#v=0&s=junk', '#v=-3&s=junk',
      '#v=1.5&s=junk', '#s=junk', '#v=1&s=' + 'A'.repeat(50000), null, undefined, 42]) {
      let opened;
      expect(() => { opened = openLink(hash); }, String(hash).slice(0, 30)).not.toThrow();
      if (opened) expect(opened.settings === null ? opened.notices.length : 1).toBeGreaterThan(0);
    }
    expect(openLink('#v=abc&s=junk').notices).toEqual([NOTICES.unreadable]);
    expect(openLink('#v=0&s=junk').notices).toEqual([NOTICES.unreadable]);
  });
});

describe('schemaFor', () => {
  it('knows version 1 and refuses others', () => {
    expect(schemaFor(1).keys.length).toBeGreaterThan(0);
    expect(() => schemaFor(2)).toThrow(LinkError);
    expect(() => schemaFor('toString')).toThrow(LinkError);
  });
});

describe('the outline lookup', () => {
  const started = { bounds: null, selectedBoundShortName: null };

  it('applies while the boundary is as it was', () => {
    expect(lookupStillCurrent(started, { bounds: null, selectedBoundShortName: null })).toBe(true);
  });

  it('is dropped once the person picked a place meanwhile', () => {
    expect(lookupStillCurrent(started, { bounds: { osm_id: 1 }, selectedBoundShortName: 'Y' })).toBe(false);
    expect(lookupStillCurrent(started, { bounds: null, selectedBoundShortName: 'Y' })).toBe(false);
  });

  it('reads the outline from a response, or nothing', () => {
    expect(outlineFrom([{ boundingbox: [1, 2, 3, 4], display_name: 'X' }]).display_name).toBe('X');
    expect(outlineFrom([])).toBeNull();
    expect(outlineFrom([{ display_name: 'X' }])).toBeNull();
    expect(outlineFrom(null)).toBeNull();
  });
});
