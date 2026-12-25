import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGroup } from '../../../../src/core/scene/mirror.ts';
import { Element, Page } from './dom.ts';

interface Way {
  label: string;
  bearing: number;
}

const way = (label: string, bearing: number): Way => ({ label, bearing });

function setup() {
  const page = new Page();
  const stage = new Element('div', page);
  const pressed: string[] = [];
  let changes = 0;
  const group = createGroup<Way>(stage as unknown as HTMLElement, stage as unknown as HTMLElement, {
    distance: (a, b) => Math.abs(a.bearing - b.bearing),
    press: ({ label }) => void pressed.push(label),
    changed: () => void changes++,
  });
  return {
    page,
    stage,
    group,
    active: () => group.active?.label ?? null,
    pressed,
    get changes() {
      return changes;
    },
    buttons: () => stage.find('button'),
    labels: () => stage.find('button').map((button) => button.textContent),
    stops: () => stage.find('button').filter((button) => button.tabIndex === 0).map((button) => button.textContent),
  };
}

test('the buttons have the order and the names of the entries', () => {
  const { group, labels, stops } = setup();
  group.set([way('ahead', 0), way('back', 180), way('left', 270)]);
  assert.deepEqual(labels(), ['ahead', 'back', 'left']);
  assert.deepEqual(stops(), ['ahead']);
  group.set([]);
  assert.deepEqual(labels(), []);
});

test('the arrow keys move inside the group and Tab leaves it', () => {
  const { page, group, buttons, stops, active } = setup();
  group.set([way('a', 0), way('b', 100), way('c', 200)]);
  buttons()[0]!.focus();
  const press = (key: string): boolean => page.active!.fire('keydown', { key }).stopped;
  assert.equal(press('ArrowRight'), true);
  assert.equal(active(), 'b');
  assert.deepEqual(stops(), ['b']);
  press('ArrowDown');
  press('ArrowRight');
  assert.equal(active(), 'a');
  press('ArrowUp');
  assert.equal(active(), 'c');
  press('Home');
  assert.equal(active(), 'a');
  press('End');
  assert.equal(active(), 'c');
  assert.equal(press('Tab'), false);
  assert.equal(press('Enter'), false);
});

test('a button presses its entry', () => {
  const { group, buttons, pressed } = setup();
  group.set([way('a', 0), way('b', 100)]);
  buttons()[1]!.fire('click');
  assert.deepEqual(pressed, ['b']);
});

test('the focus stays on the way ahead when the ways change', () => {
  const { page, group, buttons, labels, active } = setup();
  group.set([way('back', 180), way('ahead', 2)]);
  buttons()[1]!.focus();
  group.set([way('next ahead', 10), way('left', 40), way('back', 180), way('right', 90)]);
  assert.equal(active(), 'next ahead');
  assert.equal(page.active?.textContent, 'next ahead');
  assert.deepEqual(labels(), ['next ahead', 'left', 'back', 'right']);
});

test('the focus waits on the stage for a way that is gone, and returns to it', () => {
  const { page, stage, group, buttons, active } = setup();
  group.set([way('ahead', 0), way('back', 180)]);
  buttons()[0]!.focus();
  group.set([]);
  assert.equal(page.active, stage);
  assert.equal(active(), null);
  group.set([way('back', 180), way('next', 20)]);
  assert.equal(active(), 'next');
});

test('the focus does not come back to somebody who has moved on', () => {
  const { page, stage, group, buttons, active } = setup();
  const elsewhere = new Element('button', page);
  group.set([way('ahead', 0)]);
  buttons()[0]!.focus();
  group.set([]);
  assert.equal(page.active, stage);
  elsewhere.focus();
  group.set([way('next', 0)]);
  assert.equal(page.active, elsewhere);
  assert.equal(active(), null);
});

test('another direction does not take the focus', () => {
  const { page, stage, group, buttons } = setup();
  group.set([way('ahead', 0)]);
  buttons()[0]!.focus();
  group.set([way('back', 180)]);
  assert.equal(page.active, stage);
});

test('at most 40 buttons and one that leads to the rest', () => {
  const { page, group, buttons, labels, pressed, active } = setup();
  group.set(Array.from({ length: 95 }, (_, i) => way(`w${i}`, i * 100)));
  assert.equal(labels().length, 41);
  assert.equal(labels()[40], '+55');
  buttons()[40]!.focus();
  assert.equal(active(), null);
  buttons()[40]!.fire('click');
  assert.deepEqual([labels()[0], labels()[39], labels()[40]], ['w40', 'w79', '+55']);
  assert.equal(active(), 'w40');
  buttons()[40]!.fire('click');
  assert.equal(labels()[0], 'w80');
  assert.equal(labels().length, 16);
  assert.equal(page.active?.textContent, 'w80');
  buttons()[2]!.fire('click');
  assert.deepEqual(pressed, ['w82']);
  group.set(Array.from({ length: 3 }, (_, i) => way(`w${i}`, i * 100)));
  assert.deepEqual(labels(), ['w0', 'w1', 'w2']);
});

test('the button that leads on keeps the focus while the entries are set again', () => {
  const { page, group, buttons, labels, active } = setup();
  const ways = (count: number): Way[] => Array.from({ length: count }, (_, i) => way(`w${i}`, i * 100));
  group.set(ways(50));
  buttons()[0]!.focus();
  page.active!.fire('keydown', { key: 'End' });
  group.set(ways(50));
  assert.equal(page.active?.textContent, '+10');
  group.set(ways(52));
  assert.equal(page.active?.textContent, '+12');
  page.active!.fire('click');
  assert.equal(active(), 'w40');
  page.active!.fire('keydown', { key: 'End' });
  group.set(ways(45));
  assert.equal(page.active?.textContent, '+40');
  assert.equal(labels()[0], 'w40');
  group.set(ways(45));
  page.active!.fire('click');
  assert.equal(active(), 'w0');
});

test('the focus leaves the button that leads on when it is no longer needed', () => {
  const { page, stage, group, buttons } = setup();
  group.set(Array.from({ length: 41 }, (_, i) => way(`w${i}`, i * 100)));
  buttons()[40]!.focus();
  group.set([way('w0', 0)]);
  assert.equal(page.active, stage);
});

test('a group can be given fewer buttons', () => {
  const { group, buttons, labels } = setup();
  const ways = Array.from({ length: 7 }, (_, i) => way(`w${i}`, i * 100));
  group.set(ways, 3);
  assert.deepEqual(labels(), ['w0', 'w1', 'w2', '+4']);
  buttons()[3]!.fire('click');
  assert.deepEqual(labels(), ['w3', 'w4', 'w5', '+4']);
  group.set(ways, 40);
  assert.deepEqual(labels().length, 7);
});

test('keys that belong to the browser are left to it', () => {
  const { group, buttons, active } = setup();
  group.set([way('a', 0), way('b', 100)]);
  buttons()[0]!.focus();
  for (const modifier of ['altKey', 'ctrlKey', 'metaKey']) {
    for (const key of ['ArrowRight', 'End']) {
      const { defaultPrevented, stopped } = buttons()[0]!.fire('keydown', { key, [modifier]: true });
      assert.deepEqual([defaultPrevented, stopped, active()], [false, false, 'a']);
    }
  }
});
