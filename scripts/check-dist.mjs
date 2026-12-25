// Checks what the build produced, the way a consumer would meet it:
//   - every file the package manifest points at exists
//   - every module entry loads in Node without a DOM, as ES module and as CommonJS
//   - the scripts for a <script> tag run in an empty global scope and add to `mapilio`, alone and together
//   - the element registers itself, from the script and from the module, also after a bundler dropped
//     what "sideEffects" does not list
//   - nothing uses syntax newer than ES2020 or imports a stylesheet
//   - no module declares anything behind a class in one statement
//   - no module has what the minifier of Next.js 12 misreads
//   - the core bundles carry no text of the string tables
//   - integrity.json matches the files
//
//   node scripts/check-dist.mjs      (after `npm run build`)

import { parse } from 'acorn';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { GLOBALS, MODULES, present, shared } from './build.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DIST = join(ROOT, 'dist');

function files(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files(path, out);
    else out.push(path);
  }
  return out;
}

/** All strings in a value: the targets of an "exports" entry, or the texts of a string table. */
function strings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) strings(v, out);
  return out;
}

/** The string literals and template parts of a script, unescaped. */
function literals(code) {
  const out = [];
  const visit = (node) => {
    if (Array.isArray(node)) node.forEach(visit);
    else if (node && typeof node === 'object') {
      if (node.type === 'Literal' && typeof node.value === 'string') out.push(node.value);
      else if (node.type === 'TemplateElement') out.push(node.value.cooked ?? '');
      else for (const child of Object.values(node)) visit(child);
    }
  };
  visit(parse(code, { ecmaVersion: 2020, sourceType: 'module' }));
  return out;
}

/** Returns the texts of `table` that occur in `code`. Single words are left out: they are ordinary identifiers too. */
export function catalogueText(code, table) {
  const found = literals(code);
  return strings(table).filter((text) => /\S\s+\S/.test(text) && found.some((literal) => literal.includes(text)));
}

/** True for the error of loading a module that needs React where React is not installed. */
export const lacksReact = (error) => /Cannot find (?:module|package) '(?:react|react-dom)(?:\/[^']*)?'/.test(String(error?.message));

