import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ImageDescriptor } from '../../../../src/types/index.ts';
import { World } from '../../../fixtures/world.ts';
import { FakeStore, IMAGES, cells, rig, settled, sourceOf, stalled, town } from './harness.ts';

const image = town('main-east');
const other = town('main-east', 11);
const third = town('main-east', 12);
const source = sourceOf(image);
const name = image.properties.filename;
const describe = (point = image, more = {}): ImageDescriptor => ({ id: point.id, source: sourceOf(point, more) });
const tiny = { type: 'image/png', data: Buffer.from(new Uint8Array(24)).toString('base64'), width: 64, height: 32 };
{
  const bytes = Buffer.from(tiny.data, 'base64');
  bytes.writeUInt32BE(0x89504e47, 0);
  bytes.writeUInt32BE(64, 16);
  bytes.writeUInt32BE(32, 20);
  tiny.data = bytes.toString('base64');
}

test('a base is fetched, decoded with fixed options, uploaded and closed', async () => {
  const { loader, clock, store, bitmaps, events, world, check } = rig();
  const loaded = loader.load(describe(), 0);
  await clock.settle();
  assert.deepEqual(await loaded, { width: 7680, height: 3840 });
  assert.deepEqual(store.log, [`base ${source.key} 2048x1024`]);
  assert.deepEqual(events, [`base ${name}`]);
  assert.deepEqual(world.requests.map(({ url, route }) => [url, route]), [[source.levels[0]!.url, 'crop']]);
  assert.deepEqual(bitmaps.map(({ options, closed }) => [options, closed]), [
    [{ premultiplyAlpha: 'none', colorSpaceConversion: 'default', imageOrientation: 'from-image' }, true],
  ]);
  check();
});

test('the request is anonymous, uses CORS and carries the priority of the image', async () => {
  const { loader, clock, window } = rig();
  const inits: RequestInit[] = [];
  const { fetch } = window;
  window.fetch = (input, init) => {
    inits.push(init!);
    return fetch(input, init);
  };
  void loader.load(describe(), 0);
  void loader.load(describe(other), 2);
  await clock.settle();
  assert.deepEqual(
    inits.map(({ mode, credentials, headers, priority }) => ({ mode, credentials, headers, priority })),
    [
      { mode: 'cors', credentials: 'omit', headers: undefined, priority: 'high' },
      { mode: 'cors', credentials: 'omit', headers: undefined, priority: 'low' },
    ],
  );
});

test('the inline placeholder shows first, without a request', async () => {
  const { loader, clock, events, store, world } = rig();
  world.behave('crop', { delay: 300 });
  void loader.load(describe(image, { placeholder: tiny }), 0);
  await clock.run(100);
  assert.deepEqual(events, [`preview ${name}`]);
  assert.equal(store.log[0], `placeholder ${source.key} 64x32`);
  await clock.run(300);
  assert.deepEqual(events, [`preview ${name}`, `base ${name}`]);
  assert.equal(world.requests.length, 1);
});

test('a placeholder that came before there was a context is brought again', async () => {
  const { loader, clock, events, store, world } = rig();
  world.behave('crop', { delay: 300 });
  void loader.load(describe(image, { placeholder: tiny }), 0);
  void loader.load(describe(other, { placeholder: tiny }), 2);
  await clock.run(100);
  store.restoreContext();
  await clock.run(100);
  assert.deepEqual(store.log.filter((line) => line.startsWith('placeholder')), Array(2).fill(`placeholder ${source.key} 64x32`));
  assert.deepEqual(events, Array(2).fill(`preview ${name}`));
});

test('a prefetched image shows no placeholder until it is moved to', async () => {
  const { loader, clock, events, world } = rig();
  world.behave('crop', { delay: 300 });
  const prefetch = loader.load(describe(image, { placeholder: tiny }), 2);
  await clock.run(100);
  assert.deepEqual(events, []);
  const move = loader.load(describe(image, { placeholder: tiny }), 0);
  assert.equal(move, prefetch);
  await clock.run(300);
  assert.deepEqual(events, [`preview ${name}`, `base ${name}`]);
  assert.equal(world.requests.length, 1);
});

test('a base that is on the GPU already is reported again and not requested', async () => {
  const { loader, clock, events, world } = rig();
  await Promise.all([loader.load(describe(), 2), clock.settle()]);
  assert.deepEqual(await loader.load(describe(), 0), { width: 7680, height: 3840 });
  assert.deepEqual(events, [`base ${name}`, `base ${name}`]);
  assert.equal(world.requests.length, 1);
});

test('a base that was evicted comes back from the blob cache', async () => {
  const { loader, clock, store, world } = rig();
  await Promise.all([loader.load(describe(), 0), clock.settle()]);
  store.bases.clear();
  await Promise.all([loader.load(describe(), 0), clock.settle()]);
  assert.equal(store.log.length, 2);
  assert.equal(world.requests.length, 1);
});

