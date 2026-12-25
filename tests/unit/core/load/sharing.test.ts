import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RequestParameters } from '../../../../src/types/index.ts';
import { World } from '../../../fixtures/world.ts';
import { IMAGES, cells, dripping, rig, settled, sourceOf, squaresOf, town } from './harness.ts';

const image = town('main-east');
const source = sourceOf(image);
const at = (i: number) => ({ source: sourceOf(town('main-east', i)) });

test('two viewers that want the same file share one request', async () => {
  const { loader, store, clock, world, page, another, check } = rig();
  world.behave('crop', { delay: 300 });
  const second = another();
  const loads = [loader.load({ source }, 2), second.loader.load({ source }, 0)];
  assert.equal([...page.requests.values()][0]!.callers, 2);
  assert.equal([...page.requests.values()][0]!.priority, 0);
  await clock.run(400);
  assert.deepEqual(await Promise.all(loads.map(settled)), ['done', 'done']);
  assert.equal(world.requests.length, 1);
  assert.deepEqual(store.log, second.store.log);
  assert.equal([...page.blobs.entries.values()][0]!.users.size, 2);
  check();
});

test('a shared request goes on until the last viewer gives it up', async () => {
  const { loader, clock, world, another } = rig();
  world.behave('crop', { delay: 300 });
  const free = (i: number) => ({ source: sourceOf(town('main-east', i), { throttled: false }) });
  const second = another();
  void loader.load(free(10), 0);
  const kept = second.loader.load(free(10), 2);
  await clock.run(50);
  loader.cancel(source.key);
  await clock.settle();
  assert.equal(world.requests[0]!.outcome, 'open');
  await clock.run(300);
  assert.equal(await settled(kept), 'done');

  const [a, b] = [loader.load(free(11), 0), second.loader.load(free(11), 0)];
  await clock.run(50);
  loader.cancel(free(11).source.key);
  second.loader.destroy();
  await clock.settle();
  assert.deepEqual(await Promise.all([a, b].map(settled)), ['aborted', 'destroyed']);
  assert.equal(world.requests[1]!.outcome, 'aborted');
});

test('a request that was given up is joined where it goes on, and sent again where it was aborted', async () => {
  for (const [throttled, outcomes] of [[true, ['answered']], [false, ['aborted', 'answered']]] as const) {
    const { loader, clock, world, check } = rig();
    world.behave('crop', { delay: 300 });
    const image = { source: { ...source, throttled } };
    void loader.load(image, 0);
    await clock.run(50);
    loader.cancel(source.key);
    const again = loader.load(image, 0);
    await clock.run(1000);
    assert.equal(await settled(again), 'done');
    assert.deepEqual(world.requests.map(({ outcome }) => outcome), outcomes);
    check();
  }
});

test('a body nobody wants is broken off after half a second, one that is nearly there is kept', async () => {
  for (const [bytes, waits, files] of [[20, true, 0], [3, false, 2]] as const) {
    const all = rig();
    const { loader, clock, page, world, sent, check } = all;
    world.behave('crop', { delay: 100 });
    dripping(all, bytes, 100);
    void loader.load(at(1), 0);
    await clock.run(50);
    void loader.load(at(2), 0);
    await clock.run(100);
    const newest = loader.load(at(3), 0);
    await clock.run(449);
    assert.equal(sent().length, waits ? 2 : 3);
    assert.equal(page.blobs.entries.size, files);
    await clock.run(1);
    assert.equal(sent().length, 3);
    assert.deepEqual([page.limiters.get(IMAGES)!.concurrency, page.limiters.get(IMAGES)!.breakers.get('crop')!.failures.length], [2, 0]);
    await clock.run(bytes * 100 + 200);
    assert.equal(await settled(newest), 'done');
    check();
  }
});

test('a body that is wanted again in time goes on', async () => {
  const all = rig();
  const { loader, clock, world } = all;
  dripping(all, 20, 100);
  void loader.load({ source }, 0);
  await clock.run(300);
  loader.cancel(source.key);
  await clock.run(400);
  const again = loader.load({ source }, 0);
  await clock.run(2000);
  assert.equal(await settled(again), 'done');
  assert.equal(world.requests.length, 1);
});

