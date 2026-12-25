import type { Page } from '@playwright/test';
import { angleDiff } from '../../src/shared/angles.ts';
import type { StaticItem } from '../../src/types/index.ts';
import { expect, test } from '../fixtures/network.ts';
import type { TestNetwork } from '../fixtures/network.ts';
import { pictureCode, positionTolerance, readPixel } from '../fixtures/pictures.ts';
import { sequence } from '../fixtures/town.ts';
import type { TownPoint } from '../fixtures/town.ts';
import type { walk as Walk } from './pages/street.ts';

const HOSTS = {
  tileUrl: 'https://geo.example.invalid/map/{x}/{y}/{z}',
  wfsUrl: 'https://geo.example.invalid/mapilio/ows',
  legacyApiUrl: 'https://end.example.invalid',
  imageHost: 'https://cdn.example.invalid',
};

const DRIVE = sequence('main-east').points;
const START = 12;
const id = (i: number): string => String(DRIVE[i]!.id);

test.use({ worldOptions: { fileWidth: 4096 } });

type Options = Parameters<typeof Walk.open>[0];

async function open(page: Page, options: Options = {}): Promise<void> {
  await page.goto('/tests/e2e/pages/street.html');
  await page.waitForFunction(() => 'walk' in window);
  await page.evaluate(([hosts, set]) => window.walk.open({ hosts, throttled: true, deviceClass: 'high', prefetch: false, view: { fov: 90 }, ...set }), [HOSTS, options] as const);
}

async function start(page: Page, options?: Options): Promise<void> {
  await open(page, options);
  await page.evaluate(async (image) => {
    const { walk } = window;
    await walk.moveTo(image);
    await walk.until(`links ${image}`);
    const ahead = walk.state().links!.find(({ kind }) => kind === 'next')!;
    await walk.turn({ bearing: ahead.bearing });
    walk.log.length = walk.moves.length = 0;
  }, id(START));
  await expectPicture(page, DRIVE[START]!);
}

async function expectPicture(page: Page, point: TownPoint): Promise<void> {
  const { shown, image, pixels } = await page.evaluate(async () => ({
    pixels: await window.walk.pixels([[0.5, 0.45], [0.1, 0.4], [0.9, 0.4]]),
    shown: window.walk.state().shown,
    image: window.walk.state().image!.id,
  }));
  expect([shown, image]).toEqual([String(point.id), String(point.id)]);
  for (const pixel of pixels) expect(readPixel(pixel), `pixel ${pixel}`).toMatchObject({ code: pictureCode(point) });
}

async function finish(page: Page, network: TestNetwork): Promise<void> {
  expect(await page.evaluate(() => window.walk.log.filter((line) => line.startsWith('error')))).toEqual([]);
  await network.quiet();
  expect(network.peak(network.world.hosts.images)).toBeLessThanOrEqual(3);
  expect(network.strays).toEqual([]);
}

const bearing = (page: Page): Promise<number> => page.evaluate(() => window.walk.state().view.bearing);
const arrival = (page: Page, i: number): Promise<void> => page.evaluate((image) => window.walk.until(`navigate end ${image}`), id(i));

test('a press on the road walks to the picture that was taken there', async ({ page, network }) => {
  await start(page, { linkMarkers: 'none' });
  const looked = await bearing(page);
  const spot = await page.evaluate((lngLat) => window.walk.spot(lngLat), [...DRIVE[START + 2]!.lngLat] as [number, number]);
  await page.mouse.move(spot!.x + 40, spot!.y);
  await page.mouse.click(spot!.x + 4, spot!.y + 2);
  await arrival(page, START + 2);
  await expectPicture(page, DRIVE[START + 2]!);
  expect(await page.evaluate(() => window.walk.moves.map(({ to, cause }) => [to, cause]))).toEqual([[id(START + 2), 'click']]);
  expect(await page.evaluate(() => window.walk.log.filter((line) => line.startsWith('press')))).toEqual([`press ${id(START + 2)}`]);
  expect(angleDiff(await bearing(page), looked)).toBeLessThan(0.01);

  await page.evaluate((image) => window.walk.until(`links ${image}`), id(START + 2));
  await page.mouse.click(480, 200);
  await arrival(page, START + 3);
  await expectPicture(page, DRIVE[START + 3]!);
  await finish(page, network);
});

