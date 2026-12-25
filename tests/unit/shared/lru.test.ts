import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Lru } from '../../../src/shared/lru.ts';

const left = (lru: Pick<Lru<string, unknown>, 'peek'>, keys = 'abcd'): string => [...keys].filter((key) => lru.peek(key) !== undefined).join('');

test('the entry unused for longest goes first', () => {
  const gone: number[] = [];
  const lru = new Lru<string, number>({ max: 2, onEvict: (value) => gone.push(value) });
  lru.set('a', 1);
  lru.set('b', 2);
  assert.equal(lru.get('a'), 1);
  lru.set('c', 3);
  assert.deepEqual(gone, [2]);
  assert.equal(left(lru), 'ac');
  assert.equal(lru.get('b'), undefined);
});

test('peek does not count as use', () => {
  const lru = new Lru<string, number>({ max: 2 });
  lru.set('a', 1);
  lru.set('b', 2);
  assert.equal(lru.peek('a'), 1);
  lru.set('c', 3);
  assert.equal(left(lru), 'bc');
});

test('to set an entry again counts as use', () => {
  const lru = new Lru<string, number>({ max: 2 });
  lru.set('a', 1);
  lru.set('b', 2);
  lru.set('a', 1);
  lru.set('c', 3);
  assert.equal(left(lru), 'ac');
});

test('every value that leaves is reported once', () => {
  const gone: object[] = [];
  const lru = new Lru<string, object>({ max: 3, onEvict: (value) => gone.push(value) });
  const first = { n: 1 };
  const second = { n: 2 };
  lru.set('a', first);
  lru.set('a', first);
  assert.equal(gone.length, 0);
  lru.set('a', second);
  assert.equal(gone[0], first);
  assert.equal(lru.peek('a'), second);
  lru.delete('a');
  lru.delete('a');
  assert.deepEqual(gone, [first, second]);
  lru.set('b', first);
  lru.set('c', second);
  lru.clear();
  assert.deepEqual(gone, [first, second, first, second]);
  assert.equal(left(lru), '');
});

test('entries that are to be kept stay until they are given up', () => {
  const kept = new Set(['a', 'b']);
  const lru = new Lru<string, number>({ max: 2, keep: (key) => kept.has(key) });
  lru.set('a', 1);
  lru.set('b', 2);
  lru.set('c', 3);
  assert.equal(left(lru), 'abc');
  lru.set('d', 4);
  assert.equal(left(lru), 'abd');
  kept.clear();
  lru.trim();
  assert.equal(left(lru), 'bd');
});

test('the callback may use the map', () => {
  const seen: unknown[] = [];
  const lru: Lru<string, number> = new Lru<string, number>({ max: 1, onEvict: () => seen.push(lru.peek('a')) });
  lru.set('a', 1);
  lru.set('b', 2);
  assert.deepEqual(seen, [undefined]);
  assert.equal(left(lru), 'b');
});
