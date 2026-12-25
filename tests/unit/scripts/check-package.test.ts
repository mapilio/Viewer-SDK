import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFallbacks, concernsMissing } from '../../../scripts/check-package.mjs';

const stubs: Record<string, { main: string; module: string; types: string }> = {
  'map/package.json': { main: '../dist/cjs/map.cjs', module: '../dist/esm/map.js', types: '../dist/types/entries/map.d.ts' },
  'locales/tr/package.json': { main: '../../dist/cjs/locales/tr.cjs', module: '../../dist/esm/locales/tr.js', types: '../../dist/types/locales/tr.d.ts' },
};
const packed = [
  ...Object.keys(stubs),
  'dist/cjs/map.cjs',
  'dist/esm/map.js',
  'dist/types/entries/map.d.ts',
  'dist/cjs/locales/tr.cjs',
  'dist/esm/locales/tr.js',
  'dist/types/locales/tr.d.ts',
];

const run = (names: string[], files = packed, changed = stubs): string[] => checkFallbacks(names, new Set(files), (file) => changed[file]!);

test('a folder per subpath that points into dist is accepted', () => {
  assert.deepEqual(run(['index', 'map', 'locales/tr']), []);
});

test('a missing folder, a missing target and a wrong target are reported', () => {
  assert.deepEqual(run(['core']), ['core/package.json is not in the package']);
  assert.deepEqual(run(['map'], packed.filter((file) => file !== 'dist/esm/map.js')), ['map/package.json "module" points at dist/esm/map.js, which is not in the package']);
  const moved = { ...stubs, 'map/package.json': { ...stubs['map/package.json']!, main: './dist/cjs/map.cjs' } };
  assert.deepEqual(run(['map'], packed, moved), ['map/package.json "main" points at map/dist/cjs/map.cjs, not at dist/cjs/map.cjs']);
});

test('messages about entries without a source file are left out', () => {
  const missing = ['index', 'react', 'locales/tr', 'mapilio-viewer.min.js'];
  const about = (...path: string[]) => concernsMissing(path, missing, ['core', 'locales/en']);
  assert.equal(about('exports', './react', 'import', 'types'), true);
  assert.equal(about('exports', '.', 'import', 'types'), true);
  assert.equal(about('module'), true);
  assert.equal(about('unpkg'), true);
  assert.equal(about('exports', './core', 'import', 'types'), false);
  assert.equal(about('exports', './locales/*', 'import', 'types'), false);
  assert.equal(about('repository'), false);
  assert.equal(concernsMissing(['exports', './locales/*'], ['locales/en', 'locales/tr'], ['core']), true);
});
