import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const TESTS = new URL('../../', import.meta.url);
const LOCAL_ONLY = ['browser/environment.spec.ts', 'browser/nav/drive.spec.ts'];
const FROM_FIXTURE = /import\s+\{[^}]*\btest\b[^}]*\}\s+from\s+'(?:\.\.\/)+fixtures\/network\.ts'/;
const FROM_PLAYWRIGHT = /import\s+\{[^}]*\btest\b[^}]*\}\s+from\s+'@playwright\/test'/;

const specs = ['browser', 'e2e', 'device']
  .flatMap((folder) => readdirSync(new URL(folder, TESTS), { recursive: true, encoding: 'utf8' }).map((name) => `${folder}/${name}`))
  .map((name) => name.replaceAll('\\', '/'))
  .filter((name) => name.endsWith('.spec.ts'))
  .sort();

test('every browser spec takes its test from the network fixture, which keeps its pages off the real network', () => {
  assert.ok(specs.includes('browser/network.spec.ts'));
  for (const name of specs.filter((spec) => !LOCAL_ONLY.includes(spec))) {
    const source = readFileSync(new URL(name, TESTS), 'utf8');
    assert.match(source, FROM_FIXTURE, `${name} has to import test from tests/fixtures/network.ts`);
    assert.doesNotMatch(source, FROM_PLAYWRIGHT, `${name} must not import test from @playwright/test`);
  }
});

test('a spec that is let off names no host at all, so its pages are those of the test server', () => {
  for (const name of specs.filter((spec) => LOCAL_ONLY.includes(spec))) {
    const source = readFileSync(new URL(name, TESTS), 'utf8');
    assert.equal(source.includes('://'), false, name);
    for (const [, address] of source.matchAll(/\.goto\(\s*['"`]([^'"`]*)/g)) assert.match(address!, /^\/(?!\/)/, name);
  }
});

test('the two rules tell a sealed spec from a plain one', () => {
  const sealed = "import type { Page } from '@playwright/test';\nimport { expect, test } from '../../fixtures/network.ts';\n";
  const plain = "import { expect, test } from '@playwright/test';\nimport { mockNetwork } from '../fixtures/network.ts';\n";
  const spread = "import {\n  expect,\n  mockNetwork,\n  test,\n} from '../fixtures/network.ts';\n";
  assert.deepEqual([FROM_FIXTURE.test(sealed), FROM_PLAYWRIGHT.test(sealed)], [true, false]);
  assert.deepEqual([FROM_FIXTURE.test(plain), FROM_PLAYWRIGHT.test(plain)], [false, true]);
  assert.deepEqual([FROM_FIXTURE.test(spread), FROM_PLAYWRIGHT.test(spread)], [true, false]);
});
