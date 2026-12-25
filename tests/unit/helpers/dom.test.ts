import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Clock } from '../../helpers/clock.ts';
import { FakeElement } from '../../helpers/dom.ts';

test('an element has a size and a place', () => {
  const element = new FakeElement({ width: 390, height: 844, left: 10 });
  assert.equal(element.clientWidth, 390);
  assert.deepEqual(element.getBoundingClientRect(), { x: 10, y: 0, left: 10, top: 0, right: 400, bottom: 844, width: 390, height: 844 });
  element.setBox({ width: 100 });
  assert.equal(element.asElement().clientWidth, 100);
  assert.equal(element.clientHeight, 844);
});

test('events carry the members they are given and can be cancelled', () => {
  const element = new FakeElement();
  const seen: [string, boolean][] = [];
  element.asElement().addEventListener('keydown', (event) => {
    seen.push([event.key, event.shiftKey]);
    event.preventDefault();
  });
  assert.equal(element.fire('keydown', { key: 'ArrowUp', shiftKey: true }).defaultPrevented, true);
  assert.equal(element.fire('pointerdown', { pointerId: 1 }).defaultPrevented, false);
  assert.deepEqual(seen, [['ArrowUp', true]]);
});

test('focus and pointer capture are remembered', () => {
  const element = new FakeElement();
  element.focus();
  assert.equal(element.focused, true);
  element.setPointerCapture(3);
  assert.equal(element.hasPointerCapture(3), true);
  element.releasePointerCapture(3);
  assert.equal(element.hasPointerCapture(3), false);
});

test('an element leads to the window it is given', () => {
  const clock = new Clock();
  const element = new FakeElement({}, clock.window).asElement();
  assert.equal(element.ownerDocument.defaultView?.performance.now(), clock.now);
});
