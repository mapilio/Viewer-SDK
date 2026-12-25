import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hands } from './hands.ts';

const near = (got: number, want: number, eps = 1e-3): void => assert.ok(Math.abs(got - want) <= eps, `${got}, not ${want}`);

test('the wheel zooms about the pointer', () => {
  const hands = new Hands({ gesture: 'greedy' });
  assert.equal(hands.wheel(100, { clientX: 130, clientY: 250 }).defaultPrevented, true);
  hands.wheel(-120);
  assert.deepEqual(hands.moved(), [
    [1.162, 100, 200],
    [0.835, 400, 300],
  ]);
  near(hands.view.getView().fov, 100 * Math.exp(-20 * 0.0015));
});

test('lines and pages count as pixels', () => {
  const hands = new Hands({ gesture: 'greedy' });
  hands.wheel(3, { deltaMode: 1 });
  hands.wheel(-1, { deltaMode: 2 });
  const [[lines], [pages]] = hands.moved() as [[number], [number]];
  near(Math.log(lines), 0.1485);
  near(Math.log(pages), -0.6, 2e-3);
});

test('a pinch on a trackpad is stronger, a wheel with Ctrl is not', () => {
  const hands = new Hands({ gesture: 'greedy' });
  hands.wheel(4, { ctrlKey: true });
  hands.wheel(-4, { ctrlKey: true });
  hands.wheel(120, { ctrlKey: true });
  hands.wheel(-300, { ctrlKey: true });
  hands.moved().forEach(([factor], i) => near(Math.log(factor!), [0.04, -0.04, 0.18, -0.18][i]!));
});

test('what is not taken is left to the page', () => {
  const hands = new Hands({ gesture: 'greedy' });
  assert.equal(hands.wheel(0, { deltaX: 40 }).defaultPrevented, false);
  hands.input.setOptions({ wheel: false });
  assert.equal(hands.wheel(100).defaultPrevented, false);
  assert.equal(hands.wheel(100, { ctrlKey: true }).defaultPrevented, false);
  hands.input.setOptions({ gesture: 'cooperative' });
  assert.equal(hands.wheel(100).defaultPrevented, false);
  assert.deepEqual([hands.moved(), hands.told()], [[], []]);
  hands.input.setOptions({ wheel: undefined, gesture: 'greedy' });
  assert.equal(hands.wheel(100).defaultPrevented, true);
});

test('the guard wants Ctrl or Cmd and tells once per turn', () => {
  const hands = new Hands({ gesture: 'cooperative' });
  for (let i = 0; i < 20; i++) {
    assert.equal(hands.wheel(40).defaultPrevented, false);
    hands.clock.advance(50);
  }
  assert.deepEqual([hands.moved(), hands.told()], [[], ['blocked wheel']]);
  assert.equal(hands.wheel(40, { ctrlKey: true }).defaultPrevented, true);
  assert.equal(hands.wheel(40, { metaKey: true }).defaultPrevented, true);
  assert.deepEqual([hands.moved().length, hands.told()], [2, []]);
  hands.wheel(40);
  assert.deepEqual(hands.told(), ['blocked wheel']);
  hands.clock.advance(400);
  hands.wheel(40);
  assert.deepEqual(hands.told(), ['blocked wheel']);
});

test('the wheel is for what scrolls on the stage, not for the picture under it', () => {
  for (const gesture of ['greedy', 'cooperative'] as const) {
    const hands = new Hands({ gesture });
    const list = { parentElement: hands.stage, overflowY: 'auto', clientHeight: 80, scrollHeight: 400 };
    for (const target of [list, { parentElement: list, clientHeight: 20, scrollHeight: 20 }]) assert.equal(hands.wheel(100, { target }).defaultPrevented, false);
    assert.deepEqual([hands.moved(), hands.told()], [[], []]);
    for (const target of [{ ...list, scrollHeight: 80 }, { ...list, overflowY: 'hidden' }]) assert.equal(hands.wheel(100, { target, metaKey: true }).defaultPrevented, true);
    assert.equal(hands.wheel(4, { target: list, ctrlKey: true }).defaultPrevented, true);
    assert.equal(hands.moved().length, 3);
  }
});
