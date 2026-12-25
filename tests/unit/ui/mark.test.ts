import assert from 'node:assert/strict';
import { test } from 'node:test';
import { between, enclose, outline } from '../../../src/ui/mark.ts';

type Line = Parameters<typeof enclose>[0];

const close = (found: readonly number[], wanted: readonly number[]): void => found.forEach((value, i) => assert.ok(Math.abs(value - wanted[i]!) < 2e-5, `${found} for ${wanted}`));

test('the line around a box passes its corners and closes', () => {
  const points = outline([10, 20, 50, 100]).map(({ x, y }) => [x, y]);
  assert.equal(points.length, 32);
  assert.deepEqual([0, 8, 16, 24].map((i) => points[i]), [[10, 20], [50, 20], [50, 100], [10, 100]]);
  assert.deepEqual([4, 12, 20, 28].map((i) => points[i]), [[30, 20], [50, 60], [30, 100], [10, 60]]);
});

test('a box holds a bent line and is rounded outwards', () => {
  assert.deepEqual(enclose([[0.2, 0.4], [0.3, 0.380001], [0.4, 0.4], [0.4000001, 0.6], [0.2, 0.6]], true), [0.2, 0.38, 0.40001, 0.6]);
});

test('a box across the seam begins on its left', () => {
  close(enclose([[0.98, 0.4], [0.02, 0.4], [0.02, 0.6], [0.98, 0.6]], true), [0.98, 0.4, 0.02, 0.6]);
  close(enclose([[0.02, 0.4], [0.02, 0.6], [0.98, 0.6], [0.98, 0.4]], true), [0.98, 0.4, 0.02, 0.6]);
});

test('a box that ends at the seam ends at 1, and one that begins there at 0', () => {
  close(enclose([[0.9, 0.4], [1, 0.4], [1, 0.6], [0.9, 0.6]], true), [0.9, 0.4, 1, 0.6]);
  close(enclose([[0, 0.4], [0.1, 0.4], [0.1, 0.6], [0, 0.6]], true), [0, 0.4, 0.1, 0.6]);
});

test('a line round a pole holds the pole', () => {
  const round = (v: number): Line => Array.from({ length: 16 }, (_, i) => [((i + 3) % 16) / 16, v + 0.02 * Math.sin(i)] as [number, number]);
  const [x0, y0, x1, y1] = enclose(round(0.1), true);
  assert.deepEqual([x0, y0, x1], [0, 0, 1]);
  assert.ok(y1 > 0.11 && y1 < 0.13);
  const low = enclose([...round(0.9)].reverse(), true);
  assert.deepEqual([low[0], low[2], low[3]], [0, 1, 1]);
  assert.ok(low[1] > 0.87 && low[1] < 0.9);
});

test('a flat photo has no seam', () => {
  close(enclose([[0.1, 0.4], [0.9, 0.4], [0.9, 0.6], [0.1, 0.6]], false), [0.1, 0.4, 0.9, 0.6]);
});

test('a box is spanned to every side and has a least size', () => {
  assert.deepEqual(between([50, 50], [90, 70]), [50, 50, 90, 70]);
  assert.deepEqual(between([50, 50], [20, 10]), [20, 10, 50, 50]);
  assert.deepEqual(between([50, 50], [51, 49]), [50, 42, 58, 50]);
});
