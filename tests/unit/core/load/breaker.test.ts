import assert from 'node:assert/strict';
import { test } from 'node:test';
import { admit, breakerOf, isBlocked, settle } from '../../../../src/core/load/breaker.ts';
import type { Breaker } from '../../../../src/core/page.ts';
import { originLimiter, pageRecord } from '../../../../src/core/page.ts';

const fresh = (): Breaker => ({ failures: [], until: 0, probing: false });
const opened = (): Breaker => {
  const breaker = fresh();
  for (const at of [1000, 2000, 3000, 4000]) settle(breaker, false, at, at);
  return breaker;
};

test('four failures within 20 s open it for 30 s', () => {
  const breaker = fresh();
  for (const at of [1000, 8000, 15_000]) settle(breaker, false, at, at);
  assert.equal(admit(breaker, 15_000), true);
  settle(breaker, false, 20_999, 20_999);
  assert.equal(admit(breaker, 21_000), false);
  assert.equal(admit(breaker, 50_998), false);
  assert.equal(admit(breaker, 50_999), true);
});

test('failures that lie further apart do not', () => {
  const breaker = fresh();
  for (let at = 0; at < 200_000; at += 7000) settle(breaker, false, at, at);
  assert.equal(isBlocked(breaker, 200_000), false);
});

test('one probe is admitted after the pause; its success closes the breaker', () => {
  const breaker = opened();
  assert.equal(admit(breaker, 34_000), true);
  assert.equal(admit(breaker, 34_000), false);
  settle(breaker, true, 35_000, 35_000);
  assert.equal(admit(breaker, 35_000), true);
  assert.equal(admit(breaker, 35_000), true);
});

test('a probe that fails opens it again', () => {
  const breaker = opened();
  admit(breaker, 34_000);
  settle(breaker, false, 35_000, 35_000);
  assert.equal(admit(breaker, 64_999), false);
  assert.equal(admit(breaker, 65_000), true);
});

test('a picture that somebody waits for need not wait for the end of the pause, but one at a time and 5 s apart', () => {
  const breaker = opened();
  assert.equal(admit(breaker, 8999, true), false);
  assert.equal(admit(breaker, 9000), false);
  assert.equal(admit(breaker, 9000, true), true);
  assert.equal(admit(breaker, 9100, true), false);
  settle(breaker, false, 9000, 9200);
  assert.equal(admit(breaker, 14_199, true), false);
  assert.equal(admit(breaker, 39_199), false);
  assert.equal(admit(breaker, 14_200, true), true);
  settle(breaker, true, 14_200, 14_300);
  assert.deepEqual(breaker, { failures: [], until: 0, probing: false });
});

test('a probe that was given up leaves its place to the next request', () => {
  const breaker = opened();
  admit(breaker, 34_000);
  settle(breaker, null, 35_000, 35_000);
  assert.equal(admit(breaker, 35_000), true);
  assert.equal(admit(breaker, 35_000), false);
});

test('requests from before the breaker opened change nothing', () => {
  const breaker = opened();
  settle(breaker, true, 500, 5000);
  settle(breaker, false, 600, 6000);
  assert.equal(breaker.until, 34_000);
  settle(breaker, true, 700, 34_500);
  settle(breaker, false, 800, 34_600);
  assert.equal(breaker.until, 34_000);
  assert.equal(admit(breaker, 35_000), true);
  settle(breaker, true, 900, 36_000);
  settle(breaker, false, 950, 36_000);
  assert.deepEqual(breaker, { failures: [], until: 34_000, probing: true });
  settle(breaker, true, 35_000, 37_000);
  assert.deepEqual(breaker, { failures: [], until: 0, probing: false });
});

test('there is one breaker per origin and route', () => {
  const page = pageRecord({});
  const a = originLimiter(page, 'https://a.example', 6);
  const b = originLimiter(page, 'https://b.example', 6);
  assert.equal(breakerOf(a, 'crop'), breakerOf(a, 'crop'));
  assert.notEqual(breakerOf(a, 'crop'), breakerOf(a, 'file'));
  assert.notEqual(breakerOf(a, 'crop'), breakerOf(b, 'crop'));
});

test('the state is part of the page record, where another copy of the library finds it', () => {
  const page = pageRecord({});
  const limiter = originLimiter(page, 'https://images.example', 6);
  const breaker = breakerOf(limiter, 'crop');
  assert.equal(originLimiter(page, 'https://images.example', 6).breakers.get('crop'), breaker);
  assert.equal(breakerOf(limiter, 'crop'), breaker);
});
