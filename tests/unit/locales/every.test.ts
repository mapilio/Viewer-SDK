import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { en } from '../../../src/locales/en.ts';
import type { Strings } from '../../../src/types/index.ts';

const folder = new URL('../../../src/locales/', import.meta.url);
const names = readdirSync(folder).map((file) => file.replace(/\.ts$/, '')).filter((name) => name !== 'en');
const placeholders = (text: string): string[] => (text.match(/\{\w+\}/g) ?? []).sort();

for (const name of names) {
  test(`${name}: every text of the English table, with its placeholders`, async () => {
    const { default: texts } = (await import(new URL(`${name}.ts`, folder).href)) as { default: Strings };
    assert.deepEqual(Object.keys(texts).sort(), Object.keys(en).sort());
    for (const [key, english] of Object.entries(en)) {
      const text = texts[key as keyof Strings];
      assert.ok(text && text === text.trim(), key);
      assert.deepEqual(placeholders(text), placeholders(english), key);
    }
  });
}

test('the embed page speaks every language of the package', () => {
  const page = readFileSync(new URL('../../../src/embed/page/page.ts', import.meta.url), 'utf8');
  for (const name of names) assert.ok(page.includes(`locales/${name}.ts'`), name);
});
