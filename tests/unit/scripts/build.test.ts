import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { build } from 'esbuild';
import { behindClasses } from '../../../scripts/check-dist.mjs';
import { bundler, compile, globalBuild, inlineGl, internalNames, minifyCss, minifyGlsl, MODULES, outsideNames, present, shared, shortNames } from '../../../scripts/build.mjs';

test('shader source is squeezed without changing its meaning', () => {
  const source = `#version 300 es
    precision highp float; // comment
    #define PI 3.14159
    /* block
       comment */
    uniform vec2 uScale;
    out vec4 o;
    void main() {
      float a = 1.0 - -2.0;
      float b = a + +a;
      o = vec4( a * uScale.x , b , 0.0 , 1.0 );
    }`;
  assert.equal(
    minifyGlsl(source),
    [
      '#version 300 es',
      'precision highp float;',
      '#define PI 3.14159',
      'uniform vec2 uScale;out vec4 o;void main(){float a=1.0- -2.0;float b=a+ +a;o=vec4(a*uScale.x,b,0.0,1.0);}',
    ].join('\n'),
  );
});

test('a style sheet is squeezed without changing its meaning', () => {
  const source = `/* a note */
    .a > .b,
    .c .d { top: calc(1px + 2 * (3px - 0.5em)); color: rgba(0, 0, 0, .5); content: ""; }
    @media (hover: hover) and (width: 10px) { .a :focus-visible { inset: 0 0 auto; } }`;
  assert.equal(
    minifyCss(source),
    '.a>.b,.c .d{top:calc(1px + 2 * (3px - .5em));color:rgba(0,0,0,.5);content:""}@media (hover:hover) and (width:10px){.a :focus-visible{inset:0 0 auto}}',
  );
});

test('what the shaders declare gets a short name that nothing else has', () => {
  const names = shortNames('uniform vec2 uScale;float near(vec3 from,float A){float far=from.x,width=far*A;return smoothstep(far,width,uScale.x);}');
  assert.deepEqual([...names.keys()], ['uScale', 'near', 'from', 'far', 'width']);
  assert.equal(new Set([...names.values(), 'A']).size, 6);
  assert.ok([...names.values()].every((name) => name.length === 1));
});

test('a member keeps its name where somebody outside knows it', () => {
  const kept = outsideNames();
  const outside = {
    browser: ['requestVideoFrameCallback', 'IntersectionObserver', 'flatMap', 'texImage2D'],
    'browser, unknown to TypeScript': ['deviceMemory', 'connection', 'saveData', 'effectiveType', 'featurePolicy', 'allowsFeature'],
    page: ['mapilio', 'MapilioBridge', 'receive'],
    'public type': ['bearing', 'cameraHeight', 'hiddenBelowSource', 'onReport', 'setPoseCorrection'],
    data: ['geometries', 'capture_time', 'sequence_uuid', 'captured_at', 'field_of_view', 'asset_templates', 'datetime'],
    'map and React': ['adapters', 'useEffect'],
    'copies of the library': ['visibleAt', 'isBusy', 'demote', 'tilesAfter', 'usedAt', 'getImageId', 'towards', 'locate', 'reveal', 'detail', 'box'],
    string: ['setImage', 'hover'],
  };
  for (const [from, words] of Object.entries(outside)) assert.deepEqual(words.filter((word) => !kept.has(word)), [], from);
  const shortened = internalNames();
  assert.deepEqual(['setRoom', 'configureTiles', 'groundHover', 'isAssumed'].filter((word) => !shortened.includes(word)), []);
  const read = {
    'by the browser, on an element': ['connectedCallback', 'disconnectedCallback', 'adoptedCallback', 'attributeChangedCallback', 'observedAttributes'],
    'as an attribute': ['d', 'viewBox', 'transform', 'role', 'part'],
    'by the name in an address': ['z', 'col', 'row', 'x0', 'y0', 'x1', 'y1', 'w', 'h'],
  };
  for (const [how, words] of Object.entries(read)) assert.deepEqual(words.filter((word) => shortened.includes(word)), [], how);
});

