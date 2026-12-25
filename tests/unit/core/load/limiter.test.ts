import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pump, record, routeTime, throttle, tileShare } from '../../../../src/core/load/limiter.ts';
import { originLimiter, pageRecord } from '../../../../src/core/page.ts';
import type { OriginLimiter } from '../../../../src/core/page.ts';
import { Clock } from '../../../helpers/clock.ts';

interface Bench {
  clock: Clock;
  limiter: OriginLimiter;
  window: Window;
  started: number[];
  order: number[];
  ask(count: number, priority?: number): void;
  end(count: number): Promise<void>;
}

function bench(limit: number, throttled: boolean, navigator?: object): Bench {
  const clock = new Clock({ window: { navigator } });
  const ends: (() => void)[] = [];
  const limiter = originLimiter(pageRecord({}), 'https://a.example', limit);
  if (throttled) throttle(limiter, clock.now);
  const window = clock.asWindow();
  const started: number[] = [];
  const order: number[] = [];
  const ask = (count: number, priority = 0): void => {
    for (let i = 0; i < count; i++) {
      limiter.waiting.push({
        key: '',
        promise: new Promise(() => {}),
        priority,
        since: clock.now,
        callers: 1,
        start() {
          started.push(clock.now - 1000);
          order.push(priority);
          return new Promise<void>((resolve) => ends.push(resolve));
        },
        abort() {},
      });
    }
    pump(limiter, window);
  };
  const end = async (count: number): Promise<void> => {
    for (const finish of ends.splice(0, count)) finish();
    await clock.settle();
  };
  return { clock, limiter, window, started, order, ask, end };
}

test('no more requests than slots, and a free slot goes to the next', async () => {
  const { limiter, started, ask, end } = bench(6, false);
  ask(4);
  assert.equal(started.length, 2);
  await end(1);
  assert.equal(started.length, 3);
  assert.deepEqual([...limiter.slots].sort(), [0, 1]);
});

test('a throttled origin gets 8 requests at once and then 2 per second while little is known of it', async () => {
  const { clock, limiter, started, ask, end } = bench(3, true);
  limiter.concurrency = limiter.limit = 100;
  ask(12);
  assert.equal(started.length, 8);
  clock.advance(2100);
  assert.deepEqual(started.slice(8), [500, 1000, 1500, 2000]);
  await end(12);
  clock.advance(60_000);
  ask(20);
  assert.equal(started.length, 20);
  assert.deepEqual(clock.pending, { timeouts: 1, intervals: 0, frames: 0 });
});

test('tiles leave the last slot of a throttled origin to a base', async () => {
  for (const [slots, most] of [[1, 1], [2, 1], [3, 2]] as const) {
    const { limiter, started, ask, end } = bench(3, true);
    limiter.concurrency = slots;
    ask(4, 1);
    assert.deepEqual([started.length, limiter.tiles], [most, most]);
    ask(2, 2);
    assert.deepEqual([started.length, limiter.tiles], [slots, most]);
    for (let i = 0; i < 6; i++) await end(3);
    assert.deepEqual([started.length, limiter.tiles, limiter.slots.size], [6, 0, 0]);
  }
  const { limiter, started, ask } = bench(3, false);
  limiter.concurrency = 3;
  ask(4, 1);
  assert.equal(started.length, 3);
});

test('tiles leave the last token of a throttled origin to a base, which does not wait as long as they do', () => {
  const { clock, limiter, started, ask } = bench(3, true);
  limiter.concurrency = limiter.limit = 100;
  ask(12, 3);
  assert.equal(started.length, 7);
  ask(1, 2);
  assert.equal(started.length, 8);
  clock.advance(100);
  ask(1, 2);
  assert.equal(started.length, 8);
  clock.advance(1900);
  assert.deepEqual(started.slice(8), [500, 1500, 2000]);
});

test('a tile lets bases that nobody waits for have the last token for two seconds', () => {
  const { clock, limiter, order, ask } = bench(3, true);
  limiter.concurrency = limiter.limit = 100;
  ask(8);
  order.length = 0;
  ask(1, 1);
  ask(9, 2);
  clock.advance(2000);
  assert.deepEqual(order, [2, 2, 2, 2]);
  clock.advance(1000);
  assert.deepEqual(order, [2, 2, 2, 2, 1, 2]);
  ask(1, 1);
  ask(1);
  clock.advance(2500);
  assert.deepEqual(order.slice(6), [0, 2, 2, 2]);
  clock.advance(500);
  assert.deepEqual(order.slice(6), [0, 2, 2, 2, 1, 2]);
});

test('a throttled origin is asked for as much as it answers easily', () => {
  for (const [times, between] of [
    [[400, 400], 500],
    [[400, 400, 400], 250],
    [[800, 100, 800], 500],
    [[50, 50, 50], 250],
    [[1200, 1200, 1200], 750],
    [[5000, 5000, 5000], 1000],
  ] as const) {
    const { clock, limiter, window, started, ask } = bench(3, true);
    limiter.concurrency = limiter.limit = 100;
    for (const ms of times) record(limiter, 'crop', ms, false);
    limiter.concurrency = 100;
    ask(8);
    started.length = 0;
    ask(3);
    clock.advance(4000);
    pump(limiter, window);
    assert.deepEqual(started, [1, 2, 3].map((i) => i * between), `${times}`);
  }
});

