import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NAMES } from '../shared/names.mjs';

const { version } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));

export default async function test({ context, url }) {
  const page = await context.newPage();
  const warnings = [];
  page.on('console', (message) => {
    if (message.type() === 'warning' && /mapilio/.test(message.text())) warnings.push(message.text());
  });

  const open = async (name) => {
    await page.goto(`${url}/${name}.html`);
    return page.evaluate(() => ({
      names: Object.keys(mapilio),
      version: mapilio.version,
      turkish: mapilio.locales?.tr['Viewer.Label'],
    }));
  };
  const includes = (names, ...entries) => {
    for (const name of entries.flatMap((entry) => NAMES[entry])) assert.ok(names.includes(name), name);
  };

  const viewer = await open('viewer');
  assert.equal(viewer.version, version);
  includes(viewer.names, '@mapilio/viewer', '@mapilio/viewer/element');
  includes(viewer.names, '@mapilio/viewer/providers', '@mapilio/viewer/map');
  assert.ok(viewer.turkish);
  assert.ok(await page.evaluate(() => customElements.get('mapilio-viewer') === mapilio.MapilioViewerElement));
  await page.evaluate(useViewer);
  await page.evaluate(useElement);

  const core = await open('core');
  assert.equal(core.version, version);
  includes(core.names, '@mapilio/viewer/core');
  assert.ok(core.names.includes('stac') && core.names.includes('mapilioApi'));
  assert.ok(!core.names.includes('Viewer'));
  await page.evaluate(useCore);

  const both = await open('both');
  includes(both.names, '@mapilio/viewer', '@mapilio/viewer/core');
  assert.ok(await page.evaluate(() => mapilio.Marker.prototype instanceof mapilio.Overlay));
  assert.deepEqual(await page.evaluate(useOwnPictures), ['a', 'b']);

  const embed = await open('embed');
  assert.equal(embed.version, version);
  includes(embed.names, '@mapilio/viewer/embed');
  assert.ok(!embed.names.includes('Viewer'));
  await page.evaluate(useEmbed);

  assert.deepEqual(warnings, []);
}

async function useOwnPictures() {
  const provider = mapilio.staticProvider({
    items: [
      { id: 'a', lngLat: [29.01, 41.02], url: '/tour/a.jpg', bearing: 90 },
      { id: 'b', lngLat: [29.0101, 41.02], url: '/tour/b.jpg', bearing: 90 },
    ],
  });
  const { links } = await provider.getLinks('a');
  return ['a', links[0].imageId];
}

async function useViewer() {
  const container = document.getElementById('street');
  const viewer = new mapilio.Viewer({ container });
  await viewer.ready;
  if (!viewer.element.shadowRoot) throw new Error('The viewer has no shadow root');
  viewer.destroy();
  if (container.childElementCount) throw new Error('destroy() left something in the container');
}

async function useElement() {
  const element = new mapilio.MapilioViewerElement();
  document.body.append(element);
  const viewer = await element.whenReady();
  if (viewer !== element.viewer || !element.shadowRoot) throw new Error('The element has no viewer');
  element.remove();
}

async function useCore() {
  const core = new mapilio.CoreViewer({ container: 'street' });
  await core.ready;
  core.destroy();
}

async function useEmbed() {
  const error = await mapilio.connectEmbed(document.createElement('iframe')).then(
    () => new Error('Connected to an empty frame'),
    (reason) => reason,
  );
  if (error.code !== 'invalid_options') throw error;
}
