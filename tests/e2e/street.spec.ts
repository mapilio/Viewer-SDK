import type { Page } from '@playwright/test';
import type { ViewState } from '../../src/types/index.ts';
import { expect, test } from '../fixtures/network.ts';
import type { TestNetwork } from '../fixtures/network.ts';
import { pictureCode, positionTolerance, readPixel } from '../fixtures/pictures.ts';
import { sequence } from '../fixtures/town.ts';
import type { TownPoint } from '../fixtures/town.ts';

const HOSTS = {
  tileUrl: 'https://geo.example.invalid/map/{x}/{y}/{z}',
  wfsUrl: 'https://geo.example.invalid/mapilio/ows',
  legacyApiUrl: 'https://end.example.invalid',
  imageHost: 'https://cdn.example.invalid',
};
const RAD = Math.PI / 180;
const FOV = 40;
const PLACES = [[0.5, 0.5], [0.1, 0.5], [0.9, 0.5], [0.5, 0.1], [0.5, 0.9]] as const;

const { points } = sequence('main-east');
const [FIRST, NEXT] = points.slice(10) as [TownPoint, TownPoint];

async function open(page: Page, network: TestNetwork, { minified = false, fov = FOV } = {}): Promise<void> {
  network.world.behave('crop', { delay: ({ url }) => (url.endsWith('/0/0/1024') ? 100 : 700) });
  await page.goto(`/tests/e2e/pages/street.html${minified ? '?min=1' : ''}`);
  await page.waitForFunction(() => 'walk' in window);
  await page.evaluate(([hosts, view]) => window.walk.open({ hosts, throttled: true, deviceClass: 'high', view }), [HOSTS, { fov }] as const);
}

function placeInImage(view: ViewState, [x, y]: readonly [number, number], centre: number): [u: number, v: number] {
  expect(view.pitch).toBe(0);
  const half = Math.tan((view.fov / 2) * RAD);
  const across = (2 * (Math.floor(x * view.width) + 0.5)) / view.width - 1;
  const up = 1 - (2 * (Math.floor(y * view.height) + 0.5)) / view.height;
  const [dx, dy] = [across * half, (up * half * view.height) / view.width];
  const yaw = Math.atan(dx) / RAD;
  const pitch = Math.atan2(dy, Math.hypot(dx, 1)) / RAD;
  return [(((view.bearing + yaw - centre) / 360 + 1.5) % 1), 0.5 - pitch / 180];
}

async function expectOnScreen(page: Page, point: TownPoint, rendition?: 'base' | 'tile'): Promise<void> {
  const { state, pixels } = await page.evaluate(async (places) => ({ pixels: await window.walk.pixels(places), state: window.walk.state() }), PLACES);
  expect(state.shown).toBe(String(point.id));
  PLACES.forEach((place, i) => {
    const read = readPixel(pixels[i]!);
    expect(read, `pixel ${pixels[i]} at ${place}`).toMatchObject({ code: pictureCode(point), ...(rendition && { rendition }) });
    const [u, v] = placeInImage(state.view, place, state.image!.pose.bearing!);
    expect(Math.abs(read!.u - u), `across at ${place}`).toBeLessThanOrEqual(positionTolerance(2));
    expect(Math.abs(read!.v - v), `down at ${place}`).toBeLessThanOrEqual(positionTolerance(2));
  });
}

const cellsOf = (network: TestNetwork, point: TownPoint): string[] =>
  network.requests
    .filter(({ route, url }) => route === 'crop' && url.includes(point.properties.uploaded_hash) && url.includes(point.properties.filename))
    .map(({ url }) => url.split('/').slice(-5).join('/'));

