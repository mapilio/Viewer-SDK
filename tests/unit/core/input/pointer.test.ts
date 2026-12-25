import assert from 'node:assert/strict';
import { test } from 'node:test';
import { screenDensity } from '../../../../src/core/math/view.ts';
import { Hands, line } from './hands.ts';

const FINGER = { pointerType: 'touch' };
const SECOND = { ...FINGER, pointerId: 2 };

const near = (got: number, want: number, eps = 1e-6): void => assert.ok(Math.abs(got - want) <= eps, `${got}, not ${want}`);

const sum = (moves: number[][]): number[] => moves.reduce(([x, y], [dx, dy]) => [x! + dx!, y! + dy!], [0, 0]);

test('a press becomes a drag beyond the slop, and the view does not jump', () => {
  for (const [more, slop] of [[{}, 6], [{ pointerType: 'pen' }, 6], [FINGER, 10]] as const) {
    const hands = new Hands();
    hands.pointer('pointerdown', [100, 100], more);
    hands.pointer('pointermove', [100 + slop, 100], more);
    assert.deepEqual(hands.moved('panBy'), []);
    hands.pointer('pointermove', [100 + slop + 0.5, 100], more);
    hands.pointer('pointermove', [90, 100], more);
    hands.pointer('pointermove', [90, 70], more);
    assert.deepEqual(hands.moved('panBy'), [
      [0.5, 0],
      [-(slop + 10.5), 0],
      [0, -30],
    ]);
    hands.pointer('pointerup', [90, 70], more);
    assert.deepEqual(hands.told(), []);
  }
});

test('the way of a drag does not depend on how often the pointer reports', () => {
  for (const steps of [1, 3, 40]) {
    const hands = new Hands({ inertia: false });
    hands.drag(line([100, 100], [180, 160], steps));
    const [dx, dy] = sum(hands.moved('panBy'));
    near(dx!, 80 - 6 * 0.8, 0.05);
    near(dy!, 60 - 6 * 0.6, 0.05);
  }
});

test('the way from the last report to the release counts', () => {
  const hands = new Hands({ inertia: false });
  hands.pointer('pointerdown', [100, 100]);
  hands.pointer('pointermove', [120, 100]);
  hands.pointer('pointerup', [135, 100]);
  assert.deepEqual(hands.moved('panBy'), [[14, 0], [15, 0]]);
  hands.pointer('pointerdown', [100, 100]);
  hands.pointer('pointerup', [135, 100]);
  assert.deepEqual([hands.moved('panBy'), hands.told()], [[[29, 0]], []]);
});

test('text around the viewer is not selected by a drag', () => {
  const hands = new Hands();
  assert.equal(hands.stage.fire('selectstart').defaultPrevented, false);
  hands.pointer('pointerdown', [100, 100]);
  assert.equal(hands.stage.fire('selectstart').defaultPrevented, true);
  hands.pointer('pointerup', [100, 100]);
  assert.equal(hands.stage.fire('selectstart').defaultPrevented, false);
});

test('a press that comes back to its place after a drag is no tap', () => {
  const hands = new Hands();
  hands.drag([[100, 100], [120, 100], [100, 100]]);
  assert.deepEqual(hands.told(), []);
});

test('a tap is told at once, a second one near by makes a pair', () => {
  const hands = new Hands();
  hands.tap([100, 100]);
  assert.deepEqual(hands.told(), ['tap 100 100 mouse']);
  hands.clock.advance(250);
  hands.tap([124, 100]);
  assert.deepEqual(hands.told(), ['tap 124 100 mouse', 'double 124 100']);
  hands.clock.advance(100);
  hands.tap([124, 100]);
  assert.deepEqual(hands.told(), ['tap 124 100 mouse']);
  hands.clock.advance(100);
  hands.tap([124, 100], FINGER);
  assert.deepEqual(hands.told(), ['tap 124 100 touch', 'double 124 100']);
  assert.equal(hands.clock.pending.timeouts, 0);
});

test('taps that are late, far apart or unwanted make no pair', () => {
  const hands = new Hands();
  hands.tap([100, 100]);
  hands.clock.advance(251);
  hands.tap([100, 100]);
  hands.clock.advance(10);
  hands.tap([125, 100]);
  hands.input.setOptions({ doubleClickZoom: false });
  hands.tap([125, 100]);
  assert.deepEqual(hands.told().filter((line) => !line.startsWith('tap')), []);
  hands.input.setOptions({ doubleClickZoom: true });
  hands.tap([125, 100]);
  assert.deepEqual(hands.told(), ['tap 125 100 mouse', 'double 125 100']);
});