test('a waiting base overtakes prefetches', async () => {
  const { loader, clock, world, sent, check } = rig();
  world.behave('crop', { delay: 300 });
  const points = [0, 1, 2, 3, 4].map((i) => town('main-east', i));
  for (const point of points) void loader.load(describe(point), 2);
  void loader.load(describe(), 0);
  void loader.load(describe(points[4]), 2);
  await clock.run(301);
  const files = sent().map(({ request }) => decodeURIComponent(request.url.split('/')[7]!));
  assert.equal(files.length, 4);
  assert.equal(files[2], name);
  check();
});

test('a move to a prefetched image makes its waiting request the most urgent', async () => {
  const { loader, clock, world, sent } = rig();
  world.behave('crop', { delay: 300 });
  const points = [0, 1, 2, 3, 4].map((i) => town('main-east', i));
  for (const point of points) void loader.load(describe(point), 2);
  void loader.load(describe(points[4]), 0);
  await clock.run(301);
  assert.equal(sent()[2]!.request.url.split('/')[7], points[4]!.properties.filename);
});

test('a newer move ends the one before it, whose file still goes to the cache', async () => {
  const { loader, clock, world, store, errors, page } = rig();
  world.behave('crop', { delay: 300 });
  const first = loader.load(describe(), 0);
  await clock.run(50);
  const second = loader.load(describe(other), 0);
  assert.equal(await settled(first), 'superseded');
  await clock.run(400);
  assert.equal(await settled(second), 'done');
  assert.deepEqual(world.requests.map(({ outcome }) => outcome), ['answered', 'answered']);
  assert.deepEqual(store.log, [`base ${sourceOf(other).key} 2048x1024`]);
  assert.deepEqual(errors, []);
  assert.equal(page.blobs.entries.size, 2);
  await Promise.all([loader.load(describe(), 0), clock.settle()]);
  assert.equal(world.requests.length, 2);
});

test('an origin that is not throttled is spared the rest of a load that was ended', async () => {
  const { loader, clock, world, page } = rig();
  world.behave('crop', { delay: 300 });
  void loader.load(describe(image, { throttled: false }), 0);
  await clock.run(50);
  void loader.load(describe(other, { throttled: false }), 0);
  await clock.run(400);
  assert.deepEqual(world.requests.map(({ outcome }) => outcome), ['aborted', 'answered']);
  assert.equal(page.blobs.entries.size, 1);
});

test('cancel ends a load quietly, and the image can be loaded again', async () => {
  for (const throttled of [true, false]) {
    const { loader, clock, world, errors, events, page } = rig();
    world.behave('crop', { delay: 300 });
    const loaded = loader.load(describe(image, { throttled }), 0);
    await clock.run(50);
    loader.cancel(source.key);
    assert.equal(await settled(loaded), 'aborted');
    assert.equal(world.requests[0]!.outcome, throttled ? 'open' : 'aborted');
    assert.equal(page.requests.size, throttled ? 1 : 0);
    assert.deepEqual([errors.length, events.length], [0, 0]);
    const again = loader.load(describe(image, { throttled }), 0);
    await clock.run(800);
    assert.equal(await settled(again), 'done');
    assert.equal(world.requests.length, throttled ? 1 : 2);
    assert.deepEqual(events, [`base ${name}`]);
  }
});

test('a request that was cancelled before its turn is never sent', async () => {
  const { loader, clock, world } = rig();
  world.behave('crop', { delay: 300 });
  for (const point of [other, third, image]) void loader.load(describe(point), 2);
  loader.cancel(source.key);
  await clock.run(1000);
  assert.equal(world.requests.length, 2);
});

test('the bases kept are those of the current image and of the one moved to', async () => {
  const { loader, clock, store } = rig();
  await Promise.all([loader.load(describe(), 0), clock.settle()]);
  assert.deepEqual(store.retained, [source.key]);
  loader.setCurrent(source.key);
  await Promise.all([loader.load(describe(other), 0), clock.settle()]);
  assert.deepEqual(store.retained, [source.key, sourceOf(other).key]);
  loader.setCurrent(sourceOf(other).key);
  assert.deepEqual(store.retained, [sourceOf(other).key]);
});

for (const status of [404, 410]) {
  test(`${status} means that the image is gone, without another try`, async () => {
    const { loader, clock, world, errors } = rig();
    world.behave('crop', { fail: status });
    const loaded = loader.load(describe(), 0);
    await clock.run(1000);
    await assert.rejects(loaded, { code: 'image_unavailable', fatal: true, status, imageId: String(image.id) });
    assert.equal(errors.length, 1);
    assert.equal(errors[0], await loaded.catch((error: unknown) => error));
    assert.equal(world.requests.length, 1);
  });
}

test('a file that is fetched ahead is not decoded before the image is loaded', async () => {
  const { loader, clock, world, bitmaps, events } = rig();
  const image = describe();
  await Promise.all([loader.fetch(image), clock.run(1000)]);
  assert.deepEqual([world.requests.length, bitmaps.length, events], [1, 0, []]);
  await Promise.all([loader.load(image, 0), clock.settle()]);
  assert.equal(world.requests.length, 1);
  assert.ok(bitmaps.length > 0);
});

