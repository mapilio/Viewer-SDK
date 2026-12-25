import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bearingBetween, fromLocal, localFrame, metresBetween, toLocal } from '../../../src/shared/local.ts';

const near = (a: number, b: number, eps: number): boolean => Math.abs(a - b) <= eps;

test('a degree is as long as the ellipsoid says', () => {
  assert.ok(near(metresBetween([0, 0], [1, 0]), 111319.4908, 0.001));
  assert.ok(near(metresBetween([0, -0.5], [0, 0.5]), 110574.304, 0.05));
  assert.ok(near(metresBetween([10, 59.5], [10, 60.5]), 111412.273, 0.05));
  assert.ok(near(metresBetween([0, 60], [1, 60]), 55800.0016, 0.001));
});

test('local metres and coordinates are inverses', () => {
  const origin: [number, number] = [-40, 30];
  const there: [number, number] = [-39.999, 30.0005];
  const frame = localFrame(origin);
  const [e, n] = toLocal(frame, there);
  assert.ok(near(e, 96.48628, 1e-5) && near(n, 55.426221, 1e-5));
  const back = fromLocal(frame, e, n);
  assert.ok(near(back[0], there[0], 1e-12) && near(back[1], there[1], 1e-12));
  assert.ok(near(Math.hypot(e, n), metresBetween(origin, there), 0.001));
  assert.ok(near(bearingBetween(origin, there), (Math.atan2(e, n) * 180) / Math.PI, 0.001));
});

test('bearings follow the compass', () => {
  assert.ok(near(bearingBetween([0, 0], [0, 0.001]), 0, 1e-9));
  assert.ok(near(bearingBetween([0, 0], [0.001, 0]), 90, 1e-9));
  assert.ok(near(bearingBetween([0, 0], [0, -0.001]), 180, 1e-9));
  assert.ok(near(bearingBetween([0, 0], [-0.001, 0]), 270, 1e-9));
});

test('the antimeridian is not a wall', () => {
  const [east] = toLocal(localFrame([179.9995, 0]), [-179.9995, 0]);
  assert.ok(near(east, 111.32, 0.01));
  assert.ok(near(metresBetween([179.9995, 0], [-179.9995, 0]), 111.32, 0.01));
});