test('two taps with something else between them make no pair', () => {
  const between: Record<string, (hands: Hands) => void> = {
    'a drag': (hands) => hands.drag(line([100, 100], [160, 100], 3), FINGER),
    'a drag for the page': (hands) => hands.drag(line([100, 100], [100, 160], 3), FINGER),
    'two fingers': (hands) => {
      hands.pointer('pointerdown', [100, 100], FINGER);
      hands.pointer('pointerdown', [200, 100], SECOND);
      hands.pointer('pointerup', [200, 100], SECOND);
      hands.pointer('pointerup', [100, 100], FINGER);
    },
    'a press that is cancelled': (hands) => {
      hands.pointer('pointerdown', [100, 100], FINGER);
      hands.pointer('pointercancel', [0, 0], FINGER);
    },
  };
  for (const [name, act] of Object.entries(between)) {
    const hands = new Hands({ gesture: name === 'a drag for the page' ? 'cooperative' : 'greedy' });
    hands.tap([100, 100], FINGER);
    act(hands);
    hands.tap([100, 100], FINGER);
    assert.deepEqual(hands.told().filter((told) => !told.startsWith('blocked')), ['tap 100 100 touch', 'tap 100 100 touch'], name);
    hands.tap([100, 100], FINGER);
    assert.deepEqual(hands.told(), ['tap 100 100 touch', 'double 100 100'], name);
  }
});

test('only the first button presses', () => {
  const hands = new Hands();
  for (const button of [1, 2]) hands.drag(line([100, 100], [200, 100], 5), { button, buttons: 4 });
  assert.deepEqual([hands.told(), hands.moved()], [[], []]);
});

test('a press on a control is not for the stage', () => {
  const hands = new Hands();
  for (const localName of ['button', 'canvas']) {
    const target = { localName, parentNode: hands.stage };
    hands.pointer('pointerdown', [100, 100], { target });
    hands.pointer('pointermove', [150, 100], { target });
    hands.pointer('pointerup', [150, 100], { target });
    hands.tap([100, 100], { target });
    assert.deepEqual([hands.told(), hands.moved(), hands.stage.hasPointerCapture(1)], [[], [], false]);
  }
});

test('a press takes the pointer and stops what moves', () => {
  const hands = new Hands();
  hands.view.fling(1, 0);
  hands.pointer('pointerdown', [100, 100]);
  assert.equal(hands.stage.hasPointerCapture(1), true);
  const { bearing } = hands.view.getView();
  hands.view.tick(16);
  assert.equal(hands.view.getView().bearing, bearing);
});

test('a drag goes on with the velocity it had, whatever the sampling rate', () => {
  for (const every of [2, 8, 16, 32]) {
    const hands = new Hands();
    const steps = Math.round(320 / every);
    hands.drag(line([100, 300], [420, 140], steps), {}, every);
    const [[vx, vy]] = hands.moved('fling') as [[number, number]];
    near(vx, 1, 0.02);
    near(vy, -0.5, 0.01);
  }
});

test('nothing goes on after a rest, without inertia or without motion', () => {
  const rested = new Hands();
  rested.pointer('pointerdown', [100, 100]);
  for (const [x, y] of line([100, 100], [300, 100], 20)) {
    rested.clock.advance(10);
    rested.pointer('pointermove', [x, y]);
  }
  rested.clock.advance(80);
  rested.pointer('pointerup', [300, 100]);
  assert.deepEqual(rested.moved('fling'), [[0, 0]]);

  const nudged = new Hands();
  nudged.pointer('pointerdown', [100, 100]);
  for (const [x, y] of line([100, 100], [200, 100], 10)) {
    nudged.clock.advance(10);
    nudged.pointer('pointermove', [x, y]);
  }
  nudged.clock.advance(60);
  nudged.pointer('pointerup', [201, 100]);
  assert.deepEqual(nudged.moved('fling'), [[0, 0]]);

  const without = new Hands({ inertia: false });
  without.drag(line([100, 100], [300, 100], 20));
  assert.deepEqual(without.moved('fling'), [[0, 0]]);

  const calm = new Hands({}, { calm: true });
  calm.drag(line([100, 100], [300, 100], 20));
  assert.equal(calm.view.tick(16), false);

  const switched = new Hands();
  switched.pointer('pointerdown', [100, 100]);
  switched.clock.advance(20);
  switched.pointer('pointermove', [150, 100]);
  switched.input.setOptions({ inertia: false });
  switched.pointer('pointerup', [150, 100]);
  assert.deepEqual(switched.moved('fling'), [[0, 0]]);
});

