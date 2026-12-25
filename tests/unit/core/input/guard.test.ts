import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInput } from '../../../../src/core/input/input.ts';
import { FakeElement } from '../../../helpers/dom.ts';
import { Hands, line } from './hands.ts';
import type { PageOptions } from './hands.ts';

const FINGER = { pointerType: 'touch' };

const mode = (hands: Hands): string => ({ none: 'greedy', 'pan-y': 'cooperative' })[hands.stage.style.touchAction!] ?? 'unknown';

const pages: [name: string, page: PageOptions, want: string][] = [
  ['a page that does not scroll', { page: 900, height: 300 }, 'greedy'],
  ['a small viewer on a page that scrolls', { page: 3000, height: 600 }, 'cooperative'],
  ['a viewer just below 90 % of the window', { page: 3000, height: 809 }, 'cooperative'],
  ['a viewer that fills 90 % of the window', { page: 3000, height: 810 }, 'greedy'],
  ['a page that its body keeps from scrolling', { page: 3000, height: 300, overflow: ['visible', 'hidden'] }, 'greedy'],
  ['a page that its root keeps from scrolling', { page: 3000, height: 300, overflow: ['hidden', 'visible'] }, 'greedy'],
  ['a page that is clipped', { page: 3000, height: 300, overflow: ['clip', 'auto'] }, 'greedy'],
  ['a page that scrolls around a body that does not', { page: 3000, height: 300, overflow: ['scroll', 'hidden'] }, 'cooperative'],
  ['a page that scrolls around a clipped body', { page: 3000, height: 300, overflow: ['auto', 'clip'] }, 'cooperative'],
  ['a body that scrolls in place of the page', { inBody: 3000, height: 300, overflow: ['hidden', 'auto'] }, 'cooperative'],
  ['a body that scrolls in a page that could', { inBody: 3000, height: 300, overflow: ['auto', 'auto'] }, 'cooperative'],
  ['a box that scrolls', { box: ['auto', 3000], height: 300 }, 'cooperative'],
  ['a box that scrolls on a page that does not', { box: ['scroll', 3000], height: 300, page: 3000, overflow: ['hidden', 'hidden'] }, 'cooperative'],
  ['a box with nothing to scroll', { box: ['auto', 400], height: 300 }, 'greedy'],
  ['a box that cuts off', { box: ['hidden', 3000], height: 300 }, 'greedy'],
  ['a viewer that fills a box that scrolls', { box: ['auto', 3000], height: 900 }, 'greedy'],
  ['a frame', { framed: true, height: 900 }, 'cooperative'],
  ['a frame in fullscreen', { framed: true, fullscreen: true }, 'greedy'],
];

for (const [name, page, want] of pages) {
  test(`auto on ${name} is ${want}`, () => {
    for (const options of [{}, { gesture: 'auto' as const }, { gesture: undefined }]) assert.equal(mode(new Hands(options, page)), want);
    assert.equal(mode(new Hands({ gesture: 'greedy' }, page)), 'greedy');
    assert.equal(mode(new Hands({ gesture: 'cooperative' }, page)), 'cooperative');
  });
}

test('auto is decided again with the size, and before a gesture', () => {
  const hands = new Hands({}, { page: 3000, height: 600 });
  hands.page.height = 900;
  assert.equal(mode(hands), 'cooperative');
  hands.resized();
  assert.equal(mode(hands), 'greedy');
  hands.page.height = 400;
  hands.resized();
  assert.equal(mode(hands), 'cooperative');

  const early = new Hands({}, { page: 400, height: 300 });
  early.page.page = 3000;
  assert.equal(early.wheel(100).defaultPrevented, false);
  assert.deepEqual([mode(early), early.told()], ['cooperative', ['blocked wheel']]);
  early.page.page = 400;
  early.tap([5, 5]);
  assert.equal(mode(early), 'greedy');
});

