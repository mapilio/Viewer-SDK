import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TileRef } from '../../../../src/core/internal.ts';
import type { ImageSource } from '../../../../src/types/index.ts';
import { World } from '../../../fixtures/world.ts';
import { IMAGES, cells, dripping, rig, sourceOf, squaresOf, town } from './harness.ts';
import type { Rig, RigOptions } from './harness.ts';

const first = squaresOf(town('main-east'));
const next = squaresOf(town('main-east', 11));
const later = squaresOf(town('main-east', 12));
const middle: TileRef[] = [
  { level: 2, col: 3, row: 1 },
  { level: 2, col: 3, row: 2 },
  { level: 2, col: 4, row: 1 },
  { level: 2, col: 2, row: 1 },
];
const SQUARES = ['3840/2880/1920/960/1920', '5760/2880/3840/960/1920'];

interface Open extends Rig {
  boxes(key?: string): string[];
}

async function open(options: RigOptions = {}, source: ImageSource = first): Promise<Open> {
  const all = rig({ navigator: { onLine: true, connection: {} }, ...options });
  void all.loader.load({ source }, 0);
  await all.clock.settle();
  all.page.limiters.get(IMAGES)!.concurrency = 3;
  all.loader.setCurrent(source.key, true);
  const boxes = (key?: string): string[] =>
    all
      .sent('crop')
      .map(({ request }) => decodeURIComponent(request.url))
      .filter((url) => !url.endsWith('/0/0/1024') && (!key || url.includes(`/${key}/`)))
      .map((url) => url.split('/').slice(8).join('/'));
  return { ...all, boxes };
}

test('tiles side by side come in one request, and each is cut from its own place', async () => {
  const { store, clock, boxes, bitmaps, check } = await open();
  store.want(middle, first.key);
  await clock.run(500);
  assert.deepEqual(boxes(), SQUARES);
  assert.deepEqual(store.log.slice(1), ['tile 2/3/1 960x960', 'tile 2/3/2 960x960', 'tile 2/2/1 960x960', 'tile 2/4/1 960x960']);
  assert.deepEqual(bitmaps.filter(({ box }) => box).map(({ box }) => box), [[960, 0, 960, 960], [960, 960, 960, 960], [0, 0, 960, 960], [0, 0, 960, 960]]);
  assert.ok(bitmaps.filter(({ box }) => box).every(({ options }) => options.resizeWidth === 960 && options.resizeHeight === 960));
  assert.ok(bitmaps.every(({ closed }) => closed));
  check();
});

test('a turn of the view joins the square that is on its way, and cuts the one in the cache', async () => {
  const { store, clock, boxes, world, events } = await open();
  world.behave('crop', { delay: 400 });
  store.want(middle.slice(0, 1), first.key);
  await clock.run(200);
  store.want(middle.slice(0, 2), first.key);
  await clock.run(400);
  assert.deepEqual([boxes(), store.log.length], [SQUARES.slice(0, 1), 3]);
  store.want([middle[1]!, middle[3]!], first.key);
  await clock.run(1);
  assert.deepEqual([boxes(), store.log.length], [SQUARES.slice(0, 1), 4]);
  assert.match(events[events.length - 1]!, /^sharp/);
});

test('a square that is refused is tried no more for any of its tiles', async () => {
  const { store, clock, boxes, world, events } = await open();
  world.behave('crop', { fail: 404 });
  store.want(middle, first.key);
  await clock.run(60_000);
  assert.deepEqual(boxes(), SQUARES);
  assert.match(events[events.length - 1]!, /^sharp incomplete/);
});

test('a route that is out of order is found out by the few files of a view as well', async () => {
  const { store, clock, boxes, world, events, sent } = await open({ world: new World({ fileWidth: 3840 }) });
  world.behave('crop', { fail: 500 });
  store.want(middle, first.key);
  await clock.run(1900);
  assert.deepEqual([boxes(), sent('file').length], [SQUARES, 0]);
  await clock.run(1000);
  assert.deepEqual([boxes(), sent('file').length], [[...SQUARES, ...SQUARES], 1]);
  assert.deepEqual(events.slice(2), ['error image_route_degraded', `sharp ${first.key.split('/').pop()}`]);
});

