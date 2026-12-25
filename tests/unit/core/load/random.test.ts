import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Behaviour, RouteName } from '../../../fixtures/world.ts';
import { IMAGES, cells, rig, settled, sourceOf, town } from './harness.ts';

const random = (seed: number) => (): number => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

const behaviours: Behaviour[] = [
  {},
  { delay: 300 },
  { delay: ({ seq }) => (seq % 5) * 400 },
  { hang: true },
  { fail: 500 },
  { fail: 404 },
  { fail: 'network', delay: 200 },
  { fail: 503, delay: 1000, when: ({ seq }) => seq % 2 === 0 },
];

for (let seed = 1; seed <= 25; seed++) {
  test(`a spared host stays spared whatever happens (${seed})`, async () => {
    const next = random(seed);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
    const { loader, store, clock, world, bitmaps, page, another, sent, check } = rig({ deviceClass: pick(['low', 'mid', 'high']) });
    const viewers = [{ loader, store }, another()];
    const loads: Promise<unknown>[] = [];
    for (let step = 0; step < 60; step++) {
      const viewer = pick(viewers);
      const source = sourceOf(town('main-east', Math.floor(next() * 8)));
      const roll = next();
      if (roll < 0.25) {
        const load = viewer.loader.load({ source }, 0);
        loads.push(load);
        load.then(() => viewer.loader.setCurrent(source.key), () => {});
      } else if (roll < 0.35) loads.push(viewer.loader.load({ source }, 2));
      else if (roll < 0.45) viewer.loader.cancel(source.key);
      else if (roll < 0.5) viewer.loader.setCurrent(pick([source.key, null]));
      else if (roll < 0.7) viewer.store.want(cells(2, 8, Math.floor(next() * 12), Math.floor(next() * 20)), source.key);
      else if (roll < 0.8) viewer.loader.holdTiles(next() < 0.4);
      else if (roll < 0.9) world.behave(pick<RouteName>(['crop', 'file']), pick(behaviours));
      else if (roll < 0.93) {
        viewer.store.loseContext();
        viewer.store.restoreContext();
      }
      await clock.run(pick([0, 30, 200, 700, 3000]));
    }
    check();
    const times = sent().map(({ at }) => at);
    for (const from of times) {
      for (const span of [1000, 5000]) assert.ok(times.filter((at) => at >= from && at < from + span).length <= 8 + (span / 1000) * 2);
    }
    for (const viewer of viewers) viewer.loader.destroy();
    await clock.runUntilIdle();
    assert.ok((await Promise.all(loads.map(settled))).every((state) => state !== 'pending'));
    const limiter = page.limiters.get(IMAGES);
    assert.deepEqual([limiter?.slots.size ?? 0, limiter?.waiting.length ?? 0, page.requests.size, page.blobs.entries.size, page.blobs.bytes], [0, 0, 0, 0, 0]);
    assert.ok(bitmaps.every(({ closed }) => closed));
    assert.equal(world.inFlight(), 0);
  });
}