test('one finger turns under the guard, two tilt', () => {
  const hands = new Hands({ gesture: 'cooperative', inertia: false });
  hands.drag(line([300, 300], [400, 350], 10), FINGER);
  const pans = hands.moved('panBy');
  assert.ok(pans.every(([, dy]) => dy === 0));
  assert.ok(Math.abs(pans.reduce((sum, [dx]) => sum + dx!, 0) - (100 - 10 / Math.hypot(1, 0.5))) < 0.01);

  hands.pointer('pointerdown', [300, 300], FINGER);
  hands.pointer('pointerdown', [400, 300], { ...FINGER, pointerId: 2 });
  for (const [x, y] of line([300, 300], [300, 380], 8)) {
    hands.pointer('pointermove', [x, y], FINGER);
    hands.pointer('pointermove', [x + 100, y], { ...FINGER, pointerId: 2 });
  }
  assert.ok(Math.abs(hands.moved('panBy').reduce((sum, [, dy]) => sum + dy!, 0) - 80) < 0.01);
  assert.deepEqual(hands.told(), []);
});

test('the inertia of one finger under the guard does not tilt either', () => {
  const hands = new Hands({ gesture: 'cooperative' });
  hands.drag(line([300, 300], [400, 350], 10), FINGER);
  const [[vx, vy]] = hands.moved('fling') as [[number, number]];
  assert.ok(vx > 0.9);
  assert.equal(vy, 0);
});

test('a vertical drag of one finger is held back once, and is no tap', () => {
  const hands = new Hands({ gesture: 'cooperative' });
  hands.drag(line([300, 300], [310, 400], 10), FINGER);
  assert.deepEqual([hands.told(), hands.moved('panBy')], [['blocked touch'], []]);

  hands.pointer('pointerdown', [300, 300], FINGER);
  hands.pointer('pointermove', [300, 280], FINGER);
  hands.pointer('pointercancel', [0, 0], FINGER);
  assert.deepEqual(hands.told(), ['blocked touch']);

  hands.pointer('pointerdown', [300, 300], FINGER);
  hands.pointer('pointercancel', [0, 0], FINGER);
  assert.deepEqual([hands.told(), hands.moved('panBy')], [['blocked touch'], []]);
});

test('without the guard a finger does what a mouse does, and a cancelled press is nothing', () => {
  const hands = new Hands({ gesture: 'greedy', inertia: false });
  hands.drag(line([300, 300], [300, 400], 10), FINGER);
  assert.ok(Math.abs(hands.moved('panBy').reduce((sum, [, dy]) => sum + dy!, 0) - 90) < 0.01);
  hands.pointer('pointerdown', [300, 300], FINGER);
  hands.pointer('pointercancel', [0, 0], FINGER);
  assert.deepEqual(hands.told(), []);
});

test('the guard does not concern a mouse that drags', () => {
  const hands = new Hands({ gesture: 'cooperative', inertia: false });
  hands.drag(line([300, 300], [300, 400], 10));
  assert.ok(Math.abs(hands.moved('panBy').reduce((sum, [, dy]) => sum + dy!, 0) - 94) < 0.01);
  assert.deepEqual(hands.told(), []);
});

test('the guard changes in the middle of a drag', () => {
  const hands = new Hands({ gesture: 'greedy' });
  hands.pointer('pointerdown', [300, 300], FINGER);
  hands.pointer('pointermove', [330, 330], FINGER);
  hands.moved();
  hands.pointer('pointermove', [340, 340], FINGER);
  hands.input.setOptions({ gesture: 'cooperative' });
  hands.pointer('pointermove', [350, 350], FINGER);
  assert.deepEqual(hands.moved('panBy'), [[10, 10], [10, 0]]);
});

test('a window that can do next to nothing is no reason to throw', () => {
  const stage = new FakeElement({}, { document: {}, cancelAnimationFrame: () => {} }).asElement();
  const input = createInput(stage, {} as never, {} as never, {} as never);
  input.setOptions({ gesture: 'greedy' });
  input.destroy();
});
