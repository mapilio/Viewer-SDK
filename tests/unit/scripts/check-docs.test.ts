import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  anchorsOf,
  blocksOf,
  checkMarkedSizes,
  checkSizes,
  deadLinks,
  diagnosticsOf,
  forbiddenWords,
  linksOf,
  missingNames,
  programsOf,
  publicNames,
  scriptsOf,
  syntaxError,
  wrongAttributes,
} from '../../../scripts/check-docs.mjs';

const lines = (...text: string[]): string => text.join('\n');

test('blocks have their language, their first line and what the comment above them says', () => {
  const page = lines('# A', '```ts', 'let a = 1;', '```', '', '<!-- continues -->', '```js title="x"', 'a();', '', 'b();', '```', '<!-- skip: a sketch -->', '~~~html', '```', '~~~', '```', 'plain', '```');
  assert.deepEqual(
    blocksOf(page).map(({ language, line, code, continues, skip }) => [language, line, code, continues, skip]),
    [
      ['ts', 3, 'let a = 1;', false, null],
      ['js', 8, 'a();\n\nb();', true, null],
      ['html', 14, '```', false, 'a sketch'],
      ['', 17, 'plain', false, null],
    ],
  );
});

test('a block in a list loses the indentation of the list', () => {
  assert.equal(blocksOf(lines('- x', '  ```js', '  if (a) {', '    b();', '  }', '  ```'))[0]!.code, lines('if (a) {', '  b();', '}'));
});

test('anchors are those of GitHub', () => {
  const page = lines('# The `view` event, twice', '## Same', '## Same', '### [Linked](a.md) & more', '```', '# no heading', '```', '<a id="own"></a>');
  assert.deepEqual([...anchorsOf(page)], ['the-view-event-twice', 'same', 'same-1', 'linked--more', 'own']);
});

test('links are found with their lines, and not in code or comments', () => {
  const page = lines('[a](b.md) `[no](c.md)`', '', '![p](p.jpg "title")', '```', '[no](d.md)', '```', '<!-- [no](e.md) -->', '[ref]: f.md#g', '<img src="h.png">');
  assert.deepEqual(linksOf(page), [
    { target: 'b.md', line: 1 },
    { target: 'p.jpg', line: 3 },
    { target: 'f.md#g', line: 8 },
    { target: 'h.png', line: 9 },
  ]);
});

test('a link has to lead to a file, and an anchor to a heading', () => {
  const files: Record<string, string> = { 'docs/b.md': '# Here', 'README.md': '# Top' };
  const dead = (text: string): string[] => deadLinks('docs/a.md', text, (path) => files[path] ?? null).map(({ line, message }) => `${line} ${message}`);
  assert.deepEqual(dead('# Own\n[a](b.md) [a](b.md#here) [a](#own) [a](../README.md#top) [a](https://example.org/x)'), []);
  assert.deepEqual(dead('[a](c.md)\n[a](b.md#gone) [a](#gone)'), ['1 there is no c.md', '2 there is no heading for #gone in docs/b.md', '2 there is no heading for #gone']);
  assert.deepEqual(dead('[a](../../out.md) [a](/b.md)'), ['1 there is no ../../out.md', '1 there is no /b.md']);
  assert.deepEqual(dead('[a](https://github.com/mapilio/Viewer-SDK/blob/main/docs/b.md#here) [a](https://github.com/mapilio/Viewer-SDK/blob/main/gone.ts)'), ['1 there is no https://github.com/mapilio/Viewer-SDK/blob/main/gone.ts']);
});

test('what belongs to one machine is reported, and localhost is not', () => {
  assert.deepEqual(forbiddenWords('http://localhost:5173 and 127.0.0.1\nversion 1.10.0.1 at 210.0.0.1'), []);
  assert.deepEqual(forbiddenWords('a\nhttp://192.168.1.4/x').map(({ line }) => line), [2]);
  assert.equal(forbiddenWords(['', 'tmp', 'x'].join('/')).length, 1);
});

