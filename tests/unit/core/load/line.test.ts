import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measure } from '../../../../src/core/load/line.ts';
import { pageRecord } from '../../../../src/core/page.ts';
import type { Line } from '../../../../src/core/page.ts';

function setUp(): { line: Line; told: (boolean | undefined)[]; body(rate: number, ms: number): void; wait(ms: number): void } {
  const { line } = pageRecord({});
  const told: (boolean | undefined)[] = [];
  line.listeners.add(() => told.push(line.isSlow));
  let now = 1000;
  return {
    line,
    told,
    body(rate, ms) {
      measure(line, now, 0, 1);
      for (let left = ms; left > 0; left -= 50) measure(line, (now += 50), rate * 50);
      measure(line, now, 0, -1);
    },
    wait: (ms) => void (now += ms),
  };
}

test('a line is good until it is known to be slow, and good again above a higher mark', () => {
  const { line, told, body } = setUp();
  assert.equal(line.isSlow, undefined);
  body(125, 6000);
  assert.equal(line.isSlow, false);
  body(110, 9000);
  assert.equal(line.isSlow, true);
  body(190, 9000);
  assert.equal(line.isSlow, true);
  body(210, 12_000);
  assert.equal(line.isSlow, false);
  body(130, 12_000);
  assert.equal(line.isSlow, false);
  assert.deepEqual(told, [false, true, false]);
});

test('less than 100 KB say nothing', () => {
  const { line, body } = setUp();
  body(50, 1900);
  assert.equal(line.isSlow, undefined);
  body(50, 200);
  assert.equal(line.isSlow, true);
});

test('the last seconds count more than those before', () => {
  const { line, body } = setUp();
  body(2000, 10_000);
  body(20, 3000);
  assert.equal(line.isSlow, false);
  body(20, 7000);
  assert.equal(line.isSlow, true);
  body(2000, 500);
  assert.equal(line.isSlow, false);
});

test('time in which nothing comes in does not count', () => {
  const { line, body, wait } = setUp();
  for (let i = 0; i < 20; i++) {
    body(300, 100);
    wait(5000);
  }
  assert.equal(line.isSlow, false);
  assert.ok(Math.abs(line.bytes / line.ms - 300) < 20);
});

test('files that come side by side share the line', () => {
  const { line } = setUp();
  for (let i = 0; i < 3; i++) measure(line, 0, 0, 1);
  for (let now = 50; now <= 2000; now += 50) for (let i = 0; i < 3; i++) measure(line, now, 80 * 50);
  for (let i = 0; i < 3; i++) measure(line, 2000, 0, -1);
  assert.equal(line.bodies, 0);
  assert.equal(line.isSlow, false);
  assert.ok(Math.abs(line.bytes / line.ms - 240) < 10);
});

test('a body whose start is told late counts from its start, and time that has counted does not count again', () => {
  const { line } = setUp();
  measure(line, 0, 0, 1);
  measure(line, 100, 20_000);
  assert.ok(Math.abs(line.ms - 100) < 3);
  measure(line, 50, 0, 1);
  assert.ok(Math.abs(line.ms - 100) < 3);
  measure(line, 200, 20_000);
  assert.ok(Math.abs(line.ms - 200) < 8);
  for (let i = 0; i < 2; i++) measure(line, 200, 0, -1);
  measure(line, 1000, 0, 1);
  measure(line, 1100, 20_000);
  assert.ok(Math.abs(line.ms - 300) < 15);
});

test('a file is judged when it is there, not on its way', () => {
  const { line } = setUp();
  measure(line, 0, 0, 1);
  measure(line, 4000, 150_000);
  assert.equal(line.isSlow, undefined);
  measure(line, 4100, 0, -1);
  assert.equal(line.isSlow, true);
});