for (const minified of [false, true]) {
  test(`a street from the first picture to the next one${minified ? ', minified' : ''}`, async ({ page, network }) => {
    await open(page, network, { minified });
    const first = String(FIRST.id);
    expect(await page.evaluate((id) => window.walk.moveTo(id), first)).toBe(first);
    await expectOnScreen(page, FIRST, 'base');
    await page.evaluate((id) => window.walk.until(`load sharp ${id}`), first);

    const ahead = await page.evaluate(() => window.walk.state().links!.find(({ kind }) => kind === 'next')!);
    expect(ahead.imageId).toBe(String(NEXT.id));
    const turned = await page.evaluate(async (bearing) => {
      const from = window.walk.log.length;
      await window.walk.turn({ bearing });
      return from;
    }, ahead.bearing + 30);
    await page.evaluate(([id, from]) => window.walk.until(`load sharp ${id}`, from), [first, turned] as const);
    await expectOnScreen(page, FIRST, 'tile');
    const cells = cellsOf(network, FIRST);
    expect(cells[0]).toBe('7680/3840/0/0/1024');
    expect(cells.length).toBeGreaterThan(2);
    for (const cell of cells.slice(1)) {
      const [x1, y1, x0, y0, height] = cell.split('/').map(Number) as [number, number, number, number, number];
      expect([x1 - x0, y1 - y0, height]).toEqual([1920, 1920, 1920]);
    }

    const mark = await page.evaluate(() => window.walk.log.length);
    expect(await page.evaluate(() => window.walk.step('forward'))).toBe(String(NEXT.id));
    await expectOnScreen(page, NEXT);
    await page.evaluate(([id, from]) => window.walk.until(`load sharp ${id}`, from), [String(NEXT.id), mark] as const);
    await expectOnScreen(page, NEXT, 'tile');

    const log = await page.evaluate(() => window.walk.log);
    const id = String(NEXT.id);
    const story = log.slice(mark).filter((line) => !line.startsWith('links'));
    expect(story).toEqual([`navigate start ${id}`, `image ${id}`, `load base ${id}`, `navigate end ${id}`, `load sharp ${id}`]);
    expect(log.indexOf(`links ${id}`)).toBeGreaterThan(log.indexOf(`image ${id}`));
    expect(log.some((line) => line.startsWith('error'))).toBe(false);

    await network.quiet();
    const images = network.world.hosts.images;
    expect(network.peak(images)).toBeGreaterThan(1);
    expect(network.peak(images)).toBeLessThanOrEqual(3);
    expect(new Set(network.requests.map(({ route }) => route))).toEqual(new Set(['wfs', 'tiles', 'crop']));
    expect(network.strays).toEqual([]);
  });
}

test('a step that is given up while the pictures fade leaves screen and navigator with the same image', async ({ page, network }) => {
  await open(page, network);
  const first = String(FIRST.id);
  await page.evaluate((id) => window.walk.moveTo(id), first);
  await page.evaluate((id) => window.walk.until(`links ${id}`), first);
  const { left, state } = await page.evaluate(async () => ({ left: await window.walk.stepAndLeave('next'), state: window.walk.state() }));
  expect(left).toBe('aborted');
  expect(state.image!.id).toBe(String(NEXT.id));
  await page.evaluate((id) => window.walk.until(`load sharp ${id}`), state.image!.id);
  await expectOnScreen(page, NEXT, 'tile');
  const log = await page.evaluate(() => window.walk.log);
  const story = log.filter((line) => line.includes(String(NEXT.id)) && !line.startsWith('links'));
  expect(story.slice(0, 4)).toEqual([`navigate start ${NEXT.id}`, `image ${NEXT.id}`, `navigate cancel ${NEXT.id} aborted`, `load base ${NEXT.id}`]);
  await network.quiet();
});

test('looking all around never takes more than three requests at a time', async ({ page, network }) => {
  await open(page, network, { fov: 60 });
  const first = String(FIRST.id);
  await page.evaluate((id) => window.walk.moveTo(id), first);
  await page.evaluate((id) => window.walk.until(`load sharp ${id}`), first);
  for (const [bearing, pitch] of [[0, 45], [120, 45], [240, 45], [0, -45], [180, -45]]) {
    const from = await page.evaluate(async (view) => {
      const mark = window.walk.log.length;
      await window.walk.turn(view);
      return mark;
    }, { bearing, pitch });
    await page.evaluate(([id, mark]) => window.walk.until(`load sharp ${id}`, mark), [first, from] as const);
  }
  await network.quiet();
  const cells = cellsOf(network, FIRST);
  expect(cells).toHaveLength(1 + 12);
  expect(new Set(cells).size).toBe(cells.length);
  expect(network.peak(network.world.hosts.images)).toBe(3);
});
