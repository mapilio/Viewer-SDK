import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ImageLoader } from '../../../../src/core/internal.ts';
import { cells, rig, sourceOf, town } from './harness.ts';
import type { FakeStore, Rig, RigOptions } from './harness.ts';

const source = sourceOf(town('main-east'));
const next = sourceOf(town('main-east', 11));
const isTile = (url: string): boolean => !url.endsWith('/0/0/1024');

interface Open extends Rig {
  changes: boolean[];
  tiles(): number;
  pace: { rate: number };
}

function setUp(options: RigOptions = {}): Open {
  const all = rig({ navigator: { onLine: true, connection: {} }, ...options });
  const { window } = all.clock;
  const pace = { rate: 1000 };
  all.fetch.wrap = (_url, response, signal) => {
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
        controller.enqueue(new Uint8Array(await response.arrayBuffer()));
        for (let i = 1; i <= 10; i++) {
          window.setTimeout(() => {
            if (signal.aborted) return;
            controller.enqueue(new Uint8Array(6000));
            if (i === 10) controller.close();
          }, (i * 6000) / pace.rate);
        }
      },
    });
    return new Response(body, { headers: response.headers });
  };
  const changes: boolean[] = [];
  all.loader.onHd(() => changes.push(all.loader.hd));
  return { ...all, changes, pace, tiles: () => all.sent('crop').filter(({ request }) => isTile(request.url)).length };
}

async function show({ clock }: Rig, loader: ImageLoader, store: FakeStore, image = source, count = 6): Promise<void> {
  store.want(cells(2, 8, count));
  void loader.load({ source: image }, 0);
  while (!store.hasBase(image.key)) await clock.run(20);
  loader.setCurrent(image.key);
}

const last = ({ events }: { events: string[] }): string => events[events.length - 1]!.split(' ').slice(0, -1).join(' ');

test("with 'low' no tile is asked for, and the choice counts at once, in both directions", async () => {
  const all = setUp();
  const { loader, store, clock, tiles, changes, check } = all;
  loader.setQuality('low');
  await show(all, loader, store);
  await clock.run(5000);
  assert.deepEqual([tiles(), last(all), store.shown], [0, 'sharp limited', false]);
  loader.setQuality('auto');
  await clock.run(1000);
  assert.deepEqual([tiles(), last(all), store.shown], [6, 'sharp', true]);
  loader.setQuality('low');
  await clock.run(1000);
  assert.equal(store.shown, false);
  loader.setQuality('high');
  await clock.run(1000);
  assert.deepEqual([tiles(), store.tiles.get(source.key)!.size], [6, 6]);
  assert.deepEqual(changes, [false, true, false, true]);
  check();
});

test('a photo that was sharp says so again when it has more to give than is shown, or no longer has', async () => {
  const all = setUp({ navigator: { onLine: true, connection: { saveData: true } } });
  const { loader, store, clock, events } = all;
  await show(all, loader, store, source, 0);
  await clock.run(1000);
  assert.equal(last(all), 'sharp');
  store.want(cells(2, 8, 6), source.key);
  await clock.run(1000);
  assert.equal(last(all), 'sharp limited');
  loader.setQuality('high');
  await clock.run(1000);
  assert.equal(last(all), 'sharp');
  loader.setQuality('low');
  await clock.run(1000);
  assert.equal(last(all), 'sharp limited');
  assert.equal(events.filter((event) => event.startsWith('sharp')).length, 4);
});

for (const connection of [{ saveData: true }, { effectiveType: 'slow-2g' }, { effectiveType: '2g' }]) {
  test(`with ${JSON.stringify(connection)} 'auto' keeps to the base, and 'high' does not`, async () => {
    const all = setUp({ navigator: { onLine: true, connection } });
    const { loader, store, clock, tiles, changes, check } = all;
    await show(all, loader, store);
    await clock.run(5000);
    assert.deepEqual([tiles(), last(all), loader.hd], [0, 'sharp limited', false]);
    loader.setQuality('high');
    await clock.run(1000);
    assert.deepEqual([tiles(), last(all), loader.hd], [6, 'sharp', true]);
    assert.deepEqual(changes, [false, true]);
    check();
  });
}

for (const [rate, isGood] of [[1000, true], [40, false]] as const) {
  test(`a connection that is called 3g is judged by its first files, here ${rate} bytes per ms`, async () => {
    const all = setUp({ navigator: { onLine: true, connection: { effectiveType: '3g' } } });
    const { loader, store, clock, tiles, pace } = all;
    pace.rate = rate;
    loader.setQuality('auto');
    assert.equal(loader.hd, false);
    await show(all, loader, store);
    await show(all, loader, store, next);
    await clock.run(5000);
    assert.deepEqual([loader.hd, tiles()], [isGood, isGood ? 6 : 0]);
  });
}

