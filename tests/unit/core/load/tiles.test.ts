import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TileRef } from '../../../../src/core/internal.ts';
import { breakerOf } from '../../../../src/core/load/breaker.ts';
import type { ImageSource } from '../../../../src/types/index.ts';
import { World } from '../../../fixtures/world.ts';
import { IMAGES, cells, rig, settled, sourceOf, town } from './harness.ts';
import type { Rig, RigOptions } from './harness.ts';

const image = town('main-east');
const source = sourceOf(image);
const next = sourceOf(town('main-east', 11));
const name = image.properties.filename;
const FREE = { throttled: false, maxConcurrent: 6 };

const isTile = (url: string): boolean => !url.endsWith('/0/0/1024');

interface Open extends Rig {
  navigator: { onLine: boolean; connection: { saveData?: boolean; effectiveType?: string } };
  listeners: Set<() => void>;
  key: string;
  tiles(): { at: number; url: string }[];
}

async function open(wanted: readonly TileRef[], more: Partial<ImageSource> = {}, { slots, ...options }: RigOptions & { slots?: number } = {}): Promise<Open> {
  const navigator = { onLine: true, connection: {}, ...options.navigator };
  const all = rig({ ...options, navigator });
  const image = { ...source, ...more };
  all.store.want(wanted);
  void all.loader.load({ source: image }, 0);
  await all.clock.settle();
  const from = all.clock.now - 1000;
  if (slots) all.page.limiters.get(IMAGES)!.concurrency = slots;
  all.loader.setCurrent(image.key);
  return {
    ...all,
    navigator,
    key: image.key,
    tiles: () =>
      all
        .sent('crop')
        .filter(({ request }) => isTile(request.url))
        .map(({ at, request }) => ({ at: at - from, url: request.url })),
  };
}

const boxes = (urls: { url: string }[]): string[] => urls.map(({ url }) => url.split('/').slice(8).join('/'));

test('an image whose base is enough is sharp at once', async () => {
  const { events, tiles } = await open([]);
  assert.deepEqual(events, [`base ${name}`, `sharp ${name}`]);
  assert.equal(tiles().length, 0);
});

test('tiles of a throttled source start after 500 ms, nearest first, and make the image sharp', async () => {
  const { clock, tiles, events, store, bitmaps, check, key } = await open(cells(2, 8, 4, 10));
  assert.deepEqual(store.levels.get(key)!.map(({ cols }) => cols), [undefined, 4, 8]);
  await clock.run(499);
  assert.equal(tiles().length, 0);
  await clock.run(1);
  assert.equal(tiles()[0]!.at, 500);
  await clock.run(200);
  assert.deepEqual(boxes(tiles()), ['2880/1920/1920/960/960', '3840/1920/2880/960/960', '4800/1920/3840/960/960', '5760/1920/4800/960/960']);
  assert.deepEqual(store.log.slice(1), ['tile 2/2/1 960x960', 'tile 2/3/1 960x960', 'tile 2/4/1 960x960', 'tile 2/5/1 960x960']);
  assert.deepEqual(events, [`base ${name}`, `sharp ${name}`]);
  assert.ok(bitmaps.every(({ closed }) => closed));
  check();
});

test('an image that was opened does not wait, and the middle of the view comes before the images beside it', async () => {
  const all = rig({ navigator: { onLine: true, connection: {} } });
  const { loader, clock, store, world, sent } = all;
  world.behave('crop', { delay: 400 });
  store.want(cells(2, 8, 6, 10));
  void loader.load({ source }, 0);
  await clock.run(400);
  const from = clock.now - 1000;
  loader.setCurrent(source.key, true);
  for (const index of [11, 9]) void loader.load({ source: sourceOf(town('main-east', index)) }, 2);
  await clock.run(3000);
  const order = sent('crop')
    .slice(1)
    .map(({ at, request }) => `${at - from} ${isTile(request.url) ? 'tile' : 'base'}`);
  assert.deepEqual(order, ['0 tile', '0 tile', '400 base', '400 base', '800 tile', '1200 tile', '1600 tile', '2000 tile']);
  all.check();
});

test('who hears that a move is over can hold the tiles before the first one is asked for', async () => {
  const { loader, clock, store, sent, check } = rig({ navigator: { onLine: true, connection: {} } });
  store.want(cells(2, 8, 2, 10));
  loader.holdTiles(true);
  void loader.load({ source }, 0);
  await clock.settle();
  loader.setCurrent(source.key, true);
  loader.holdTiles(false);
  loader.holdTiles(true);
  await clock.run(3000);
  assert.equal(sent('crop').length, 1);
  loader.holdTiles(false);
  await clock.run(1);
  assert.equal(sent('crop').length, 3);
  await clock.run(3000);
  check();
});