test('keys are reported, and ids of images that are not for samples', () => {
  assert.deepEqual(forbiddenWords(['ghp', 'a'.repeat(36)].join('_')).map(({ message }) => message), ['there is a key']);
  assert.equal(forbiddenWords(['-----BEGIN', 'PRIVATE KEY-----'].join(' ')).length, 1);
  assert.deepEqual(forbiddenWords('image=7490662&x "7490663" moveTo(4131938) 827519. #123456 13.400123 900000010 1234567890 1,234,567'), []);
  assert.deepEqual(forbiddenWords('a\nmoveTo(1234567)\nimage="7490664"').map(({ line }) => line), [2, 3]);
});

test('the attributes of the element are those that exist, with values that can be read', () => {
  assert.deepEqual(wrongAttributes('<mapilio-viewer image="7490662" theme=\'dark\' autoplay controls="scrubber -share" class="a" data-x="1">'), []);
  assert.deepEqual(wrongAttributes(lines('<!-- <mapilio-viewer no> -->', '<mapilio-viewer', '  imge="1" theme="drak">')), [
    { line: 2, message: '<mapilio-viewer> has no attribute imge' },
    { line: 2, message: 'theme cannot be "drak"' },
  ]);
});

test('scripts of html have their kind and their line', () => {
  const page = lines('<script src="a.js"></script>', '<!-- <script>no</script> -->', '<script type="module">', 'await 1;', '</script>', '<script type="importmap">{}</script><script type="text/x-other"></script>');
  assert.deepEqual(scriptsOf(page).map(({ kind, line }) => [kind, line]), [['script', 1], ['module', 3], ['json', 6], ['other', 6]]);
});

test('mistakes in scripts have a line', async () => {
  assert.equal(await syntaxError('await 1;\nexport {};', 'module'), null);
  assert.equal(await syntaxError('const a = <b>c</b>;', 'jsx'), null);
  assert.equal((await syntaxError('let a;\nawait 1;', 'script'))?.line, 2);
  assert.equal((await syntaxError('let a;\nlet b = ;', 'module'))?.line, 2);
  assert.equal((await syntaxError('let a;\nlet b = <i>;', 'jsx'))?.line, 2);
  assert.notEqual(await syntaxError('{ a: 1 }', 'json'), null);
});

test('blocks that belong together are one program, and lines lead back to the page', () => {
  const page = lines('```ts', 'const a = 1;', '```', 'text', '<!-- continues -->', '```tsx', 'const b = <i>{a}</i>;', '```', '```js', 'alone();', '```', '```js', "import '@mapilio/viewer/element';", '```');
  const [first, second, third, ...rest] = programsOf(page);
  assert.equal(first!.code, 'const a = 1;\nconst b = <i>{a}</i>;');
  assert.equal(first!.extension, 'tsx');
  assert.deepEqual([1, 2].map(first!.lineOf), [2, 7]);
  assert.deepEqual([second!.code, second!.isPart, third!.isPart], ['alone();', true, false]);
  assert.deepEqual(rest, []);
});

test('each script in a block of html is a program of its own', () => {
  const page = lines('```html', '<script src="mapilio-viewer.min.js"></script>', '<script>', 'first();', '</script>', '```', '```html', '<script src="other.js"></script><script type="module">', 'second();', '</script>', '```', '<!-- skip: a sketch -->', '```html', '<script>third();</script>', '```');
  const programs = programsOf(page);
  assert.deepEqual(programs.map(({ code, isPart, hasGlobals }) => [code.trim(), isPart, hasGlobals]), [['first();', false, false], ['second();', true, true]]);
  assert.deepEqual(programs.map(({ lineOf }) => lineOf(2)), [4, 9]);
});

