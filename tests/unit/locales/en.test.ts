import assert from 'node:assert/strict';
import { test } from 'node:test';
import table, { en } from '../../../src/locales/en.ts';
import type { KeyAction } from '../../../src/types/index.ts';

const texts = Object.entries(en);

test('the table is exported by name and as the default', () => {
  assert.equal(table, en);
});

test('keys are a namespace and a name', () => {
  for (const [key] of texts) assert.match(key, /^[A-Z][A-Za-z]*\.[A-Z][A-Za-z]*$/);
});

test('placeholders are well formed', () => {
  for (const [key, text] of texts) assert.doesNotMatch(text.replace(/\{[a-z]+\}/g, ''), /[{}]/, key);
});

test('texts are trimmed, not empty and used once within a namespace', () => {
  const seen = new Set<string>();
  for (const [key, text] of texts) {
    assert.equal(text, text.trim());
    assert.ok(text);
    const place = key.split('.')[0] + text;
    assert.equal(seen.has(place), false, key);
    seen.add(place);
  }
});

test('every action of the key map and every compass direction has a name', () => {
  const actions: Record<KeyAction, true> = {
    rotateLeft: true,
    rotateRight: true,
    tiltUp: true,
    tiltDown: true,
    zoomIn: true,
    zoomOut: true,
    reset: true,
    stepForward: true,
    stepBack: true,
    next: true,
    prev: true,
    togglePlay: true,
    help: true,
    escape: true,
  };
  const listed = (namespace: string): string[] =>
    texts.filter(([key]) => key.startsWith(namespace + '.')).map(([key]) => key.slice(namespace.length + 1));
  assert.deepEqual(listed('Action').sort(), Object.keys(actions).map((name) => name[0]!.toUpperCase() + name.slice(1)).sort());
  assert.deepEqual(listed('Direction').sort(), ['E', 'N', 'NE', 'NW', 'S', 'SE', 'SW', 'W']);
});