test('any other source waits 150 ms', async () => {
  const { clock, tiles } = await open(cells(2, 8, 2), FREE);
  await clock.run(149);
  assert.equal(tiles().length, 0);
  await clock.run(1);
  assert.equal(tiles().length, 2);
});

test('no tile starts while tiles are held, and those that wait are dropped', async () => {
  const { loader, clock, tiles, world, check } = await open(cells(2, 8, 6), {}, { slots: 3 });
  world.behave('crop', { delay: 300 });
  await clock.run(510);
  assert.equal(tiles().length, 2);
  loader.holdTiles(true);
  await clock.run(5000);
  assert.equal(tiles().length, 2);
  loader.holdTiles(false);
  await clock.run(5000);
  assert.equal(tiles().length, 6);
  check();
});

test('a move stops new tiles until it ends', async () => {
  const { loader, clock, tiles, world, events } = await open(cells(2, 8, 2));
  void loader.load({ source: next }, 0);
  await clock.run(3000);
  assert.equal(tiles().length, 0);
  loader.cancel(next.key);
  await clock.run(500);
  assert.equal(tiles().length, 2);
  world.behave('crop', { fail: 404 });
  void loader.load({ source: sourceOf(town('main-east', 12)) }, 0);
  await clock.run(500);
  assert.equal(events[events.length - 1], 'error image_unavailable');
});

test('a move that replaces another leaves no gap for tiles', async () => {
  const { loader, clock, tiles, world } = await open(cells(2, 8, 4));
  world.behave('crop', { delay: 700 });
  void loader.load({ source: next }, 0);
  await clock.run(600);
  loader.cancel(next.key);
  await Promise.resolve();
  void loader.load({ source: sourceOf(town('main-east', 12)) }, 0);
  await clock.run(600);
  assert.equal(tiles().length, 0);
});

test('a current image that is loaded again holds nothing back later', async () => {
  const { loader, clock, store, key } = await open(cells(2, 8, 2));
  void loader.load({ source }, 0);
  loader.setCurrent(key);
  loader.setCurrent(null);
  await clock.settle();
  assert.deepEqual(store.retained, []);
});

test('a new current image gives the tiles of the old one up, and they keep their slots until they are answered', async () => {
  const { loader, clock, world, sent, store, page, check } = await open(cells(2, 8, 4), {}, { slots: 3 });
  await Promise.all([loader.load({ source: next }, 2), clock.settle()]);
  world.behave('crop', { delay: 1000 });
  await clock.run(600);
  assert.equal(world.inFlight(), 2);
  loader.setCurrent(next.key);
  await clock.settle();
  assert.equal(world.inFlight(), 2);
  const before = sent().length;
  for (const index of [12, 13]) void loader.load({ source: sourceOf(town('main-east', index)) }, 2);
  await clock.run(899);
  assert.equal(sent().length, before + 1);
  await clock.run(1);
  assert.equal(sent().length, before + 3);
  assert.deepEqual(store.log.filter((line) => line.startsWith('tile')), []);
  assert.equal(page.blobs.entries.size, 4);
  assert.ok(world.requests.every(({ outcome }) => outcome !== 'aborted'));
  check();
});

test('an origin that is not throttled is relieved of them at once', async () => {
  const { loader, clock, world, page } = await open(cells(2, 8, 4), FREE);
  world.behave('crop', { delay: 1000 });
  await clock.run(200);
  assert.equal(world.inFlight(), 2);
  loader.setCurrent(null);
  await clock.settle();
  assert.equal(world.inFlight(), 0);
  assert.equal(page.limiters.get(IMAGES)!.slots.size, 0);
});

test('a move drops the tiles that wait and leaves those that were sent, and its base has a slot at once', async () => {
  const { loader, clock, tiles, world, sent, check } = await open(cells(2, 8, 6), {}, { slots: 3 });
  world.behave('crop', { delay: 1000 });
  await clock.run(600);
  assert.equal(tiles().length, 2);
  void loader.load({ source: next }, 0);
  assert.equal(world.inFlight(), 3);
  await clock.run(3000);
  assert.equal(tiles().length, 2);
  assert.equal(sent().length, 4);
  assert.equal(sent()[3]!.request.url, next.levels[0]!.url);
  check();
});

