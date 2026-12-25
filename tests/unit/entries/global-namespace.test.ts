import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { globalBuild } from '../../../scripts/build.mjs';
import { mergeGlobal, registerLocale } from '../../../src/entries/global-namespace.ts';
import { version } from '../../../src/shared/version.ts';

type Page = { mapilio?: Record<string, unknown> & { locales?: Record<string, object> } };

function page(t: TestContext, present?: unknown): { page: Page; warnings: string[] } {
  const warnings: string[] = [];
  t.mock.method(console, 'warn', (message: string) => warnings.push(message));
  if (present !== undefined) Object.assign(globalThis, { mapilio: present });
  t.after(() => Reflect.deleteProperty(globalThis, 'mapilio'));
  return { page: globalThis as Page, warnings };
}

async function script(entry: string, release: string): Promise<string> {
  const { outputFiles } = await build({
    ...globalBuild(entry),
    define: { __VIEWER_VERSION__: JSON.stringify(release) },
    sourcemap: false,
    write: false,
  });
  return outputFiles![0]!.text;
}

test('scripts of one version add to one object', (t) => {
  const { page: window, warnings } = page(t);
  mergeGlobal({ one: 1 });
  const first = window.mapilio;
  registerLocale('en', { key: 'text' });
  mergeGlobal({ two: 2 });
  registerLocale('tr', { key: 'metin' });
  assert.equal(window.mapilio, first);
  assert.deepEqual(window.mapilio, { version, one: 1, two: 2, locales: { en: { key: 'text' }, tr: { key: 'metin' } } });
  assert.deepEqual(warnings, []);
});

test('a name keeps its first value', (t) => {
  const { page: window } = page(t);
  mergeGlobal({ one: 1 });
  mergeGlobal({ one: 'other', version: 'other' });
  assert.deepEqual(window.mapilio, { version, one: 1 });
});

test('the script with the viewer replaces what a smaller one brought, once', (t) => {
  const { page: window } = page(t);
  mergeGlobal({ CoreViewer: 'core', Marker: 'core' });
  mergeGlobal({ Viewer: 'full', Marker: 'full', Overlay: 'full' });
  assert.deepEqual(window.mapilio, { version, CoreViewer: 'core', Viewer: 'full', Marker: 'full', Overlay: 'full' });
  mergeGlobal({ CoreViewer: 'late', Marker: 'late' });
  mergeGlobal({ Viewer: 'again', Marker: 'again', Overlay: 'again' });
  assert.deepEqual(window.mapilio, { version, CoreViewer: 'core', Viewer: 'full', Marker: 'full', Overlay: 'full' });
});

for (const [name, present] of Object.entries({
  'an object of the page': { one: 0 },
  'an object that only claims the version': { version },
  'a value of another kind': 'text',
})) {
  test(`${name} is replaced with one warning`, (t) => {
    const { page: window, warnings } = page(t, present);
    mergeGlobal({ two: 2 });
    mergeGlobal({ three: 3 });
    assert.deepEqual(window.mapilio, { version, two: 2, three: 3 });
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /something else/);
  });
}

test('null counts as nothing', (t) => {
  const { page: window, warnings } = page(t, null);
  mergeGlobal({ one: 1 });
  assert.deepEqual(window.mapilio, { version, one: 1 });
  assert.deepEqual(warnings, []);
});

test('built scripts of two releases do not mix', async () => {
  const [locale, embed, map] = await Promise.all([
    script('src/locales/en.ts', '1.0.0'),
    script('src/entries/global-embed.ts', '1.0.0'),
    script('src/entries/global-map.ts', '1.1.0'),
  ]);
  const warnings: string[] = [];
  const window: Page = {};
  Object.assign(window, { window, console: { warn: (message: string) => warnings.push(message) } });

  runInNewContext(locale, window);
  runInNewContext(embed, window);
  const old = window.mapilio;
  assert.deepEqual(Object.keys(old!).sort(), ['ViewerError', 'connectEmbed', 'createEmbed', 'isViewerError', 'locales', 'version']);
  assert.equal(old!.version, '1.0.0');
  assert.deepEqual(warnings, []);

  runInNewContext(map, window);
  assert.deepEqual(Object.keys(window.mapilio!).sort(), ['attachMap', 'version']);
  assert.equal(window.mapilio!.version, '1.1.0');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /1\.0\.0.*1\.1\.0/);
  assert.equal(Object.keys(old!).length, 6);
});

test('the classes of the viewer belong together in any order of the scripts', async () => {
  const [core, full] = await Promise.all([
    script('src/entries/global-core.ts', '1.0.0'),
    script('src/entries/global.ts', '1.0.0'),
  ]);
  for (const order of [[core, full], [full, core]]) {
    const window: Page = {};
    for (const code of order) runInNewContext(code, window);
    const { CoreViewer, Marker, Overlay } = window.mapilio as Record<string, new () => unknown>;
    assert.ok(CoreViewer);
    assert.ok(Marker!.prototype instanceof Overlay!);
  }
});

test('the viewer script registers the element once', async () => {
  const code = await script('src/entries/global.ts', '1.0.0');
  const defined = new Map<string, unknown>();
  const customElements = {
    get: (name: string) => defined.get(name),
    define: (name: string, value: unknown) => {
      assert.equal(defined.has(name), false);
      defined.set(name, value);
    },
  };
  const window: Page & Record<string, unknown> = { customElements, HTMLElement: class {} };
  runInNewContext(code, window);
  runInNewContext(code, window);
  assert.deepEqual([...defined.keys()], ['mapilio-viewer']);
  assert.equal(window.mapilio!.MapilioViewerElement, defined.get('mapilio-viewer'));
});
