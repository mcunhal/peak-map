// Writes and extends the frozen share-link schema, src/shareLink/schema/v1.json.
//
// A link stores only the settings that differ from the defaults frozen here, and
// names each by its position in `keys` (and, for a layer, in a technique's
// `optionKeys`). That is what keeps a link short, and it is why the file must
// never be reordered or have anything removed once a link has been shared: an
// index would then point at a different setting and old links would silently
// draw a different map.
//
//   vite-node scripts/freezeLinkSchema.mjs            write the file if it is missing
//   vite-node scripts/freezeLinkSchema.mjs --append   add what the app gained, at the end
//
// Appending takes the current default for anything new and leaves every existing
// entry, default included, exactly as it was. Running it twice changes nothing.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import appState from '../src/appState.js';
import { SAVED_KEYS, snapshotSettings } from '../src/persist.js';
import { ALGORITHMS } from '../src/core/algorithms/index.js';
import { defaultLayerOptions } from '../src/core/layerOptions.js';
import { DEFAULT_LAYER_PEN } from '../src/layers.js';
import { linkKeysOf } from '../src/shareLink/linkKeys.js';

const FILE = resolve(dirname(fileURLToPath(import.meta.url)), '../src/shareLink/schema/v1.json');

// JSON round trip: the defaults must be exactly what a decoded link can hold, and
// it detaches them from the live state.
const clone = (value) => JSON.parse(JSON.stringify(value));

function current() {
  const settings = snapshotSettings(appState).settings;
  const keys = linkKeysOf(SAVED_KEYS);
  const defaults = {};
  for (const key of keys) {
    if (settings[key] === undefined) throw new Error(`appState has no default for "${key}"`);
    defaults[key] = clone(settings[key]);
  }
  const techniques = Object.keys(ALGORITHMS).map((name) => {
    // optionKeys lists every option a layer can set, the pen-default ones
    // (spacing, dotSpacing, dotLength) included, because a person may override
    // those per layer. optionDefaults deliberately omits them: a key absent from
    // it means "not overridden, inherit the sheet value", so the codec writes an
    // option when its key is absent from optionDefaults or its value differs.
    const optionDefaults = clone(defaultLayerOptions(name));
    return {
      name,
      layerName: ALGORITHMS[name].name,
      pens: ALGORITHMS[name].pens.map((p) => p.slot),
      optionKeys: ALGORITHMS[name].options.map((o) => o.key),
      optionDefaults,
    };
  });
  return { version: 1, keys, defaults, techniques, pen: { ...DEFAULT_LAYER_PEN } };
}

/** `file` plus whatever `now` has that it lacks, appended; nothing existing is touched. */
export function append(file, now) {
  const out = clone(file);
  for (const key of now.keys) {
    if (out.keys.includes(key)) continue;
    out.keys.push(key);
    out.defaults[key] = now.defaults[key];
  }
  for (const technique of now.techniques) {
    const existing = out.techniques.find((t) => t.name === technique.name);
    if (!existing) {
      out.techniques.push(clone(technique));
      continue;
    }
    for (const key of technique.optionKeys) {
      if (existing.optionKeys.includes(key)) continue;
      existing.optionKeys.push(key);
      existing.optionDefaults[key] = technique.optionDefaults[key];
    }
  }
  return out;
}

function main() {
  const write = (schema) => {
    mkdirSync(dirname(FILE), { recursive: true });
    writeFileSync(FILE, JSON.stringify(schema, null, 2) + '\n', 'utf8');
  };

  const now = current();
  if (process.argv.includes('--append')) {
    if (!existsSync(FILE)) throw new Error(`${FILE} does not exist; run without --append first`);
    const before = JSON.parse(readFileSync(FILE, 'utf8'));
    write(append(before, now));
    console.log('schema appended');
  } else if (existsSync(FILE)) {
    console.log('schema already exists; not overwriting (use --append to add new keys)');
  } else {
    write(now);
    console.log('schema v1 written');
  }
}

// Not under a test runner, so a test can import `append` without touching the file.
if (!process.env.VITEST) main();