for (const [deviceClass, cap] of [['low', 4], ['mid', 6], ['high', 6]] as const) {
  test(`class ${deviceClass} asks for ${cap} tiles in the first 2 s, and then for the rest`, async () => {
    const { clock, tiles, events, check } = await open(cells(2, 8, 10), {}, { deviceClass });
    await clock.run(1999);
    assert.equal(tiles().length, cap);
    assert.deepEqual(events, [`base ${name}`]);
    await clock.run(4000);
    assert.equal(tiles().length, 10);
    assert.deepEqual(events, [`base ${name}`, `sharp ${name}`]);
    check();
  });
}

test('a zoom lifts the cap, and a source that is not throttled has none', async () => {
  const zoomed = await open(cells(1, 4, 8));
  await zoomed.clock.run(1000);
  assert.equal(zoomed.tiles().length, 6);
  zoomed.store.want(cells(2, 8, 8), zoomed.key);
  await zoomed.clock.run(600);
  assert.ok(zoomed.tiles().length > 6);
  zoomed.check();
  const free = await open(cells(2, 8, 10), FREE);
  await free.clock.run(1000);
  assert.equal(free.tiles().length, 10);
});

test('requests start at most 8 at once and then 2 per second', async () => {
  const { clock, sent, check } = await open(cells(2, 8, 20));
  await clock.run(12_000);
  const times = sent().map(({ at }) => at);
  assert.equal(times.length, 21);
  for (const from of times) {
    for (const span of [500, 1000, 3000, 6000]) {
      const count = times.filter((at) => at >= from && at < from + span).length;
      assert.ok(count <= 8 + (span / 1000) * 2, `${count} requests in ${span} ms`);
    }
  }
  check();
});

test('a view that turns fast asks for nothing until it has rested for 100 ms', async () => {
  for (const more of [{}, FREE]) {
    const { clock, tiles, store, key, check } = await open(cells(2, 8, 4), more);
    store.steady = false;
    await clock.run(550);
    for (let i = 1; i <= 10; i++) {
      store.want(cells(2, 8, 4, i), key);
      await clock.run(150);
    }
    assert.equal(tiles().length, 0);
    store.steady = true;
    store.want(cells(2, 8, 4, 10), key);
    await clock.run(99);
    assert.equal(tiles().length, 0);
    await clock.run(1);
    assert.equal(boxes(tiles())[0], '2880/1920/1920/960/960');
    await clock.run(100);
    assert.equal(tiles().length, 4);
    check();
  }
});

test('a view that never rests is looked at once a second in the end', async () => {
  const { clock, tiles, store } = await open(cells(2, 8, 4));
  let looks = 0;
  const { wanted } = store;
  store.wanted = (key) => {
    looks++;
    return wanted.call(store, key);
  };
  store.steady = false;
  await clock.run(60_000);
  assert.ok(looks > 60 && looks < 90, String(looks));
  assert.equal(tiles().length, 0);
  store.steady = true;
  await clock.run(1000);
  assert.ok(tiles().length > 0);
});

test('a view that turns slowly gets its tiles on the way, however far apart the changes are', async () => {
  const { clock, tiles, store, key, check } = await open(cells(2, 8, 2));
  await clock.run(600);
  for (let i = 1; i <= 3; i++) {
    store.want(cells(2, 8, 2, i), key);
    await clock.run(40);
    assert.equal(tiles().length, 2 + i);
  }
  check();
});

test('a store that decides what it wants when it is asked wakes the loader once', async () => {
  const { clock, store, loader } = rig();
  store.want(cells(2, 8, 4));
  void loader.load({ source }, 0);
  await clock.settle();
  let stale = true;
  const { wanted } = store;
  store.wanted = (key) => {
    if (stale) {
      stale = false;
      store.want(cells(2, 8, 4), key);
    }
    return wanted.call(store, key);
  };
  loader.setCurrent(source.key);
  assert.equal(clock.pending.timeouts, 1);
});

test('a view change drops the tiles that wait and keeps those in flight', async () => {
  const { clock, tiles, store, world, key, check } = await open(cells(2, 8, 6), {}, { slots: 3 });
  world.behave('crop', { delay: 300 });
  await clock.run(550);
  assert.equal(tiles().length, 2);
  store.want(cells(2, 8, 2, 16), key);
  await clock.run(1000);
  assert.deepEqual(boxes(tiles()), ['960/960/0/0/960', '1920/960/960/0/960', '960/2880/0/1920/960', '1920/2880/960/1920/960']);
  assert.ok(world.requests.every(({ outcome }) => outcome === 'answered'));
  assert.deepEqual(store.log.slice(1), ['tile 2/0/2 960x960', 'tile 2/1/2 960x960']);
  check();
});

