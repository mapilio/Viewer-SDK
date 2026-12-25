// Keeps the documentation in step with the package:
//   - relative links, their anchors and the pictures lead somewhere: Markdown of the root, docs/, examples/
//   - code blocks work: ts, tsx, js and jsx, and the scripts in html blocks, compile against dist/types; <mapilio-viewer>
//     has only attributes and values that exist; json parses. Blocks in other languages are counted and not looked at
//   - docs/reference/ names every export of the package, and every member of the exported interfaces
//   - the sizes that the pages state are those of the build, within 2 percent
//   - nothing that belongs to one machine, and no key, is in a file that people read
//
// What it cannot tell: whether a sentence is true, and whether a default in the reference is the one in the code.
//
//   node scripts/check-docs.mjs            everything (after `npm run build`)
//   node scripts/check-docs.mjs docs/a.md  links, blocks and words of these files only
//   node scripts/check-docs.mjs --links    prints the addresses outside the repository, for somebody to try them
//
// A comment on the line before a block changes what is done with it:
//   <!-- continues -->      the block goes on where the one before it in the page ended
//   <!-- skip: reason -->   the block is not checked, and counted
//
// The sizes stand in one table between <!-- sizes --> and <!-- /sizes -->. A row is known by a name in backticks,
// either the file (`mapilio-viewer.min.js`) or the entry (`@mapilio/viewer/core`). Columns with "minified", "gzip" or
// "brotli" in the heading are compared. A kB is 1000 bytes and a KiB 1024. An entry that adds to the viewer, such as
// /element, counts for what it adds, as in size-budget.json. Every entry of the package has a row.
//
// A size in a sentence or in another table is compared as well where a mark follows it, with a name from
// size-budget.json: 39.1 kB<!-- size: core -->. Without a unit it is in bytes.

import { parse } from 'acorn';
import { transform } from 'esbuild';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OPTIONS, readOption } from '../src/shared/optionnames.ts';
import { snapshot } from './check-api.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PACKAGE = '@mapilio/viewer';
const TOLERANCE = 0.02;

/** What nobody outside can do anything with, or should not see. */
export const FORBIDDEN = [
  ['an address of a private network', /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/],
  ['a path of one machine', /(?:\/var\/www|\/root\/|\/home\/\w|\/tmp\/|C:\\Users)/],
  ['a key', /\b(?:gh[pousr]_\w{20}|github_pat_\w{20}|npm_\w{30}|AKIA[0-9A-Z]{16}|xox[abpr]-\w{8})|-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  // Samples show these four and no others; those of the invented town begin with 9000. A number of this length is hardly
  // ever anything but an id.
  ['the id of an image that is not one for samples', /(?<![\w.,#-])(?!(?:7490662|7490663|4131938|827519)\b)(?!9000\d{5}\b)\d{6,9}(?![\w-]|[.,]\d)/],
];

const lineAt = (text, index) => text.slice(0, index).split('\n').length;

/** The text with everything that `pattern` finds blanked out. Lines and columns stay where they are. */
const blank = (text, pattern) => text.replace(pattern, (found) => found.replace(/[^\n]/g, ' '));

/** The fenced code blocks of a page: `line` is that of the first line of code. */
export function blocksOf(text) {
  const blocks = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const [, indent, fence, info] = /^(\s*)(`{3,}|~{3,})\s*([^`]*)$/.exec(lines[i]) ?? [];
    if (!fence) continue;
    const from = i + 1;
    for (i++; i < lines.length && !(lines[i].trim().startsWith(fence) && !lines[i].trim().slice(fence.length).trim()); i++);
    const above = lines[from - 2]?.trim() ?? '';
    blocks.push({
      language: info.trim().split(/[\s{]/)[0].toLowerCase(),
      line: from + 1,
      code: lines.slice(from, i).map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line.trimStart())).join('\n'),
      continues: above === '<!-- continues -->',
      skip: /^<!--\s*skip:\s*(.+?)\s*-->$/.exec(above)?.[1] ?? null,
    });
  }
  return blocks;
}

/** The page without its code, of which nothing is a link or a heading. */
const prose = (text) => {
  const lines = text.split('\n');
  for (const { line, code } of blocksOf(text)) lines.fill('', line - 2, line - 1 + code.split('\n').length + 1);
  return blank(lines.join('\n'), /<!--[^]*?-->/g);
};

/** The anchors of a page, made from its headings the way GitHub does. */
export function anchorsOf(text) {
  const anchors = new Set();
  const page = prose(text);
  for (const [, title] of page.matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)) {
    const words = title.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '').replace(/<[^>]+>/g, '');
    const slug = words.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/g, '-');
    let anchor = slug;
    for (let n = 1; anchors.has(anchor); n++) anchor = `${slug}-${n}`;
    anchors.add(anchor);
  }
  for (const [, id] of page.matchAll(/<\w+[^>]*\s(?:id|name)="([^"]+)"/g)) anchors.add(id);
  return anchors;
}