test('the files of the tiles come while the image is on its way in', async () => {
  const { loader, store, clock, boxes, events, check } = await open();
  await clock.run(1000);
  void loader.load({ source: next }, 0);
  await clock.settle();
  assert.ok(store.levels.has(next.key));
  store.want(middle, next.key);
  await clock.settle();
  assert.deepEqual(boxes(next.key), SQUARES);
  assert.deepEqual(store.log.filter((line) => line.startsWith('tile')), []);
  await clock.run(400);
  loader.setCurrent(next.key);
  await clock.settle();
  assert.equal(store.log.filter((line) => line.startsWith('tile')).length, 4);
  assert.match(events[events.length - 1]!, /^sharp/);
  await clock.run(3000);
  assert.deepEqual(boxes(next.key), SQUARES);
  check();
});

test('a base that is there already makes no difference', async () => {
  const { loader, store, clock, boxes } = await open();
  void loader.load({ source: next }, 2);
  await clock.run(1000);
  void loader.load({ source: next }, 0);
  store.want(middle, next.key);
  await clock.settle();
  assert.deepEqual(boxes(next.key), SQUARES);
});

test('what is still on its way when the image has come is joined', async () => {
  const { loader, store, clock, boxes, world } = await open();
  await clock.run(1000);
  void loader.load({ source: next }, 0);
  await clock.settle();
  world.behave('crop', { delay: 700 });
  store.want(middle, next.key);
  await clock.run(400);
  loader.setCurrent(next.key);
  await clock.run(301);
  assert.equal(store.log.filter((line) => line.startsWith('tile')).length, 4);
  assert.deepEqual(boxes(next.key), SQUARES);
});

test('who runs through the images gets the tiles where they stay', async () => {
  const { loader, store, clock, boxes } = await open();
  await clock.run(1000);
  for (const source of [next, later]) {
    void loader.load({ source }, 0);
    await clock.settle();
    store.want(middle, source.key);
    await clock.run(400);
    loader.setCurrent(source.key);
    store.want(middle, source.key);
    await clock.run(source === next ? 300 : 499);
  }
  assert.deepEqual(boxes(later.key), []);
  await clock.run(1);
  assert.deepEqual(boxes(later.key), SQUARES);
});

test('steps in a row are not calm because the host takes long', async () => {
  const { loader, store, clock, boxes, world } = await open();
  await clock.run(1000);
  world.behave('crop', { delay: 900 });
  for (const source of [next, later, next]) {
    void loader.load({ source }, 0);
    await clock.run(300);
  }
  await clock.run(700);
  store.want(middle, next.key);
  await clock.run(100);
  assert.deepEqual(boxes(next.key), []);
  loader.setCurrent(next.key);
  await clock.run(499);
  assert.deepEqual(boxes(next.key), []);
  await clock.run(1);
  assert.deepEqual(boxes(next.key), SQUARES);
});

test('nothing is asked for ahead of an image that playback only passes, without HD, or without a connection', async () => {
  for (const reason of ['passing', 'hd', 'offline']) {
    const navigator = { onLine: true, connection: { saveData: false } };
    const { loader, store, clock, boxes } = await open({ navigator });
    await clock.run(1000);
    navigator.connection.saveData = reason === 'hd';
    void loader.load({ source: next }, 0, reason === 'passing');
    await clock.settle();
    if (reason === 'offline') navigator.onLine = false;
    store.want(middle, next.key);
    await clock.run(400);
    assert.deepEqual(boxes(next.key), [], reason);
  }
});

