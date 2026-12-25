import assert from 'node:assert/strict';
import { test } from 'node:test';
import { angleDiff, clamp, lerpBearing, signedDiff, wrap360 } from '../../../src/shared/angles.ts';

test('angles wrap into one turn', () => {
  assert.equal(wrap360(-90), 270);
  assert.equal(wrap360(720), 0);
  assert.equal(wrap360(359.5), 359.5);
});

test('the signed difference takes the short way round', () => {
  assert.equal(signedDiff(350, 10), 20);
  assert.equal(signedDiff(10, 350), -20);
  assert.equal(signedDiff(0, 180), -180);
  assert.equal(signedDiff(90, 90), 0);
  assert.equal(angleDiff(350, 10), 20);
  assert.equal(angleDiff(10, 350), 20);
  assert.equal(angleDiff(0, 180), 180);
});

test('bearings blend across north', () => {
  assert.equal(lerpBearing(350, 10, 0.5), 0);
  assert.equal(lerpBearing(350, 10, 0.25), 355);
  assert.equal(lerpBearing(10, 350, 1), 350);
  assert.equal(lerpBearing(90, 180, 0), 90);
});

test('clamp', () => {
  assert.equal(clamp(5, 0, 3), 3);
  assert.equal(clamp(-1, 0, 3), 0);
  assert.equal(clamp(2, 0, 3), 2);
});
