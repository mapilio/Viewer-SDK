import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GLOBALS, MODULES } from '../../../scripts/build.mjs';

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8'));
const manifest = read('package.json');
const names = Object.keys(MODULES).filter((name) => name !== 'index');

test('every module has a subpath and a folder for tools that ignore "exports"', () => {
  for (const name of names) {
    assert.ok(manifest.exports[name.startsWith('locales/') ? './locales/*' : `./${name}`], name);
    assert.ok(manifest.files.includes(name.split('/')[0]), name);
    const types = name.startsWith('locales/') ? name : `entries/${name}`;
    const up = '../'.repeat(name.split('/').length);
    assert.deepEqual(read(`${name}/package.json`), {
      main: `${up}dist/cjs/${name}.cjs`,
      module: `${up}dist/esm/${name}.js`,
      types: `${up}dist/types/${types}.d.ts`,
    });
  }
});

test('the types of a subpath are not redirected for both module formats at once', () => {
  assert.equal(manifest.typesVersions, undefined);
});

test('the package has no runtime dependency', () => {
  assert.equal(manifest.dependencies, undefined);
  assert.deepEqual(manifest.peerDependenciesMeta, { react: { optional: true } });
});

test('development tools are pinned', () => {
  for (const [name, version] of Object.entries<string>(manifest.devDependencies)) assert.match(version, /^\d+\.\d+\.\d+$/, name);
});

test('the tools named by the scripts exist', () => {
  for (const [name, command] of Object.entries<string>(manifest.scripts)) {
    for (const [file] of command.matchAll(/\bscripts\/[\w-]+\.mjs/g)) assert.ok(existsSync(new URL(`../../../${file}`, import.meta.url)), `${name}: ${file}`);
  }
});

test('every published file has a size budget', () => {
  const budgets = read('size-budget.json') as Record<string, { entry: string; format?: string }>;
  for (const [name, entry] of Object.entries(MODULES)) {
    assert.ok(Object.values(budgets).some((row) => row.entry === entry && row.format !== 'iife'), name);
  }
  for (const [name, entry] of Object.entries(GLOBALS)) assert.deepEqual([budgets[name]?.entry, budgets[name]?.format], [entry, 'iife'], name);
});
