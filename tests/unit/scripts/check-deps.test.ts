import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check, RULES } from '../../../scripts/check-deps.mjs';

const targets = (file: string, text: string): (string | null)[] => check([[file, text]]).map((p) => p.target);

test('a folder may import itself and what its rule lists', () => {
  assert.deepEqual(targets('core/gl/renderer.ts', "import { a } from './program.ts';\nimport type { View } from '../../types/view.ts';\nimport { clamp } from '../../shared/angles.ts';"), []);
  assert.deepEqual(targets('nav/graph.ts', "import { basis } from '../core/math/mat3.ts';"), []);
  assert.deepEqual(targets('overlays/box.ts', "import type { SceneItem } from '../core/scene/items.ts';"), []);
  assert.deepEqual(targets('embed/frame.ts', "import { parse } from './protocol.ts';\nimport { Viewer } from '../viewer/viewer.ts';"), []);
});

test('imports against the layering are reported', () => {
  assert.deepEqual(targets('core/viewer.ts', "import { NavIndex } from '../nav/nav2.ts';"), ['nav/nav2.ts']);
  assert.deepEqual(targets('nav/graph.ts', "import { Renderer } from '../core/gl/renderer.ts';"), ['core/gl/renderer.ts']);
  assert.deepEqual(targets('overlays/box.ts', "import { Stage } from '../core/scene/stage.ts';"), ['core/scene/stage.ts']);
  assert.deepEqual(targets('shared/lru.ts', "import { basis } from '../core/math/mat3.ts';"), ['core/math/mat3.ts']);
  assert.deepEqual(targets('element/element.ts', "import { mount } from '../ui/ui.ts';"), ['ui/ui.ts']);
  assert.deepEqual(targets('map/adapter.ts', "const v = await import('../viewer/viewer.ts');"), ['viewer/viewer.ts']);
});

test('single files can be stricter than their folder', () => {
  assert.deepEqual(targets('embed/protocol.ts', "import { Viewer } from '../viewer/viewer.ts';"), ['viewer/viewer.ts']);
  assert.deepEqual(targets('embed/client.ts', "import { parse } from './protocol.ts';\nimport { frame } from './frame.ts';"), ['embed/frame.ts']);
});

test('every spelling of an import counts, except in a comment', () => {
  assert.deepEqual(targets('shared/lru.ts', 'const page = import(`../core/page.ts`);'), ['core/page.ts']);
  assert.deepEqual(targets('shared/lru.ts', "/* a note */ import '../core/page.ts';"), ['core/page.ts']);
  assert.deepEqual(targets('shared/lru.ts', "// import '../core/page.ts';\n/**\n * import '../ui/ui.ts';\n */\nexport {};"), []);
});

test('source files are .ts files', () => {
  assert.deepEqual(targets('shared/extra.mts', ''), [null]);
  assert.deepEqual(targets('ui/panel.tsx', ''), [null]);
});

test('a file outside the known folders is reported', () => {
  assert.deepEqual(targets('misc/thing.ts', ''), [null]);
});

test('the string types take their keys from the English table', () => {
  assert.deepEqual(targets('types/strings.ts', "import type { en } from '../locales/en.ts';\nimport type { LngLat } from './geo.ts';"), []);
  assert.deepEqual(targets('types/strings.ts', "import type { tr } from '../locales/tr.ts';"), ['locales/tr.ts']);
  assert.deepEqual(targets('types/options.ts', "import type { en } from '../locales/en.ts';"), ['locales/en.ts']);
});

test('packages are not part of the layering', () => {
  assert.deepEqual(targets('types/react.ts', "import type * as React from 'react';"), []);
});

test('each folder may import from these and no others', () => {
  const every = ['types', 'shared', 'core', 'nav', 'data', 'overlays', 'ui', 'locales', 'viewer', 'element', 'react', 'embed', 'map'];
  assert.deepEqual(RULES, {
    types: [],
    'types/strings.ts': ['types', 'locales/en.ts'],
    shared: ['types'],
    core: ['types', 'shared'],
    nav: ['types', 'shared', 'core/math'],
    data: ['types', 'shared', 'nav'],
    overlays: ['types', 'shared', 'core/math', 'core/scene/items.ts'],
    locales: ['types'],
    ui: ['types', 'shared', 'locales'],
    viewer: ['types', 'shared', 'core', 'nav', 'data', 'overlays', 'ui', 'locales'],
    element: ['types', 'shared', 'viewer', 'embed/protocol.ts'],
    react: ['types', 'shared', 'viewer', 'embed/protocol.ts'],
    embed: ['types', 'shared', 'viewer'],
    'embed/page': ['types', 'shared', 'locales', 'viewer', 'embed'],
    'embed/protocol.ts': ['types', 'shared'],
    'embed/client.ts': ['types', 'shared', 'embed/protocol.ts'],
    map: ['types', 'shared'],
    entries: every,
  });
});