test('a body that is given up on its way is broken off as well', async () => {
  const all = rig();
  const { loader, clock, page } = all;
  dripping(all, 20, 100);
  void loader.load({ source }, 0);
  await clock.run(300);
  loader.cancel(source.key);
  await clock.run(499);
  assert.equal(page.limiters.get(IMAGES)!.slots.size, 1);
  await clock.run(1);
  assert.equal(page.limiters.get(IMAGES)!.slots.size, 0);
});

test('on an origin that is not throttled a body nobody wants ends at once', async () => {
  const all = rig();
  const { loader, clock, page } = all;
  dripping(all, 20, 100);
  void loader.load({ source: { ...source, throttled: false } }, 0);
  await clock.run(300);
  loader.cancel(source.key);
  await clock.settle();
  assert.equal(page.limiters.get(IMAGES)!.slots.size, 0);
});

test('a viewer mounted again finds the request of the one before it', async () => {
  const { loader, clock, world, another, page } = rig();
  world.behave('crop', { delay: 1300 });
  void loader.load({ source }, 0);
  await clock.run(1000);
  loader.destroy();
  const second = another();
  const loaded = second.loader.load({ source }, 0);
  await clock.run(300);
  assert.equal(await settled(loaded), 'done');
  assert.equal(world.requests.length, 1);
  second.loader.destroy();
  await clock.run(30_000);
  assert.equal(page.blobs.entries.size, 0);
});

test('what keeps failing for nobody teaches the page all the same', async () => {
  const { loader, clock, world, page, errors, sent } = rig();
  world.behave('crop', { hang: true });
  for (let i = 0; i < 16; i++) {
    void loader.load(at(i), 0);
    await clock.run(1000);
  }
  const limiter = page.limiters.get(IMAGES)!;
  assert.equal(limiter.concurrency, 1);
  assert.deepEqual(errors.map(({ code }) => code), ['image_route_degraded']);
  assert.ok(sent('file').length > 0);
});

test('all viewers together stay within three requests, whatever each of them wants', async () => {
  const { loader, store, clock, world, another, page, check } = rig();
  world.behave('crop', { delay: 380 });
  const viewers = [{ loader, store }, another(), another(), another()];
  for (const [i, viewer] of viewers.entries()) {
    viewer.store.want(cells(2, 8, 10));
    void viewer.loader.load(at(i), 0);
    void viewer.loader.load(at(i + 10), 2);
  }
  await clock.run(3000);
  viewers.forEach((viewer, i) => {
    viewer.loader.setCurrent(at(i).source.key);
    void viewer.loader.load(at(i + 4), 2);
  });
  await clock.run(10_000);
  assert.equal(world.peak(world.hosts.images), 3);
  viewers.forEach((viewer, i) => viewer.loader.setCurrent(at(i + 10).source.key));
  await clock.run(10_000);
  for (const viewer of viewers) viewer.loader.destroy();
  await clock.runUntilIdle();
  assert.equal(page.limiters.get(IMAGES)!.slots.size, 0);
  assert.equal(page.requests.size, 0);
  check();
});

test('the lowest limit declared for an origin holds for all', async () => {
  const { loader, clock, world, page, another } = rig();
  world.behave('crop', { delay: 100 });
  void loader.load({ source: { ...source, throttled: false, maxConcurrent: 1 } }, 0);
  for (let i = 0; i < 4; i++) void another().loader.load({ source: { ...at(i).source, throttled: false, maxConcurrent: 6 } }, 2);
  await clock.run(2000);
  assert.equal(world.requests.length, 5);
  assert.equal(world.peak(), 1);
  assert.equal(page.limiters.get(IMAGES)!.limit, 1);
});