test('the latest answers count, whatever they were asked for', async () => {
  const { clock, limiter, started, ask } = bench(3, true);
  for (let i = 0; i < 12; i++) record(limiter, 'tile', 100, false);
  for (let i = 0; i < 12; i++) record(limiter, 'base', 800, false);
  limiter.concurrency = limiter.limit = 100;
  ask(10);
  clock.advance(1000);
  assert.deepEqual(started.slice(8), [500, 1000]);
});

test('photos out of the cache of the browser do not make a slow host look fast', () => {
  const { clock, limiter, started, ask } = bench(3, true);
  for (const ms of [1600, 3, 1600, 12, 1600, 6, 2, 4, 9]) record(limiter, 'crop', ms, false);
  limiter.concurrency = limiter.limit = 100;
  ask(10);
  clock.advance(2000);
  assert.deepEqual(started.slice(8), [1000, 2000]);
});

test('concurrency grows after 8 fast answers in a row up to the limit', () => {
  const { limiter } = bench(3, true);
  assert.equal(limiter.concurrency, 2);
  for (let i = 0; i < 7; i++) record(limiter, 'crop', 300, false);
  record(limiter, 'crop', 1500, false);
  for (let i = 0; i < 7; i++) record(limiter, 'crop', 300, false);
  assert.equal(limiter.concurrency, 2);
  record(limiter, 'crop', 300, false);
  assert.equal(limiter.concurrency, 3);
  for (let i = 0; i < 20; i++) record(limiter, 'crop', 300, false);
  assert.equal(limiter.concurrency, 3);
});

test('each failure costs a slot, but never the last one', () => {
  const { limiter } = bench(3, true);
  for (const expected of [1, 1, 1]) {
    record(limiter, 'crop', 5000, true);
    assert.equal(limiter.concurrency, expected);
  }
});