test('nothing is asked for ahead of a host that answers slowly', async () => {
  for (const [times, files] of [[[400, 400, 400], SQUARES], [[1900, 1900, 1900], []]] as const) {
    const { loader, store, clock, boxes, page } = await open();
    await clock.run(1000);
    void loader.load({ source: next }, 0);
    await clock.settle();
    page.limiters.get(IMAGES)!.times.set('crop', [...times]);
    store.want(middle, next.key);
    await clock.run(400);
    assert.deepEqual(boxes(next.key), files);
  }
});

test('the first two files ahead do not wait for an image that nobody goes to yet', async () => {
  const { loader, store, clock, world, page, sent } = await open();
  await clock.run(1000);
  void loader.load({ source: next }, 0);
  await clock.settle();
  world.behave('crop', { delay: 100 });
  page.limiters.get(IMAGES)!.concurrency = 2;
  const seen = sent('crop').length;
  for (const beside of [12, 13, 14, 15]) void loader.load({ source: squaresOf(town('main-east', beside)) }, 2);
  store.want(middle, next.key);
  await clock.run(1000);
  const order = sent('crop').slice(seen).map(({ request }) => decodeURIComponent(request.url).includes(`/${next.key}/`));
  assert.deepEqual(order, [false, false, true, false, true, false]);
});

test('a host that gets one request at a time is asked for nothing ahead, and for the tiles only of an image where somebody stays', async () => {
  const { loader, store, clock, boxes, page } = await open();
  await clock.run(1000);
  page.limiters.get(IMAGES)!.concurrency = 1;
  void loader.load({ source: next }, 0);
  await clock.settle();
  store.want(middle.slice(0, 1), next.key);
  await clock.run(600);
  loader.setCurrent(next.key);
  await clock.run(499);
  assert.deepEqual(boxes(next.key), []);
  await clock.run(1);
  assert.deepEqual(boxes(next.key), SQUARES.slice(0, 1));
  page.limiters.get(IMAGES)!.concurrency = 1;
  void loader.load({ source: later }, 0);
  await clock.run(1);
  loader.setCurrent(later.key, true);
  await clock.run(1);
  assert.deepEqual(boxes(later.key), SQUARES.slice(0, 1));
});

test('a move that ends otherwise takes back what still waits', async () => {
  for (const end of ['cancel', 'another', 'destroy']) {
    const { loader, store, clock, boxes, world, page } = await open({}, sourceOf(town('main-east')));
    await clock.run(1000);
    void loader.load({ source: next }, 0);
    await clock.settle();
    world.behave('crop', { delay: 600 });
    store.want(cells(2, 8, 8, 8), next.key);
    await clock.run(100);
    const waiting = (): number => [...page.limiters.values()].reduce((sum, { waiting: { length } }) => sum + length, 0);
    assert.deepEqual([boxes(next.key).length, waiting()], [2, 2]);
    if (end === 'cancel') loader.cancel(next.key);
    else if (end === 'destroy') loader.destroy();
    else void loader.load({ source: later }, 0);
    assert.equal(waiting(), 0, end);
    await clock.run(3000);
    assert.equal(boxes(next.key).length, 2);
  }
});

test('a hook that ends the viewer or moves on while the files are asked for ahead is followed by no request', async () => {
  for (const act of [({ loader }: Rig) => loader.destroy(), ({ loader }: Rig) => loader.cancel(next.key), ({ loader }: Rig) => void loader.load({ source: later }, 0)]) {
    for (const call of [1, 2, 3, 4]) {
      let calls = -Infinity;
      const all: Open = await open({
        transformRequest(url) {
          if (++calls === call) act(all);
          return url;
        },
      });
      const { loader, store, clock, boxes, page, world } = all;
      await clock.run(1000);
      const move = loader.load({ source: next }, 0);
      move.catch(() => {});
      await clock.settle();
      world.behave('crop', { delay: 300 });
      calls = 0;
      store.want(middle, next.key);
      await clock.run(100);
      assert.ok(calls >= call);
      assert.ok([...page.requests].every(([key, { callers }]) => !callers || !decodeURIComponent(key).includes(`/${next.key}/`)));
      await clock.run(3000);
      assert.ok(boxes(next.key).length <= call >> 1, `${call}: ${boxes(next.key)}`);
    }
  }
});