test('a load joins the file that is still on its way, and giving the file up leaves the load alone', async () => {
  const { loader, clock, world } = rig();
  const control = new AbortController();
  const file = loader.fetch(describe(), control.signal);
  const base = loader.load(describe(), 0);
  control.abort();
  await clock.run(1000);
  await Promise.all([file, base]);
  assert.equal(world.requests.length, 1);
});

test('a file that is fetched ahead and is gone is reported without being fatal', async () => {
  const { loader, clock, world, errors } = rig();
  world.behave('crop', { fail: 404 });
  const gone = loader.fetch(describe());
  void clock.run(1000);
  await assert.rejects(gone, { code: 'image_unavailable' });
  assert.deepEqual(errors.map(({ code, fatal }) => [code, fatal]), [['image_unavailable', false]]);
});

test('a neighbour that is gone is reported without being fatal, any other failed prefetch is not', async () => {
  const { loader, clock, world, errors } = rig();
  world.behave('crop', { fail: 404, first: 1 });
  void loader.load(describe(), 2);
  await clock.settle();
  world.behave('crop', { fail: 500 });
  const failed = loader.load(describe(other), 2);
  await clock.run(1000);
  assert.equal(await settled(failed), 'network');
  assert.deepEqual(errors.map(({ code, fatal, imageId }) => [code, fatal, imageId]), [['image_unavailable', false, String(image.id)]]);
  assert.deepEqual(world.requests.map(({ route }) => route), ['crop', 'crop']);
});

test('a base that cannot be had comes from the stored file, scaled to the size of the base', async () => {
  const { loader, clock, world, bitmaps, store, errors, check } = rig();
  world.behave('crop', { fail: 500 });
  const loaded = loader.load(describe(), 0);
  await clock.run(1000);
  assert.deepEqual(await loaded, { width: 7680, height: 3840 });
  assert.deepEqual(world.requests.map(({ route }) => route), ['crop', 'file']);
  const { options, closed } = bitmaps[bitmaps.length - 1]!;
  assert.deepEqual([options.resizeWidth, options.resizeHeight, options.resizeQuality, closed], [2048, 1024, 'high', true]);
  assert.deepEqual(store.log, [`base ${source.key} 2048x1024`]);
  assert.deepEqual(errors, []);
  check();
});

test('a header timeout goes to the stored file, and is counted at its full length', async () => {
  const { loader, clock, world, sent, page, check } = rig();
  world.behave('crop', { hang: true });
  const loaded = loader.load(describe(), 0);
  await clock.run(4999);
  assert.equal(world.requests.length, 1);
  await clock.run(100);
  assert.equal(await settled(loaded), 'done');
  assert.deepEqual(sent('file').map(({ at }) => at), [5000]);
  const limiter = page.limiters.get(IMAGES)!;
  assert.deepEqual(limiter.times.get('crop'), [5000]);
  assert.equal(limiter.concurrency, 1);
  check();
});

test('a body that stalls does not: the client is slow, the base is asked for once more', async () => {
  const { loader, clock, world, fetch, page, sent, errors, check } = rig();
  fetch.wrap = (_url, response, signal) => stalled(response, signal);
  world.behave('crop', { delay: 200 });
  const loaded = loader.load(describe(), 0);
  await clock.run(12_000);
  await assert.rejects(loaded, { code: 'image_timeout', fatal: true });
  assert.deepEqual(sent().map(({ at, request }) => [at, request.route]), [[0, 'crop'], [4200, 'crop']]);
  const limiter = page.limiters.get(IMAGES)!;
  assert.deepEqual([limiter.concurrency, limiter.times.get('crop')], [2, [200, 200]]);
  assert.equal(errors.length, 1);
  check();
});

test('a body that keeps coming slowly is no stall', async () => {
  const { loader, clock, fetch } = rig();
  fetch.wrap = (_url, response, signal) => {
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
        const bytes = new Uint8Array(await response.arrayBuffer());
        for (let i = 0; i < 5; i++) clock.window.setTimeout(() => controller.enqueue(bytes.slice(i * 1000, i < 4 ? (i + 1) * 1000 : undefined)), 3000 * (i + 1));
        clock.window.setTimeout(() => controller.close(), 15_001);
      },
    });
    return new Response(body, { headers: response.headers });
  };
  const loaded = loader.load(describe(), 0);
  await clock.run(16_000);
  assert.equal(await settled(loaded), 'done');
});

for (const connection of [{ saveData: true }, { effectiveType: 'slow-2g' }, { effectiveType: '2g' }, { effectiveType: '3g' }]) {
  test(`with ${JSON.stringify(connection)} the stored file is left alone`, async () => {
    const { loader, clock, world, check } = rig({ navigator: { connection } });
    world.behave('crop', { fail: 503 });
    const loaded = loader.load(describe(), 0);
    await clock.run(1000);
    await assert.rejects(loaded, { code: 'network', status: 503 });
    assert.deepEqual(world.requests.map(({ route }) => route), ['crop', 'crop']);
    check();
  });
}