test('the last 12 times are kept per route, and a few tell nothing', () => {
  const { limiter } = bench(3, true);
  for (let ms = 1; ms <= 20; ms++) record(limiter, 'crop', ms, false);
  assert.deepEqual(limiter.times.get('crop'), [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  assert.equal(routeTime(limiter, 'crop'), 14);
  assert.equal(routeTime(limiter, 'file'), 0);
  record(limiter, 'file', 9000, true);
  record(limiter, 'file', 9000, true);
  assert.equal(routeTime(limiter, 'file'), 0);
});

test('a slow route is asked for half of the tiles, and one that takes as long as a tile may for none in 30 s', () => {
  const { limiter } = bench(3, true);
  const answer = (...times: number[]): void => times.forEach((ms) => record(limiter, 'crop', ms, false));
  answer(1501, 1501);
  assert.equal(tileShare(limiter, 'crop', 3000, 1000), 1);
  answer(1501);
  assert.equal(tileShare(limiter, 'crop', 3000, 1000), 0.5);
  answer(3000, 3000, 3000);
  assert.equal(limiter.tilesAfter.size, 0);
  answer(3000);
  assert.equal(tileShare(limiter, 'crop', 3000, 1000), 0);
  assert.equal(limiter.tilesAfter.get('crop'), 31_000);
  assert.equal(tileShare(limiter, 'crop', 3000, 30_999), 0);
  assert.equal(limiter.tilesAfter.get('crop'), 31_000);
  assert.equal(tileShare(limiter, 'file', 3000, 2000), 1);
  assert.equal(tileShare(limiter, 'crop', 3000, 31_000), 1);
  for (let i = 0; i < 3; i++) record(limiter, 'file', 10_000, true);
  assert.equal(tileShare(limiter, 'file', 10_000, 31_000), 0);
  assert.equal(tileShare(limiter, 'crop', 3000, 31_000), 1);
});

test('after the pause two answers tell whether there has to be another one', () => {
  for (const [times, expected] of [[[3000, 3000], 0], [[300, 300], 1]] as const) {
    const { limiter } = bench(3, true);
    for (let i = 0; i < 12; i++) record(limiter, 'crop', 4000, false);
    assert.equal(tileShare(limiter, 'crop', 3000, 1000), 0);
    assert.equal(tileShare(limiter, 'crop', 3000, 31_000), 1);
    times.forEach((ms) => record(limiter, 'crop', ms, false));
    assert.equal(tileShare(limiter, 'crop', 3000, 32_000), expected);
  }
});

const lockManager = (): { locks: LockManager; held: () => number } => {
  const queues = new Map<string, Promise<unknown>>();
  let held = 0;
  const request = (name: string, run: () => unknown): Promise<unknown> => {
    const turn = (queues.get(name) ?? Promise.resolve()).then(async () => {
      held++;
      try {
        return await run();
      } finally {
        held--;
      }
    });
    queues.set(name, turn);
    return turn;
  };
  return { locks: { request } as unknown as LockManager, held: () => held };
};

test('frames that have the same locks share the slots of a throttled origin', async () => {
  const { locks, held } = lockManager();
  const [one, two] = [bench(3, true, { locks }), bench(3, true, { locks })];
  one.ask(4);
  two.ask(4);
  await one.clock.settle();
  assert.deepEqual([one.started.length, two.started.length, held()], [2, 0, 2]);
  await one.end(2);
  assert.deepEqual([one.started.length, two.started.length, held()], [2, 2, 2]);
  await two.end(2);
  await one.end(2);
  await two.end(2);
  assert.deepEqual([one.started.length, two.started.length, held()], [4, 4, 0]);
  assert.deepEqual([one.limiter.slots.size, two.limiter.slots.size], [0, 0]);
});

test('what goes first is decided when the slot is there', async () => {
  const { locks } = lockManager();
  const release = [0, 1].map((slot) => {
    let end = (): void => {};
    void locks.request(`mapilio.viewer.https://a.example.${slot}`, () => new Promise<void>((resolve) => (end = resolve)));
    return () => end();
  });
  const { limiter, clock, started, ask } = bench(3, true, { locks });
  ask(2);
  await clock.settle();
  limiter.waiting.splice(0);
  let first = '';
  for (const [key, priority] of [['old', 2], ['new', 0]] as const) {
    limiter.waiting.push({
      key,
      promise: new Promise(() => {}),
      priority,
      since: 0,
      callers: 1,
      start() {
        first ||= key;
        return new Promise(() => {});
      },
      abort() {},
    });
  }
  for (const end of release) end();
  await clock.settle();
  assert.equal(first, 'new');
  assert.equal(started.length, 0);
  assert.equal(limiter.bucket!.tokens, 6);
});

test('the token before the last goes to the tile, also where the slots wait for a lock', async () => {
  for (const navigator of [undefined, lockManager()]) {
    const { limiter, window, clock, order, ask } = bench(3, true, navigator);
    limiter.concurrency = 3;
    limiter.bucket!.tokens = 2;
    limiter.bucket!.filledAt = clock.now;
    const { concurrency } = limiter;
    limiter.concurrency = 0;
    ask(1, 1);
    ask(1, 2);
    limiter.concurrency = concurrency;
    pump(limiter, window);
    await clock.settle();
    assert.deepEqual(order, [1, 2]);
  }
});

test('a slot nobody needs any more costs no token', async () => {
  const { locks } = lockManager();
  const { limiter, clock, ask } = bench(3, true, { locks });
  ask(2);
  limiter.waiting.splice(0);
  await clock.settle();
  assert.deepEqual([limiter.bucket!.tokens, limiter.slots.size], [8, 0]);
});

test('without the locks, or where they are refused, a frame keeps to the limits alone', async () => {
  const refuse = { request: () => Promise.reject(new DOMException('Not here', 'SecurityError')) };
  for (const navigator of [undefined, {}, { locks: refuse }]) {
    const { clock, started, ask, end } = bench(3, true, navigator);
    ask(3);
    await clock.settle();
    assert.equal(started.length, 2);
    await end(1);
    assert.equal(started.length, 3);
  }
});

test('a page that has stopped with the locks holds the others up once', async () => {
  const { locks, held } = lockManager();
  const resume = [0, 1].map((slot) => {
    let end = (): void => {};
    void locks.request(`mapilio.viewer.https://a.example.${slot}`, () => new Promise<void>((resolve) => (end = resolve)));
    return () => end();
  });
  const { clock, limiter, started, ask, end } = bench(3, true, { locks });
  ask(6);
  await clock.run(5999);
  assert.equal(started.length, 0);
  await clock.run(1);
  assert.deepEqual(started, [6000, 6000]);
  await end(2);
  assert.deepEqual(started, [6000, 6000, 6000, 6000]);
  for (const go of resume) go();
  await clock.settle();
  assert.equal(held(), 0);
  await end(2);
  assert.deepEqual([started.length, held()], [6, 2]);
  await end(2);
  assert.deepEqual([limiter.slots.size, held(), clock.pending.timeouts], [0, 0, 0]);
});

test('a lock that comes late is kept until the request that went ahead is answered', async () => {
  const { locks, held } = lockManager();
  let resume = (): void => {};
  void locks.request('mapilio.viewer.https://a.example.0', () => new Promise<void>((resolve) => (resume = resolve)));
  const { clock, started, ask, end } = bench(1, true, { locks });
  ask(1);
  await clock.run(6000);
  assert.equal(started.length, 1);
  resume();
  await clock.settle();
  assert.equal(held(), 1);
  await end(1);
  assert.equal(held(), 0);
});

test('an origin that is not throttled needs no lock', () => {
  const { started, ask } = bench(6, false, { locks: { request: () => assert.fail() } });
  ask(3);
  assert.equal(started.length, 2);
});
