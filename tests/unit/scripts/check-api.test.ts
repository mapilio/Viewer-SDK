import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { difference, reachable, snapshot } from '../../../scripts/check-api.mjs';

function declarations(t: TestContext, files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'viewer-types-'));
  t.after(() => rmSync(dir, { recursive: true }));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

test('the snapshot holds what the entries and the locales reach, in path order', (t) => {
  const dir = declarations(t, {
    'entries/map.d.ts': "export { attach } from '../map/adapter.js';\r\n",
    'entries/core.d.ts': "import '../types/geo.js';\nexport declare const view: import('../types/view.js').View;   \n",
    'entries/core.d.cts': 'export declare const copy: 1;\n',
    'map/adapter.d.ts': "import type { LngLat } from '../types/geo.js';\nexport declare function attach(at: LngLat): void;\n",
    'types/geo.d.ts': 'export type LngLat = [number, number];\n',
    'types/view.d.ts': 'export interface View { fov: number }\n\n\n',
    'locales/tr.d.ts': "import type { Strings } from '../types/strings.js';\nexport declare const tr: Strings;\n",
    'types/strings.d.ts': 'export type Strings = Record<string, string>;\n',
    'core/private.d.ts': 'export declare const hidden: 1;\n',
  });
  assert.equal(
    snapshot(dir),
    [
      '// ---- entries/core.d.ts ----',
      '',
      "import '../types/geo.js';",
      "export declare const view: import('../types/view.js').View;",
      '',
      '// ---- entries/map.d.ts ----',
      '',
      "export { attach } from '../map/adapter.js';",
      '',
      '// ---- locales/tr.d.ts ----',
      '',
      "import type { Strings } from '../types/strings.js';",
      'export declare const tr: Strings;',
      '',
      '// ---- map/adapter.d.ts ----',
      '',
      "import type { LngLat } from '../types/geo.js';",
      'export declare function attach(at: LngLat): void;',
      '',
      '// ---- types/geo.d.ts ----',
      '',
      'export type LngLat = [number, number];',
      '',
      '// ---- types/strings.d.ts ----',
      '',
      'export type Strings = Record<string, string>;',
      '',
      '// ---- types/view.d.ts ----',
      '',
      'export interface View { fov: number }',
      '',
    ].join('\n'),
  );
});

test('files that no folder leads to are left out', (t) => {
  const dir = declarations(t, {
    'entries/core.d.ts': "export * from '../types/geo.js';\n",
    'locales/tr.d.ts': "export * from '../types/strings.js';\n",
    'types/geo.d.ts': '',
    'types/strings.d.ts': '',
    'core/internal.d.ts': "import '../types/geo.js';\n",
  });
  const names = [...reachable(dir, ['entries', 'locales', 'nothing']).keys()].map((path) => path.slice(dir.length + 1));
  assert.deepEqual(names.sort(), ['entries/core.d.ts', 'locales/tr.d.ts', 'types/geo.d.ts', 'types/strings.d.ts']);
});

test('a specifier without a declaration file is an error', (t) => {
  const dir = declarations(t, { 'entries/core.d.ts': "export * from '../types/lost.js';\n" });
  assert.throws(() => snapshot(dir), /entries\/core\.d\.ts refers to \.\.\/types\/lost\.js/);
});

test('without a build the snapshot is empty', (t) => {
  assert.equal(snapshot(declarations(t, {})), '');
});

test('equal texts have no difference, whatever their line endings', () => {
  assert.equal(difference('a\nb\n', 'a\r\nb  \r\n\r\n'), null);
});

test('the first difference names its place and both sides', () => {
  const recorded = '// ---- a.d.ts ----\none\n// ---- b.d.ts ----\ntwo\nthree\nfour\n';
  assert.equal(difference(recorded, recorded.replace('three', 'drei')), 'line 5, in b.d.ts\n- three\n+ drei');
  assert.equal(difference(recorded, recorded.replace('three\n', 'three\nnew\n')), 'line 6, in b.d.ts\n+ new');
  assert.equal(difference(recorded, recorded.replace('four\n', '')), 'line 6, in b.d.ts\n- four');
  assert.equal(difference('', 'x\ny\nz', 2), 'line 1\n- \n+ x\n+ y\n+ ... 1 more');
});
