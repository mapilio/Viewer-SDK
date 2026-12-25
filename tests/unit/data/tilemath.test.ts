import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boxAround } from '../../../src/data/tilemath.ts';
import { metresBetween } from '../../../src/shared/local.ts';

test('the box around a circle touches it on all four sides', () => {
  for (const lat of [0, 45, -70]) {
    const [west, south, east, north] = boxAround([10, lat], 60);
    for (const place of [[west, lat], [east, lat], [10, south], [10, north]] as const) {
      assert.ok(Math.abs(metresBetween([10, lat], place) - 60) < 0.01, `${lat} ${place}`);
    }
  }
});