test('a second pass keeps the exports, the banner, the directives and the source map', async () => {
  const contents = 'export const first = (value) => value + 1;\nexport const second = (value) => first(value) * 2;';
  const options = { ...shared, stdin: { contents, sourcefile: 'here.ts' }, outfile: 'out.js', write: false };
  const module = await compile({ ...options, format: 'esm', external: [] });
  const text = (result: typeof module, end: string): string => result.outputFiles!.find(({ path }) => path.endsWith(end))!.text;
  assert.match(text(module, '.js'), /export\s*\{\w+ as first,\w+ as second\}/);
  assert.ok(text(module, '.js').endsWith('//# sourceMappingURL=out.js.map'));
  const map = JSON.parse(text(module, '.map'));
  assert.deepEqual([map.sources.length, map.sourcesContent], [1, [contents]]);
  const script = await compile({ ...options, format: 'iife', banner: { js: '/*! Name 1.0 */' }, stdin: { contents: `"use strict";\nself.one = 1;` } });
  assert.match(text(script, '.js'), /^\/\*! Name 1.0 \*\/\s*"use strict";/);
});

test('nothing stands behind a class in one statement of a module', async () => {
  const contents = "import { a, b } from 'other';\nexport const First = class { one() { return a; } };\nexport const Second = class extends First {};\nexport const list = [b];\nexport const last = 1;";
  const { outputFiles } = await compile({ ...shared, stdin: { contents }, format: 'esm', external: ['other'], write: false, sourcemap: false });
  const code = outputFiles![0]!.text;
  assert.equal([...code.matchAll(/=\s*class\b/g)].length, 2);
  assert.deepEqual(behindClasses(code), []);
});

test('constants of WebGL become numbers, and one that is not known stops the build', () => {
  assert.equal(inlineGl('gl.bindTexture(gl.TEXTURE_2D, gl.TEXTURE0 + unit); kit.gl.RGBA; other.TEXTURE_2D'), 'gl.bindTexture(3553, 33984 + unit); kit.gl.RGBA; other.TEXTURE_2D');
  assert.throws(() => inlineGl('gl.NO_SUCH_THING'), /NO_SUCH_THING/);
});

test('a script adds the exports of its entry, a language script its strings', () => {
  assert.match(globalBuild('src/entries/global-map.ts').stdin!.contents as string, /from "\.\/src\/entries\/global-map\.ts";[^]*mergeGlobal\(api\);$/);
  assert.match(globalBuild('src/locales/tr.ts').stdin!.contents as string, /from "\.\/src\/locales\/tr\.ts";[^]*registerLocale\("tr", table\);$/);
});

test('a private member has one short name in all files', async () => {
  const bundle = bundler();
  const compile = async (contents: string): Promise<string> => {
    const { outputFiles } = await bundle({ ...shared, stdin: { contents }, format: 'esm', write: false, sourcemap: false });
    return outputFiles![0]!.text;
  };
  const name = (code: string): string | undefined => /\.(\w+)=1/.exec(code)?.[1];
  const first = await compile('export const f = (o) => { o._attach = 1; };');
  const second = await compile('export const f = (o) => { o._other = 2; o._more = o._other; o._attach = 1; };');
  assert.ok(name(first) && !first.includes('_attach'));
  assert.equal(name(second), name(first));
});

test('scripts run in strict mode', async () => {
  const { outputFiles } = await build({ ...globalBuild('src/entries/global-map.ts'), write: false, sourcemap: false });
  assert.match(outputFiles![0]!.text, /^(?:\/\*[^]*?\*\/\s*)?"use strict";/);
});

test('only entries with a source file are present', () => {
  assert.deepEqual(present({ core: MODULES.core!, nothing: 'src/entries/nothing.ts' }), { core: MODULES.core });
});

test('the version of the package is put in', async () => {
  const { outputFiles } = await build({ ...shared, stdin: { contents: 'export const v = __VIEWER_VERSION__;' }, format: 'esm', write: false, sourcemap: false });
  const { version } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
  assert.ok(outputFiles[0]!.text.includes(`=${JSON.stringify(version)};`));
  assert.ok(!outputFiles[0]!.text.includes('__VIEWER_VERSION__'));
});
