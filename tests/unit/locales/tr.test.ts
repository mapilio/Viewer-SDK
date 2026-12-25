import assert from 'node:assert/strict';
import { test } from 'node:test';
import { en } from '../../../src/locales/en.ts';
import { tr } from '../../../src/locales/tr.ts';
import { createI18n } from '../../../src/shared/i18n.ts';

const pairs = Object.entries(en).map(([key, text]) => [key, text, Reflect.get(tr, key) as string] as const);

test('nothing is left in English but the names on the keys', () => {
  const same = pairs.filter(([, english, turkish]) => english === turkish).map(([key]) => key);
  assert.deepEqual(same, ['Key.Home', 'Key.Escape', 'Key.Shift', 'Key.Control']);
});

test('no text is used twice within a namespace', () => {
  const seen = new Set<string>();
  for (const [key, , text] of pairs) {
    const place = key.split('.')[0] + text;
    assert.equal(seen.has(place), false, key);
    seen.add(place);
  }
});

test('passed as strings it is Turkish', () => {
  const texts = createI18n({ locale: 'tr', catalogues: { en }, strings: tr });
  assert.equal(texts.lang, 'tr');
  assert.equal(texts.text('Action.Next'), 'Sonraki fotoğraf');
  assert.equal(texts.text('Status.Moved', { direction: texts.direction(90), distance: texts.distance(12) }), 'doğu yönünde 12 m ilerlendi');
  assert.equal(texts.date('2026-02-18'), '18 Şub 2026');
});
