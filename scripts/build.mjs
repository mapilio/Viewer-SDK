// Builds dist/:
//   esm/      ES modules with shared chunks, one file per package entry
//   cjs/      the same modules as CommonJS, made file by file from esm/ so both share one module graph
//   types/    declarations for both
//   *.min.js  self-contained scripts for a plain <script> tag; each one adds to window.mapilio
//   locales/  one script per language that adds its strings to window.mapilio.locales
//   embed/    the hosted embed page
//
//   node scripts/build.mjs            full build
//   node scripts/build.mjs --no-types skip the declaration pass (faster while iterating)
//   node scripts/build.mjs --watch    rebuild the modules on change

import { build, context, transform } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, globSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { minify } from 'terser';
import { reachable } from './check-api.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
const args = new Set(process.argv.slice(2));

// Languages every release has, and any other table found next to them.
const LOCALES = [...new Set(['en', 'tr', ...localeFiles()])].sort();

function localeFiles() {
  const dir = resolve(ROOT, 'src/locales');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((file) => /^([a-z]{2,3}(?:-[A-Za-z\d]+)*)\.ts$/.exec(file)?.[1] ?? []);
}

// Module entry points, one per subpath export of the package.
export const MODULES = {
  index: 'src/entries/index.ts',
  core: 'src/entries/core.ts',
  providers: 'src/entries/providers.ts',
  element: 'src/entries/element.ts',
  react: 'src/entries/react.ts',
  map: 'src/entries/map.ts',
  embed: 'src/entries/embed.ts',
  ...Object.fromEntries(LOCALES.map((tag) => [`locales/${tag}`, `src/locales/${tag}.ts`])),
};

// Scripts for a <script> tag: file name -> entry.
export const GLOBALS = {
  'mapilio-viewer.min.js': 'src/entries/global.ts',
  'mapilio-viewer-core.min.js': 'src/entries/global-core.ts',
  'mapilio-viewer-providers.min.js': 'src/entries/global-providers.ts',
  'mapilio-viewer-map.min.js': 'src/entries/global-map.ts',
  'mapilio-embed.min.js': 'src/entries/global-embed.ts',
  ...Object.fromEntries(LOCALES.map((tag) => [`locales/${tag}.min.js`, `src/locales/${tag}.ts`])),
};

const NAMESPACE = 'src/entries/global-namespace.ts';
const EMBED = { 'embed page': 'src/embed/page/index.html', 'embed page script': 'src/embed/page/embed.ts' };

export const TARGET = 'es2020';

/** Strips comments and needless whitespace from GLSL source. Preprocessor lines keep their own line. */
export function minifyGlsl(source) {
  const lines = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const out = [];
  let code = '';
  const flush = () => {
    if (!code) return;
    out.push(
      code
        .replace(/\s+/g, ' ')
        .replace(/([+-]) (?=\1)/g, '$1\u0000')
        .replace(/ ?([{}()[\];,=+\-*/<>!&|?:^%]) ?/g, '$1')
        .replace(/\u0000/g, ' ')
        .trim(),
    );
    code = '';
  };
  for (const line of lines) {
    if (line.startsWith('#')) {
      flush();
      out.push(line.replace(/\s+/g, ' '));
    } else code += ' ' + line;
  }
  flush();
  return out.join('\n');
}

/** Strips comments and needless whitespace from a style sheet. */
export function minifyCss(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    // Spaces around + and - and before ( have a meaning in calc() and in media queries.
    .replace(/ ?([{};,>]) ?/g, '$1')
    .replace(/([:(]) /g, '$1')
    .replace(/ (\))/g, '$1')
    .replace(/;}/g, '}')
    .replace(/(?<![\w.#])0\.(?=\d)/g, '.')
    .trim();
}

/** Short names for what the shaders declare and for their uniforms, one for all of `text`. */
export function shortNames(text) {
  const type = '(?:float|int|bool|[iu]?vec[234]|mat3|u?sampler2D(?:Array)?)';
  const words = new Set(text.match(/[A-Za-z_]\w*/g));
  const declared = [new RegExp(`\\b${type}\\s+([A-Za-z_]\\w*)`, 'g'), /,\s*([A-Za-z_]\w*)\s*=(?!=)/g].flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[1]));
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'];
  const free = [...letters, ...letters.map((letter) => 'Z' + letter)].filter((name) => !words.has(name));
  return new Map([...new Set(declared)].filter((name) => name.length > 2).map((name) => [name, free.shift()]));
}

