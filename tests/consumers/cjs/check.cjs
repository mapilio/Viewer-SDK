const assert = require('node:assert/strict');
const manifest = require('@mapilio/viewer/package.json');
const { isViewerError, parseUrlState, version, ViewerError } = require('@mapilio/viewer');

async function main() {
  const { NAMES } = await import('../shared/names.mjs');

  assert.equal(version, manifest.version);

  for (const [entry, names] of Object.entries(NAMES)) {
    const exported = require(entry);
    for (const name of names) assert.ok(exported[name], `${name} of require('${entry}')`);
    if (exported.ViewerError) assert.equal(exported.ViewerError, ViewerError, entry);
  }

  assert.deepEqual(parseUrlState('image=100042&bearing=370'), { target: '100042', view: { bearing: 10 } });

  const other = await import('@mapilio/viewer');
  assert.notEqual(other.ViewerError, ViewerError);
  assert.ok(isViewerError(new other.ViewerError('network')));

  const { mapilio } = require('@mapilio/viewer/providers');
  assert.equal(mapilio().capabilities.links, 'client');
}

main();