for (const [fail, wait] of [[503, 2000], [429, 30_000], [404, Infinity]] as const) {
  test(`files that fail with ${fail} ahead are asked for again no sooner than those of the image on screen`, async () => {
    const { loader, store, clock, boxes, world, events, errors } = await open();
    await clock.run(1000);
    void loader.load({ source: next }, 0);
    await clock.settle();
    world.behave('crop', { fail, first: 2 });
    store.want(middle, next.key);
    await clock.run(400);
    loader.setCurrent(next.key);
    await clock.run(Math.min(wait, 60_000) - 500);
    assert.deepEqual(boxes(next.key), SQUARES);
    await clock.run(1000);
    assert.deepEqual(boxes(next.key), wait === Infinity ? SQUARES : [...SQUARES, ...SQUARES]);
    assert.match(events[events.length - 1]!, wait === Infinity ? /^sharp incomplete/ : /^sharp (?!incomplete)/);
    assert.deepEqual(errors, []);
  });
}

test('a move that begins anew knows nothing of files that failed', async () => {
  const { loader, store, clock, boxes, world } = await open();
  await clock.run(1000);
  world.behave('crop', { fail: 404, first: 2, when: ({ url }) => !url.endsWith('/0/0/1024') });
  for (let i = 0; i < 2; i++) {
    const move = loader.load({ source: next }, 0);
    await clock.settle();
    store.want(middle, next.key);
    await clock.run(600);
    if (!i) loader.cancel(next.key);
    await move.catch(() => {});
  }
  loader.setCurrent(next.key);
  await clock.settle();
  assert.deepEqual(boxes(next.key), [...SQUARES, ...SQUARES]);
  assert.equal(store.tiles.get(next.key)!.size, 4);
});

test('tiles that are still on the GPU are not asked for ahead', async () => {
  const { loader, store, clock, boxes } = await open();
  await clock.run(1000);
  void loader.load({ source: next }, 0);
  await clock.settle();
  for (const { level, col, row } of [middle[0]!, middle[1]!, middle[3]!]) store.tiles.get(next.key)!.add(`${level}/${col}/${row}`);
  store.want(middle, next.key);
  await clock.settle();
  assert.deepEqual(boxes(next.key), SQUARES.slice(1));
});

test('a large file is not asked for ahead', async () => {
  const world = new World({ fileWidth: 7680 });
  const { loader, store, clock, sent } = await open({ world });
  await clock.run(1000);
  const point = town('main-east', 11);
  void loader.load({ source: { ...next, throttled: false, levels: [next.levels[0]!, { width: 7680, height: 3840, url: world.fileUrl(point) }] } }, 0);
  await clock.settle();
  store.want(cells(1, 8, 2), next.key);
  await clock.run(400);
  assert.equal(sent('file').length, 0);
  loader.setCurrent(next.key);
  await clock.run(400);
  assert.equal(sent('file').length, 1);
  assert.equal(store.tiles.get(next.key)!.size, 2);
});

test('where each tile is a file, those asked for ahead count for the cap', async () => {
  const single = sourceOf(town('main-east', 11));
  const { loader, store, clock, boxes, check } = await open({}, sourceOf(town('main-east')));
  await clock.run(1000);
  void loader.load({ source: single }, 0);
  await clock.settle();
  store.want(cells(2, 8, 12), single.key);
  await clock.run(1500);
  assert.equal(boxes(single.key).length, 6);
  loader.setCurrent(single.key);
  await clock.run(1999);
  assert.equal(boxes(single.key).length, 6);
  await clock.run(5000);
  assert.equal(boxes(single.key).length, 12);
  check();
});