const rename = (text, names) => text.replace(/(?<![.\w])[A-Za-z_]\w*/g, (word) => names.get(word) ?? word);

/** The constants of WebGL that the engine uses. The build writes them as numbers, which are a good deal shorter. */
export const GL = {
  ARRAY_BUFFER: 34962,
  CLAMP_TO_EDGE: 33071,
  COLOR_ATTACHMENT0: 36064,
  COLOR_BUFFER_BIT: 16384,
  DRAW_FRAMEBUFFER: 36009,
  FLOAT: 5126,
  FRAGMENT_SHADER: 35632,
  FRAMEBUFFER: 36160,
  FRAMEBUFFER_COMPLETE: 36053,
  LINEAR: 9729,
  LINEAR_MIPMAP_LINEAR: 9987,
  LINK_STATUS: 35714,
  MAX_RENDERBUFFER_SIZE: 34024,
  MAX_TEXTURE_SIZE: 3379,
  NEAREST: 9728,
  OUT_OF_MEMORY: 1285,
  READ_FRAMEBUFFER: 36008,
  RENDERBUFFER: 36161,
  REPEAT: 10497,
  RG8UI: 33336,
  RGBA: 6408,
  RGBA8: 32856,
  RG_INTEGER: 33320,
  STATIC_DRAW: 35044,
  TEXTURE0: 33984,
  TEXTURE_2D: 3553,
  TEXTURE_2D_ARRAY: 35866,
  TEXTURE_MAG_FILTER: 10240,
  TEXTURE_MIN_FILTER: 10241,
  TEXTURE_WRAP_S: 10242,
  TEXTURE_WRAP_T: 10243,
  TRIANGLES: 4,
  UNPACK_ALIGNMENT: 3317,
  UNSIGNED_BYTE: 5121,
  VERTEX_SHADER: 35633,
};

export function inlineGl(source) {
  return source.replace(/(?<![\w.])gl\.([A-Z][A-Z\d_]+)\b/g, (_, name) => {
    if (!(name in GL)) throw new Error(`Add gl.${name} to the constants in scripts/build.mjs`);
    return GL[name];
  });
}

// Shaders are written as  /* glsl */ `...`  template strings.
const webgl = {
  name: 'webgl',
  setup(b) {
    const shaders = /\/\* glsl \*\/\s*`([^`]*)`/g;
    const sources = [...readFileSync(join(ROOT, 'src/core/gl/shader.ts'), 'utf8').matchAll(shaders)].map((match) => minifyGlsl(match[1]));
    const names = b.initialOptions.minify ? shortNames(sources.join('\n')) : new Map();
    b.onLoad({ filter: /[\\/]core[\\/]gl[\\/]\w+\.ts$/ }, async ({ path }) => {
      const text = inlineGl(await readFile(path, 'utf8'));
      const contents = path.endsWith('program.ts')
        ? text.replace(/\b(?:u[A-Z]\w*|aPoint)\b/g, (word) => names.get(word) ?? word)
        : text.replace(shaders, (_, source) => '`' + rename(minifyGlsl(source), names) + '`');
      return { contents, loader: 'ts' };
    });
  },
};

// Style sheets are written as  /* css */ `...`  template strings.
const styles = {
  name: 'styles',
  setup(b) {
    b.onLoad({ filter: /[\\/]ui[\\/](?:style|layout)\.ts$/ }, async ({ path }) => {
      const text = await readFile(path, 'utf8');
      const contents = b.initialOptions.minify ? text.replace(/\/\* css \*\/\s*`([^`]*)`/g, (_, source) => '`' + minifyCss(source) + '`') : text;
      return { contents, loader: 'ts' };
    });
  },
};

