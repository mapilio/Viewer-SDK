import assert from 'node:assert/strict';
import { NAMES } from '../shared/names.mjs';

assert.equal(typeof document, 'undefined');
const before = Object.getOwnPropertyNames(globalThis);

const modules = {};
for (const [entry, names] of Object.entries(NAMES)) {
  modules[entry] = await import(entry);
  for (const name of names) assert.ok(modules[entry][name], `${name} of ${entry}`);
}

assert.deepEqual(Object.getOwnPropertyNames(globalThis), before);

const { formatUrlState, parseUrlState } = modules['@mapilio/viewer'];
assert.deepEqual(parseUrlState(formatUrlState({ target: '100042', view: { bearing: 90 } })), {
  target: '100042',
  view: { bearing: 90 },
});

const { staticProvider } = modules['@mapilio/viewer/providers'];
const provider = staticProvider({
  items: [{ id: 'a', lngLat: [-40.01, 30.02], url: 'https://pictures.example/a.jpg', width: 4096, height: 2048 }],
});
const image = await provider.getImage('a');
assert.equal(image.id, 'a');
assert.deepEqual(image.lngLat, [-40.01, 30.02]);