test('files that hold several tiles count as well, also those that a turn on the way has left behind', async () => {
  const { loader, store, clock, boxes, page, check } = await open();
  await clock.run(1000);
  void loader.load({ source: next }, 0);
  await clock.settle();
  page.limiters.get(IMAGES)!.bucket!.tokens = 8;
  const columns = [0, 2, 4, 6];
  for (const row of [0, 1, 3]) {
    store.want(columns.map((col) => ({ level: 2, col, row })), next.key);
    await clock.run(row === 3 ? 1500 : 700);
  }
  assert.equal(boxes(next.key).length, 8);
  loader.setCurrent(next.key);
  await clock.run(1999);
  assert.equal(boxes(next.key).length, 8);
  await clock.run(2000);
  assert.equal(boxes(next.key).length, 12);
  check();
});

test('a file that did not come is left alone when the view comes back to it on the way', async () => {
  for (const [fail, at] of [[404, []], [429, [30_000]], [503, [2000]]] as const) {
    const { loader, store, clock, boxes, world, sent } = await open();
    await clock.run(1000);
    void loader.load({ source: next }, 0);
    await clock.settle();
    world.behave('crop', { fail });
    const begun = clock.now;
    const start = sent('crop').length;
    for (let i = 0; i < 6; i++) {
      store.want(i % 2 ? [] : middle.slice(0, 1), next.key);
      await clock.run(50);
    }
    assert.deepEqual(boxes(next.key), SQUARES.slice(0, 1));
    world.behave('crop', {});
    loader.setCurrent(next.key);
    store.want(middle.slice(0, 1), next.key);
    await clock.run(40_000);
    assert.deepEqual(sent('crop').slice(start).map((one) => Math.round((one.at + 1000 - begun) / 100) * 100), [0, ...at]);
  }
});

test('a file whose body is broken off because the view turned away is no failure, and one that still comes in is joined', async () => {
  for (const [away, files, sharp] of [[300, 1, 800], [900, 2, 1700]] as const) {
    const all = await open();
    const { loader, store, clock, boxes, events } = all;
    await clock.run(1000);
    void loader.load({ source: next }, 0);
    await clock.settle();
    dripping(all, 8, 100);
    const begun = clock.now;
    store.want(middle.slice(0, 1), next.key);
    await clock.run(100);
    store.want([], next.key);
    await clock.run(away - 100);
    store.want(middle.slice(0, 1), next.key);
    loader.setCurrent(next.key);
    const seen = events.length;
    while (events.length === seen && clock.now < begun + 9000) await clock.run(10);
    assert.deepEqual([boxes(next.key).length, clock.now - begun], [files, sharp]);
    assert.ok(events[seen]!.startsWith('sharp '));
  }
});

test('the third file of a view still comes after the images beside it when the image has come', async () => {
  const { loader, store, clock, boxes, world, page, sent } = await open();
  await clock.run(1000);
  void loader.load({ source: next }, 0);
  await clock.settle();
  world.behave('crop', { delay: 100 });
  page.limiters.get(IMAGES)!.concurrency = 2;
  store.want([...middle, { level: 2, col: 6, row: 1 }], next.key);
  await clock.run(50);
  loader.setCurrent(next.key);
  const seen = sent('crop').length;
  for (const beside of [12, 13, 14]) void loader.load({ source: squaresOf(town('main-east', beside)) }, 2);
  await clock.run(3000);
  assert.deepEqual(boxes(next.key), [...SQUARES, '7680/2880/5760/960/1920']);
  const order = sent('crop').slice(seen).map(({ request }) => decodeURIComponent(request.url).includes(`/${next.key}/`));
  assert.deepEqual(order, [false, true, false, false, true]);
});

test('a view that turns on the way asks only for what is new', async () => {
  const { loader, store, clock, boxes } = await open();
  await clock.run(1000);
  void loader.load({ source: next }, 0);
  await clock.settle();
  store.want(middle, next.key);
  await clock.settle();
  store.want([...middle, { level: 2, col: 6, row: 1 }], next.key);
  await clock.settle();
  assert.deepEqual(boxes(next.key), [...SQUARES, '7680/2880/5760/960/1920']);
});