test('sharp comes again after a turn that needed new tiles, and only then', async () => {
  const { clock, store, events, key } = await open(cells(2, 8, 4), FREE);
  await clock.run(1000);
  store.want(cells(2, 8, 3), key);
  await clock.run(1000);
  assert.deepEqual(events, [`base ${name}`, `sharp ${name}`]);
  store.want(cells(2, 8, 4, 2), key);
  await clock.run(1000);
  assert.deepEqual(events, [`base ${name}`, `sharp ${name}`, `sharp ${name}`]);
});

test('a set that was cut to the memory is reported as limited', async () => {
  const all = rig();
  all.store.limited = true;
  all.store.want(cells(2, 8, 2));
  void all.loader.load({ source }, 0);
  await all.clock.settle();
  all.loader.setCurrent(source.key);
  await all.clock.run(1000);
  assert.deepEqual(all.events, [`base ${name}`, `sharp limited ${name}`]);
});

test('a failed tile is tried again after 2 s and 30 s later, and then given up', async () => {
  const { clock, tiles, world, events, errors, check } = await open(cells(2, 8, 2), { fallback: undefined });
  world.behave('crop', { fail: 500, when: ({ url }) => url.includes('/960/960/0/0/') });
  await clock.run(2400);
  assert.equal(tiles().length, 2);
  await clock.run(200);
  assert.equal(tiles().length, 3);
  await clock.run(29_800);
  assert.equal(tiles().length, 3);
  assert.deepEqual(events, [`base ${name}`]);
  await clock.run(200);
  assert.equal(tiles().length, 4);
  assert.deepEqual(events, [`base ${name}`, `sharp incomplete ${name}`]);
  await clock.run(120_000);
  assert.equal(tiles().length, 4);
  assert.deepEqual(errors, []);
  check();
});

test('a tile that has failed twice is cut from the stored file', async () => {
  const { clock, tiles, world, events, errors, bitmaps, sent, check } = await open(cells(2, 8, 2), {}, { world: new World({ fileWidth: 3840 }) });
  world.behave('crop', { fail: 500, when: ({ url }) => url.includes('/960/960/0/0/') });
  await clock.run(2400);
  assert.deepEqual([tiles().length, sent('file').length], [2, 0]);
  await clock.run(1000);
  assert.deepEqual([tiles().length, sent('file').length], [3, 1]);
  assert.deepEqual(bitmaps.filter(({ box }) => box).map(({ box }) => box), [[0, 0, 480, 480]]);
  assert.deepEqual(events, [`base ${name}`, `sharp ${name}`]);
  assert.deepEqual(errors, []);
  await clock.run(60_000);
  assert.deepEqual([tiles().length, sent('file').length], [3, 1]);
  check();
});

test('a tile the host does not have is not tried again', async () => {
  const { clock, tiles, world, events } = await open(cells(2, 8, 2));
  world.behave('crop', { fail: 404 });
  await clock.run(60_000);
  assert.equal(tiles().length, 2);
  assert.deepEqual(events, [`base ${name}`, `sharp incomplete ${name}`]);
});

test('without a stored file the base stays while the breaker of the tiles is open, and one tile probes after 30 s', async () => {
  const { clock, tiles, world, events, errors, check } = await open(cells(2, 8, 6), { fallback: undefined });
  world.behave('crop', { fail: 500 });
  await clock.run(29_000);
  assert.equal(tiles().length, 4);
  assert.deepEqual(events, [`base ${name}`, 'error image_route_degraded']);
  assert.equal(errors[0]!.fatal, false);
  world.behave('crop', { delay: 100 });
  await clock.run(1550);
  assert.equal(tiles().length, 5);
  await clock.run(10_000);
  assert.equal(events[events.length - 1], `sharp ${name}`);
  check();
});

test('while the breaker of the tiles is open they are cut from the stored file, which is decoded once', async () => {
  const { clock, tiles, world, events, bitmaps, store, sent, check } = await open(cells(2, 8, 8), {}, { world: new World({ fileWidth: 3840 }) });
  world.behave('crop', { fail: 500 });
  await clock.run(2500);
  assert.equal(tiles().length, 4);
  assert.equal(sent('file').length, 1);
  assert.equal(store.log.length, 9);
  assert.deepEqual(events, [`base ${name}`, 'error image_route_degraded', `sharp ${name}`]);
  const large = bitmaps.filter(({ width }) => width === 3840);
  assert.equal(large.length, 1);
  assert.deepEqual(bitmaps.filter(({ box }) => box).map(({ box, width, height }) => [...box!, width, height])[3], [1440, 0, 480, 480, 960, 960]);
  assert.ok(bitmaps.every(({ closed }) => closed));
  check();
});

