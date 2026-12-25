import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyMap } from '../../../../src/core/input/keyboard.ts';
import type { KeyAction, KeyMap } from '../../../../src/types/index.ts';
import { Hands } from './hands.ts';

const TABLE: [action: KeyAction, name: string, pressed: string, shift: boolean][] = [
  ['rotateLeft', 'ArrowLeft', 'ArrowLeft', false],
  ['rotateRight', 'ArrowRight', 'ArrowRight', false],
  ['tiltUp', 'Shift+ArrowUp', 'ArrowUp', true],
  ['tiltDown', 'Shift+ArrowDown', 'ArrowDown', true],
  ['zoomIn', '+', '+', true],
  ['zoomIn', '+', '+', false],
  ['zoomOut', '-', '-', false],
  ['reset', 'Home', 'Home', false],
  ['stepForward', 'ArrowUp', 'ArrowUp', false],
  ['stepBack', 'ArrowDown', 'ArrowDown', false],
  ['next', 'PageDown', 'PageDown', false],
  ['prev', 'PageUp', 'PageUp', false],
  ['togglePlay', ' ', ' ', false],
  ['help', '?', '?', true],
  ['escape', 'Escape', 'Escape', false],
];

function press(hands: Hands, key: string, more: Record<string, unknown> = {}): string {
  const { event, stopped } = hands.key(key, more);
  const told = hands.told();
  assert.equal(event.defaultPrevented, stopped);
  if (told.length) assert.ok(stopped);
  return told.join() || (stopped ? 'kept' : 'left');
}

test('the default map', () => {
  const map = keyMap();
  assert.deepEqual(Object.keys(map), [...new Set(TABLE.map(([action]) => action))]);
  for (const [action, name] of TABLE) assert.deepEqual(map[action], [name]);
  assert.deepEqual(keyMap(true), map);
  assert.deepEqual(keyMap({}), map);
  assert.ok(Object.values(keyMap(false)).every((keys) => keys === false));
});

test('every key does what the map says and stays with the stage', () => {
  const hands = new Hands();
  for (const [action, , key, shiftKey] of TABLE) assert.equal(press(hands, key, { shiftKey }), `key ${action}`);
});

test('every other key is left to the page', () => {
  const hands = new Hands();
  for (const key of ['Tab', 'Enter', 'a', 'End', 'F5', 'Shift', '=']) assert.equal(press(hands, key), 'left');
  for (const key of ['ArrowLeft', 'Home', 'PageDown', ' ', 'Escape', 'Tab']) assert.equal(press(hands, key, { shiftKey: true }), 'left');
  for (const key of ['ArrowLeft', '+', '-', 'Home']) {
    for (const modifier of ['ctrlKey', 'metaKey', 'altKey']) assert.equal(press(hands, key, { [modifier]: true }), 'left');
  }
});

test('a key pressed on something the host has put into the stage is not for the stage', () => {
  const hands = new Hands();
  const target = { localName: 'button', parentNode: hands.stage, closest: () => null };
  for (const [, , key, shiftKey] of TABLE) assert.equal(press(hands, key, { shiftKey, target }), 'left');
});

test('a button of the scene keeps the keys that press it', () => {
  const hands = new Hands();
  const target = { localName: 'button', closest: (selector: string) => (selector === '[role="none"]' ? {} : null) };
  for (const [action, , key, shiftKey] of TABLE) assert.equal(press(hands, key, { shiftKey, target }), key === ' ' ? 'left' : `key ${action}`);
  hands.input.setOptions({ keyboard: { next: ['Enter'] } });
  assert.equal(press(hands, 'Enter', { target }), 'left');
});

test('a held key turns on, but does not switch to and fro', () => {
  const hands = new Hands();
  assert.equal(press(hands, 'ArrowLeft', { repeat: true }), 'key rotateLeft');
  assert.equal(press(hands, 'PageDown', { repeat: true }), 'key next');
  assert.equal(press(hands, '+', { repeat: true }), 'key zoomIn');
  for (const key of [' ', '?', 'Escape']) assert.equal(press(hands, key, { repeat: true }), 'kept');
});

test('a key that nobody used is left to the page, also while it is held', () => {
  const hands = new Hands();
  hands.unused = ['escape', 'togglePlay'];
  const left = (key: string, more = {}): boolean => {
    const { event, stopped } = hands.key(key, more);
    assert.equal(event.defaultPrevented, stopped);
    return !stopped;
  };
  assert.deepEqual([left('Escape'), left(' '), left(' ', { repeat: true }), left('?'), left('?', { repeat: true }), left('Home')], [true, true, true, false, false, false]);
  assert.deepEqual(hands.told(), ['key escape', 'key togglePlay', 'key help', 'key reset']);
});

test('keys can be bound anew, added and taken away', () => {
  const keyboard: KeyMap = { next: ['n', 'Shift+N', 'PageDown'], help: false, reset: ['Shift+Home'], rotateLeft: ['a'] };
  const hands = new Hands({ keyboard });
  assert.equal(press(hands, 'n'), 'key next');
  assert.equal(press(hands, 'N', { shiftKey: true }), 'key next');
  assert.equal(press(hands, 'PageDown'), 'key next');
  assert.equal(press(hands, '?', { shiftKey: true }), 'left');
  assert.equal(press(hands, 'Home'), 'left');
  assert.equal(press(hands, 'Home', { shiftKey: true }), 'key reset');
  assert.equal(press(hands, 'ArrowLeft'), 'left');
  assert.equal(press(hands, 'a'), 'key rotateLeft');
  assert.equal(press(hands, 'PageUp'), 'key prev');
});

test('a key the host gives to one action no longer does another', () => {
  const keyboard: KeyMap = { next: ['ArrowRight'], prev: ['ArrowLeft'], togglePlay: ['?'] };
  const map = keyMap(keyboard);
  assert.deepEqual([map.next, map.prev, map.rotateLeft, map.rotateRight, map.help, map.togglePlay], [['ArrowRight'], ['ArrowLeft'], false, false, false, ['?']]);
  const hands = new Hands({ keyboard });
  assert.equal(press(hands, 'ArrowRight'), 'key next');
  assert.equal(press(hands, '?', { shiftKey: true }), 'key togglePlay');
  assert.equal(press(hands, ' '), 'left');
});

test('the map cannot be changed through what is handed out', () => {
  const own = ['n'];
  (keyMap({ next: own }).next as string[]).push('x');
  (keyMap().prev as string[]).push('x');
  assert.deepEqual([own, keyMap().prev], [['n'], ['PageUp']]);
});

test('keys are switched off and on at once', () => {
  const hands = new Hands({ keyboard: false });
  assert.equal(press(hands, 'Home'), 'left');
  hands.input.setOptions({ keyboard: { reset: ['r'] } });
  assert.equal(press(hands, 'r'), 'key reset');
  assert.equal(press(hands, 'Home'), 'left');
  hands.input.setOptions({ keyboard: undefined });
  assert.equal(press(hands, 'Home'), 'key reset');
});