test('the error of the last rung is reported when all fail', async () => {
  for (const [behaviour, code] of [
    [{ hang: true }, 'image_timeout'],
    [{ fail: 'network' }, 'network'],
    [{ answer: () => ({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: 'no picture' }) }, 'image_decode_failed'],
    [{ fail: 429 }, 'rate_limited'],
  ] as const) {
    const { loader, clock, world, errors, check } = rig();
    world.behave('crop', behaviour);
    world.behave('file', behaviour);
    const loaded = loader.load(describe(), 0);
    await clock.run(16_000);
    await assert.rejects(loaded, { code, fatal: true, imageId: String(image.id) });
    assert.deepEqual(errors.map((error) => error.code), [code]);
    assert.deepEqual(world.requests.map(({ route }) => route), ['crop', 'file']);
    check();
  }
});

test('a broken file does not stay in the cache', async () => {
  const { loader, clock, world, page } = rig();
  world.behave('crop', { first: 1, answer: () => ({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: 'no picture' }) });
  void loader.load(describe(image, { fallback: undefined }), 0);
  await clock.settle();
  assert.equal(page.blobs.entries.size, 0);
  const again = loader.load(describe(image, { fallback: undefined }), 0);
  await clock.settle();
  assert.equal(await settled(again), 'done');
  assert.equal(world.requests.length, 2);
});

test('after four failures the breaker sends bases straight to the stored file, and one probe after 30 s', async () => {
  const { loader, clock, world, errors, sent, check } = rig();
  world.behave('crop', { fail: 500 });
  for (let i = 0; i < 6; i++) {
    void loader.load(describe(town('main-east', i)), 0);
    await clock.run(2000);
  }
  assert.equal(sent('crop').length, 4);
  assert.equal(sent('file').length, 6);
  assert.deepEqual(errors.map(({ code, fatal }) => [code, fatal]), [['image_route_degraded', false]]);
  await clock.run(6100 + 18_000);
  world.behave('crop', { delay: 100 });
  void loader.load(describe(town('main-east', 7)), 0);
  await clock.run(50);
  assert.equal(sent('crop').length, 5);
  await clock.run(1000);
  void loader.load(describe(town('main-east', 9)), 0);
  await clock.run(1000);
  assert.equal(sent('crop').length, 6);
  assert.equal(sent('file').length, 6);
  check();
});

test('where the stored file fails as well, somebody who tries again gets through within 5 s', async () => {
  for (const fallback of [describe().source!.fallback, undefined]) {
    const { loader, clock, world, sent, check } = rig();
    const more = fallback ? {} : { fallback };
    const press = async (): Promise<string> => {
      const loaded = settled(loader.load(describe(image, more), 0));
      await clock.run(1000);
      return loaded;
    };
    for (const route of ['crop', 'file'] as const) world.behave(route, { fail: 503 });
    for (let i = 0; i < 4; i++) assert.equal(await press(), 'network');
    const { length } = sent();
    assert.equal(length, fallback ? 8 : 4);
    for (let i = 0; i < 10; i++) assert.equal(await press(), 'network');
    assert.equal(sent().length, length + 2);
    for (const route of ['crop', 'file'] as const) world.behave(route, null);
    const outcomes: string[] = [];
    while (!outcomes.includes('done') && outcomes.length < 9) outcomes.push(await press());
    assert.ok(outcomes.length <= 5, outcomes.join());
    assert.equal(sent().length, length + 3);
    check();
  }
});

test('header timeouts open the breaker, answers of the 4xx kind do not', async () => {
  for (const [behaviour, reported, asked] of [[{ hang: true }, ['image_route_degraded'], 4], [{ fail: 403 }, [], 6]] as const) {
    const { loader, clock, world, errors, sent, check } = rig();
    world.behave('crop', behaviour);
    for (let i = 0; i < 6; i++) {
      void loader.load(describe(town('main-east', i), { timeouts: { base: 1000 } }), 0);
      await clock.run(2500);
    }
    assert.deepEqual(errors.map(({ code }) => code), reported);
    assert.equal(sent('crop').length, asked);
    assert.equal(sent('file').length, 6);
    check();
  }
});

test('the stored file has 10 s to answer', async () => {
  const { loader, clock, world, sent } = rig();
  world.behave('crop', { hang: true });
  world.behave('file', { hang: true });
  const loaded = loader.load(describe(), 0);
  await clock.run(14_999);
  assert.equal(sent('file')[0]!.at, 5000);
  assert.equal(await settled(loaded), 'pending');
  await clock.run(1);
  assert.equal(await settled(loaded), 'image_timeout');
});