test('while the route of the tiles hangs they come from the stored file', async () => {
  const { clock, tiles, world, events, store, sent, key, check } = await open(cells(2, 8, 8), {}, { slots: 3, world: new World({ fileWidth: 3840 }) });
  world.behave('crop', { hang: true });
  world.behave('file', { delay: 5000 });
  await clock.run(9000);
  assert.deepEqual([tiles().length, sent('file').length, store.tiles.get(key)!.size], [2, 1, 8]);
  assert.deepEqual(events, [`base ${name}`, `sharp ${name}`]);
  check();
});

test('a stored file that hangs as well leaves the image with its base for a while', async () => {
  const { clock, tiles, world, events, sent, check } = await open(cells(2, 8, 8));
  world.behave('crop', { hang: true });
  world.behave('file', { hang: true });
  await clock.run(30_000);
  assert.deepEqual([tiles().length, sent('file').length], [2, 1]);
  assert.deepEqual(events, [`base ${name}`, `sharp limited ${name}`]);
  check();
  const paused = await open(cells(2, 8, 8));
  for (const [route, pause] of [['crop', 5000], ['file', 60_000]] as const) paused.page.limiters.get(IMAGES)!.tilesAfter.set(route, paused.clock.now + pause);
  await paused.clock.run(4999);
  assert.equal(paused.tiles().length, 0);
  await paused.clock.run(1000);
  assert.deepEqual([paused.tiles().length, paused.sent('file').length], [8, 0]);
});

test('a viewer that finds the route of its tiles out of order says so, also where the stored file stands in', async () => {
  const levels = source.levels.map((level, i) => (i ? { ...level, route: 'tiles' } : level));
  for (const fallback of [source.fallback, undefined]) {
    const { clock, page, events } = await open(cells(2, 8, 4), { levels, fallback }, { world: new World({ fileWidth: 3840 }) });
    breakerOf(page.limiters.get(IMAGES)!, 'tiles').until = clock.now + 20_000;
    await clock.run(3000);
    assert.deepEqual(events, [`base ${name}`, 'error image_route_degraded', ...(fallback ? [`sharp ${name}`] : [])]);
  }
});

test('tiles that were refused by an open breaker do not count towards the cap', async () => {
  const { clock, page, tiles, store, key } = await open(cells(2, 8, 6), { fallback: undefined }, { deviceClass: 'low' });
  const limiter = page.limiters.get(IMAGES)!;
  limiter.concurrency = 1;
  limiter.bucket = { tokens: 0, filledAt: clock.now + 500 };
  await clock.run(500);
  const breaker = breakerOf(limiter, 'crop');
  breaker.until = clock.now + 700;
  await clock.run(600);
  assert.equal(tiles().length, 0);
  breaker.until = 0;
  limiter.bucket.tokens = 8;
  store.want(cells(2, 8, 6), key);
  await clock.run(600);
  assert.equal(tiles().length, 4);
});

for (const [who, options] of Object.entries({
  'the smallest devices': { deviceClass: 'low' },
  'a client that saves data': { navigator: { connection: { saveData: true } } },
  'a slow client': { navigator: { connection: { effectiveType: '3g' } } },
} satisfies Record<string, RigOptions>)) {
  test(`the stored file is not used for the tiles of ${who}`, async () => {
    for (const hinder of [
      ({ page, clock }: Rig) => (breakerOf(page.limiters.get(IMAGES)!, 'crop').until = clock.now + 5000),
      ({ page, clock }: Rig) => page.limiters.get(IMAGES)!.tilesAfter.set('crop', clock.now + 5000),
    ]) {
      const all = await open(cells(2, 8, 6), {}, options);
      hinder(all);
      await all.clock.run(4000);
      assert.equal(all.sent('file').length + all.tiles().length, 0);
    }
  });
}

test('a stored file that fails leaves the tiles to their own route', async () => {
  const { clock, page, world, sent, tiles, events, check } = await open(cells(2, 8, 4));
  Object.assign(breakerOf(page.limiters.get(IMAGES)!, 'crop'), { until: clock.now + 5000 });
  world.behave('file', { fail: 500 });
  await clock.run(4900);
  assert.deepEqual([sent('file').length, tiles().length], [1, 0]);
  await clock.run(2000);
  assert.deepEqual([sent('file').length, tiles().length], [1, 4]);
  assert.equal(events[events.length - 1], `sharp ${name}`);
  check();
});