for (const linkMarkers of ['pad', 'road'] as const) {
  test(`a press on an arrow walks to its picture, ${linkMarkers}`, async ({ page, network }) => {
    await start(page, { linkMarkers });
    const target = linkMarkers === 'pad' ? START + 1 : START + 2;
    const at = await page.evaluate((image) => window.walk.marker(image), id(target));
    if (linkMarkers === 'pad') expect(at!.y).toBeGreaterThan(400);
    await page.mouse.click(at!.x, at!.y);
    await arrival(page, target);
    await expectPicture(page, DRIVE[target]!);
    expect(await page.evaluate(() => window.walk.moves.map(({ to, cause }) => [to, cause]))).toEqual([[id(target), 'marker']]);
    expect(await page.evaluate(() => window.walk.log.some((line) => line.startsWith('press')))).toBe(false);
    await finish(page, network);
  });
}

test('pressing on the same place again walks on along the road', async ({ page, network }) => {
  await start(page);
  const at = await page.evaluate((image) => window.walk.marker(image), id(START + 2));
  await page.mouse.click(480, at!.y - 15);
  await page.evaluate((image) => window.walk.until(`image ${image}`), id(START + 2));
  await page.mouse.click(480, at!.y - 15);
  await arrival(page, START + 4);
  await page.mouse.click(480, at!.y - 15);
  await arrival(page, START + 6);
  await expectPicture(page, DRIVE[START + 6]!);
  expect(await page.evaluate(() => window.walk.moves.map(({ to, cause }) => [to, cause]))).toEqual([2, 4, 6].map((n) => [id(START + n), 'marker']));
  await finish(page, network);
});

test('a drag turns the view and walks nowhere, a key does', async ({ page, network }) => {
  await start(page);
  const before = await bearing(page);
  await page.mouse.move(480, 300);
  await page.mouse.down();
  await page.mouse.move(380, 300, { steps: 8 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(500);
  const turned = (await bearing(page)) - before;
  expect((turned + 360) % 360).toBeGreaterThan(8);
  expect((turned + 360) % 360).toBeLessThan(16);
  expect(await page.evaluate(() => window.walk.moves)).toEqual([]);
  await expectPicture(page, DRIVE[START]!);

  await page.keyboard.press('PageDown');
  await arrival(page, START + 1);
  expect(await page.evaluate(() => window.walk.moves.map(({ to, cause }) => [to, cause]))).toEqual([[id(START + 1), 'keyboard']]);
  await expectPicture(page, DRIVE[START + 1]!);
  await finish(page, network);
});

test('two quick presses zoom in and walk nowhere', async ({ page, network }) => {
  await start(page, { linkMarkers: 'none' });
  await page.mouse.click(520, 330, { clickCount: 2, delay: 10 });
  await page.waitForTimeout(900);
  const { view, moves, log } = await page.evaluate(() => ({ view: window.walk.state().view, moves: window.walk.moves, log: window.walk.log.filter((line) => line.startsWith('press')) }));
  expect(view.fov).toBeCloseTo(63, 3);
  expect(moves).toEqual([]);
  expect(log).toHaveLength(2);
  await expectPicture(page, DRIVE[START]!);
  await finish(page, network);
});

test('playback goes along the sequence, one picture after the other', async ({ page, network }) => {
  await start(page);
  await page.evaluate(() => window.walk.play(4));
  await page.waitForFunction(() => window.walk.log.filter((line) => line.startsWith('navigate end')).length > 4);
  await page.evaluate(() => window.walk.pause());
  const { moves, log } = await page.evaluate(() => ({ moves: window.walk.moves, log: window.walk.log }));
  expect(moves.every(({ cause }) => cause === 'playback')).toBe(true);
  const places = moves.map(({ to }) => DRIVE.findIndex(({ id }) => String(id) === to));
  expect(places.every((place, i) => place > (places[i - 1] ?? START))).toBe(true);
  const seconds = (moves[moves.length - 1]!.ms - moves[0]!.ms) / 1000;
  expect((moves.length - 1) / seconds).toBeLessThan(4.5);
  const states = log.filter((line) => line.startsWith('playback'));
  expect([states[0], states[states.length - 1]]).toEqual(['playback playing', 'playback paused']);
  await expectPicture(page, DRIVE[places[places.length - 1]!]!);
  await finish(page, network);
});

test('a box stays on its object while the view turns', async ({ page, network }) => {
  await start(page, { linkMarkers: 'none' });
  await page.evaluate((image) => window.walk.until(`load sharp ${image}`), id(START));
  const place = await page.evaluate(() => {
    const { image, view } = window.walk.state();
    const u = (((view.bearing - image!.pose.bearing!) / 360 + 0.5) % 1) + 0.02;
    window.walk.box('sign', [u, 0.42, u + 0.06, 0.52]);
    return { u, bearing: view.bearing };
  });
  const seen = await page.evaluate(
    ([u, to]) => window.walk.follow([u, 0.47], { bearing: to, pitch: 8, fov: 70 }, 2500),
    [place.u, place.bearing + 32] as const,
  );
  for (const { picture, ink, beside, bearing } of seen) {
    const read = readPixel(picture);
    expect(read, `${picture} at ${bearing}`).toMatchObject({ code: pictureCode(DRIVE[START]!) });
    expect(Math.abs(read!.u - place.u)).toBeLessThanOrEqual(positionTolerance(2));
    expect(Math.abs(read!.v - 0.47)).toBeLessThanOrEqual(positionTolerance(2));
    expect(ink, `outline at ${bearing}`).toBeGreaterThan(100);
    expect(beside, `beside the outline at ${bearing}`).toBe(0);
  }
  const middle = await page.evaluate((u) => window.walk.onPicture([u, 0.47]), place.u + 0.03);
  await page.mouse.click(middle!.x, middle!.y);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => [window.walk.log.filter((line) => /^(overlay|press)/.test(line)), window.walk.moves])).toEqual([['overlay sign'], []]);
  await finish(page, network);
});