test('a change that the browser tells of counts at once, also while nothing moves', async () => {
  const connection = Object.assign(new EventTarget(), { saveData: true });
  const all = setUp({ navigator: { onLine: true, connection } });
  const { loader, store, clock, tiles, changes } = all;
  await show(all, loader, store);
  await clock.run(5000);
  assert.deepEqual([tiles(), loader.hd], [0, false]);
  const save = (is: boolean): void => {
    connection.saveData = is;
    connection.dispatchEvent(new Event('change'));
  };
  save(false);
  await clock.run(1000);
  assert.deepEqual([tiles(), loader.hd], [6, true]);
  loader.destroy();
  save(true);
  assert.deepEqual(changes, [false, true]);
});

test('files from the cache of the browser do not make a slow line good', async () => {
  const all = setUp();
  const { loader, store, changes, pace } = all;
  for (let i = 0; i < 40; i++) {
    pace.rate = i < 5 || i % 5 > 2 ? 60 : Infinity;
    await show(all, loader, store, sourceOf(town('main-east', i)), 0);
  }
  assert.deepEqual(changes, [false]);
});

test('files that come at once count neither with their bytes nor with their time', async () => {
  const all = setUp();
  const { loader, store, pace, page } = all;
  await show(all, loader, store, source, 0);
  const { bytes, ms, sum } = page.line;
  assert.ok(sum > 60_000);
  pace.rate = 10_000;
  for (let i = 11; i < 16; i++) await show(all, loader, store, sourceOf(town('main-east', i)), 0);
  assert.deepEqual([page.line.bytes, page.line.ms, page.line.sum], [bytes, ms, sum]);
});

test('who turns HD off gives up the tiles under way, a connection that gets worse does not', async () => {
  for (const isChoice of [true, false]) {
    const connection = Object.assign(new EventTarget(), { saveData: false });
    const all = setUp({ navigator: { onLine: true, connection } });
    const { loader, store, clock, tiles, pace, page } = all;
    await show(all, loader, store, sourceOf(town('main-east'), { throttled: false }));
    pace.rate = 20;
    while (!tiles()) await clock.run(20);
    await clock.run(400);
    if (isChoice) loader.setQuality('low');
    else {
      connection.saveData = true;
      connection.dispatchEvent(new Event('change'));
    }
    const asked = tiles();
    await clock.run(100);
    assert.equal(page.line.bodies, isChoice ? 0 : asked);
    await clock.run(10_000);
    assert.deepEqual([tiles(), store.tiles.get(source.key)!.size], [asked, isChoice ? 0 : asked]);
  }
});

test('a line that gets slow keeps what there is, and is tried again by the bases', async () => {
  const all = setUp();
  const { loader, store, clock, tiles, changes, pace, check } = all;
  await show(all, loader, store);
  pace.rate = 25;
  while (!changes.length) await clock.run(20);
  const asked = tiles();
  assert.ok(asked < 6, `${asked} tiles`);
  await clock.run(10_000);
  assert.equal(tiles(), asked);
  assert.equal(store.tiles.get(source.key)!.size, asked);
  assert.deepEqual([last(all), store.shown, loader.hd], ['sharp limited', true, false]);
  pace.rate = 1000;
  for (let i = 12; i < 40 && !loader.hd; i++) await show(all, loader, store, sourceOf(town('main-east', i)));
  assert.deepEqual(changes, [false, true]);
  await clock.run(2000);
  assert.equal(last(all), 'sharp');
  check();
});

test('a slow line is known before the first tile is due', async () => {
  const all = setUp();
  const { loader, store, clock, tiles, pace } = all;
  pace.rate = 40;
  await show(all, loader, store);
  await show(all, loader, store, next);
  await clock.run(5000);
  assert.deepEqual([tiles(), loader.hd], [0, false]);
});

test('viewers of a page share what is known of the line, not the choice', async () => {
  const all = setUp();
  const { loader, store, clock, tiles, changes, pace, another, page } = all;
  const second = another();
  const third = another();
  second.loader.setQuality('high');
  third.loader.setQuality('low');
  assert.deepEqual([loader.hd, second.loader.hd, third.loader.hd], [true, true, false]);
  pace.rate = 40;
  await show(all, loader, store);
  await show(all, loader, store, next);
  await clock.run(100);
  assert.deepEqual([loader.hd, second.loader.hd, third.loader.hd], [false, true, false]);
  assert.deepEqual(changes, [false]);
  const before = tiles();
  await show(all, second.loader, second.store, next);
  await clock.run(10_000);
  assert.equal(tiles() - before, 6);
  for (const { loader } of [all, second, third]) loader.destroy();
  assert.equal(page.line.listeners.size, 0);
});
