import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Emitter } from '../../../src/shared/emitter.ts';

interface Events {
  view: { bearing: number };
  load: undefined;
}

test('listeners receive events until they are removed', () => {
  const e = new Emitter<Events>();
  const seen: number[] = [];
  const off = e.on('view', (v) => seen.push(v.bearing));
  e.emit('view', { bearing: 1 });
  off();
  e.emit('view', { bearing: 2 });
  assert.deepEqual(seen, [1]);
});

test('once fires a single time', () => {
  const e = new Emitter<Events>();
  let count = 0;
  e.once('load', () => count++);
  e.emit('load', undefined);
  e.emit('load', undefined);
  assert.equal(count, 1);
});

test('once fires a single time even when an earlier listener sends the event again', () => {
  const e = new Emitter<Events>();
  let count = 0;
  e.once('load', () => e.emit('load', undefined));
  e.once('load', () => count++);
  e.emit('load', undefined);
  assert.equal(count, 1);
});

test('a listener may remove itself or others while an event is delivered', () => {
  const e = new Emitter<Events>();
  const seen: string[] = [];
  const second = (): void => void seen.push('second');
  e.on('load', () => {
    seen.push('first');
    e.off('load', second);
  });
  e.on('load', second);
  e.emit('load', undefined);
  e.emit('load', undefined);
  assert.deepEqual(seen, ['first', 'second', 'first']);
});

test('a listener that is added while an event is delivered waits for the next one', () => {
  const e = new Emitter<Events>();
  let late = 0;
  e.once('load', () => e.on('load', () => late++));
  e.emit('load', undefined);
  assert.equal(late, 0);
  e.emit('load', undefined);
  assert.equal(late, 1);
});

test('off removes a listener that was added with once', () => {
  const e = new Emitter<Events>();
  let count = 0;
  const listener = (): void => void count++;
  e.once('load', listener);
  e.off('load', listener);
  e.emit('load', undefined);
  assert.equal(count, 0);
});

test('one off takes one of two registrations', () => {
  const e = new Emitter<Events>();
  let count = 0;
  const listener = (): void => void count++;
  e.on('load', listener);
  const off = e.on('load', listener);
  off();
  off();
  e.emit('load', undefined);
  assert.equal(count, 1);
  e.off('load', () => {});
  e.emit('load', undefined);
  assert.equal(count, 2);
  e.off('load', listener);
  e.emit('load', undefined);
  assert.equal(count, 2);
});

test('nobody hears anything after removeAll, not even the rest of the event under way', () => {
  const e = new Emitter<Events>();
  const seen: string[] = [];
  e.on('load', () => {
    seen.push('first');
    e.emit('view', { bearing: 0 });
    e.removeAll();
  });
  e.on('load', () => seen.push('second'));
  e.on('view', () => seen.push('last words'));
  e.emit('load', undefined);
  e.emit('load', undefined);
  assert.deepEqual(seen, ['first', 'last words']);
});

test('a throwing listener does not stop the others and is reported to the console', (t) => {
  const e = new Emitter<Events>();
  const reported = t.mock.method(console, 'error', () => {});
  const error = new Error('bad listener');
  const seen: string[] = [];
  e.on('load', () => {
    throw error;
  });
  e.on('load', () => seen.push('next'));
  e.emit('load', undefined);
  assert.deepEqual(seen, ['next']);
  assert.deepEqual(
    reported.mock.calls.map((call) => call.arguments),
    [[error]],
  );
});