/** Where a page leads: links, pictures and references, with their lines. */
export function linksOf(text) {
  const page = blank(prose(text), /(`+)[^`]+?\1(?!`)/g);
  const found = [];
  for (const pattern of [/\]\(\s*<?([^\s)>]+)>?(?:\s+["'(][^)]*)?\)/g, /^[ \t]*\[[^\]]+\]:\s*<?([^\s>]+)>?/gm, /<\w+[^>]*?\s(?:href|src|srcset)="([^"\s]+)[^"]*"/g]) {
    for (const match of page.matchAll(pattern)) found.push({ target: match[1], line: lineAt(page, match.index) });
  }
  return found.sort((a, b) => a.line - b.line);
}

/** Links that lead nowhere. `read(path)` gives the text of a file, '' for a folder or a picture, or null. */
export function deadLinks(path, text, read) {
  const problems = [];
  for (const { target, line } of linksOf(text)) {
    // A link to a file of the repository on its host is a link into the repository.
    const own = /^https:\/\/github\.com\/mapilio\/Viewer-SDK\/(?:blob|tree)\/main\/([^#?]+)(#.*)?$/.exec(target);
    if (!own && /^(?:[a-z][\w+.-]*:|\/\/)/i.test(target)) continue;
    const [file, anchor] = own ? [own[1], own[2]?.slice(1)] : target.split('#');
    const to = !file ? path : own ? file : join(dirname(path), decodeURIComponent(file.split('?')[0]));
    const found = file ? (to.startsWith('..') || target.startsWith('/') ? null : read(to)) : text;
    if (found === null) problems.push({ line, message: `there is no ${target}` });
    else if (anchor && /\.md$/.test(to) && !anchorsOf(found).has(anchor)) problems.push({ line, message: `there is no heading for #${anchor}${file ? ` in ${to}` : ''}` });
  }
  return problems;
}

export function forbiddenWords(text) {
  return text.split('\n').flatMap((words, i) => FORBIDDEN.filter(([, pattern]) => pattern.test(words)).map(([what]) => ({ line: i + 1, message: `there is ${what}` })));
}

/** The scripts in a piece of HTML, `line` counted from 1. */
export function scriptsOf(html) {
  return [...blank(html, /<!--[^]*?-->/g).matchAll(/<script\b([^>]*)>([^]*?)<\/script>/gi)].map((match) => {
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(match[1])?.[1].toLowerCase() ?? '';
    const kind = type === 'module' ? 'module' : /json|importmap/.test(type) ? 'json' : !type || /javascript/.test(type) ? 'script' : 'other';
    return { kind, code: match[2], line: lineAt(html, match.index + match[0].indexOf('>')) };
  });
}

/** Attributes that any element can have. */
const COMMON = /^(?:id|class|style|slot|title|hidden|dir|role|tabindex|data-.+|aria-.+)$/;
const ATTRIBUTES = new Map(OPTIONS.flatMap((option) => [option.attribute, option.alias].filter(Boolean).map((name) => [name, option])));

/** Attributes of <mapilio-viewer> that do not exist, and values that nobody can read. */
export function wrongAttributes(html) {
  const problems = [];
  for (const { 1: attributes, index } of blank(html, /<!--[^]*?-->/g).matchAll(/<mapilio-viewer\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/g)) {
    for (const [, name, , double, single] of attributes.matchAll(/([^\s=/]+)(\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g)) {
      const option = ATTRIBUTES.get(name);
      const value = double ?? single ?? '';
      if (!option && !COMMON.test(name) && name !== 'latlng') problems.push({ line: lineAt(html, index), message: `<mapilio-viewer> has no attribute ${name}` });
      else if (option && readOption(option, value) === undefined) problems.push({ line: lineAt(html, index), message: `${name} cannot be "${value}"` });
    }
  }
  return problems;
}

/** The first mistake in a piece of JavaScript, or null. */
export async function syntaxError(code, kind) {
  try {
    if (kind === 'json') JSON.parse(code);
    else if (kind === 'jsx') await transform(code, { loader: 'jsx', logLevel: 'silent' });
    else parse(code, { ecmaVersion: 'latest', sourceType: kind });
    return null;
  } catch (error) {
    const [first] = error.errors ?? [];
    return { line: first?.location?.line ?? error.loc?.line ?? 1, message: first?.text ?? error.message.replace(/ \(\d+:\d+\)$/, '') };
  }
}

const isCompiled = (code) => new RegExp(`(?:from|import)\\s*\\(?\\s*['"]${PACKAGE}(?:/[\\w/-]+)?['"]`).test(code);

/**
 * The pieces of a page that a compiler gets: each is a block with those that continue it, or a script in a block of
 * HTML. `isPart`: it does not import the package, so its `viewer` may come from the sample before.
 * `hasGlobals`: a script of somebody else is loaded next to it, and nobody knows what that leaves in the page.
 */
export function programsOf(text) {
  const programs = [];
  for (const block of blocksOf(text)) {
    if (block.skip) continue;
    if (block.language === 'html') {
      const hasGlobals = /<script\b[^>]*\ssrc="(?![^"]*\bmapilio-)/.test(block.code);
      for (const { kind, code, line } of scriptsOf(block.code)) {
        if ((kind === 'module' || kind === 'script') && code.trim()) programs.push({ parts: [{ language: 'js', code, line: block.line + line - 1 }], isScript: kind === 'script', hasGlobals });
      }
      continue;
    }
    if (!/^(?:ts|tsx|js|jsx)$/.test(block.language)) continue;
    const last = programs[programs.length - 1];
    if (block.continues && last) last.parts.push(block);
    else programs.push({ parts: [block] });
  }
  return programs.map(({ parts, isScript, hasGlobals = false }) => {
    const languages = parts.map(({ language }) => language).join();
    const typed = /ts/.test(languages);
    const code = parts.map((part) => part.code).join('\n');
    let at = 1;
    const map = parts.map(({ line, code }) => {
      const part = { from: at, line };
      at += code.split('\n').length;
      return part;
    });
    return {
      code,
      // JSX in a .ts file would be a mistake that is none, so one block with it decides.
      extension: (typed ? 'ts' : 'js') + (/x/.test(languages) ? 'x' : ''),
      isPart: !typed && !isScript && !isCompiled(code),
      hasGlobals,
      lineOf: (line) => map.reduce((found, { from, line: start }) => (from <= line ? start + line - from : found), 0),
    };
  });
}