test('nothing is prefetched through the stored file while the breaker is open', async () => {
  const { loader, clock, world, sent } = rig();
  world.behave('crop', { fail: 500 });
  for (let i = 0; i < 4; i++) {
    void loader.load(describe(town('main-east', i)), 0);
    await clock.run(1000);
  }
  const before = world.requests.length;
  for (let i = 4; i < 10; i++) void loader.load(describe(town('main-east', i)), 2);
  await clock.run(10_000);
  assert.deepEqual([sent('crop').length, world.requests.length], [4, before]);
});

test('images that fail ahead of a move do not put their route out of order', async () => {
  for (const behaviour of [{ hang: true }, { fail: 500 }]) {
    const { loader, clock, world, errors, sent } = rig();
    world.behave('crop', behaviour);
    for (let i = 0; i < 6; i++) void loader.load(describe(town('main-east', i)), 2);
    await clock.run(30_000);
    assert.deepEqual([sent('crop').length, sent('file').length], [6, 0]);
    world.behave('crop', null);
    void loader.load(describe(), 0);
    await clock.run(1000);
    assert.deepEqual([sent('crop').length, sent('file').length, errors.length], [7, 0, 0]);
  }
});

test('playback does not take the stored file of an image that it only passes', async () => {
  const { loader, clock, world, sent } = rig();
  world.behave('crop', { fail: 500 });
  const passed = loader.load(describe(), 0, true);
  await clock.run(1000);
  assert.deepEqual([await settled(passed), sent('file').length], ['network', 0]);
  const joined = loader.load(describe(), 0, true);
  const opened = loader.load(describe(), 0);
  await clock.run(1000);
  assert.deepEqual([await settled(joined), await settled(opened), sent('file').length], ['done', 'done', 1]);
});

test('as many files wait for their turn as half of the cache holds', async () => {
  const { loader, clock, page } = rig({ deviceClass: 'low' });
  assert.equal(loader.room(), Infinity);
  void loader.load(describe(), 0);
  await clock.run(1000);
  const { blob } = [...page.blobs.entries.values()][0]!;
  assert.equal(loader.room(), Math.floor(12e6 / blob.size));
  page.blobs.limit = 5 * blob.size;
  assert.equal(loader.room(), 2);
});

for (const [why, options] of Object.entries({
  offline: { navigator: { onLine: false } },
  'saving data': { navigator: { connection: { saveData: true } } },
  'on 2g': { navigator: { connection: { effectiveType: '2g' } } },
  'in a hidden page': { document: { hidden: true, baseURI: 'https://host.example.invalid/' } },
})) {
  test(`nothing is prefetched ${why}, and a move still loads`, async () => {
    const { loader, clock, world, errors } = rig(options);
    assert.equal(await settled(loader.load(describe(), 2)), 'aborted');
    assert.equal(await settled(loader.fetch(describe())), 'aborted');
    assert.equal(world.requests.length, 0);
    void loader.load(describe(), 0);
    await clock.settle();
    assert.equal(world.requests.length, 1);
    assert.deepEqual(errors, []);
  });
}

test('failures without a connection do not count against the host', async () => {
  const { loader, clock, world, page, errors } = rig({ navigator: { onLine: false } });
  world.behave('crop', { fail: 'network' });
  world.behave('file', { fail: 'network' });
  for (let i = 0; i < 5; i++) {
    void loader.load(describe(town('main-east', i)), 0);
    await clock.run(1000);
  }
  assert.equal(errors.filter(({ code }) => code === 'network').length, 5);
  assert.equal(errors.length, 5);
  assert.equal(page.limiters.get(IMAGES)!.concurrency, 2);
});

test('a refused local network is named', async () => {
  const asked: string[] = [];
  const permissions = {
    query: async ({ name: permission }: { name: string }) => {
      asked.push(permission);
      return { state: 'denied' };
    },
  };
  const { loader, clock, world } = rig({ navigator: { onLine: true, permissions } });
  world.behave('crop', { fail: 'network' });
  world.behave('file', { fail: 'network' });
  const loaded = loader.load(describe(), 0);
  await clock.run(1000);
  await assert.rejects(loaded, { code: 'local_network_blocked', fatal: true });
  assert.deepEqual(asked, ['local-network', 'local-network']);
});

test('a frame, which is denied the local network from the start, reports a dead host as one', async () => {
  let asked = 0;
  const permissions = { query: async () => (asked++, { state: 'denied' }) };
  const { loader, clock, world, window } = rig({ navigator: { onLine: true, permissions } });
  Object.assign(window, { parent: {} });
  world.behave('crop', { fail: 'network' });
  world.behave('file', { fail: 'network' });
  const loaded = loader.load(describe(), 0);
  await clock.run(1000);
  await assert.rejects(loaded, { code: 'network', fatal: true });
  assert.equal(asked, 0);
});

test('nobody else waits for the browser to say whether the local network was refused', async () => {
  const permissions = { query: () => new Promise(() => {}) };
  const { loader, clock, world, page, another } = rig({ navigator: { onLine: true, permissions } });
  world.behave('crop', { fail: 'network', first: 2 });
  void loader.load(describe(), 0);
  void another().loader.load(describe(other), 0);
  await clock.settle();
  assert.equal(page.limiters.get(IMAGES)!.slots.size, 0);
  const last = another().loader.load(describe(third), 0);
  await clock.settle();
  assert.equal(await settled(last), 'done');
});