test('two pictures of which only the address and the place are known make a tour', async ({ page, network }) => {
  const items = [DRIVE[START]!, DRIVE[START + 1]!].map((point): StaticItem => ({ id: String(point.id), lngLat: [...point.lngLat], url: network.world.fileUrl(point), bearing: 90 }));
  await open(page, { items, throttled: false, prefetch: true });
  expect(await page.evaluate((image) => window.walk.moveTo(image), id(START))).toBe(id(START));
  await expectPicture(page, DRIVE[START]!);
  await page.evaluate((image) => window.walk.until(`links ${image}`), id(START));
  const state = await page.evaluate(() => window.walk.state());
  expect(state.image!.camera).toEqual({ projection: 'equirectangular', width: 4096, height: 2048 });
  expect(state.image!.source).toMatchObject({ key: id(START), width: 4096, height: 2048 });
  expect(state.markers).toBe(1);
  await page.evaluate((to) => window.walk.turn({ bearing: to }), state.links![0]!.bearing);
  expect(await page.evaluate(() => window.walk.step('forward'))).toBe(id(START + 1));
  await expectPicture(page, DRIVE[START + 1]!);
  expect(await page.evaluate(() => window.walk.log.filter((line) => /^(image|error)/.test(line)))).toEqual([`image ${id(START)}`, `image ${id(START + 1)}`]);
  await finish(page, network);
});

test('on a bend the arrow of a flat photo swings from where it was and does not jump', async ({ page, network }) => {
  const [lng, lat] = DRIVE[START]!.lngLat;
  const east = 111_320 * Math.cos((lat * Math.PI) / 180);
  const items = [[0, 0, 90], [10, 0, 65], [19, 4, 40], [25, 12, 40]].map(([x, y, bearing], i): StaticItem => ({
    id: `bend-${i}`,
    url: network.world.fileUrl(DRIVE[START + i]!),
    lngLat: [lng + x! / east, lat + y! / 111_320],
    bearing,
    projection: 'perspective',
    hfov: 70,
    sequenceId: 'bend',
  }));
  await open(page, { items, throttled: false, prefetch: true });
  await page.evaluate(async () => {
    await window.walk.moveTo('bend-0');
    await window.walk.until('links bend-0');
  });
  const seen = await page.evaluate(() => window.walk.arrows('next'));
  expect(await page.evaluate(() => window.walk.state().shown)).toBe('bend-1');
  const hops = seen.slice(1).map(({ x, y }, i) => Math.hypot(x - seen[i]!.x, y - seen[i]!.y));
  expect(seen.length).toBeGreaterThan(3);
  expect(Math.max(...hops)).toBeLessThan(40);
});