/** The modules a program imports, each with the names taken from it; '*' for all of them. */
function importsOf(code) {
  const found = [];
  for (const [, clause = '', module] of code.matchAll(/\bimport\s*\(?\s*(?:type\s+)?([^'"();]*?)\s*(?:from\s*)?['"]([^'"]+)['"]/g)) {
    const named = /\{([^}]*)\}/.exec(clause)?.[1] ?? '';
    const names = named.split(',').map((name) => name.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]).filter((name) => name && name !== 'default');
    found.push([module, /\*/.test(clause) ? ['*'] : names]);
  }
  return found;
}

/** Compiles the programs against the declarations of the build. Resolves with { file, line, message }. */
async function compile(pages) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'viewer-docs-'));
  try {
    const modules = join(ROOT, 'node_modules');
    // Nothing is copied: the package under its own name, and what is installed next to it.
    for (const [name, target] of [[PACKAGE, ROOT], ['@types', join(modules, '@types')], ['react', join(modules, 'react')], ['react-dom', join(modules, 'react-dom')]]) {
      mkdirSync(dirname(join(dir, 'node_modules', name)), { recursive: true });
      symlinkSync(target, join(dir, 'node_modules', name), 'dir');
    }
    const files = new Map();
    const foreign = new Map();
    for (const { path, text } of pages) {
      for (const program of programsOf(text)) {
        const name = `${program.extension.startsWith('ts') ? 'ts' : program.isPart ? 'part' : 'js'}/${files.size}.${program.extension}`;
        mkdirSync(dirname(join(dir, name)), { recursive: true });
        writeFileSync(join(dir, name), program.code);
        const file = { path, foreign: false, ...program };
        files.set(name, file);
        for (const [module, names] of importsOf(program.code)) {
          const installed = module === PACKAGE || module.startsWith(PACKAGE + '/') || /^(?:react|react-dom)(?:\/|$)/.test(module) || builtinModules.includes(module.replace(/^node:/, ''));
          // Files of the reader's own project, './App.jsx' for one, are not here either: see diagnosticsOf().
          if (installed || module.startsWith('.')) continue;
          file.foreign = true;
          foreign.set(module, [...(foreign.get(module) ?? []), ...names]);
        }
      }
    }
    if (!files.size) return [];
    // Packages of others are not installed for the sake of a sample: whatever is taken from them counts as any.
    const loose = [...foreign].map(([module, names]) => {
      const own = [...new Set(names)].map((name) => `export const ${name}: any; export type ${name} = any;`).join(' ');
      return `declare module ${JSON.stringify(module)}${names.includes('*') ? '' : ` { ${own} const all: any; export default all; }`};\n`;
    });
    writeFileSync(join(dir, 'foreign.d.ts'), loose.join(''));
    // What the scripts for script tags put into the page.
    const types = `./node_modules/${PACKAGE}/dist/types/entries`;
    const scripts = ['global', 'global-providers', 'global-map', 'global-embed', 'global-core'].map((name) => `typeof import('${types}/${name}.js')`);
    writeFileSync(join(dir, 'page.d.ts'), `declare global { const mapilio: ${scripts.join(' & ')}; }\nexport {};\n`);
    writeFileSync(join(dir, 'viewer.d.ts'), `import type { Viewer } from '${PACKAGE}';\ndeclare global { const viewer: Viewer; }\nexport {};\n`);
    const options = { target: 'es2022', lib: ['es2022', 'dom', 'dom.iterable'], module: 'esnext', moduleResolution: 'bundler', moduleDetection: 'force', jsx: 'react-jsx', noEmit: true, skipLibCheck: true, types: ['node'], typeRoots: ['./node_modules/@types'], preserveSymlinks: true, pretty: false };
    const plain = { allowJs: true, checkJs: true, strict: false };
    const projects = { ts: { strict: true }, js: plain, part: plain };
    const outputs = await Promise.all(
      Object.entries(projects).map(async ([kind, own]) => {
        if (![...files.keys()].some((name) => name.startsWith(kind + '/'))) return '';
        const project = join(dir, `${kind}.json`);
        writeFileSync(project, JSON.stringify({ compilerOptions: { ...options, ...own }, include: [`${kind}/*`, 'foreign.d.ts', 'page.d.ts', ...(kind === 'part' ? ['viewer.d.ts'] : [])] }));
        return new Promise((done) => execFile(process.execPath, [join(modules, 'typescript/bin/tsc'), '-p', project], { cwd: dir, maxBuffer: 1 << 26 }, (_, stdout, stderr) => done(stdout + stderr)));
      }),
    );
    return outputs.flatMap((output) => diagnosticsOf(output, files));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Reads what the compiler prints. `files`: name -> { path, lineOf, foreign, hasGlobals }. */
export function diagnosticsOf(output, files) {
  const problems = [];
  for (const text of output.split('\n')) {
    const [, name, line, code, message] = /^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/.exec(text) ?? [];
    const file = files.get(name);
    // The page of the reader is not here, so neither is what lies next to it.
    if (code === 'TS2307' && /'\.{1,2}\//.test(message)) continue;
    // In plain JavaScript an element that was looked up is an Element, and everybody writes `.value` all the same.
    if (code === 'TS2339' && /^(?:js|part)\//.test(name) && /on type '(?:HTML)?Element'|on type '(?:EventTarget|Node|ParentNode)'/.test(message)) continue;
    if (file?.hasGlobals && code === 'TS2304') continue;
    // What is any has no type arguments, and gives a function that is handed to it no types.
    if (file?.foreign && /^TS(?:2315|2347|7006|7031)$/.test(code)) continue;
    if (file) problems.push({ file: file.path, line: file.lineOf(Number(line)), message: `${message} (${code})` });
    else if (/error TS\d+/.test(text)) problems.push({ file: name ?? 'the compiler', line: Number(line) || 0, message: text });
  }
  return problems;
}

/** The names a reader can import, and the members of what stands behind them, from the text of check-api. */
export function publicNames(api) {
  const names = new Set();
  const members = new Map();
  for (const part of api.split(/^\/\/ ---- /m)) {
    const file = part.slice(0, part.indexOf(' ----'));
    if (file.startsWith('entries/') && !file.startsWith('entries/global')) {
      for (const [, list] of part.matchAll(/^export (?:type )?\{([^}]*)\}/gm)) for (const name of list.split(',')) if (name.trim()) names.add(name.trim().split(/\s+as\s+/).pop());
      for (const [, name] of part.matchAll(/^export (?:declare )?(?:const|class|function|interface|type) (\w+)/gm)) names.add(name);
    }
    for (const [, name, body] of part.matchAll(/^export interface (\w+)[^{]*\{\n([^]*?)^\}/gm)) {
      if (file.startsWith('entries/')) continue;
      members.set(name, [...body.matchAll(/^ {4}(?:readonly )?(\w+)\??[(:<]/gm)].map(([, member]) => member));
    }
  }
  return { names: [...names].sort(), members };
}

/** What docs/reference/ does not mention. */
export function missingNames(api, reference) {
  const { names, members } = publicNames(api);
  const has = (word) => new RegExp(`(?<![\\w$])${word}(?![\\w$])`).test(reference);
  return names.flatMap((name) => (has(name) ? (members.get(name) ?? []).filter((member) => !has(member)).map((member) => `${name}.${member}`) : [name]));
}

const UNITS = { b: 1, byte: 1, bytes: 1, kb: 1000, kib: 1024 };

/**
 * Compares the table of sizes in a page with `rows`: { name, raw, gzip, brotli }. Null where there is no table.
 * `entries`: names that have to be in it.
 */
export function checkSizes(text, rows, entries = []) {
  const from = text.indexOf('<!-- sizes -->');
  const to = text.indexOf('<!-- /sizes -->');
  if (from < 0 && to < 0) return null;
  const start = lineAt(text, from);
  if (from < 0 || to < from) return [{ line: 1, message: 'the marks of the size table do not belong together' }];
  const problems = [];
  const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
  const table = text.slice(from, to).split('\n').map((line, i) => ({ line: start + i, cells: cells(line) })).filter(({ cells }) => cells.length > 1);
  const kinds = (table[0]?.cells ?? []).map((title) => (/brotli/i.test(title) ? 'brotli' : /gzip/i.test(title) ? 'gzip' : /minified/i.test(title) ? 'raw' : null));
  if (!kinds.some(Boolean)) return [{ line: start, message: 'the size table has no column for minified, gzip or brotli' }];
  for (const { line, cells: row } of table.slice(2)) {
    const names = [...row.join(' ').matchAll(/`([^`]+)`/g)].map(([, name]) => name.replace(/^dist\//, '').replace(/^\.\//, '').replace(new RegExp(`^${PACKAGE}/?`), '') || 'index');
    const size = rows.find(({ name }) => names.some((one) => name === (one === 'embed' ? 'embed-client' : one)));
    if (!size) {
      problems.push({ line, message: `no entry or file of the build is called ${names.join(' or ') || row[0]}` });
      continue;
    }
    kinds.forEach((kind, i) => {
      const [, number, unit] = /([\d.,]+)\s*(\w+)?/.exec(row[i] ?? '') ?? [];
      if (!kind || !number) return;
      const heading = /\b(kib|kb|bytes?|b)\b/i.exec(table[0].cells[i])?.[1];
      const stated = Number(number.replace(/,/g, '')) * (UNITS[(unit ?? heading ?? 'kb').toLowerCase()] ?? NaN);
      if (!(Math.abs(stated - size[kind]) <= size[kind] * TOLERANCE)) problems.push({ line, message: `${size.name} is ${(size[kind] / 1000).toFixed(1)} kB ${kind === 'raw' ? 'minified' : kind}, not ${row[i]}` });
    });
  }
  const rowOf = new Set(table.slice(2).flatMap(({ cells }) => [...cells.join(' ').matchAll(/`([^`]+)`/g)].map(([, name]) => name)));
  for (const entry of entries) if (!rowOf.has(entry)) problems.push({ line: start, message: `the size table has no row for ${entry}` });
  return problems;
}

/** Compares the sizes that have a mark behind them with `rows`. */
export function checkMarkedSizes(text, rows) {
  const problems = [];
  for (const { 1: number, 2: unit, 3: name, index } of text.matchAll(/([\d.,]+)\s*(kB|KiB|bytes|B)?\s*<!--\s*size:\s*(\S+)\s*-->/g)) {
    const line = lineAt(text, index);
    const size = rows.find((row) => row.name === name);
    const stated = Number(number.replace(/,/g, '')) * UNITS[(unit ?? 'b').toLowerCase()];
    if (!size) problems.push({ line, message: `size-budget.json has no ${name}` });
    else if (!(Math.abs(stated - size.gzip) <= size.gzip * TOLERANCE)) problems.push({ line, message: `${name} is ${(size.gzip / 1000).toFixed(1)} kB gzip, not ${number}${unit ? ` ${unit}` : ''}` });
  }
  return problems;
}

const measure = () =>
  new Promise((done, failed) => {
    // It ends with an error when a limit is passed, which is for `npm run size` to say.
    execFile(process.execPath, [join(ROOT, 'scripts/size.mjs'), '--json'], { cwd: ROOT, maxBuffer: 1 << 24 }, (error, stdout) => {
      try {
        done(JSON.parse(stdout));
      } catch {
        failed(error);
      }
    });
  });

const SKIPPED = new Set(['node_modules', 'dist', 'test-results', 'playwright-report', '.git', 'assets']);

function filesIn(dir, wanted, out = []) {
  if (!existsSync(join(ROOT, dir))) return out;
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED.has(entry.name)) filesIn(path, wanted, out);
    } else if (wanted.test(entry.name)) out.push(path);
  }
  return out;
}

