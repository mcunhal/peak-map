// Writes the frozen share-link fixtures in src/shareLink/__fixtures__: one link
// per preset, written at schema v1, with the facts a reader must still get back.
//
//   vite-node scripts/writeLinkFixtures.mjs
//
// These files are the proof that links already shared keep opening, so they must
// never change. The script therefore refuses to run if any of them exists. A new
// schema version adds files of its own (v2-*), it does not rewrite these.
import { existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import appState from '../src/appState.js';
import { PRESETS, applyPreset } from '../src/presets.js';
import { snapshotSettings } from '../src/persist.js';
import { linkFor } from '../src/shareLink/index.js';

const DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../src/shareLink/__fixtures__');
const names = PRESETS.map((p) => `v1-${p.id}`);
const existing = names.flatMap((n) => [`${n}.txt`, `${n}.json`]).filter((f) => existsSync(resolve(DIR, f)));
if (existing.length) {
  console.error(`Refusing to overwrite frozen fixtures: ${existing.join(', ')}`);
  process.exit(1);
}

mkdirSync(DIR, { recursive: true });
for (const preset of PRESETS) {
  const state = JSON.parse(JSON.stringify(appState));
  applyPreset(state, preset);
  state.mapName = 'Fixture';
  const { settings } = snapshotSettings(state);
  // `b=fixture` keeps the file independent of the commit that wrote it.
  const link = linkFor({ origin: 'https://example.test', mapParam: '10.2/40.33/-7.6/0/0', settings, buildId: 'fixture' });
  const facts = {
    layers: state.layers.map((l) => l.technique),
    heightScale: state.heightScale,
    paper: state.paper,
  };
  writeFileSync(resolve(DIR, `v1-${preset.id}.txt`), `${link}\n`);
  writeFileSync(resolve(DIR, `v1-${preset.id}.json`), `${JSON.stringify(facts, null, 2)}\n`);
}
console.log(`Wrote ${names.length} fixtures.`);
