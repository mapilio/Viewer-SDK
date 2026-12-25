// Size gate. Bundles every entry on its own, minified, and compares the gzip size with the
// limits in size-budget.json. A limit leaves a few percent of room, so that growth is always
// a deliberate edit.
//
// A budget is for one file, or for what the file adds to something else:
//   "over": "index"    the entry next to another entry in one bundle
//   "inside": "core"   the module as part of an entry: the entry with it minus the entry without it
// An entry can be several files, and a module several files or whole folders (with a slash at the end).
//
// "slice" is what the default viewer is made of without its interface; its modules are measured inside of it.
// What several of them need counts for none of them.
//
//   node scripts/size.mjs            check and print a table
//   node scripts/size.mjs --update   set every limit to the present size and five percent
//   node scripts/size.mjs --json     print the measurements as JSON

import { build } from 'esbuild';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { compile, globalBuild, GLOBALS, present, shared } from './build.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const FILE = resolve(ROOT, 'size-budget.json');
const ROOM = 1.05;

const budgets = JSON.parse(readFileSync(FILE, 'utf8'));
const flags = new Set(process.argv.slice(2));

async function bundle(entries, format, plugins = []) {
  const options =
    format === 'iife'
      ? globalBuild(entries[0])
      : {
          ...shared,
          format: 'esm',
          external: ['react', 'react-dom'],
          stdin: {
            contents: entries.map((e, i) => `export * as m${i} from ${JSON.stringify('./' + e)};`).join('\n'),
            resolveDir: ROOT,
            loader: 'ts',
          },
        };
  const result = await compile({ ...options, plugins: [...plugins, ...shared.plugins], sourcemap: false, write: false, logLevel: 'silent' });
  const bytes = Buffer.from(result.outputFiles[0].contents);
  return {
    raw: bytes.length,
    gzip: gzipSync(bytes, { level: 9 }).length,
    brotli: brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } }).length,
  };
}

const filesOf = (entry) =>
  [entry].flat().flatMap((path) =>
    path.endsWith('/') ? readdirSync(resolve(ROOT, path), { recursive: true }).filter((name) => name.endsWith('.ts')).map((name) => path + name) : [path],
  );

/** Replaces modules by others with the same exports and nothing behind them. */
async function without(entry) {
  const names = new Map();
  for (const file of filesOf(entry)) {
    const { metafile } = await build({ ...shared, entryPoints: [file], format: 'esm', outdir: 'out', write: false, sourcemap: false, metafile: true, logLevel: 'silent' });
    names.set(resolve(ROOT, file), Object.values(metafile.outputs)[0].exports);
  }
  return {
    name: 'without',
    setup(b) {
      b.onLoad({ filter: /\.ts$/ }, ({ path }) => (names.has(path) ? { contents: names.get(path).map((name) => `export const ${name} = 0;`).join('\n'), loader: 'ts' } : null));
    },
  };
}

const rows = [];
for (const [name, budget] of Object.entries(budgets)) {
  const base = budgets[budget.over ?? budget.inside] ?? null;
  if (![budget, base ?? budget].flatMap(({ entry }) => entry).every((path) => existsSync(resolve(ROOT, path))) || (name in GLOBALS && !(name in present(GLOBALS)))) {
    rows.push({ name, missing: true });
    continue;
  }
  const format = budget.format ?? 'esm';
  const minus = (all, rest) => ({ raw: all.raw - rest.raw, gzip: all.gzip - rest.gzip, brotli: all.brotli - rest.brotli });
  let size;
  if (budget.over) size = minus(await bundle([base.entry, budget.entry], format), await bundle([base.entry], format));
  else if (budget.inside) size = minus(await bundle([base.entry].flat(), format), await bundle([base.entry].flat(), format, [await without(budget.entry)]));
  else size = await bundle([budget.entry].flat(), format);
  if (flags.has('--update')) budget.limit = Math.ceil(size.gzip * ROOM);
  rows.push({ name, ...size, limit: budget.limit, over: Math.max(0, size.gzip - budget.limit) });
}

if (flags.has('--update')) {
  const lines = Object.entries(budgets).map(([name, budget]) => `  ${JSON.stringify(name)}: ${JSON.stringify(budget, null, 1).replace(/\n\s*/g, ' ')}`);
  writeFileSync(FILE, `{\n${lines.join(',\n')}\n}\n`);
}

const failed = rows.filter((r) => r.over);
if (flags.has('--json')) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  const width = Math.max(...rows.map((r) => r.name.length));
  const cell = (n) => String(n).padStart(9);
  console.log(`${'entry'.padEnd(width)} ${cell('minified')} ${cell('gzip')} ${cell('brotli')} ${cell('limit')}`);
  for (const r of rows) {
    if (r.missing) console.log(`${r.name.padEnd(width)}  no source file`);
    else console.log(`${r.name.padEnd(width)} ${cell(r.raw)} ${cell(r.gzip)} ${cell(r.brotli)} ${cell(r.limit)}${r.over ? `  over its limit by ${r.over} B` : ''}`);
  }
}

if (failed.length) {
  console.error('\nSize check failed. Limits are gzip bytes; edit size-budget.json, or run with --update to accept the growth.');
  process.exit(1);
}
