import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ImageSource } from '../../../../src/types/index.ts';
import type { Behaviour, WorldRequest } from '../../../fixtures/world.ts';
import { sequence } from '../../../fixtures/town.ts';
import { IMAGES, cells, rig, sourceOf } from './harness.ts';
import type { Rig } from './harness.ts';

const { points } = sequence('main-east');
const sources = points.map((point) => sourceOf(point));
const isBase = ({ url }: Pick<WorldRequest, 'url'>): boolean => url.endsWith('/0/0/1024');
const service = (request: Readonly<WorldRequest>): number => (isBase(request) ? 550 : 360);

const random = (seed: number) => (): number => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

interface Step {
  at: number;
  source: ImageSource;
  isKnown: boolean;
  shownAt?: number;
}

interface Session {
  steps: Step[];
  go(index: number): void;
}

function walker(all: Rig, viewer: Pick<Rig, 'loader' | 'store'> = all): Session {
  const { loader, store } = viewer;
  const steps: Step[] = [];
  let ahead: string[] = [];
  return {
    steps,
    go(index) {
      const source = sources[index % sources.length]!;
      const last = steps[steps.length - 1];
      if (last && !last.shownAt && last.source !== source) loader.cancel(last.source.key);
      const url = source.levels[0]!.url;
      const { blobs, requests, limiters } = all.page;
      const request = requests.get(url);
      const isUnderWay = !!request && !limiters.get(IMAGES)!.waiting.includes(request);
      const step: Step = { at: all.clock.now - 1000, source, isKnown: store.hasBase(source.key) || blobs.entries.has(url) || isUnderWay };
      steps.push(step);
      loader.load({ source }, 0).then(
        () => {
          if (steps[steps.length - 1] !== step) return;
          step.shownAt = all.clock.now - 1000;
          store.want(cells(2, 8, 8, 8));
          loader.setCurrent(source.key);
          const next = [1, 2].map((i) => sources[(index + i) % sources.length]!);
          for (const key of ahead) if (key !== source.key && !next.some((one) => one.key === key)) loader.cancel(key);
          ahead = next.map(({ key }) => key);
          for (const source of next) void loader.load({ source }, 2);
        },
        () => {},
      );
    },
  };
}

function assertSpared(all: Rig, perSecond = 4): void {
  all.check();
  const sent = all.sent();
  const times = sent.map(({ at }) => at);
  for (const from of times) {
    for (const span of [500, 1000, 5000, 20_000]) {
      const count = times.filter((at) => at >= from && at < from + span).length;
      assert.ok(count <= 8 + (span / 1000) * perSecond, `${count} requests in ${span} ms`);
    }
  }
  const answered = new Set<string>();
  for (const { request } of sent) {
    assert.ok(!answered.has(request.url), `${request.url} was asked for again`);
    if (request.status === 200 || request.outcome === 'open') answered.add(request.url);
  }
}

function assertNewestFirst(all: Rig, { steps }: Session): void {
  const sent = all.sent();
  let checked = 0;
  steps.forEach(({ at, source, isKnown }, i) => {
    const until = steps[i + 1]?.at ?? Infinity;
    const first = sent.find((one) => one.at >= at && one.at < until);
    if (isKnown || !first) return;
    checked++;
    const { filename } = points[sources.indexOf(source)]!.properties;
    assert.ok(first.request.url.includes(filename), `after the step at ${at} ms ${first.request.url} went first`);
  });
  assert.ok(checked > 0);
}

const hosts: Record<string, { crop: Behaviour; file?: Behaviour; patience: number; shown: number }> = {
  'a host in good health': { crop: { delay: service }, patience: 1200, shown: 20 },
  'a slow host': { crop: { delay: 4000 }, file: { delay: 4000 }, patience: 8000, shown: 1 },
  'a host that answers with errors': { crop: { fail: 500, delay: 100 }, patience: 1500, shown: 15 },
  'a host that has enough': { crop: { fail: 429, delay: 100 }, patience: 1500, shown: 15 },
  'a host that hangs': { crop: { hang: true }, patience: 11_000, shown: 8 },
  'a host that drops connections': { crop: { fail: 'network', delay: 50 }, patience: 1500, shown: 15 },
};