test('two fingers pan and zoom, and never tap', () => {
  const hands = new Hands({ inertia: false });
  const spot = 400;
  hands.pointer('pointerdown', [spot - 50, 300], FINGER);
  hands.pointer('pointerdown', [spot + 50, 300], SECOND);
  hands.pointer('pointerup', [spot + 50, 300], SECOND);
  hands.pointer('pointerup', [spot - 50, 300], FINGER);
  assert.deepEqual(hands.told(), []);

  const before = hands.view.getView();
  hands.pointer('pointerdown', [spot - 50, 300], FINGER);
  hands.pointer('pointerdown', [spot + 50, 300], SECOND);
  for (let i = 51; i <= 100; i++) {
    hands.pointer('pointermove', [spot - i, 300], FINGER);
    hands.pointer('pointermove', [spot + i, 300], SECOND);
  }
  const wide = hands.view.getView();
  near(screenDensity(wide) / screenDensity(before), 2, 1e-5);
  near(wide.bearing, 0, 0.2);
  for (let i = 99; i >= 50; i--) {
    hands.pointer('pointermove', [spot - i, 300], FINGER);
    hands.pointer('pointermove', [spot + i, 300], SECOND);
  }
  near(hands.view.getView().fov, before.fov, 1e-4);
});

test('a steady pair of fingers does not zoom, also at the limit', () => {
  const hands = new Hands({ maxFov: 100, inertia: false });
  hands.view.setLimits({ minFov: 10, maxFov: 100, maxScale: 3 });
  hands.pointer('pointerdown', [300, 300], FINGER);
  hands.pointer('pointerdown', [400, 300], SECOND);
  for (let i = 1; i <= 60; i++) {
    hands.pointer('pointermove', [300 + 4 * i, 300], FINGER);
    hands.pointer('pointermove', [400 + 4 * i, 300], SECOND);
  }
  near(hands.view.getView().fov, 100, 1e-4);
});

test('one finger of a pinch goes on as a drag without a jump and without a throw', () => {
  const hands = new Hands();
  hands.pointer('pointerdown', [300, 300], FINGER);
  hands.pointer('pointerdown', [400, 300], SECOND);
  hands.clock.advance(20);
  hands.pointer('pointermove', [440, 300], SECOND);
  hands.pointer('pointerup', [300, 300], FINGER);
  hands.moved();
  hands.pointer('pointermove', [445, 302], SECOND);
  assert.deepEqual(hands.moved(), [[5, 2]]);
  hands.clock.advance(20);
  hands.pointer('pointermove', [465, 302], SECOND);
  hands.pointer('pointerup', [465, 302], SECOND);
  assert.deepEqual(hands.moved('fling'), [[0, 0]]);
  assert.deepEqual(hands.told(), []);

  hands.pointer('pointerdown', [300, 300], FINGER);
  hands.pointer('pointerdown', [400, 300], SECOND);
  hands.pointer('pointerup', [300, 300], FINGER);
  for (let i = 1; i <= 20; i++) {
    hands.clock.advance(10);
    hands.pointer('pointermove', [400 - 10 * i, 300], SECOND);
  }
  hands.pointer('pointerup', [200, 300], SECOND);
  assert.deepEqual(hands.moved('fling'), [[-1, 0]]);
});

test('a release that got lost ends the drag at the next move', () => {
  const hands = new Hands();
  hands.pointer('pointerdown', [100, 100]);
  hands.pointer('pointermove', [150, 100], { buttons: 0 });
  assert.deepEqual([hands.moved('panBy'), hands.told()], [[], []]);
  hands.pointer('pointermove', [160, 100], { buttons: 0 });
  hands.clock.frame();
  assert.deepEqual(hands.told(), ['hover 160 100']);
});

test('losing the pointer ends the drag', () => {
  const hands = new Hands({ inertia: false });
  hands.pointer('pointerdown', [100, 100], FINGER);
  hands.pointer('pointermove', [130, 100], FINGER);
  assert.deepEqual(hands.moved('panBy'), [[20, 0]]);
  hands.pointer('lostpointercapture', [130, 100], FINGER);
  hands.pointer('pointermove', [160, 100], FINGER);
  assert.deepEqual([hands.moved('panBy'), hands.told()], [[], []]);
});