async function run(given) {
  const read = (path) => (existsSync(join(ROOT, path)) ? (statSync(join(ROOT, path)).isDirectory() || !/\.\w*(?:md|js|ts|html|json|css|yml|txt)$/.test(path) ? '' : readFileSync(join(ROOT, path), 'utf8')) : null);
  const all = [...readdirSync(ROOT).filter((name) => name.endsWith('.md')), ...['docs', 'examples', '.github'].flatMap((dir) => filesIn(dir, /\.md$/))];
  const pages = (given.length ? given.map((path) => relative(ROOT, resolve(path))) : all).map((path) => ({ path, text: read(path) }));
  const problems = [];
  const add = (file, found) => problems.push(...found.map((problem) => ({ file, ...problem })));
  if (!existsSync(join(ROOT, 'dist/types'))) throw new Error('dist/types is missing. Run `npm run build` first.');

  // The slow parts run side by side.
  const compiled = compile(pages.filter(({ text }) => text !== null));
  const sizes = given.length ? null : measure();

  let checked = 0;
  const skipped = [];
  const others = new Map();
  for (const { path, text } of pages) {
    if (text === null) {
      add(path, [{ line: 0, message: 'there is no such file' }]);
      continue;
    }
    add(path, deadLinks(path, text, read));
    add(path, forbiddenWords(text));
    for (const { language, code, line, skip } of blocksOf(text)) {
      if (skip) {
        skipped.push(`${path}:${line - 1} ${skip}`);
        continue;
      }
      if (!/^(?:tsx?|jsx?|html|json)$/.test(language)) {
        others.set(language || 'none', (others.get(language || 'none') ?? 0) + 1);
        continue;
      }
      checked++;
      const parts = language === 'html' ? scriptsOf(code) : language.startsWith('js') ? [{ kind: { js: 'module' }[language] ?? language, code, line: 1 }] : [];
      for (const part of parts) {
        if (part.kind === 'other') continue;
        const error = await syntaxError(part.code, part.kind);
        if (error) add(path, [{ line: line + part.line + error.line - 2, message: error.message }]);
      }
      if (language === 'html') add(path, wrongAttributes(code).map((problem) => ({ ...problem, line: line + problem.line - 1 })));
    }
  }
  if (!given.length) {
    for (const path of ['docs', 'examples', '.github'].flatMap((dir) => filesIn(dir, /\.(?:html|js|mjs|ts|tsx|jsx|css|json|svg|headers|ya?ml)$/))) add(path, forbiddenWords(readFileSync(join(ROOT, path), 'utf8')));
    const reference = filesIn('docs/reference', /\.md$/).map((path) => read(path)).join('\n');
    add('docs/reference', missingNames(snapshot(join(ROOT, 'dist/types')), reference).map((name) => ({ line: 0, message: `nothing is said about ${name}` })));
    const { exports } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const entries = Object.keys(exports).filter((name) => !/\.json$|\*/.test(name)).map((name) => PACKAGE + name.slice(1));
    const rows = await sizes;
    for (const { path, text } of pages) add(path, checkMarkedSizes(text, rows));
    add('README.md', checkSizes(read('README.md') ?? '', rows, entries) ?? [{ line: 1, message: 'there is no size table between <!-- sizes --> and <!-- /sizes -->' }]);
  }
  for (const problem of await compiled) problems.push(problem);

  for (const { file, line, message } of problems.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line))) console.error(`${file}${line ? `:${line}` : ''}  ${message}`);
  for (const reason of skipped) console.log(`not checked: ${reason}`);
  if (problems.length) {
    console.error(`\n${problems.length} problem${problems.length === 1 ? '' : 's'} in the documentation.`);
    process.exit(1);
  }
  const count = [...others.values()].reduce((sum, n) => sum + n, skipped.length);
  const names = [...others].sort().map(([language, n]) => `${n} ${language}`).join(', ');
  console.log(`The documentation holds: ${pages.length} pages, ${checked} code blocks. Not checked: ${count}${names && ` (${names})`}.`);
}

/** The addresses outside the repository, each with the pages that lead there. */
function printLinks() {
  const found = new Map();
  for (const path of [...readdirSync(ROOT).filter((name) => name.endsWith('.md')), ...['docs', 'examples', '.github'].flatMap((dir) => filesIn(dir, /\.md$/))]) {
    for (const { target } of linksOf(readFileSync(join(ROOT, path), 'utf8'))) if (/^https?:/.test(target)) found.set(target, (found.get(target) ?? new Set()).add(path));
  }
  for (const [target, paths] of [...found].sort()) console.log(`${target}  ${[...paths].join(' ')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const given = process.argv.slice(2);
    if (given[0] === '--links') printLinks();
    else await run(given);
  } catch (error) {
    console.error(`${basename(process.argv[1])}: ${error.message}`);
    process.exit(1);
  }
}
