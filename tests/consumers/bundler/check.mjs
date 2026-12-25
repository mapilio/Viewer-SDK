import assert from 'node:assert/strict';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import { en } from '@mapilio/viewer/locales/en';
import { rollup } from 'rollup';
import { NAMES } from '../shared/names.mjs';

const expected = ['MODULE_LEVEL_DIRECTIVE', 'EMPTY_BUNDLE'];

async function bundle(name) {
  const build = await rollup({
    input: `src/${name}.js`,
    external: ['react'],
    plugins: [nodeResolve({ browser: true })],
    onwarn: (warning) => {
      if (!expected.includes(warning.code)) throw new Error(warning.message);
    },
  });
  const { output } = await build.write({ dir: `out/${name}`, format: 'es' });
  return output.map((chunk) => chunk.code ?? '').join('\n');
}

await bundle('all');
const all = await import('./out/all/all.js');
for (const [entry, names] of Object.entries(NAMES)) {
  const exported = all[entry.replace('@mapilio/viewer', 'viewer').replaceAll('/', '_')];
  for (const name of names) assert.ok(exported[name], `${name} of ${entry}`);
}

const core = await bundle('core');
const viewer = await bundle('viewer');

const markers = {
  'default UI': '--mv-control-size',
  'default provider': 'geo.mapilio.com',
  'string table': en['Control.North'],
};
for (const [part, marker] of Object.entries(markers)) {
  assert.ok(!core.includes(marker), `The core entry brings the ${part}`);
  assert.ok(viewer.includes(marker), `The marker of the ${part} is out of date`);
}

assert.match(await bundle('element'), /customElements\.define/);
assert.equal((await bundle('unused')).trim(), '');