test('an answer of 429 counts as a failure of the host', async () => {
  const { loader, clock, world, page, errors, sent, check } = rig();
  world.behave('crop', { fail: 429 });
  for (let i = 0; i < 10; i++) {
    void loader.load(describe(town('main-east', i)), 0);
    await clock.run(1000);
  }
  assert.equal(sent('crop').length, 4);
  assert.equal(page.limiters.get(IMAGES)!.breakers.get('crop')!.until > clock.now, true);
  assert.deepEqual(errors.map(({ code }) => code), ['image_route_degraded']);
  check();
});

test('the connection is closed after an answer that is an error', async () => {
  const { loader, clock, world, fetch } = rig();
  const signals: AbortSignal[] = [];
  fetch.wrap = (_url, response, signal) => {
    signals.push(signal);
    return stalled(response, signal);
  };
  world.behave('crop', { fail: 500 });
  void loader.load(describe(image, { fallback: undefined }), 0);
  await clock.settle();
  assert.deepEqual(signals.map(({ aborted }) => aborted), [true]);
});

test('the time a body may stay silent is that of the source', async () => {
  const { loader, clock, fetch, sent } = rig();
  fetch.wrap = (_url, response, signal) => stalled(response, signal);
  void loader.load(describe(image, { timeouts: { stall: 1000 } }), 0);
  await clock.run(2500);
  assert.deepEqual(sent().map(({ at, request }) => [at, request.route]), [[0, 'crop'], [1000, 'crop']]);
});

test('a base in the cache is prefetched also without a connection', async () => {
  const navigator = { onLine: true };
  const { loader, clock, world, store } = rig({ navigator });
  await Promise.all([loader.load(describe(), 2), clock.settle()]);
  store.bases.clear();
  navigator.onLine = false;
  assert.deepEqual(await Promise.all([settled(loader.load(describe(), 2)), settled(loader.load(describe(other), 2))]), ['done', 'aborted']);
  assert.equal(world.requests.length, 1);
});

test('a url of a small file is the base itself', async () => {
  const { loader, clock, world, events, bitmaps, store } = rig();
  const url = world.fileUrl(image);
  const loaded = loader.load({ url, projection: 'equirectangular' }, 0);
  await clock.settle();
  assert.deepEqual(await loaded, { width: 1024, height: 512 });
  assert.deepEqual(store.log, [`base ${url} 1024x512`]);
  assert.equal(bitmaps.length, 1);
  loader.setCurrent(url);
  assert.deepEqual(events, [`base ${name}`, `sharp ${name}`]);
  assert.deepEqual(store.levels.get(url)!.map(({ width, height }) => [width, height]), [[1024, 512]]);
});

test('a url of a large file is scaled to a base, and its cells are cut from it; the size is the native one', async () => {
  const { loader, clock, world, events, bitmaps, store } = rig({ world: new World({ fileWidth: 4096 }) });
  store.want(cells(1, 4, 2));
  const loaded = loader.load({ id: 5, url: world.fileUrl(image), projection: 'equirectangular' }, 0);
  await clock.settle();
  assert.deepEqual(await loaded, { width: 4096, height: 2048 });
  assert.deepEqual(store.log, ['base 5 2048x1024']);
  assert.deepEqual(bitmaps.map(({ width, closed }) => [width, closed]), [[4096, true], [2048, true]]);
  loader.setCurrent('5');
  await clock.settle();
  assert.deepEqual(events, ['base 5', 'sharp 5']);
  assert.deepEqual(store.log.slice(1), ['tile 1/0/0 1024x1024', 'tile 1/1/0 1024x1024']);
  assert.equal(world.requests.length, 1);
});

test('a manifest of one large file is loaded like its url, also after a lost context', async () => {
  const { loader, clock, world, events, store, bitmaps } = rig({ world: new World({ fileWidth: 4096 }) });
  const file = { key: 'whole', width: 4096, height: 2048, levels: [{ url: world.fileUrl(image), width: 4096, height: 2048 }] };
  for (const descriptor of [{ source: file }, { id: 'whole', url: world.fileUrl(image) }]) {
    const loaded = loader.load(descriptor, 0);
    await clock.settle();
    assert.deepEqual(await loaded, { width: 4096, height: 2048 });
    loader.setCurrent('whole');
    store.loseContext();
    store.restoreContext();
    await clock.settle();
    assert.deepEqual(store.log, ['base whole 2048x1024', 'base whole 2048x1024']);
    assert.deepEqual(events.slice(0, 2), ['base whole', 'sharp whole']);
    assert.deepEqual(store.levels.get('whole')!.map(({ width, tileWidth }) => [width, tileWidth]), [[2048, undefined], [4096, 1024]]);
    assert.ok(bitmaps.every(({ closed }) => closed));
    assert.equal(world.requests.length, 1);
    loader.setCurrent(null);
    store.bases.clear();
    store.log.length = events.length = 0;
  }
  assert.deepEqual(file.levels[0]!.width, 4096);
});

