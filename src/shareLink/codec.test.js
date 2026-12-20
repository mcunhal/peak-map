import { describe, it, expect } from 'vitest';
import { deflateSync, strToU8 } from 'fflate';
import schema from './schema/v1.json';
import { encodeSettings, decodeSettings, boundsRef, LinkError, NewerLinkError } from './codec';
import { snapshotSettings, restoreSettings } from '../persist';
import defaultState from '../appState';
import { PRESETS, applyPreset } from '../presets';
import { newLayer } from '../layers';
import { goldenCases, requestFor } from '../__fixtures__/goldenRequests';
import fakeResponse from '../lib/fakeResponse.json';

const fresh = () => JSON.parse(JSON.stringify(defaultState));
const encodeState = (state) => encodeSettings(snapshotSettings(state).settings, schema);
const restored = (s) => {
  const state = fresh();
  restoreSettings(state, { version: 1, settings: decodeSettings(s, schema) });
  return state;
};

/** base64url of raw bytes, for building hostile payloads. */
function b64url(bytes) {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const payloadOf = (json) => b64url(deflateSync(strToU8(JSON.stringify(json)), { level: 9 }));

/**
 * A link renumbers layers L1..Ln (ids are only a counter), so the original is
 * renumbered the same way before its request is built; ids reach the request.
 */
function renumbered(state) {
  const copy = JSON.parse(JSON.stringify(state));
  copy.layers.forEach((layer, i) => { layer.id = `L${i + 1}`; });
  copy.nextLayerId = copy.layers.length + 1;
  return copy;
}

describe('round trip: every golden request', () => {
  for (const { name, state } of goldenCases()) {
    it(name, () => {
      const back = restored(encodeState(state));
      expect(requestFor(back)).toEqual(requestFor(renumbered(state)));
    });
  }
});

const PREFIX = 'https://maps.ai-forged.uk/#map=12.34/40.3312/-7.6021/123.4/45&v=1&b=2e5a99c8&s=';

function busyState() {
  const state = fresh();
  applyPreset(state, PRESETS.find((p) => p.id === 'engraving-3d'), { frameWidth: 30000 });
  state.layers = [];
  for (const t of ['contours', 'hachures', 'streamlines']) state.layers.push(newLayer(state, t));
  state.heightScale = 31;
  state.sunAzimuth = 290;
  state.mapName = 'Serra da Estrela';
  return state;
}

describe('fits the size target', () => {
  const cases = [
    ...goldenCases().filter((c) => c.name !== 'default').map((c) => ({ name: c.name, state: c.state, max: 251 })),
    { name: 'busy', state: busyState(), max: 412 },
  ];
  const lengths = Object.fromEntries(cases.map((c) => [c.name, (PREFIX + encodeState(c.state)).length]));
  for (const { name, max } of cases) {
    it(name, () => {
      expect(lengths[name], `URL lengths: ${JSON.stringify(lengths)}`).toBeLessThanOrEqual(max);
    });
  }
});

describe('details', () => {
  it('non-ASCII lettering survives', () => {
    const state = fresh();
    state.mapName = 'Serra da Estrêla';
    state.textItems = [{ ...(state.textItems[0] || {}), text: 'Cântaros ⛰' }];
    const back = restored(encodeState(state));
    expect(back.mapName).toBe('Serra da Estrêla');
    expect(back.textItems[0].text).toBe('Cântaros ⛰');
  });

  it('bounds go by reference', () => {
    const state = fresh();
    state.bounds = fakeResponse[0];
    // Without layers, so the figure is the reference's own cost: the default
    // layer alone is some 18 characters more.
    state.layers = [];
    const s = encodeState(state);
    expect(s.length).toBeLessThan(40);
    expect(decodeSettings(s, schema).bounds).toEqual({ osm: 'R60199' });
  });

  it('boundsRef names node, way and relation, and refuses the rest', () => {
    expect(boundsRef({ osm_type: 'relation', osm_id: 60199 })).toBe('R60199');
    expect(boundsRef({ osm_type: 'way', osm_id: 5 })).toBe('W5');
    expect(boundsRef({ osm_type: 'node', osm_id: 7 })).toBe('N7');
    expect(boundsRef({ foo: 1 })).toBeNull();
    expect(boundsRef(null)).toBeNull();
  });

  it('bounds without an OSM reference are left out', () => {
    const state = fresh();
    state.bounds = { boundingbox: ['1', '2', '3', '4'] };
    expect(decodeSettings(encodeState(state), schema).bounds).toBeNull();
  });

  it('a disabled, renamed, masked layer round trips', () => {
    const state = fresh();
    state.layers = [];
    const mask = { type: 'polygon', points: [[0, 0], [1, 0], [1, 1]] };
    state.layers.push(newLayer(state, 'contours', {
      name: 'My lines', enabled: false, mask,
      options: { interval: 50 }, pens: { contours: { color: '#ff0000', width: 0.4 } },
    }));
    state.layers.push(newLayer(state, 'ridgeline'));
    const back = restored(encodeState(state)).layers;
    expect(back.map((l) => l.id)).toEqual(['L1', 'L2']);
    expect(back[0]).toMatchObject({
      technique: 'contours', name: 'My lines', enabled: false, mask,
      options: { interval: 50 }, pens: { contours: { color: '#ff0000', width: 0.4 } },
    });
    expect(back[1]).toMatchObject({ name: 'Ridge lines', enabled: true, mask: null });
  });

  it('a layer that overrides a pen-default option keeps it; one that does not leaves it absent', () => {
    const state = fresh();
    state.layers = [];
    state.layers.push(newLayer(state, 'hillshade-hatching', { options: { spacing: 0.9 } }));
    state.layers.push(newLayer(state, 'hillshade-hatching'));
    const back = restored(encodeState(state)).layers;
    expect(back[0].options.spacing).toBe(0.9);
    expect('spacing' in back[1].options).toBe(false);
    expect(back[1].options).toEqual(state.layers[1].options);
  });

  it('an unknown technique cannot be encoded', () => {
    const settings = { layers: [{ id: 'L1', technique: 'nope', name: 'x', enabled: true, options: {}, pens: {}, mask: null }] };
    expect(() => encodeSettings(settings, schema)).toThrow(LinkError);
  });

  it('decoded settings carry every schema key, layers and the id counter', () => {
    const settings = decodeSettings(encodeState(fresh()), schema);
    for (const key of schema.keys) expect(settings).toHaveProperty(key);
    expect(settings.nextLayerId).toBe(settings.layers.length + 1);
  });

  it('keys outside the schema are ignored', () => {
    const state = fresh();
    state.trackFiles = [{ name: 'x.gpx' }];
    state.presetId = 'swiss';
    expect(encodeSettings({ ...snapshotSettings(state).settings, extra: 1 }, schema))
      .toBe(encodeState(fresh()));
  });
});

describe('malformed payloads throw LinkError', () => {
  const valid = encodeState(busyState());
  const cases = {
    empty: '',
    'not base64url': '!!!',
    'base64 of non-deflate bytes': b64url([1, 2, 3, 4, 5, 6, 7, 8]),
    'deflated non-JSON': b64url(deflateSync(strToU8('not json at all'), { level: 9 })),
    truncated: valid.slice(0, -10),
    'technique index past the table': payloadOf({ L: [[999]] }),
    'key index past the table': payloadOf({ zz: 1 }),
    'JSON that is not an object': payloadOf([1, 2]),
    'layers that are not a list': payloadOf({ L: 5 }),
  };
  for (const [name, s] of Object.entries(cases)) {
    it(name, () => {
      expect(() => decodeSettings(s, schema)).toThrow(LinkError);
    });
  }
});

describe('newer builds and hostile payloads', () => {
  it('an index past a table is a NewerLinkError, a LinkError too', () => {
    for (const s of [payloadOf({ zz: 1 }), payloadOf({ L: [[999]] }), payloadOf({ L: [[0, { zz: 1 }]] })]) {
      expect(() => decodeSettings(s, schema)).toThrow(NewerLinkError);
      expect(() => decodeSettings(s, schema)).toThrow(LinkError);
    }
  });

  it('an index that is not one stays a plain LinkError', () => {
    expect(() => decodeSettings(payloadOf({ '!': 1 }), schema)).toThrow(LinkError);
    try {
      decodeSettings(payloadOf({ '!': 1 }), schema);
    } catch (e) {
      expect(e).not.toBeInstanceOf(NewerLinkError);
    }
  });

  it('a payload that inflates past the cap is refused, and a short one is not', () => {
    // A megabyte of one byte deflates to about a kilobyte: a decompression bomb.
    const bomb = b64url(deflateSync(strToU8(`{"a":"${'a'.repeat(1_000_000)}"}`), { level: 9 }));
    expect(bomb.length).toBeLessThan(20000);
    expect(() => decodeSettings(bomb, schema)).toThrow(LinkError);
    expect(() => decodeSettings(payloadOf({}), schema)).not.toThrow();
  });

  it('a pen colour that is not hex decodes to the default pen colour', () => {
    const idx = schema.techniques.findIndex((t) => t.name === 'contours');
    const slot = schema.techniques[idx].pens[0];
    for (const color of ['url(https://x)', '#abcd', 'abcdefg', 5]) {
      const layer = decodeSettings(payloadOf({ L: [[idx, {}, [[color, 0]]]] }), schema).layers[0];
      expect(layer.pens[slot].color, String(color)).toBe(schema.pen.color);
    }
  });

  it('colours with alpha are not shortened, and #rgb and #rrggbb are', () => {
    const state = fresh();
    state.layers = [newLayer(state, 'contours', { pens: { contours: { color: '#abc', width: 0.25 } } })];
    expect(restored(encodeState(state)).layers[0].pens.contours.color).toBe('#abc');
    state.layers[0].pens.contours.color = '#aabbccdd';
    expect(restored(encodeState(state)).layers[0].pens.contours.color).toBe(schema.pen.color);
  });
});

describe('an unknown paper is skipped, the rest applies', () => {
  it('leaves paper at its default', () => {
    const idx = schema.keys.indexOf('paper').toString(36);
    const hs = schema.keys.indexOf('heightScale').toString(36);
    const state = restored(payloadOf({ [idx]: 'B0-nonexistent', [hs]: 31 }));
    expect(state.paper).toBe(defaultState.paper);
    expect(state.heightScale).toBe(31);
  });
});