test('a finger that the stage lost without a word is no part of the next gesture', () => {
  for (const moved of [false, true]) {
    const hands = new Hands({ inertia: false });
    hands.pointer('pointerdown', [100, 100], FINGER);
    if (moved) hands.pointer('pointermove', [130, 100], FINGER);
    hands.stage.releasePointerCapture(1);
    hands.moved();
    hands.tap([300, 200], SECOND);
    assert.deepEqual(hands.told(), ['tap 300 200 touch']);
    hands.drag(line([300, 200], [400, 200], 10), { ...FINGER, pointerId: 3 });
    assert.deepEqual([sum(hands.moved('panBy')), hands.moved('zoomAt')], [[90, 0], []]);
  }
});

test('a pointer that cannot be captured drags and taps all the same', () => {
  const hands = new Hands({ inertia: false });
  hands.stage.setPointerCapture = () => {
    throw new Error('No active pointer');
  };
  hands.drag(line([100, 100], [200, 100], 10));
  assert.deepEqual(sum(hands.moved('panBy')), [94, 0]);
  hands.tap([100, 100]);
  assert.deepEqual(hands.told(), ['tap 100 100 mouse']);
});

test('a mouse that hovers is told once per frame', () => {
  const hands = new Hands();
  for (const x of [10, 20, 30]) hands.pointer('pointermove', [x, 40], { buttons: 0 });
  assert.deepEqual(hands.told(), []);
  hands.clock.frame();
  assert.deepEqual(hands.told(), ['hover 30 40']);
  hands.clock.frame(3);
  assert.deepEqual(hands.told(), []);
  hands.pointer('pointermove', [50, 40], { buttons: 0, pointerType: 'pen' });
  hands.pointer('pointermove', [60, 40], { ...FINGER, buttons: 0 });
  hands.clock.frame();
  assert.deepEqual(hands.told(), ['hover 50 40']);
});

test('hovering ends at the edge, at a control and with a drag', () => {
  const hands = new Hands();
  const hover = (): void => {
    hands.pointer('pointermove', [50, 40], { buttons: 0 });
    hands.clock.frame();
    assert.deepEqual(hands.told(), ['hover 50 40']);
  };
  hands.pointer('pointerleave', [0, 0]);
  assert.deepEqual(hands.told(), []);

  hover();
  hands.pointer('pointermove', [55, 40], { buttons: 0 });
  hands.pointer('pointerleave', [0, 0]);
  hands.clock.frame();
  assert.deepEqual(hands.told(), ['leave']);

  hover();
  const target = { localName: 'button', parentNode: hands.stage };
  for (const x of [51, 52]) hands.pointer('pointermove', [x, 40], { buttons: 0, target });
  assert.deepEqual(hands.told(), ['leave']);

  hover();
  hands.pointer('pointermove', [52, 40], { buttons: 0 });
  hands.pointer('pointerdown', [50, 40]);
  hands.pointer('pointermove', [53, 40]);
  hands.clock.frame();
  assert.deepEqual(hands.told(), []);
  hands.pointer('pointermove', [60, 40]);
  hands.clock.frame();
  assert.deepEqual(hands.told(), ['leave']);
  hands.pointer('pointerup', [60, 40]);
  hover();
});

test('a viewer that the host has scaled is touched where it seems to be', () => {
  const hands = new Hands({ inertia: false }, { scale: 0.5 });
  hands.tap([200, 120]);
  assert.deepEqual(hands.told(), ['tap 200 120 mouse']);
  hands.drag([[200, 120], [240, 120], [250, 120]]);
  assert.deepEqual(hands.moved('panBy'), [[34, 0], [10, 0]]);
});

test('nothing is left behind', () => {
  const hands = new Hands();
  hands.pointer('pointermove', [30, 40], { buttons: 0 });
  assert.equal(hands.clock.pending.frames, 1);
  assert.equal(hands.observers, 1);
  hands.input.destroy();
  assert.deepEqual([hands.clock.pending, hands.observers], [{ timeouts: 0, intervals: 0, frames: 0 }, 0]);
  hands.pointer('pointermove', [30, 40], { buttons: 0 });
  hands.drag(line([100, 100], [200, 100], 5));
  hands.tap([100, 100]);
  assert.equal(hands.wheel(100).defaultPrevented, false);
  assert.equal(hands.key('Home').stopped, false);
  assert.deepEqual([hands.clock.pending.frames, hands.told(), hands.moved()], [0, [], []]);
});