test('of files of growing size the first becomes the base, also where it is too large, and the last the tiles', async () => {
  const world = new World({ fileWidth: 5376 });
  const [small, full] = [world.fileUrl(image), world.fileUrl(other)];
  world.behave('file', { when: ({ url }) => url === small, answer: () => ({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: Buffer.from(tiny.data, 'base64') }) });
  const { loader, clock, store, bitmaps, events } = rig({ world });
  const portrait = { key: 'p', width: 5376, height: 7168, levels: [{ url: small, width: 2048, height: 2731 }, { url: full, width: 5376, height: 7168 }] };
  store.want(cells(1, 6, 2));
  const loaded = loader.load({ source: portrait }, 0);
  await clock.settle();
  assert.deepEqual(await loaded, { width: 5376, height: 7168 });
  assert.deepEqual(store.log, ['base p 1536x2048']);
  loader.setCurrent('p');
  await clock.run(300);
  assert.deepEqual(store.levels.get('p')!.map(({ width, height, cols, rows }) => [width, height, cols, rows]), [[1536, 2048, undefined, undefined], [5376, 7168, 6, 8]]);
  assert.deepEqual(world.requests.map(({ url }) => url), [small, full]);
  assert.deepEqual(events, ['base p', 'sharp p']);
  assert.ok(bitmaps.every(({ closed }) => closed));
});

test('a preview is left out where nobody says what the picture is', async () => {
  const { loader, clock, world, events } = rig();
  void loader.load({ id: 'x', url: world.fileUrl(image), previewUrl: source.poster! }, 0);
  await clock.run(400);
  assert.deepEqual(world.requests.map(({ url }) => url), [world.fileUrl(image)]);
  assert.deepEqual(events, ['base x']);
});

test('the public image host gets three requests at a time, however one gets there', async () => {
  const world = new World({ images: 'https://cdn.mapilio.com' });
  world.behave('file', { delay: 500 });
  const { loader, clock, page } = rig({ world, transformRequest: (url) => url.replace('https://proxy.example', 'https://cdn.mapilio.com') });
  for (const point of [image, other, third]) void loader.load({ id: point.id, url: world.fileUrl(point).replace('https://cdn.mapilio.com', 'https://proxy.example') }, 2);
  await clock.run(100);
  const { limit, bucket } = page.limiters.get('https://cdn.mapilio.com')!;
  assert.equal(limit, 3);
  assert.ok(bucket);
  assert.deepEqual([...page.limiters.keys()], ['https://cdn.mapilio.com']);
});

test('the preview of a url is asked for first and shown as the placeholder', async () => {
  const { loader, clock, world, events } = rig();
  world.behave('file', { delay: 300 });
  void loader.load({ id: 'x', url: world.fileUrl(image), previewUrl: source.poster!, projection: 'equirectangular' }, 0);
  await clock.run(400);
  assert.deepEqual(world.requests.map(({ url }) => url), [source.poster, world.fileUrl(image)]);
  assert.deepEqual(events, ['preview x', 'base x']);
});

test('a preview that fails or comes too late is left out', async () => {
  for (const behaviour of [{ fail: 500 }, { delay: 1000 }]) {
    const { loader, clock, world, events, errors, bitmaps } = rig();
    world.behave('crop', behaviour);
    void loader.load({ id: 'x', url: world.fileUrl(image), previewUrl: source.poster!, projection: 'equirectangular' }, 0);
    await clock.run(2000);
    assert.deepEqual(events, ['base x']);
    assert.deepEqual(errors, []);
    assert.ok(bitmaps.every(({ closed }) => closed));
  }
});

test('large files are decoded one at a time', async () => {
  const { loader, clock, world, window, another } = rig();
  let running = 0;
  let most = 0;
  const { createImageBitmap } = window;
  window.createImageBitmap = (async (picture: Blob, options: ImageBitmapOptions) => {
    most = Math.max(most, ++running);
    await new Promise((resolve) => window.setTimeout(() => resolve(null), 100));
    running--;
    return createImageBitmap(picture, options);
  }) as typeof createImageBitmap;
  world.behave('crop', { fail: 500 });
  const loads = [loader.load(describe(), 0), another().loader.load(describe(other), 0)];
  await clock.run(2000);
  assert.deepEqual(await Promise.all(loads.map(settled)), ['done', 'done']);
  assert.equal(most, 1);
});