for (const [name, { crop, file = { delay: 170 }, patience, shown }] of Object.entries(hosts)) {
  for (const seed of [1, 2, 3]) {
    test(`walking about on ${name} (${seed})`, async () => {
      const next = random(seed);
      const all = rig();
      all.world.behave('crop', crop);
      all.world.behave('file', file);
      const walk = walker(all);
      let index = 0;
      for (let i = 0; i < 40; i++) {
        index = Math.max(0, index + (next() < 0.8 ? 1 : -1));
        walk.go(index);
        await all.clock.run(Math.round([150, 300, 700, 1500, 3000][Math.floor(next() * 5)]! * (1 + next())));
      }
      const [last] = walk.steps.slice(-1);
      await all.clock.run(Math.max(0, last!.at + patience + 1000 - all.clock.now));
      assertSpared(all);
      assertNewestFirst(all, walk);
      assert.ok(last!.shownAt, 'the last image never came');
      const count = walk.steps.filter(({ shownAt }) => shownAt).length;
      assert.ok(count >= shown, `${count} pictures`);
      all.loader.destroy();
      await all.clock.runUntilIdle();
      const limiter = all.page.limiters.get(IMAGES)!;
      assert.deepEqual([limiter.slots.size, limiter.waiting.length, all.page.requests.size, all.page.blobs.entries.size], [0, 0, 0, 0]);
    });
  }
}

test('steps faster than a slow host answers leave it with no more work than it has slots', async () => {
  const all = rig();
  all.world.behave('crop', { delay: 4000 });
  const walk = walker(all);
  for (let i = 0; i < 100; i++) {
    walk.go(i);
    await all.clock.run(310);
  }
  assert.ok(all.sent().length <= 2 * (31_000 / 4000 + 1), String(all.sent().length));
  await all.clock.run(8000);
  assert.ok(walk.steps[99]!.shownAt);
  assertSpared(all, 2);
  assertNewestFirst(all, walk);
});

test('steps to and fro between two images ask for each of them once', async () => {
  for (const gap of [200, 400, 700]) {
    const all = rig();
    all.world.behave('crop', { delay: service });
    for (let i = 0; i < 40; i++) {
      const source = sources[i % 2]!;
      all.loader.load({ source }, 0).then(() => all.loader.setCurrent(source.key), () => {});
      await all.clock.run(gap);
    }
    assert.equal(all.sent().filter(({ request }) => isBase(request)).length, 2);
    assertSpared(all);
  }
});

test('a component mounted again and again asks for its image once', async () => {
  const all = rig();
  all.world.behave('crop', { delay: 1300 });
  let shown = 0;
  for (let i = 0; i < 30; i++) {
    const { loader } = all.another();
    loader.load({ source: sources[0]! }, 0).then(() => shown++, () => {});
    await all.clock.run(1000);
    loader.destroy();
  }
  assert.equal(all.world.requests.length, 1);
  assert.equal(shown, 29);
});

test('two viewers that walk at the same time share the limits and the files', async () => {
  const next = random(7);
  const all = rig();
  all.world.behave('crop', { delay: service });
  const walks = [walker(all), walker(all, all.another())];
  for (let i = 0; i < 30; i++) {
    for (const [k, walk] of walks.entries()) {
      walk.go(i + k * 3);
      await all.clock.run(400 + Math.round(next() * 800));
    }
  }
  await all.clock.run(5000);
  assertSpared(all);
  for (const { steps } of walks) assert.ok(steps[29]!.shownAt);
});

test('a view that is turned and zoomed for a while asks for each tile once', async () => {
  const next = random(11);
  const all = rig();
  all.world.behave('crop', { delay: service });
  const source = sources[0]!;
  void all.loader.load({ source }, 0);
  await all.clock.run(600);
  all.loader.setCurrent(source.key);
  for (let i = 0; i < 80; i++) {
    all.store.steady = next() < 0.6;
    all.store.want(next() < 0.2 ? cells(1, 4, 5, Math.floor(next() * 4)) : cells(2, 8, 8, Math.floor(next() * 24)), source.key);
    await all.clock.run(Math.round(100 + next() * 700));
  }
  all.store.steady = true;
  await all.clock.run(8000);
  assertSpared(all);
  assert.match(all.events[all.events.length - 1]!, /^sharp /);
});
