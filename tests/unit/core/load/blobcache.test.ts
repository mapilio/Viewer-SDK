import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropBlob, keepBlob, releaseBlobs, useBlob } from '../../../../src/core/load/blobcache.ts';
import type { BlobCache } from '../../../../src/core/page.ts';

const empty = (): BlobCache => ({ entries: new Map(), bytes: 0, limit: 0 });
const file = (size: number): Blob => new Blob([new Uint8Array(size)]);
const first = {};
const second = {};
const keys = (cache: BlobCache): string => [...cache.entries.keys()].join('');

test('the least recently used files leave when the limit is passed', () => {
  const cache = empty();
  for (const key of 'abc') keepBlob(cache, key, file(30), 100, first);
  assert.equal(useBlob(cache, 'a', second)!.size, 30);
  keepBlob(cache, 'd', file(30), 100, first);
  assert.equal(keys(cache), 'cad');
  assert.equal(cache.bytes, 90);
  assert.equal(cache.limit, 100);
});

test('a file larger than the limit is kept until the next one comes', () => {
  const cache = empty();
  keepBlob(cache, 'a', file(30), 100, first);
  keepBlob(cache, 'b', file(101), 100, first);
  assert.deepEqual([keys(cache), cache.bytes], ['b', 101]);
  keepBlob(cache, 'c', file(30), 100, first);
  assert.deepEqual([keys(cache), cache.bytes], ['c', 30]);
});

test('bytes stay right when a file is replaced or dropped', () => {
  const cache = empty();
  keepBlob(cache, 'a', file(30), 100, first);
  keepBlob(cache, 'a', file(50), 100, first);
  assert.equal(cache.bytes, 50);
  dropBlob(cache, 'a');
  dropBlob(cache, 'a');
  assert.equal(cache.bytes, 0);
  assert.equal(useBlob(cache, 'a', {}), undefined);
});

test('a file leaves with the last viewer that asked for it', () => {
  const cache = empty();
  for (const key of 'abc') keepBlob(cache, key, file(10), 100, first);
  useBlob(cache, 'b', second);
  releaseBlobs(cache, first);
  assert.equal(keys(cache), 'b');
  assert.equal(cache.bytes, 10);
  releaseBlobs(cache, first);
  assert.equal(keys(cache), 'b');
  releaseBlobs(cache, second);
  assert.deepEqual([keys(cache), cache.bytes], ['', 0]);
});