/** The stylesheets a script imports, in any form of import, export or require. */
export function stylesheets(code) {
  return [...code.matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*(["'`])([^"'`]+\.css)\1/g)].map((match) => match[2]);
}

/** What a module declares behind a class in one statement: older bundlers take it for a part of the class, see build.mjs. */
export function behindClasses(code) {
  const { body } = parse(code, { ecmaVersion: 2020, sourceType: 'module' });
  const lists = body.map((statement) => (statement.declaration ?? statement).declarations ?? []);
  return lists.flatMap((list) => list.filter((_, i) => list[i - 1]?.init?.type === 'ClassExpression')).map(({ id }) => id.name);
}

/** `a ?? b` whose value nobody uses. The minifier of Next.js 12 drops the condition there, so that `b` always happens. */
export function idleNullish(code) {
  const found = [];
  const visit = (node, isUsed) => {
    if (Array.isArray(node)) node.forEach((child) => visit(child, isUsed));
    if (!node?.type) return;
    switch (node.type) {
      case 'ExpressionStatement':
        return visit(node.expression, false);
      case 'SequenceExpression':
        return node.expressions.forEach((child, i, { length }) => visit(child, isUsed && i === length - 1));
      case 'ForStatement':
        visit([node.init, node.update], false);
        return visit([node.test, node.body], true);
      case 'ConditionalExpression':
        visit(node.test, true);
        return visit([node.consequent, node.alternate], isUsed);
      case 'LogicalExpression':
        if (node.operator === '??' && !isUsed) found.push(code.slice(node.start, node.end));
        visit(node.left, true);
        return visit(node.right, isUsed);
      default:
        return visit(Object.values(node), node.operator !== 'void');
    }
  };
  visit(parse(code, { ecmaVersion: 2020, sourceType: 'module' }), true);
  return found;
}

/**
 * Getters of an object literal that reach `this` of the function around them through a constant. The minifier of
 * Next.js 12 puts `this` into the getter, where it is that object. Takes readable code, in which names are not reused.
 */
export function borrowedThis(code) {
  const found = [];
  const visit = (node, known, getter) => {
    if (Array.isArray(node)) node.forEach((child) => visit(child, known, getter));
    if (!node?.type) return;
    const { type, id, init, name } = node;
    if (type === 'Identifier' && getter && known.has(name)) found.push(`${getter} through ${name}`);
    if (type === 'VariableDeclarator' && /^(This|ArrowFunction)Expression$/.test(init?.type) && JSON.stringify(init).includes('"ThisExpression"')) known.add(id.name);
    visit(Object.values(node), /Function/.test(type) ? new Set(known) : known, type === 'Property' && node.kind === 'get' ? node.key.name : getter);
  };
  visit(parse(code, { ecmaVersion: 2020, sourceType: 'module' }), new Set());
  return found;
}

/** A module file and the chunks it imports. */
function withChunks(path, out = new Set()) {
  if (out.has(path) || !existsSync(path)) return out;
  out.add(path);
  for (const [, from] of readFileSync(path, 'utf8').matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) withChunks(resolve(dirname(path), from), out);
  return out;
}

async function run() {
  if (!existsSync(DIST)) {
    console.error('dist/ is missing. Run `npm run build` first.');
    process.exit(1);
  }

  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const require = createRequire(import.meta.url);
  const modules = Object.keys(present(MODULES));
  const scripts = Object.keys(present(GLOBALS));
  const problems = [];
  // Any parsing problem is reported once, by the pass over all files; the other checks then have nothing to say.
  const parsed = (use) => {
    try {
      return use();
    } catch (error) {
      if (error instanceof SyntaxError) return null;
      throw error;
    }
  };

  for (const name of modules) {
    const subpath = name === 'index' ? '.' : './' + (name.startsWith('locales/') ? 'locales/*' : name);
    const paths = strings(pkg.exports[subpath]).map((t) => t.replace('*', name.split('/').pop()));
    if (!paths.length) problems.push(`package.json has no export for ${name}`);
    for (const path of paths) if (!existsSync(join(ROOT, path))) problems.push(`${subpath} points at ${path}, which was not built`);

    try {
      await import(pathToFileURL(join(DIST, 'esm', name + '.js')).href);
    } catch (error) {
      if (!lacksReact(error)) problems.push(`dist/esm/${name}.js does not load without a DOM: ${error.message}`);
    }
    try {
      require(join(DIST, 'cjs', name + '.cjs'));
    } catch (error) {
      if (!lacksReact(error)) problems.push(`dist/cjs/${name}.cjs does not load without a DOM: ${error.message}`);
    }
  }

  for (const field of ['main', 'module', 'types', 'unpkg', 'jsdelivr']) {
    const expected = field === 'unpkg' || field === 'jsdelivr' ? scripts.includes('mapilio-viewer.min.js') : modules.includes('index');
    if (expected && !existsSync(join(ROOT, pkg[field]))) problems.push(`package.json "${field}" points at ${pkg[field]}, which was not built`);
  }

  if (modules.includes('react')) {
    for (const file of ['dist/esm/react.js', 'dist/cjs/react.cjs']) {
      const program = parsed(() => parse(readFileSync(join(ROOT, file), 'utf8'), { ecmaVersion: 2020, sourceType: 'module' }));
      if (program && program.body[0]?.directive !== 'use client') problems.push(`${file} does not start with 'use client'`);
    }
  }

  const integrity = JSON.parse(readFileSync(join(DIST, 'integrity.json'), 'utf8'));
  const execute = (file, scope) => {
    try {
      runInNewContext(readFileSync(join(DIST, file), 'utf8'), scope);
      return true;
    } catch (error) {
      problems.push(`${file} does not run without a DOM: ${error.message}`);
      return false;
    }
  };
  for (const file of scripts) {
    const scope = {};
    if (execute(file, scope)) {
      const tag = /^locales\/(.+)\.min\.js$/.exec(file)?.[1];
      const added = tag ? scope.mapilio?.locales?.[tag] : scope.mapilio;
      if (!added || !Object.keys(added).length) problems.push(`${file} did not add anything to mapilio${tag ? `.locales.${tag}` : ''}`);
      const leaked = Object.keys(scope).filter((key) => key !== 'mapilio');
      if (leaked.length) problems.push(`${file} leaks globals: ${leaked.join(', ')}`);
    }
    if (integrity[file] !== 'sha384-' + createHash('sha384').update(readFileSync(join(DIST, file))).digest('base64')) problems.push(`integrity.json is stale for ${file}`);
  }

  // A page may load several of them, in any order; none may drop what another one added, and the classes of
  // the viewer have to belong together.
  for (const order of [scripts, [...scripts].reverse()]) {
    const warnings = [];
    const scope = { console: { warn: (...args) => warnings.push(args.join(' ')) } };
    const kept = new Set();
    for (const file of order) {
      if (!execute(file, scope)) continue;
      for (const key of kept) if (!(key in scope.mapilio)) problems.push(`${file} removed mapilio.${key}`);
      for (const key of Object.keys(scope.mapilio ?? {})) kept.add(key);
    }
    const { Marker, Overlay } = scope.mapilio ?? {};
    if (Marker && Overlay && !(Marker.prototype instanceof Overlay)) problems.push(`mapilio.Marker is no mapilio.Overlay after ${order.join(', ')}`);
    if (warnings.length) problems.push(`the scripts warn when they share a page: ${warnings[0]}`);
  }

  const registers = (name, code) => {
    const defined = [];
    const customElements = { get: () => undefined, define: (tag) => defined.push(tag) };
    try {
      runInNewContext(code, { customElements, HTMLElement: class {} });
      if (defined.join() !== 'mapilio-viewer') problems.push(`${name} defines ${defined.join(', ') || 'no element'} instead of <mapilio-viewer>`);
    } catch (error) {
      problems.push(`${name} fails while it defines the element: ${error.message}`);
    }
  };
  if (scripts.includes('mapilio-viewer.min.js')) registers('mapilio-viewer.min.js', readFileSync(join(DIST, 'mapilio-viewer.min.js'), 'utf8'));
  if (modules.includes('element')) {
    const { outputFiles } = await build({ stdin: { contents: "import './dist/esm/element.js';", resolveDir: ROOT }, bundle: true, format: 'iife', write: false, logLevel: 'silent' });
    registers('dist/esm/element.js', outputFiles[0].text);
  }

  for (const path of files(DIST)) {
    const name = path.slice(ROOT.length + 1);
    if (!/\.(js|cjs)$/.test(path)) continue;
    const code = readFileSync(path, 'utf8');
    try {
      parse(code, { ecmaVersion: 2020, sourceType: path.endsWith('.cjs') || path.endsWith('.min.js') || name.startsWith('dist/embed/') ? 'script' : 'module' });
    } catch (error) {
      problems.push(`${name} uses syntax newer than ES2020: ${error.message}`);
    }
    for (const sheet of stylesheets(code)) problems.push(`${name} imports the stylesheet ${sheet}`);
    if (name.startsWith('dist/esm/')) for (const id of parsed(() => behindClasses(code)) ?? []) problems.push(`${name} declares ${id} behind a class in one statement`);
    if (name.startsWith('dist/esm/')) for (const what of parsed(() => idleNullish(code)) ?? []) problems.push(`${name} has ${what.slice(0, 60)}, which Next.js 12 does without its condition`);
  }
  const { outputFiles: readable } = await build({
    ...shared,
    entryPoints: Object.values(present(MODULES)),
    outdir: DIST,
    format: 'esm',
    splitting: true,
    external: ['react', 'react-dom'],
    minify: false,
    mangleProps: undefined,
    sourcemap: false,
    write: false,
  });
  for (const { text } of readable) for (const what of borrowedThis(text)) problems.push(`The getter ${what} takes \`this\` from the function around it, which Next.js 12 misreads`);

  // The core takes every text from its host, so that nobody downloads a language they do not use.
  if (modules.includes('locales/en')) {
    const { default: table } = await import(pathToFileURL(join(ROOT, MODULES['locales/en'])).href);
    const core = modules.includes('core') ? [...withChunks(join(DIST, 'esm/core.js'))] : [];
    if (scripts.includes('mapilio-viewer-core.min.js')) core.push(join(DIST, 'mapilio-viewer-core.min.js'));
    for (const path of core) {
      for (const text of parsed(() => catalogueText(readFileSync(path, 'utf8'), table)) ?? []) problems.push(`${path.slice(ROOT.length + 1)} contains the English text ${JSON.stringify(text)}`);
    }
  }

  for (const problem of problems) console.error(problem);
  if (problems.length) process.exit(1);
  console.log(`dist/ is consistent: ${modules.length} module entries, ${scripts.length} scripts.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await run();