test('the output of the compiler is told in lines of the page', () => {
  const files = new Map([['ts/0.ts', { path: 'docs/a.md', lineOf: (line: number) => line + 10 }], ['js/1.js', { path: 'docs/b.md', lineOf: (line: number) => line }], ['ts/2.ts', { path: 'docs/c.md', lineOf: (line: number) => line, foreign: true, hasGlobals: true }]]);
  const output = lines(
    "ts/0.ts(2,5): error TS2339: Property 'x' does not exist on type 'Viewer'.",
    "ts/0.ts(3,5): error TS2307: Cannot find module './App.tsx' or its corresponding type declarations.",
    "js/1.js(4,5): error TS2339: Property 'value' does not exist on type 'Element'.",
    "ts/2.ts(1,5): error TS2347: Untyped function calls may not accept type arguments.",
    "ts/2.ts(2,5): error TS2304: Cannot find name 'other'.",
  );
  assert.deepEqual(diagnosticsOf(output, files), [{ file: 'docs/a.md', line: 12, message: "Property 'x' does not exist on type 'Viewer'. (TS2339)" }]);
});

const API = lines(
  '// ---- entries/index.d.ts ----',
  "export { version } from '../shared/version.js';",
  'export declare const Box: {};',
  "export type { Pose, View as Look } from '../types/index.js';",
  '// ---- entries/global.d.ts ----',
  "export { hidden } from './index.js';",
  '// ---- types/image.d.ts ----',
  'export interface Pose {',
  '    /** Text with a word: in it. */',
  '    readonly bearing: number;',
  '    turn?(by: number): void;',
  '    inner: {',
  '        deep: number;',
  '    };',
  '}',
);

test('the exports of the entries and the members of interfaces are the public names', () => {
  const { names, members } = publicNames(API);
  assert.deepEqual(names, ['Box', 'Look', 'Pose', 'version']);
  assert.deepEqual(members.get('Pose'), ['bearing', 'turn', 'inner']);
  assert.deepEqual(missingNames(API, '`version` `Box` `Look` `Pose`: `bearing`, `turning`'), ['Pose.turn', 'Pose.inner']);
  assert.deepEqual(missingNames(API, '`version` `Boxes` `Look`'), ['Box', 'Pose']);
});

test('the stated sizes may be two percent off', () => {
  const rows = [
    { name: 'index', raw: 200_000, gzip: 88_000, brotli: 77_000 },
    { name: 'mapilio-viewer.min.js', raw: 220_000, gzip: 92_000, brotli: 81_000 },
    { name: 'embed-client', raw: 5700, gzip: 2900, brotli: 2600 },
  ];
  const table = (...rest: string[]): string => lines('text', '<!-- sizes -->', '| Import | minified | gzip |', '|---|---|---|', ...rest, '<!-- /sizes -->');
  assert.equal(checkSizes('no table', rows), null);
  assert.deepEqual(checkSizes(table('| `@mapilio/viewer` | 200 kB | 88.9 kB |', '| `mapilio-viewer.min.js` | 220 kB | 89.8 KiB |', '| `@mapilio/viewer/embed` | 5,700 B | 2.9 kB |'), rows), []);
  assert.deepEqual(checkSizes(table('| `@mapilio/viewer` | 200 kB | 91 kB |', '| `gone.js` | 1 kB | 1 kB |'), rows), [
    { line: 5, message: 'index is 88.0 kB gzip, not 91 kB' },
    { line: 6, message: 'no entry or file of the build is called gone.js' },
  ]);
  assert.deepEqual(checkSizes(table('| `@mapilio/viewer` | 200 kB | 88 kB |'), rows, ['@mapilio/viewer', '@mapilio/viewer/map']), [{ line: 2, message: 'the size table has no row for @mapilio/viewer/map' }]);
});

test('a size with a mark behind it is compared wherever it stands', () => {
  const rows = [{ name: 'core', raw: 110_000, gzip: 39_000, brotli: 35_000 }];
  assert.deepEqual(checkMarkedSizes('It has 39.1 kB<!-- size: core -->, or | 39,061<!-- size: core --> |, and 12 kB of something.', rows), []);
  assert.deepEqual(checkMarkedSizes('It has\n19.1 kB<!-- size: core --> and 1 kB<!-- size: gone -->', rows), [
    { line: 2, message: 'core is 39.0 kB gzip, not 19.1 kB' },
    { line: 2, message: 'size-budget.json has no gone' },
  ]);
});
