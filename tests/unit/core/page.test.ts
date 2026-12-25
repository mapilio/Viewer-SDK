import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GpuUse } from '../../../src/core/page.ts';
import { gpuBytes, holdsTiles, originLimiter, pageRecord, requestKey } from '../../../src/core/page.ts';
import { pageTable } from '../../../src/shared/registry.ts';

const source = new URL('../../../src/core/page.ts', import.meta.url);
const load = (copy: string): Promise<{ pageRecord: typeof pageRecord }> => import(`${source.href}?copy=${copy}`);
const ORIGIN = 'https://images.example';

const use = (baseBytes: number, tileBytes: number): GpuUse => ({
  baseBytes,
  tileBytes,
  usedAt: 0,
  visibleArea: 0,
  update() {},
});

test('two copies of the library share one record', async () => {
  const [first, second] = await Promise.all([load('a'), load('b')]);
  assert.notEqual(first.pageRecord, second.pageRecord);
  const page = {};
  const record = first.pageRecord(page);
  record.gpu.add(use(1, 0));
  assert.equal(second.pageRecord(page), record);
  assert.equal(second.pageRecord(page).gpu.size, 1);
  assert.notEqual(second.pageRecord({}), record);
});

test('the record lives under a key with its version', () => {
  const page: Record<symbol, unknown> = {};
  const record = pageRecord(page);
  assert.equal(page[Symbol.for('mapilio.viewer.page.v1')], record);
  assert.notEqual(pageTable<object>('page', 2, () => ({}), page), record);
});

test('the shape of version 1', () => {
  const page = pageRecord({});
  const limiter = originLimiter(page, ORIGIN, 6);
  assert.deepEqual(Object.keys(page), ['webgl2', 'contexts', 'pool', 'gpu', 'blobs', 'limiters', 'requests', 'line', 'decoding']);
  assert.deepEqual(Object.keys(page.blobs), ['entries', 'bytes', 'limit']);
  assert.deepEqual(Object.keys(limiter), [
    'origin',
    'limit',
    'concurrency',
    'slots',
    'tiles',
    'streak',
    'times',
    'tilesAfter',
    'bucket',
    'waiting',
    'breakers',
  ]);
  assert.ok(Object.isSealed(page));
});

test('a new record is empty', () => {
  const page = pageRecord({});
  assert.equal(page.webgl2, null);
  assert.equal(page.contexts.size + page.pool.length + page.gpu.size, 0);
  assert.equal(page.blobs.entries.size + page.blobs.bytes, 0);
  assert.equal(page.limiters.size + page.requests.size, 0);
});

test('requests are the same only with the same credentials and headers', () => {
  const url = `${ORIGIN}/a.jpg`;
  assert.equal(requestKey({ url }), url);
  assert.equal(requestKey({ url, credentials: 'omit', headers: {} }), url);
  const keys = [
    requestKey({ url }),
    requestKey({ url, credentials: 'same-origin' }),
    requestKey({ url, credentials: 'include' }),
    requestKey({ url, headers: { token: 'one' } }),
    requestKey({ url, headers: { token: 'two' } }),
    requestKey({ url, headers: { token: 'one', lang: 'en' } }),
    requestKey({ url: `${url}?2`, headers: { token: 'one' } }),
  ];
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(
    requestKey({ url, headers: { Token: 'one', lang: 'en' } }),
    requestKey({ url, headers: { lang: 'en', token: 'one' } }),
  );
});

test('texture memory adds up over the viewers', () => {
  const page = pageRecord({});
  assert.equal(gpuBytes(page), 0);
  const leaving = use(100, 20);
  page.gpu.add(leaving).add(use(7, 0));
  assert.equal(gpuBytes(page), 127);
  page.gpu.delete(leaving);
  assert.equal(gpuBytes(page), 7);
});

test('tiles go to the viewers used last, then to those of which most is on screen', () => {
  const page = pageRecord({});
  const [first, second, third] = [use(0, 0), use(0, 0), use(0, 0)];
  page.gpu.add(first).add(second).add(third);
  const holders = (most: number): boolean[] => [first, second, third].map((one) => holdsTiles(page, one, most));
  assert.deepEqual(holders(1), [true, false, false]);
  assert.deepEqual(holders(2), [true, true, false]);
  third.visibleArea = 500;
  second.visibleArea = 300;
  assert.deepEqual(holders(2), [false, true, true]);
  first.usedAt = 10;
  assert.deepEqual(holders(1), [true, false, false]);
  second.usedAt = 20;
  assert.deepEqual(holders(2), [true, true, false]);
  page.gpu.delete(second);
  assert.equal(holdsTiles(page, third, 2), true);
});

test('an origin has one limiter and the lowest declared limit holds', () => {
  const page = pageRecord({});
  const limiter = originLimiter(page, ORIGIN, 6);
  assert.equal(limiter.concurrency, 2);
  assert.equal(originLimiter(page, ORIGIN, 3), limiter);
  assert.equal(limiter.limit, 3);
  originLimiter(page, ORIGIN, 6);
  assert.equal(limiter.limit, 3);
  assert.notEqual(originLimiter(page, 'https://other.example', 6), limiter);
});

test('a lower limit also lowers the concurrency in force', () => {
  const page = pageRecord({});
  const limiter = originLimiter(page, ORIGIN, 6);
  limiter.concurrency = 5;
  originLimiter(page, ORIGIN, 3);
  assert.equal(limiter.concurrency, 3);
  assert.equal(originLimiter(page, 'https://other.example', 1).concurrency, 1);
});
