import assert from 'node:assert/strict';
import { test } from 'node:test';
import { takeNext } from '../../../../src/core/load/queue.ts';
import type { PageRequest } from '../../../../src/core/page.ts';

const request = (key: string, priority: number): PageRequest => ({
  key,
  priority,
  since: 0,
  promise: new Promise(() => {}),
  callers: 1,
  start() {},
  abort() {},
});

const drain = (waiting: PageRequest[]): string => {
  let order = '';
  for (let next = takeNext(waiting); next; next = takeNext(waiting)) order += next.key;
  return order;
};

test('priority 0 starts first, and equals start in the order they came', () => {
  assert.equal(drain([request('a', 2), request('b', 1), request('c', 3), request('d', 0), request('e', 1), request('f', 0)]), 'dfbeac');
});

test('a request that becomes more urgent while it waits moves up', () => {
  const waiting = [request('a', 1), request('b', 2), request('c', 2)];
  waiting[2]!.priority = 0;
  assert.equal(drain(waiting), 'cab');
});

test('an empty list has no next request', () => {
  assert.equal(takeNext([]), undefined);
});

test('the tiles, which have odd priorities, may be left where they are', () => {
  const waiting = [request('a', 1), request('b', 2), request('c', 3), request('d', 0)];
  assert.deepEqual([takeNext(waiting, true)?.key, takeNext(waiting, true)?.key, takeNext(waiting, true)?.key, waiting.length], ['d', 'b', undefined, 2]);
});