test('the slot of a tile that timed out is free at once', async () => {
  const { clock, world, page } = await open(cells(2, 8, 1));
  const limiter = page.limiters.get(IMAGES)!;
  world.behave('crop', { hang: true });
  await clock.run(3499);
  assert.deepEqual([limiter.slots.size, world.inFlight()], [1, 1]);
  await clock.run(1);
  assert.deepEqual([limiter.slots.size, world.inFlight()], [0, 0]);
});

test('a slow host is asked for the middle of the view only', async () => {
  const { clock, tiles, page, events } = await open(cells(2, 8, 6));
  page.limiters.get(IMAGES)!.times.set('crop', [1600, 1600, 1600, 1600, 1600]);
  await clock.run(3000);
  assert.equal(tiles().length, 3);
  assert.deepEqual(events, [`base ${name}`, `sharp limited ${name}`]);
});

test('a route that hardly answers is asked for no tile for 30 s', async () => {
  const { clock, tiles, world, page, events, check } = await open(cells(2, 8, 6), { fallback: undefined }, { slots: 3 });
  world.behave('crop', { hang: true });
  await clock.run(3600);
  assert.equal(tiles().length, 2);
  assert.deepEqual(page.limiters.get(IMAGES)!.times.get('crop'), [3000]);
  assert.deepEqual(events, [`base ${name}`, `sharp limited ${name}`]);
  await clock.run(29_800);
  assert.equal(tiles().length, 2);
  world.behave('crop', { delay: 100 });
  await clock.run(10_000);
  assert.equal(tiles().length, 8);
  assert.equal(events[events.length - 1], `sharp ${name}`);
  assert.equal(page.limiters.get(IMAGES)!.concurrency, 1);
  check();
});

test('bases that take as long as a tile may keep the tiles back as well', async () => {
  const { loader, clock, world, store, tiles, check } = await open([]);
  world.behave('crop', { delay: 3600 });
  const sources = [11, 12, 13].map((i) => sourceOf(town('main-east', i), { fallback: undefined }));
  for (const source of sources) {
    void loader.load({ source }, 0);
    await clock.run(4000);
    loader.setCurrent(source.key);
  }
  store.want(cells(2, 8, 4), sources[2]!.key);
  await clock.run(29_000);
  assert.equal(tiles().filter(({ url }) => url.includes('/960')).length, 0);
  world.behave('crop', { delay: 100 });
  await clock.run(3000);
  assert.equal(tiles().filter(({ url }) => url.includes('/960')).length, 4);
  check();
});

test('nothing but the base with saveData', async () => {
  const { clock, tiles, events } = await open(cells(2, 8, 6), {}, { navigator: { connection: { saveData: true } } });
  await clock.run(60_000);
  assert.equal(tiles().length, 0);
  assert.deepEqual(events, [`base ${name}`, `sharp limited ${name}`]);
});

test('tiles wait for the connection to come back', async () => {
  const { clock, world, navigator, listeners } = await open(cells(2, 8, 2));
  navigator.onLine = false;
  await clock.run(5000);
  assert.equal(world.requests.length, 1);
  navigator.onLine = true;
  for (const listener of listeners) listener();
  await clock.run(100);
  assert.equal(world.requests.length, 3);
});

test('going back shows the tiles from the cache at once, whatever keeps requests back', async () => {
  for (const hinder of [
    () => {},
    ({ store }: Open) => (store.steady = false),
    ({ loader }: Open) => loader.holdTiles(true),
    ({ page, clock }: Open) => page.limiters.get(IMAGES)!.tilesAfter.set('crop', clock.now + 60_000),
    ({ page, clock }: Open) => (breakerOf(page.limiters.get(IMAGES)!, 'crop').until = clock.now + 60_000),
    ({ navigator }: Open) => (navigator.onLine = false),
    ({ navigator }: Open) => (navigator.connection.saveData = true),
  ]) {
    const all = await open(cells(2, 8, 6));
    const { loader, clock, store, world, key, events, check } = all;
    await clock.run(1500);
    await Promise.all([loader.load({ source: next }, 0), clock.settle()]);
    loader.setCurrent(next.key);
    await clock.run(100);
    hinder(all);
    const before = world.requests.length;
    void loader.load({ source }, 0);
    loader.setCurrent(key);
    await clock.settle();
    assert.equal(store.tiles.get(key)!.size, 6);
    assert.equal(events[events.length - 1], `sharp ${name}`);
    assert.equal(world.requests.length, before);
    check();
  }
});

