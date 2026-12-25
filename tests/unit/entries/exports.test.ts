import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { ViewerError as ViewerErrorType } from '../../../src/entries/core.ts';
import { mapilioSource, ViewerError } from '../../../src/entries/core.ts';
import * as index from '../../../src/entries/index.ts';

const src = new URL('../../../src/', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, src), 'utf8');

const embed = ['ViewerError', 'connectEmbed', 'createEmbed', 'isViewerError'];
const map = ['attachMap'];
const core = [
  'CoreViewer',
  'CustomLayer',
  'Marker',
  'ViewerError',
  'isViewerError',
  'mapilioFileUrl',
  'mapilioSource',
];
const providers = [
  'ViewerError',
  'isViewerError',
  'mapilio',
  'mapilioApi',
  'stac',
  'staticProvider',
  'withClientGraph',
];
const viewer = [
  'Box',
  'CustomLayer',
  'DetectionsLayer',
  'GeoJsonLayer',
  'Marker',
  'Overlay',
  'Polygon',
  'Polyline',
  'Viewer',
  'ViewerError',
  'applyUrlState',
  'formatUrlState',
  'isViewerError',
  'parseUrlState',
  'version',
];

const entries: Record<string, string[]> = {
  index: viewer,
  core,
  providers,
  element: ['MapilioViewerElement', 'ViewerError', 'isViewerError'],
  react: ['MapilioViewer', 'ViewerError', 'isViewerError'],
  map,
  embed,
  global: [...viewer, 'MapilioViewerElement', 'mapilio', 'staticProvider', 'withClientGraph'].sort(),
  'global-core': core,
  'global-providers': ['ViewerError', 'isViewerError', 'mapilioApi', 'stac'],
  'global-map': map,
  'global-embed': embed,
  'global-namespace': ['mergeGlobal', 'registerLocale'],
};

for (const [name, names] of Object.entries(entries)) {
  test(`${name} loads without a DOM and exports its names`, async () => {
    for (const global of ['window', 'document', 'HTMLElement', 'customElements']) assert.equal(global in globalThis, false);
    const module: Record<string, unknown> = await import(new URL(`entries/${name}.ts`, src).href);
    assert.deepEqual(Object.keys(module).sort(), names);
    for (const key of names) assert.notEqual(module[key], undefined, key);
    assert.equal('mapilio' in globalThis, false);
  });
}

for (const file of readdirSync(new URL('locales/', src))) {
  test(`locales/${file} exports its table by name and as the default`, async () => {
    const module: Record<string, unknown> = await import(new URL(`locales/${file}`, src).href);
    const name = file.slice(0, -3).replace(/-/g, '');
    assert.deepEqual(Object.keys(module).sort(), ['default', name].sort());
    assert.equal(module.default, module[name]);
  });
}

test('a class is the same one in every entry', async () => {
  const { MapilioViewerElement, ...element } = await import('../../../src/entries/element.ts');
  const others = [
    await import('../../../src/entries/core.ts'),
    await import('../../../src/entries/providers.ts'),
    await import('../../../src/entries/react.ts'),
    await import('../../../src/entries/embed.ts'),
    element,
  ];
  for (const other of others) assert.equal(other.ViewerError, index.ViewerError);
  assert.equal(others[0] && 'Marker' in others[0] && others[0].Marker, index.Marker);
  assert.equal(Object.getPrototypeOf(index.Marker), index.Overlay);
  assert.equal((await import('../../../src/entries/global.ts')).MapilioViewerElement, MapilioViewerElement);
});

test('the shared exports work from an entry', () => {
  const error: ViewerErrorType = new ViewerError('timeout');
  assert.ok(index.isViewerError(error));
  assert.equal(index.parseUrlState('image=100042').target, '100042');
  assert.equal(mapilioSource({ hash: 'hash', filename: 'file.jpg', width: 2048, height: 1024 }).key, 'hash/file.jpg');
});

const declarations = new Map<string, string>();
for (const file of readdirSync(new URL('types/', src))) {
  const text = read(`types/${file}`)
    .replace(/\/\*[^]*?\*\/|\/\/.*/g, '')
    .replace(/'[^'\n]*'/g, "''");
  for (const part of text.split(/^(?=export )/m)) {
    const name = /^export (?:interface|type) (\w+)/.exec(part)?.[1];
    if (name) declarations.set(name, part);
  }
}

const internal = (name: string): boolean => /Constructor$|^ViewerApi$/.test(name);

function exportedTypes(entry: string): Set<string> {
  const text = read(`entries/${entry}.ts`);
  const names = new Set<string>();
  for (const [, list = ''] of text.matchAll(/^export (?:type )?\{([^}]*)\}/gm)) {
    for (const name of list.match(/\w+/g) ?? []) if (declarations.has(name)) names.add(name);
  }
  for (const [, name = ''] of text.matchAll(/^export interface (\w+) extends/gm)) names.add(name);
  for (const [, from = ''] of text.matchAll(/^export \* from '\.\/([\w-]+)\.ts'/gm)) for (const name of exportedTypes(from)) names.add(name);
  return names;
}

for (const name of ['index', 'core', 'providers', 'element', 'react', 'map', 'embed']) {
  test(`${name} exports every type its types refer to`, () => {
    const exported = exportedTypes(name);
    assert.ok(exported.size > 30);
    const missing = new Set<string>();
    for (const type of exported) {
      assert.equal(internal(type), false, type);
      const text = (declarations.get(type) ?? '') + (declarations.get(`${type}Constructor`) ?? '');
      for (const word of text.match(/\b[A-Z]\w*/g) ?? []) {
        if (declarations.has(word) && !internal(word) && !exported.has(word)) missing.add(word);
      }
    }
    assert.deepEqual([...missing], []);
  });
}

test('every published type is exported somewhere', () => {
  const exported = new Set(['index', 'providers', 'element', 'react', 'map', 'embed'].flatMap((name) => [...exportedTypes(name)]));
  assert.deepEqual([...declarations.keys()].filter((name) => !internal(name) && !exported.has(name)), []);
});

test('the embed client imports no viewer code', () => {
  const files = new Set(['entries/embed.ts']);
  for (const file of files) {
    for (const [, from = ''] of read(file).matchAll(/^(?:import|export) (?!type)[^;]*? from '(\.[^']+)'/gm)) {
      files.add(new URL(from, new URL(file, src)).href.slice(src.href.length));
    }
  }
  assert.ok(files.has('embed/client.ts'));
  assert.deepEqual([...files].filter((file) => !/^(?:entries|embed|shared|types)\//.test(file)), []);
});