test('files are kept within the budget of the device class', async () => {
  for (const [deviceClass, limit] of [['low', 24e6], ['mid', 48e6], ['high', 96e6]] as const) {
    const { loader, clock, page, fetch } = rig({ deviceClass });
    fetch.wrap = (_url, response) => {
      const padding = new Uint8Array(11e6);
      const body = response.body!.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ flush: (controller) => controller.enqueue(padding) }));
      return new Response(body, { headers: response.headers });
    };
    for (let i = 0; i < 10; i++) {
      void loader.load(at(i), 0);
      await clock.run(600);
    }
    assert.equal(page.blobs.limit, limit);
    assert.ok(page.blobs.bytes <= limit && page.blobs.bytes > limit - 12e6, String(page.blobs.bytes));
    assert.equal(page.blobs.bytes, [...page.blobs.entries.values()].reduce((sum, { blob }) => sum + blob.size, 0));
  }
});

test('a viewer mounted again within 30 s finds the files, a later one does not', async () => {
  const { loader, clock, world, page, another } = rig();
  await Promise.all([loader.load({ source }, 0), clock.settle()]);
  loader.destroy();
  await clock.run(29_000);
  const second = another();
  await Promise.all([second.loader.load({ source }, 0), clock.settle()]);
  assert.equal(world.requests.length, 1);
  await clock.run(29_000);
  assert.equal(page.blobs.entries.size, 1);
  second.loader.destroy();
  await clock.run(30_100);
  assert.equal(page.blobs.entries.size, 0);
  assert.equal(page.blobs.bytes, 0);
});

test('transformRequest gets the final url, and its answer is what is sent', async () => {
  const asked: [string, string][] = [];
  const { loader, clock, world, page } = rig({
    world: new World({ allowHeaders: { images: ['x-key'] } }),
    transformRequest(url, kind) {
      asked.push([url, kind]);
      return { url: `${url}?signed`, headers: { 'X-Key': 'abc' } };
    },
  });
  await Promise.all([loader.load({ source }, 0), clock.settle()]);
  assert.deepEqual(asked, [[source.levels[0]!.url, 'image']]);
  assert.deepEqual(world.requests.map(({ url, headers }) => [url, headers]), [[`${source.levels[0]!.url}?signed`, { 'x-key': 'abc' }]]);
  assert.equal([...page.blobs.entries.keys()][0], JSON.stringify([`${source.levels[0]!.url}?signed`, 'omit', ['x-key', 'abc']]));
  world.assertNoStrays();
});

test('a file is asked for once also where the hook signs each call anew', async () => {
  let calls = 0;
  const { loader, store, clock, sent } = rig({ navigator: { onLine: true, connection: {} }, transformRequest: (url) => `${url}?signature=${++calls}` });
  const [first, next] = [10, 11].map((i) => squaresOf(town('main-east', i))) as [ReturnType<typeof squaresOf>, ReturnType<typeof squaresOf>];
  const square = [2, 3].flatMap((col) => [1, 2].map((row) => ({ level: 2, col, row })));
  void loader.load({ source: first }, 0);
  await clock.settle();
  store.want(square, first.key);
  loader.setCurrent(first.key, true);
  await clock.run(1000);
  assert.deepEqual([sent().length, store.tiles.get(first.key)!.size], [2, 4]);
  void loader.load({ source: next }, 2);
  await clock.run(100);
  void loader.load({ source: next }, 0);
  await clock.settle();
  store.want(square, next.key);
  await clock.run(500);
  loader.setCurrent(next.key);
  await clock.run(1000);
  assert.deepEqual([sent().length, store.tiles.get(next.key)!.size], [4, 4]);
});

test('a file that failed is asked for at the address that the hook names then', async () => {
  let calls = 0;
  const { loader, store, clock, world, sent } = rig({ transformRequest: (url) => `${url}?signature=${++calls}` });
  const image = squaresOf(town('main-east', 10));
  void loader.load({ source: image }, 0);
  await clock.settle();
  store.want([{ level: 2, col: 2, row: 1 }], image.key);
  world.behave('crop', { fail: 503 });
  loader.setCurrent(image.key, true);
  await clock.run(500);
  world.behave('crop', {});
  await clock.run(2500);
  const [first, second] = sent().slice(1).map(({ request }) => request.url.split('?'));
  assert.equal(sent().length, 3);
  assert.equal(first![0], second![0]);
  assert.notEqual(first![1], second![1]);
  assert.equal(store.tiles.get(image.key)!.size, 1);
});