test('tiles from the cache leave the cap to those that need a request', async () => {
  const { loader, clock, store, tiles, key, check } = await open(cells(2, 8, 6));
  await clock.run(1500);
  loader.setCurrent(null);
  await clock.run(5000);
  store.want(cells(2, 8, 10));
  loader.setCurrent(key);
  await clock.run(1500);
  assert.equal(store.tiles.get(key)!.size, 10);
  assert.equal(tiles().length, 10);
  check();
});

test('two tiles go before a prefetch, the rest after it', async () => {
  const { loader, clock, world, page, sent, store, key, check } = await open(cells(1, 4, 1));
  await clock.run(5000);
  world.behave('crop', { delay: 100 });
  page.limiters.get(IMAGES)!.concurrency = 1;
  store.want(cells(2, 8, 8), key);
  await clock.settle();
  void loader.load({ source: next }, 2);
  await clock.run(4000);
  const order = sent().slice(2).map(({ request }) => request.url);
  assert.equal(order.length, 9);
  assert.equal(order.indexOf(next.levels[0]!.url), 2);
  check();
});

test('a tile that was refused with 429 is asked for once more', async () => {
  const { clock, tiles, world, events } = await open(cells(2, 8, 2));
  world.behave('crop', { fail: 429, first: 1 });
  await clock.run(30_400);
  assert.equal(tiles().length, 2);
  await clock.run(200);
  assert.equal(tiles().length, 3);
  assert.equal(events[events.length - 1], `sharp ${name}`);
});

test('tiles that were lost with the connection come as soon as it is back, however often that happens', async () => {
  const { clock, tiles, world, store, key, navigator, listeners, events } = await open(cells(2, 8, 2), {}, { slots: 3 });
  world.behave('crop', { fail: 'network', delay: 200 });
  await clock.run(550);
  for (let i = 1; i <= 3; i++) {
    assert.equal(tiles().length, 2 * i);
    navigator.onLine = false;
    await clock.run(500);
    navigator.onLine = true;
    if (i === 3) world.behave('crop', { delay: 100 });
    for (const listener of listeners) listener();
    await clock.run(100);
  }
  await clock.run(100);
  assert.equal(store.tiles.get(key)!.size, 2);
  assert.equal(events[events.length - 1], `sharp ${name}`);
});

test('a hook that ends the viewer or moves on is followed by no request', async () => {
  for (const act of [({ loader }: Rig) => loader.destroy(), ({ loader }: Rig) => loader.setCurrent(null)]) {
    for (const call of [1, 2]) {
      let calls = -Infinity;
      const all: Open = await open([], FREE, {
        transformRequest(url) {
          if (++calls === call) act(all);
          return url;
        },
      });
      const { clock, world, store, key } = all;
      await clock.run(1000);
      calls = 0;
      store.want(cells(2, 8, 4, 8), key);
      await clock.run(1000);
      assert.ok(calls >= call);
      assert.ok(world.requests.slice(1).every(({ outcome }) => outcome === 'aborted'));
      assert.ok(world.requests.length <= call);
      assert.equal(clock.pending.timeouts <= 1, true);
    }
  }
});

test('a tile no request can be made for fails like any other', async () => {
  const levels = [source.levels[0]!, { ...source.levels[2]!, url: 'ftp://a.example/{col}' }];
  const { clock, events, world } = await open(cells(1, 8, 2), { levels, fallback: undefined });
  await clock.run(31_000);
  assert.deepEqual(events, [`base ${name}`]);
  await clock.run(2000);
  assert.deepEqual(events, [`base ${name}`, `sharp incomplete ${name}`]);
  assert.equal(world.requests.length, 1);
});

test('a store that takes no tile is not asked over and over', async () => {
  const { clock, store, bitmaps, events } = await open(cells(2, 8, 4), FREE);
  store.accepts = false;
  await clock.run(5000);
  assert.ok(bitmaps.length <= 9, String(bitmaps.length));
  assert.ok(bitmaps.every(({ closed }) => closed));
  assert.deepEqual(events, [`base ${name}`]);
});

test('a tile the store takes but does not show yet is not loaded twice', async () => {
  const { clock, store, tiles, bitmaps, events, key } = await open(cells(2, 8, 4), FREE);
  store.hasTile = () => false;
  await clock.run(3000);
  assert.equal(tiles().length, 4);
  assert.equal(bitmaps.length, 5);
  assert.deepEqual(events, [`base ${name}`, `sharp ${name}`]);
  store.want(cells(2, 8, 4), key);
  await clock.run(3000);
  assert.equal(bitmaps.length, 9);
});

