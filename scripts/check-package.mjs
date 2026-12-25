// Packs the package the way `npm publish` would and checks the tarball:
//   - publint reads the manifest
//   - attw resolves the types of every entry as node10, node16 (CommonJS and ES module) and bundler
//   - every subpath also works for tools that ignore "exports", through the folder of the same name
//
//   node scripts/check-package.mjs            (after `npm run build`)
//   node scripts/check-package.mjs --strict   fail when an entry is not built instead of skipping it

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publint } from 'publint';
import { formatMessage } from 'publint/utils';
import { GLOBALS, MODULES, present } from './build.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

// The manifest has no "engines" on purpose: Yarn 1 refuses to install a dependency whose range
// does not match, and the library runs in browsers.
const ACCEPTED = new Set(['USE_ENGINES_NODE']);

const subpath = (name) => (name === 'index' ? '.' : './' + name);

const matches = (key, name) => {
  const [before, after] = key.split('*');
  return after === undefined ? key === subpath(name) : subpath(name).startsWith(before) && subpath(name).endsWith(after);
};

/** True when a publint message is about an entry of which nothing is built. */
export function concernsMissing(path, missing, built) {
  const [field, key = ''] = path;
  if (field === 'exports') return missing.some((name) => matches(key, name)) && !built.some((name) => matches(key, name));
  if (field === 'unpkg' || field === 'jsdelivr') return missing.includes('mapilio-viewer.min.js');
  return ['main', 'module', 'types'].includes(field) && missing.includes('index');
}

/** Checks the folders that stand in for "exports" against the packed files. */
export function checkFallbacks(names, files, read) {
  const problems = [];
  for (const name of names) {
    if (name === 'index') continue;
    const file = `${name}/package.json`;
    if (!files.has(file)) {
      problems.push(`${file} is not in the package`);
      continue;
    }
    const stub = read(file);
    const types = name.startsWith('locales/') ? `dist/types/${name}.d.ts` : `dist/types/entries/${name}.d.ts`;
    const expected = { main: `dist/cjs/${name}.cjs`, module: `dist/esm/${name}.js`, types };
    for (const [field, target] of Object.entries(expected)) {
      const actual = stub[field] && posix.join(name, stub[field]);
      if (actual !== target) problems.push(`${file} "${field}" points at ${actual}, not at ${target}`);
      else if (!files.has(target)) problems.push(`${file} "${field}" points at ${target}, which is not in the package`);
    }
  }
  return problems;
}

function pack(dir) {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const out = execFileSync(npm, ['pack', '--json', '--ignore-scripts', '--pack-destination', dir], { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32' });
  const [result] = JSON.parse(out);
  return { path: join(dir, result.filename), files: new Set(result.files.map((file) => file.path)) };
}

function attw(tarball, entries) {
  const cli = join(ROOT, 'node_modules/@arethetypeswrong/cli/dist/index.js');
  const run = spawnSync(process.execPath, [cli, tarball, '--format', 'json', '--profile', 'strict', '--no-definitely-typed', '--entrypoints', ...entries], { encoding: 'utf8', maxBuffer: 1 << 28 });
  try {
    return JSON.parse(run.stdout).analysis;
  } catch {
    throw new Error(`attw failed: ${run.stderr || run.stdout}`);
  }
}

async function run() {
  const strict = process.argv.includes('--strict');
  const names = Object.keys(present(MODULES));
  const skipped = [MODULES, GLOBALS].flatMap((map) => Object.keys(map).filter((name) => !(name in present(map))));
  const problems = [];

  const dir = mkdtempSync(join(tmpdir(), 'viewer-pack-'));
  try {
    const { path, files } = pack(dir);
    const bytes = readFileSync(path);
    const tarball = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

    const { messages } = await publint({ pack: { tarball }, strict: true });
    for (const message of messages) {
      if (!ACCEPTED.has(message.code) && !concernsMissing(message.path, skipped, names)) problems.push(`publint: ${formatMessage(message, pkg, { color: false })}`);
    }

    const analysis = attw(path, names.map(subpath));
    if (analysis.types === false) problems.push('attw: the package has no types');
    for (const { kind, entrypoint, resolutionKind, ...rest } of analysis.problems ?? []) {
      problems.push(`attw: ${kind} ${entrypoint ? `for ${entrypoint} under ${resolutionKind}` : JSON.stringify(rest)}`);
    }
    for (const name of names) {
      const found = Object.values(analysis.entrypoints?.[subpath(name)]?.resolutions ?? {}).filter((r) => r.resolution);
      if (found.length !== 4) problems.push(`attw: ${subpath(name)} has types in ${found.length} of 4 resolution modes`);
    }

    problems.push(...checkFallbacks(names, files, (file) => JSON.parse(readFileSync(join(ROOT, file), 'utf8'))));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  if (skipped.length) (strict ? console.error : console.log)(`Not built${strict ? '' : ', skipped'}: ${skipped.join(', ')}`);
  for (const problem of problems) console.error(problem);
  if (problems.length || (strict && skipped.length)) process.exit(1);
  console.log(`The package resolves: ${names.length} entries, 4 resolution modes.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch((error) => {
    console.error(error.message ?? error);
    process.exit(1);
  });
}
