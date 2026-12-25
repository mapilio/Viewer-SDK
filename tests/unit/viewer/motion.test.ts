import assert from 'node:assert/strict';
import { test } from 'node:test';
import { devicePose } from '../../../src/viewer/motion.ts';

const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps;
const sameBearing = (a: number, b: number): boolean => Math.abs(((a - b + 540) % 360) - 180) <= 1e-6;

test('a phone held upright looks at the horizon, and turning it turns the view', () => {
  const north = devicePose(0, 90, 0);
  assert.ok(sameBearing(north.bearing, 0) && near(north.pitch, 0));
  assert.ok(sameBearing(devicePose(90, 90, 0).bearing, 270));
  assert.ok(sameBearing(devicePose(270, 90, 0).bearing, 90));
  assert.ok(sameBearing(devicePose(350, 90, 0).bearing, 10));
});

test('tilting the top of the phone back looks up, forward looks down', () => {
  assert.ok(near(devicePose(0, 120, 0).pitch, 30));
  assert.ok(near(devicePose(0, 60, 0).pitch, -30));
  assert.ok(sameBearing(devicePose(40, 120, 0).bearing, 320));
});

test('a phone lying flat looks straight down with the top of the screen as its heading', () => {
  const flat = devicePose(0, 0, 0);
  assert.ok(near(flat.pitch, -90));
  assert.ok(sameBearing(flat.bearing, 0));
  assert.ok(sameBearing(devicePose(90, 0, 0).bearing, 270));
});

test('rolling an upright phone keeps the direction', () => {
  const clockwise = devicePose(270, 70, 90);
  assert.ok(near(clockwise.pitch, 0) && sameBearing(clockwise.bearing, 0));
  const anticlockwise = devicePose(90, 55, -90);
  assert.ok(near(anticlockwise.pitch, 0) && sameBearing(anticlockwise.bearing, 0));
});

test('gamma on an upright phone is a turn about the vertical, not a roll', () => {
  const turned = devicePose(0, 90, 20);
  assert.ok(sameBearing(turned.bearing, 340));
  assert.ok(near(turned.pitch, 0));
});

test('landscape: the page is rotated on the screen and the pose follows the page', () => {
  const left = devicePose(0, 0, -90, 90);
  assert.ok(near(left.pitch, 0));
  assert.ok(sameBearing(left.bearing, 90));
  const right = devicePose(0, 0, 90, 270);
  assert.ok(near(right.pitch, 0));
  assert.ok(sameBearing(right.bearing, 270));
  const tilted = devicePose(0, 0, -60, 90);
  assert.ok(near(tilted.pitch, -30));
});