test('a hook that answers differently from now on is followed when the image comes again', async () => {
  let variant = 'plain';
  const { loader, store, clock, sent } = rig({ transformRequest: (url) => `${url}?${variant}` });
  const [one, other] = [10, 11].map((i) => squaresOf(town('main-east', i))) as [ReturnType<typeof squaresOf>, ReturnType<typeof squaresOf>];
  for (const image of [one, other, one]) {
    void loader.load({ source: image }, 0);
    await clock.settle();
    store.want([{ level: 2, col: 2, row: 1 }], image.key);
    loader.setCurrent(image.key, true);
    await clock.run(1000);
    variant = image === one ? variant : 'covered';
  }
  const urls = sent().map(({ request }) => request.url.split('?'));
  assert.deepEqual(urls.map(([, query]) => query), ['plain', 'plain', 'plain', 'plain', 'covered']);
  assert.equal(urls[4]![0], urls[1]![0]);
});

test('transformRequest may answer with a url or with nothing', async () => {
  for (const [answer, sent] of [[undefined, source.levels[0]!.url], [`${IMAGES}/ai/im/x/y.jpg`, `${IMAGES}/ai/im/x/y.jpg`]] as const) {
    const { loader, clock, world } = rig({ transformRequest: () => answer });
    void loader.load({ source }, 2);
    await clock.settle();
    assert.equal(world.requests[0]!.url, sent);
  }
});

test('the credentials are those of the source unless transformRequest names others', async () => {
  for (const [answer, expected] of [[{}, 'same-origin'], [{ credentials: undefined }, 'same-origin'], [{ credentials: 'omit' }, 'omit']] as const) {
    const { loader, clock, window } = rig({ transformRequest: (url) => ({ url, ...answer }) as RequestParameters });
    const seen: unknown[] = [];
    const { fetch } = window;
    window.fetch = (input, init) => {
      seen.push(init!.credentials);
      return fetch(input, init);
    };
    void loader.load({ source: { ...source, credentials: 'same-origin' } }, 0);
    await clock.settle();
    assert.deepEqual(seen, [expected]);
  }
});

test('viewers with other credentials or headers do not share files', async () => {
  const { loader, clock, world, another } = rig();
  void loader.load({ source }, 0);
  void another().loader.load({ source: { ...source, credentials: 'same-origin' } }, 0);
  await clock.settle();
  assert.equal(world.requests.length, 2);
});

test('an image without a manifest on a throttled origin obeys its limits', async () => {
  const { loader, clock, page, world, another, check } = rig();
  world.behave('file', { delay: 300 });
  await Promise.all([loader.load({ source }, 0), clock.settle()]);
  const other = another();
  for (let i = 0; i < 6; i++) void other.loader.load({ url: world.fileUrl(town('main-east', i)), projection: 'equirectangular' }, 2);
  await clock.run(4000);
  assert.equal(page.limiters.get(IMAGES)!.limit, 3);
  check();
});

test('a file that comes long after its viewer has gone leaves as well', async () => {
  const { loader, clock, page, fetch, world } = rig();
  fetch.wrap = (_url, response) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 1; i <= 20; i++) clock.window.setTimeout(() => (i < 20 ? controller.enqueue(new Uint8Array(100)) : controller.close()), 3000 * i);
      },
    });
    return new Response(body, { headers: response.headers });
  };
  void loader.load({ source }, 0);
  await clock.run(1000);
  loader.destroy();
  await clock.run(60_000);
  assert.equal(page.blobs.entries.size, 1);
  await clock.run(30_000);
  assert.equal(page.blobs.entries.size, 0);
  assert.equal(world.requests.length, 1);
});

test('a hook that ends the viewer before the first request leaves none behind', async () => {
  const all = rig({
    transformRequest(url) {
      all.loader.destroy();
      return url;
    },
  });
  assert.equal(await settled(all.loader.load({ source }, 0)), 'destroyed');
  await all.clock.run(100);
  assert.equal(all.world.requests.length, 0);
  assert.equal(all.page.requests.size, 0);
});
