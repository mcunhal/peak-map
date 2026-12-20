// Writes the frozen share-link fixtures in src/shareLink/__fixtures__: one link
// per preset plus a "busy" one that uses every field a link can carry, each
// written at schema v1, with the full settings a reader must still get back.
//
//   vite-node scripts/writeLinkFixtures.mjs           write them (refuses if any exists)
//   vite-node scripts/writeLinkFixtures.mjs --force   overwrite them: ONLY BEFORE RELEASE
//
// These files are the proof that links already shared keep opening, so they must
// never change once v1 is out. The script therefore refuses to run if any of
// them exists. `--force` exists for the one regeneration done before the first
// release, while v1.json itself could still change; delete it from this script
// when v1 ships. A new schema version adds files of its own (v2-*), it does not
// rewrite these.
//
// Each .json is the whole decoded settings (what `openLink` returns), not a few
// facts, so the test can check that every recorded key still decodes equal.
// The script first checks that the link decodes to what was meant, so a codec
// bug is not frozen into a fixture.
import { existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import appState from '../src/appState.js';
import { PRESETS, applyPreset } from '../src/presets.js';
import { SAVED_KEYS, snapshotSettings } from '../src/persist.js';
import { linkFor, openLink } from '../src/shareLink/index.js';
import { linkKeysOf } from '../src/shareLink/linkKeys.js';
import { newLayer } from '../src/layers.js';
import { ALGORITHMS } from '../src/core/algorithms/index.js';

const DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../src/shareLink/__fixtures__');
const MAP = '10.2/40.33/-7.6/0/0';

/** A state that exercises every layer field: pens, options, a pen-default override, a mask, a name and a disabled flag. */
function busyState() {
  const state = JSON.parse(JSON.stringify(appState));
  applyPreset(state, PRESETS.find((p) => p.id === 'engraving-3d'), { frameWidth: 30000 });
  state.layers = [];
  const pensOf = (technique, color, width) => Object.fromEntries(
    ALGORITHMS[technique].pens.map(({ slot }) => [slot, { color, width }]));
  state.layers.push(newLayer(state, 'contours', {
    name: 'Fine contours', options: { interval: 25 }, pens: pensOf('contours', '#b3261e', 0.4),
  }));
  state.layers.push(newLayer(state, 'hillshade-hatching', {
    name: 'Shade', enabled: false, options: { spacing: 0.9 }, pens: pensOf('hillshade-hatching', '#0a5', 0.3),
    mask: { mode: 'exclude', elevation: [null, 600], slope: [10, null], polygons: [[[-7.7, 40.3], [-7.5, 40.3], [-7.6, 40.4]]] },
  }));
  state.layers.push(newLayer(state, 'ridgeline'));
  state.bounds = { osm_type: 'relation', osm_id: 60199, display_name: 'Serra da Estrela' };
  state.mapName = 'Serra da Estrêla ⛰ — Cântaros';
  state.heightScale = 31;
  state.sunAzimuth = 290;
  state.skylinePen = { color: '#336699', width: 0.7 };
  state.textItems = [{
    id: 1, text: 'Cântaros ⛰\nSerra', font: 'serif', size: 7, anchor: 'bottom', at: { x: 20, y: 15 }, dx: 1, dy: -2,
    rotation: 5, perspective: '', color: '#222222', width: 0.3, clear: true,
  }];
  return state;
}

const cases = [
  ...PRESETS.map((preset) => {
    const state = JSON.parse(JSON.stringify(appState));
    applyPreset(state, preset);
    state.mapName = 'Fixture';
    return { name: `v1-${preset.id}`, state };
  }),
  { name: 'v1-busy', state: busyState() },
];

const force = process.argv.includes('--force');
const existing = cases.flatMap((c) => [`${c.name}.txt`, `${c.name}.json`]).filter((f) => existsSync(resolve(DIR, f)));
if (existing.length && !force) {
  console.error(`Refusing to overwrite frozen fixtures: ${existing.join(', ')}`);
  process.exit(1);
}

/** JSON with object keys in order, so two equal values compare as equal text. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

mkdirSync(DIR, { recursive: true });
for (const { name, state } of cases) {
  const { settings } = snapshotSettings(state);
  // `b=fixture` keeps the file independent of the commit that wrote it.
  const link = linkFor({ origin: 'https://example.test', mapParam: MAP, settings, buildId: 'fixture' });
  const opened = openLink(link.slice(link.indexOf('#')));
  if (!opened || !opened.settings) throw new Error(`${name} does not open`);

  // What was meant, with the layers numbered as a link numbers them.
  const meant = { ...settings, layers: settings.layers.map((l, i) => ({ ...l, id: `L${i + 1}` })) };
  for (const key of [...linkKeysOf(SAVED_KEYS), 'layers']) {
    if (key === 'bounds') continue;
    if (canonical(opened.settings[key]) !== canonical(meant[key])) {
      throw new Error(`${name}: "${key}" does not survive its own link`);
    }
  }

  writeFileSync(resolve(DIR, `${name}.txt`), `${link}\n`);
  writeFileSync(resolve(DIR, `${name}.json`), `${JSON.stringify({ boundsRef: opened.boundsRef, settings: opened.settings }, null, 2)}\n`);
}
console.log(`Wrote ${cases.length} fixtures.`);
