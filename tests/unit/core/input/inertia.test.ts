import assert from 'node:assert/strict';
import { test } from 'node:test';
import { record, velocity } from '../../../../src/core/input/inertia.ts';
import type { Sample } from '../../../../src/core/input/inertia.ts';

type Way = (time: number) => [x: number, y: number];

function follow(way: Way, every: number, until: number, start = 0): Sample[] {
  const track: Sample[] = [];
  for (let time = start; time < until; time += every) {
    const [x, y] = way(time);
    record(track, { x, y, time });
  }
  const [x, y] = way(until);
  record(track, { x, y, time: until });
  return track;
}

const ways: Record<string, Way> = {
  steady: (t) => [1.7 * t, -0.4 * t],
  'getting faster': (t) => [0.002 * t * t, 0.3 * t],
  'getting slower': (t) => [600 * (1 - Math.exp(-t / 300)), 0.0005 * t * t],
};

for (const [name, way] of Object.entries(ways)) {
  test(`the velocity does not depend on how often a pointer reports: ${name}`, () => {
    const until = 400;
    const [x0, y0] = way(until - 100);
    const [x1, y1] = way(until);
    const want = [(x1 - x0) / 100, (y1 - y0) / 100];
    for (const every of [1, 4, 7, 8.33, 11, 16.7, 25, 33.3]) {
      for (const start of [0, 3.1, 9.7]) {
        const got = velocity(follow(way, every, until, start), until);
        got.forEach((v, i) => assert.ok(Math.abs(v - want[i]!) <= 0.02 * Math.abs(want[i]!), `${v}, not ${want[i]}, at ${every} ms`));
      }
    }
  });
}

test('only the last 100 ms count, and no more than they need is kept', () => {
  const track = follow((t) => [t < 300 ? 50 * t : 15_000 + (t - 300), 0], 5, 450);
  assert.ok(Math.abs(velocity(track, 450)[0] - 1) < 1e-9);
  assert.ok(track.length <= 22);
});

test('a flick shorter than that counts from its start', () => {
  assert.deepEqual(velocity(follow((t) => [2 * t, t], 8, 40), 40), [2, 1]);
});

test('a pointer that rests has no velocity', () => {
  const track = follow((t) => [2 * t, 0], 8, 200);
  assert.ok(velocity(track, 230)[0] > 1.9);
  assert.deepEqual(velocity(track, 260), [0, 0]);
});

test('a pointer that rests and is nudged as it lets go has no velocity', () => {
  for (const speed of [1, 2]) {
    for (const rest of [55, 60, 80, 99, 120]) {
      const track = follow((t) => [speed * t, 0], 8, 200);
      record(track, { x: speed * 200 + 1, y: 1, time: 200 + rest });
      assert.deepEqual(velocity(track, 200 + rest), [0, 0], `${speed} px per ms, ${rest} ms`);
    }
  }
});

test('a slow drag still has a velocity', () => {
  for (const every of [1, 8, 33.3]) assert.ok(Math.abs(velocity(follow((t) => [0.1 * t, 0], every, 400), 400)[0] - 0.1) < 1e-3);
});

test('there is no velocity in one place or one moment', () => {
  assert.deepEqual(velocity([{ x: 5, y: 5, time: 1 }], 2), [0, 0]);
  const [vx] = velocity([{ x: 0, y: 0, time: 1 }, { x: 16, y: 0, time: 1 }], 1);
  assert.equal(vx, 1);
});

test('no throw is faster than a hand, and its direction stays', () => {
  for (const time of [0, 10, 60]) assert.deepEqual(velocity([{ x: 0, y: 0, time: 1 }, { x: 300, y: -400, time: 1 + time }], 1 + time), [3, -4]);
  assert.deepEqual(velocity([{ x: 0, y: 0, time: 0 }, { x: 0, y: 400, time: 100 }], 100), [0, 4]);
});