test('a level that is one file is loaded once, decoded once and cut into tiles', async () => {
  const world = new World();
  const url = world.fileUrl(image);
  for (const [deviceClass, size, cut] of [['high', 7680, [960, 0, 960, 960]], ['low', 4096, [1024, 0, 1024, 1024]]] as const) {
    const levels = [source.levels[0]!, { width: 7680, height: 3840, url }];
    const { clock, store, bitmaps, events, world, key } = await open(cells(1, 4, 3), { ...FREE, levels }, { deviceClass, world: new World({ fileWidth: 7680 }) });
    await clock.run(500);
    const { width, height, tileWidth, tileHeight, cols, rows } = store.levels.get(key)![1]!;
    assert.deepEqual([width, height, tileWidth, tileHeight, cols, rows], [size, size / 2, cut[3], cut[3], size / cut[3], size / 2 / cut[3]]);
    assert.deepEqual(world.requests.map(({ route }) => route), ['crop', 'file']);
    assert.deepEqual(bitmaps.slice(1).map(({ box, width }) => [box?.[0] ?? null, width]), [[null, size], [0, cut[3]], [cut[3], cut[3]], [2 * cut[3], cut[3]]]);
    assert.deepEqual(bitmaps[3]!.box, cut);
    assert.deepEqual(events, [`base ${name}`, `sharp ${name}`]);
    store.want(cells(1, 4, 2, 3), key);
    await clock.settle();
    assert.equal(store.tiles.get(key)!.size, 5);
    assert.equal(world.requests.length, 2);
    assert.ok(bitmaps.every(({ closed }) => closed));
  }
});

test('a large file is not decoded again while the view turns', async () => {
  const levels = [source.levels[0]!, { width: 7680, height: 3840, url: new World().fileUrl(image) }];
  const { clock, store, bitmaps, key } = await open(cells(1, 8, 2), { ...FREE, levels }, { world: new World({ fileWidth: 7680 }) });
  await clock.run(300);
  const large = (): number => bitmaps.filter(({ width, box }) => width === 7680 && !box).length;
  assert.equal(large(), 1);
  store.steady = false;
  for (let i = 1; i <= 10; i++) {
    store.want(cells(1, 8, 2, 2 * i), key);
    await clock.run(90);
  }
  assert.equal(large(), 1);
  store.steady = true;
  await clock.run(200);
  assert.equal(large(), 2);
  assert.equal(store.tiles.get(key)!.size, 4);
});

test('a file that cannot be had is asked for once more, however many tiles wait for it', async () => {
  const url = `${IMAGES}/ai/im/none/none.jpg`;
  const { clock, sent, world, events } = await open(cells(1, 8, 6), { ...FREE, fallback: undefined, levels: [source.levels[0]!, { width: 7680, height: 3840, url }] });
  world.behave('file', { fail: 500 });
  await clock.run(29_000);
  assert.equal(sent('file').length, 1);
  await clock.run(3000);
  assert.equal(sent('file').length, 2);
  assert.equal(events[events.length - 1], `sharp incomplete ${name}`);
  await clock.run(60_000);
  assert.equal(sent('file').length, 2);
});

test('tiles that are wanted while a large file waits for its decoder come from the same picture', async () => {
  const { loader, clock, store, bitmaps, key, page } = await open(cells(1, 8, 2), { ...FREE, levels: [source.levels[0]!, { width: 7680, height: 3840, url: new World().fileUrl(image) }] }, { world: new World({ fileWidth: 7680 }) });
  let release = (): void => {};
  page.decoding = new Promise<void>((resolve) => (release = resolve));
  await clock.run(300);
  assert.equal(bitmaps.length, 1);
  store.want(cells(1, 8, 3, 2), key);
  await clock.settle();
  release();
  await clock.settle();
  assert.equal(bitmaps.filter(({ box }) => !box).length, 2);
  assert.equal(store.tiles.get(key)!.size, 3);
  store.want(cells(1, 8, 3, 8), key);
  page.decoding = new Promise<void>((resolve) => (release = resolve));
  await clock.settle();
  const before = bitmaps.length;
  loader.setCurrent(null);
  release();
  await clock.settle();
  assert.equal(bitmaps.length, before);
});

test('destroy aborts the tiles and closes what was decoded', async () => {
  const { loader, clock, world, bitmaps, store } = await open(cells(2, 8, 6), FREE);
  world.behave('crop', { delay: ({ seq }) => (seq > 3 ? 1000 : 0) });
  await clock.run(150);
  loader.destroy();
  await clock.runUntilIdle();
  assert.ok(bitmaps.every(({ closed }) => closed));
  assert.equal(world.inFlight(), 0);
  assert.equal(await settled(loader.load({ source }, 2)), 'destroyed');
  assert.ok(store.log.length < 6);
});