test('a large file is not decoded for an image that was left while it waited', async () => {
  const { loader, clock, world, window, store } = rig();
  let decoded = 0;
  const { createImageBitmap } = window;
  window.createImageBitmap = (async (picture: Blob, options: ImageBitmapOptions) => {
    decoded++;
    await new Promise((resolve) => window.setTimeout(() => resolve(null), 500));
    return createImageBitmap(picture, options);
  }) as typeof createImageBitmap;
  world.behave('crop', { fail: 500 });
  const loads = [];
  for (const point of [image, other, third]) {
    loads.push(loader.load(describe(point), 0));
    await clock.run(50);
  }
  await clock.run(3000);
  assert.deepEqual(await Promise.all(loads.map(settled)), ['superseded', 'superseded', 'done']);
  assert.equal(decoded, 2);
  assert.deepEqual(store.log, [`base ${sourceOf(third).key} 2048x1024`]);
});

test('bad descriptors are refused by the promise and by nothing else', async () => {
  const { loader, world, errors, clock } = rig();
  for (const bad of [{}, { source: { ...source, levels: [] } }, { source: { ...source, levels: [null] } }, { source: { ...source, levels: 'abc' } }, { source: { ...source, levels: undefined } }, { url: 'ftp://a.example/1.jpg' }, { url: 'file:///1.jpg' }, { url: 'javascript:1' }]) {
    const loaded = loader.load(bad as ImageDescriptor, 0);
    await clock.settle();
    assert.equal(await settled(loaded), 'invalid_options');
  }
  assert.equal(world.requests.length, 0);
  assert.deepEqual(errors, []);
});

test('after a lost context the base comes back from the cache', async () => {
  const { loader, clock, store, world, events } = rig();
  await Promise.all([loader.load(describe(), 0), clock.settle()]);
  loader.setCurrent(source.key);
  store.loseContext();
  store.restoreContext();
  await clock.settle();
  assert.equal(store.bases.size, 1);
  assert.equal(world.requests.length, 1);
  assert.deepEqual(events, [`base ${name}`, `sharp ${name}`, `base ${name}`]);
});

test('destroy ends everything but the requests a spared host is at work on', async () => {
  const { loader, clock, store, world, events, page, bitmaps, listeners } = rig();
  assert.equal(listeners.size, 1);
  world.behave('crop', { delay: 300 });
  const loaded = loader.load(describe(), 0);
  const waiting = [other, third].map((point) => loader.load(describe(point), 2));
  await clock.run(100);
  loader.destroy();
  loader.destroy();
  assert.deepEqual(await Promise.all([loaded, ...waiting].map(settled)), ['destroyed', 'destroyed', 'destroyed']);
  assert.equal(await settled(loader.load(describe(), 0)), 'destroyed');
  assert.equal(store.listeners, 0);
  assert.equal(page.requests.size, 2);
  assert.equal(page.limiters.get(IMAGES)!.waiting.length, 0);
  await clock.run(1000);
  assert.deepEqual([page.limiters.get(IMAGES)!.slots.size, page.requests.size, page.blobs.entries.size], [0, 0, 2]);
  await clock.runUntilIdle();
  assert.equal(page.blobs.entries.size, 0);
  assert.equal(world.requests.length, 2);
  assert.ok(bitmaps.every(({ closed }) => closed));
  assert.deepEqual([events.length, store.log.length, listeners.size], [0, 0, 0]);
  store.retain = () => assert.fail();
  loader.cancel(source.key);
  assert.equal(clock.pending.timeouts, 0);
});

test('nothing is told to the store about an image that was left while its base was reported', async () => {
  for (const [leave, expected] of [['destroy', 0], ['leave', 0], ['stay', 1], ['arrive', 1]] as const) {
    const { loader, clock, store } = rig();
    let calls = 0;
    store.configureTiles = () => void calls++;
    if (leave !== 'arrive') loader.setCurrent(source.key);
    loader.onStage((_key, stage) => {
      if (stage !== 'base') return;
      if (leave === 'destroy') loader.destroy();
      if (leave === 'leave') loader.setCurrent(null);
      if (leave === 'arrive') loader.setCurrent(source.key);
    });
    void loader.load(describe(), 0);
    await clock.settle();
    assert.deepEqual([leave, store.log.length, calls], [leave, 1, expected]);
  }
});

test('a file larger than the cache is loaded once for an image that stays', async () => {
  const { loader, clock, store, world, page, fetch } = rig({ deviceClass: 'low', world: new World({ fileWidth: 4096 }) });
  const padding = new Uint8Array(25e6);
  fetch.wrap = (_url, response) =>
    new Response(response.body!.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ flush: (controller) => controller.enqueue(padding) })), { headers: response.headers });
  void loader.load({ id: 'big', url: world.fileUrl(image), projection: 'equirectangular' }, 0);
  await clock.run(100);
  loader.setCurrent('big');
  for (let i = 0; i < 4; i++) {
    store.want(cells(1, 4, 2, i), 'big');
    await clock.run(500);
  }
  assert.equal(store.tiles.get('big')!.size, 5);
  assert.equal(world.requests.length, 1);
  assert.ok(page.blobs.bytes > 25e6);
});

test('the store of the tests keeps the contract', () => {
  const store = new FakeStore();
  assert.equal(store.hasBase('a'), false);
  assert.deepEqual(store.wanted('a').tiles, []);
});
