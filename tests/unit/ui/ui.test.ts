import assert from 'node:assert/strict';
import { test } from 'node:test';
import { en } from '../../../src/locales/en.ts';
import { tr } from '../../../src/locales/tr.ts';
import { createI18n } from '../../../src/shared/i18n.ts';
import { PATHS } from '../../../src/ui/icons.ts';
import { keyText } from '../../../src/ui/keys.ts';
import { atEdge, LAYOUT } from '../../../src/ui/layout.ts';
import type { Frame } from '../../../src/ui/layout.ts';
import { STYLE } from '../../../src/ui/style.ts';
import { minifyCss } from '../../../scripts/build.mjs';

const css = STYLE + LAYOUT;

test('keys are written as they are on a keyboard', () => {
  const english = createI18n({ catalogues: { en } });
  const turkish = createI18n({ locale: 'tr', catalogues: { en, tr } });
  const rows = { ArrowLeft: 'Left arrow', 'Shift+ArrowUp': 'Shift + Up arrow', ' ': 'Space', '+': '+', '-': '−', n: 'n', '?': '?', Escape: 'Esc', F2: 'F2', 'Shift+N': 'Shift + N' };
  for (const [key, text] of Object.entries(rows)) assert.equal(keyText(english, key), text);
  assert.equal(keyText(turkish, 'Shift+ArrowUp'), 'Shift + Yukarı ok');
});

test('full screen and zoom have one place in every frame', () => {
  const frame = (size: Frame['size'], touch: boolean): Frame => ({ size, touch, width: 0, height: 0 });
  assert.deepEqual((['small', 'compact', 'full'] as const).map((size) => atEdge.fullscreen(frame(size, false))), [false, false, true]);
  assert.deepEqual((['small', 'compact', 'full'] as const).map((size) => atEdge.zoom(frame(size, false))), [false, true, true]);
  assert.deepEqual((['small', 'compact', 'full'] as const).map((size) => atEdge.zoom(frame(size, true))), [false, false, false]);
});

test('icons are lines on a grid of 20', () => {
  for (const [name, path] of Object.entries(PATHS)) {
    assert.match(path, /^M[\d.\-\sMmLlHhVvCcQqAaZz|]+$/, name);
  }
});

test('the style sheet has nothing that the oldest browsers do not know', () => {
  assert.doesNotMatch(css, /@container|@layer|color-mix|\[popover|:popover|dialog\[|url\(|@import|@font-face|dvh|[\n}]\s*&/);
});

test('every property that is used is set, or one for the host', () => {
  const used = new Set(css.match(/var\((--[\w-]+)/g)!.map((text) => text.slice(4)));
  const set = new Set(css.match(/(?<=[\s;{])--[\w-]+(?=\s*:)/g));
  assert.deepEqual([...used].filter((name) => !name.startsWith('--mv-') && !set.has(name)), []);
  assert.deepEqual([...set].filter((name) => !name.startsWith('--mv-') && !used.has(name)), []);
});

test('a property of the host has a fallback wherever it is read', () => {
  assert.deepEqual(css.match(/var\(--mv-[\w-]+\)/g), null);
});

test('the style sheet keeps its braces and shrinks', () => {
  const short = minifyCss(css);
  const count = (sign: string): number => css.split(sign).length;
  assert.equal(short.split('{').length, count('{'));
  assert.equal(short.split('}').length, count('}'));
  assert.ok(short.length < css.length);
  assert.doesNotMatch(short, /\n|\/\*/);
});