// "sideEffects" in package.json lists published files, so esbuild takes every source file to
// have none and would drop  import './element.ts'  together with the element registration.
const effects = {
  name: 'effects',
  setup(b) {
    const pure = join(ROOT, 'src') + sep;
    const registers = new Set(['src/entries/element.ts', 'src/element/element.ts'].map((file) => resolve(ROOT, file)));
    b.onResolve({ filter: /^\.{1,2}\/.*\.ts$/ }, ({ path, resolveDir }) => {
      const file = resolve(resolveDir, path);
      return file.startsWith(pure) && !registers.has(file) ? null : { path: file, sideEffects: true };
    });
  },
};

const read = (...patterns) => patterns.flatMap((pattern) => globSync(pattern, { cwd: ROOT })).map((file) => readFileSync(join(ROOT, file), 'utf8')).join('\n').replace(/\/\*[^]*?\*\/|^\s*\/\/.*$/gm, '');
const words = (text) => text.match(/[A-Za-z_$][\w$]*/g) ?? [];

/** Every word of the sources that may be the name of something outside, so that a member of that name has to keep it. */
export function outsideNames() {
  const sources = read('src/**/*.ts');
  return new Set([
    // What browsers and the language have, as TypeScript knows it, and what a cast says about an object from elsewhere.
    ...words(read('node_modules/@typescript/*/lib/lib.*.d.ts')),
    ...[...sources.matchAll(/\bas (?:unknown as )?(\{[^]*?;)\n/g)].flatMap(([, type]) => words(type)),
    // The public types, data that is read or sent, and objects of a host that are not ours.
    ...words(read('src/{types,data,locales,embed,map,react}/**/*.ts')),
    // What several copies of the library on one page share.
    ...words(read('src/core/page.ts', 'src/shared/registry.ts')),
    ...[...read('src/core/internal.ts').matchAll(/export interface (?:SceneHost|SceneItem|SceneSpot) \{[^]*?\n\}/g)].flatMap(([contract]) => words(contract)),
    // A name that is also used as a string.
    ...(sources.match(/(['"`])[A-Za-z_$][\w$]*\1/g) ?? []).map((word) => word.slice(1, -1)),
  ]);
}

/**
 * Members by which the parts of the library know each other. The build shortens them like the private ones. Only what
 * an interface of ours declares can be one: any other key may be data, an attribute or something a browser calls.
 */
export function internalNames() {
  const outside = outsideNames();
  const bodies = [...read('src/**/*.ts').matchAll(/^(?:export )?interface [^{]*\{\n([^]*?)^\}/gm)].map(([, body]) => body);
  const members = bodies.flatMap((body) => [...body.matchAll(/^ +(?:readonly )?([A-Za-z]\w{2,})\??[:(<]/gm)]);
  return [...new Set(members.map(([, name]) => name))].filter((name) => !outside.has(name));
}

export const shared = {
  absWorkingDir: ROOT,
  bundle: true,
  target: TARGET,
  minify: true,
  mangleProps: new RegExp(`^(?:_.*|${internalNames().join('|')})$`),
  sourcemap: true,
  legalComments: 'none',
  define: { __VIEWER_VERSION__: JSON.stringify(pkg.version) },
  plugins: [effects, webgl, styles],
  logLevel: 'warning',
};

const exists = (file) => existsSync(resolve(ROOT, file));

/** The part of MODULES or GLOBALS whose source files exist. */
export function present(map) {
  const sources = ([name, file]) => (name in GLOBALS ? [file, NAMESPACE] : [file]);
  return Object.fromEntries(Object.entries(map).filter((entry) => sources(entry).every(exists)));
}

const banner = `/*! ${pkg.name} ${pkg.version} | ${pkg.license} | ${pkg.homepage.replace(/#.*/, '')} */`;

const modules = {
  ...shared,
  entryPoints: present(MODULES),
  outdir: 'dist/esm',
  format: 'esm',
  splitting: true,
  chunkNames: 'chunks/[name]-[hash]',
  // Left to the bundler of the host: esbuild would settle on "production" for every minified file.
  define: { ...shared.define, 'process.env.NODE_ENV': 'process.env.NODE_ENV' },
  external: ['react', 'react-dom'],
};

/** Options for a script that adds the exports of `entry`, or the strings of a language, to window.mapilio. */
export function globalBuild(entry) {
  const tag = /^src\/locales\/(.+)\.ts$/.exec(entry)?.[1];
  const from = (file) => JSON.stringify('./' + file);
  return {
    ...shared,
    stdin: {
      // Like the modules, the scripts run in strict mode.
      contents: tag
        ? `"use strict";\nimport table from ${from(entry)};\nimport { registerLocale } from ${from(NAMESPACE)};\nregisterLocale(${JSON.stringify(tag)}, table);`
        : `"use strict";\nimport * as api from ${from(entry)};\nimport { mergeGlobal } from ${from(NAMESPACE)};\nmergeGlobal(api);`,
      resolveDir: ROOT,
      sourcefile: 'script.ts',
      loader: 'ts',
    },
    format: 'iife',
    banner: { js: banner },
  };
}

/**
 * terser over a script that esbuild has made small already. What it calls the variables compresses better: a file is
 * about 5 percent smaller on its way to the visitor.
 */
const squeeze = (code, options) => minify(code, { ecma: 2020, ...options });

/** The declarations of a statement, with a new statement after each class. */
function apart(statement) {
  const groups = [[]];
  for (const definition of statement.definitions ?? []) {
    groups[groups.length - 1].push(definition);
    if (definition.value?.TYPE === 'ClassExpression') groups.push([]);
  }
  const parts = groups.filter((group) => group.length);
  return parts.length > 1 ? parts.map((definitions) => Object.assign(statement.clone(), { definitions })) : [statement];
}

/**
 * squeeze() for an ES module. webpack before 5.90 takes what is declared right after a class for a part of that class:
 * in `var A = class {…}, b = imported` it leaves `imported` as it stands where nobody uses A.
 */
async function squeezeModule(code, options) {
  const { ast } = await squeeze(code, { module: true, format: { ast: true, code: false } });
  ast.body = ast.body.flatMap(apart);
  return squeeze(ast, { module: true, compress: false, mangle: false, ...options });
}

/** The source map of a squeezed file, with the text of the sources that the map before had. */
function withSources(map, { sources, sourcesContent }) {
  const made = JSON.parse(map);
  return JSON.stringify({ ...made, sourcesContent: made.sources.map((name) => sourcesContent[sources.indexOf(name)]) });
}

/** build() with squeeze() over the scripts that come out. */
export async function compile({ write = true, ...options }) {
  const result = await build({ ...options, write: false });
  for (const file of result.outputFiles) {
    if (file.path.endsWith('.map')) continue;
    const map = result.outputFiles.find(({ path }) => path === file.path + '.map');
    const out = await (options.format === 'esm' ? squeezeModule : squeeze)(file.text, { sourceMap: map && { content: map.text, url: basename(map.path) } });
    file.contents = Buffer.from(out.code);
    if (map) map.contents = Buffer.from(withSources(out.map, JSON.parse(map.text)));
  }
  if (write) result.outputFiles.forEach(save);
  return result;
}

function save({ path, contents }) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

/**
 * A compile() that gives a private member the same short name in every file it makes: a page can load several
 * of them, and an object of one script may end up in the hands of another.
 */
export function bundler() {
  let mangleCache = {};
  return async (options) => {
    const result = await compile({ ...options, mangleCache });
    mangleCache = result.mangleCache;
    return result;
  };
}

function walk(dir, visit) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, visit);
    else visit(path);
  }
}

// Frameworks with server components need the directive to treat the component as a client one.
// It gets a line of its own, so the source map moves down by one line.
function markClientOnly(file) {
  if (!existsSync(file)) return;
  writeFileSync(file, `"use client";\n${readFileSync(file, 'utf8')}`);
  const map = JSON.parse(readFileSync(file + '.map', 'utf8'));
  writeFileSync(file + '.map', JSON.stringify({ ...map, mappings: ';' + map.mappings }));
}

// CommonJS is made from the finished ES modules, so both formats have the same chunks and
// a class is the same class whichever way it was loaded within one format.
async function commonjs() {
  const from = resolve(ROOT, 'dist/esm');
  const to = resolve(ROOT, 'dist/cjs');
  const files = [];
  walk(from, (path) => path.endsWith('.js') && files.push(path));
  for (const path of files) {
    const out = await transform(readFileSync(path, 'utf8'), { format: 'cjs', target: TARGET, minify: true, legalComments: 'none' });
    // Names only: tools know a module of esbuild by the way it exports, and the rest was done on the ES module.
    const { code: small } = await squeeze(out.code, { toplevel: true, compress: false });
    const code = small.replace(/require\((["'])(\.{1,2}\/[^"']+)\.js\1\)/g, 'require($1$2.cjs$1)');
    // Modules are strict without saying so; "use client" has to stay in front.
    save({ path: to + path.slice(from.length, -3) + '.cjs', contents: code.replace(/^("use client";)?/, '$1"use strict";') });
  }
}

// The sources import each other with a .ts extension so that Node can run them as they are.
// Declarations must point at the emitted files instead, once per module format.
function declarations() {
  execFileSync(process.execPath, [resolve(ROOT, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json'], { cwd: ROOT, stdio: 'inherit' });
  const specifier = /((?:from|import)\s*\(?\s*['"]\.{1,2}\/[^'"]*)\.ts(['"])/g;
  walk(resolve(ROOT, 'dist/types'), (path) => {
    if (!path.endsWith('.d.ts')) return;
    const text = readFileSync(path, 'utf8');
    writeFileSync(path.slice(0, -5) + '.d.cts', text.replace(specifier, '$1.cjs$2'));
    writeFileSync(path, text.replace(specifier, '$1.js$2'));
  });
  // The contracts between the parts of the library are nobody's business outside: only what an entry
  // refers to is published.
  const types = resolve(ROOT, 'dist/types');
  const published = reachable(types, ['entries', 'locales']);
  walk(types, (path) => {
    if (!published.has(path.replace(/\.d\.cts$/, '.d.ts'))) rmSync(path);
  });
}

async function run() {
  if (args.has('--watch')) {
    const ctx = await context(modules);
    await ctx.watch();
    console.log('Watching src/ ...');
    return;
  }

  rmSync(resolve(ROOT, 'dist'), { recursive: true, force: true });
  const bundle = bundler();
  await bundle(modules);
  markClientOnly(resolve(ROOT, 'dist/esm/react.js'));
  await commonjs();

  const integrity = {};
  for (const [file, entry] of Object.entries(present(GLOBALS))) {
    await bundle({ ...globalBuild(entry), outfile: `dist/${file}` });
    integrity[file] = 'sha384-' + createHash('sha384').update(readFileSync(resolve(ROOT, 'dist', file))).digest('base64');
  }
  writeFileSync(resolve(ROOT, 'dist/integrity.json'), JSON.stringify(integrity, null, 2) + '\n');

  if (Object.values(EMBED).every(exists)) {
    // The script is cached for good, so its name says what is in it.
    const { outputFiles } = await bundle({ ...shared, entryPoints: [EMBED['embed page script']], outdir: 'dist/embed', format: 'iife', banner: { js: banner }, write: false });
    const hash = createHash('sha256').update(outputFiles.find(({ path }) => path.endsWith('.js')).contents).digest('hex').slice(0, 8);
    const script = `embed-${hash}.js`;
    // The page itself and the files that tell a web server which headers to send with it.
    cpSync(resolve(ROOT, dirname(EMBED['embed page'])), resolve(ROOT, 'dist/embed'), { recursive: true, filter: (path) => !path.endsWith('.ts') });
    for (const { path, text } of outputFiles) save({ path: path.replace('embed.js', script), contents: text.replace('embed.js.map', script + '.map') });
    const page = resolve(ROOT, 'dist/embed/index.html');
    writeFileSync(page, readFileSync(page, 'utf8').replace('embed.js', script));
  }

  if (!args.has('--no-types')) declarations();

  const missing = [MODULES, GLOBALS].flatMap((map) => Object.keys(map).filter((name) => !(name in present(map))));
  missing.push(...Object.keys(EMBED).filter((name) => !exists(EMBED[name])));
  if (missing.length) console.log(`Not built, no source file: ${missing.join(', ')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch((error) => {
    console.error(error.message ?? error);
    process.exit(1);
  });
}
