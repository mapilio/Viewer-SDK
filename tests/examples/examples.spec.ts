import { build } from 'esbuild';
import { existsSync, readFileSync } from 'node:fs';
import type { Frame, Locator, Page } from '@playwright/test';
import { examples } from '../../scripts/examples.mjs';
import { readPng } from '../browser/core/png.ts';
import { metresBetween } from '../../src/shared/local.ts';
import { expect, test } from '../fixtures/network.ts';
import type { Network } from '../fixtures/network.ts';
import { pictureCode, readPixel } from '../fixtures/pictures.ts';
import { sequence } from '../fixtures/town.ts';
import type { TownPoint } from '../fixtures/town.ts';
import { PRODUCTION_HOSTS } from '../fixtures/world.ts';

const ROOT = new URL('../../', import.meta.url);
const DRIVE = sequence('main-east').points;
const START = 12;
const id = (i: number): string => String(DRIVE[i]!.id);
const MAPLIBRE = /^https:\/\/unpkg\.com\/maplibre-gl@/;

test.use({ worldOptions: { ...PRODUCTION_HOSTS, fileWidth: 1024 } });
test.skip(!process.env.CI && !existsSync(new URL('dist/embed/index.html', ROOT)), 'The package is not built: npm run build');

const ICON_OF_FIREFOX = /\/favicon\.ico/;
const STYLE_OF_PLAYWRIGHT = /^Refused to apply a stylesheet because its hash/;
const isHarmless = (text: string): boolean => ICON_OF_FIREFOX.test(text) || STYLE_OF_PLAYWRIGHT.test(text);

async function open(page: Page, name: string): Promise<() => Promise<void>> {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(String(error)));
  page.on('console', (message) => message.type() === 'error' && !isHarmless(message.text()) && problems.push(message.text()));
  await page.route(/\/examples\/[\w-]+\/(?:main\.js)?$/, async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: (await answer.text()).replaceAll('7490662', id(START)) });
  });
  await page.goto(`/examples/${name}/`);
  return async () => {
    expect(problems).toEqual([]);
  };
}

const picture = (page: Page): Locator => page.locator('[role="region"][tabindex="0"]');

const colourAt = async (page: Page, x: number, y: number): Promise<number[]> => readPng(await page.screenshot()).at(x, y);

const expectTown = (page: Page, point: TownPoint, x = 200, y = 150): Promise<void> =>
  expect.poll(async () => readPixel(await colourAt(page, x, y))?.code).toBe(pictureCode(point));

const asked = (network: Network): string[] => [...new Set(network.requests.map(({ url }) => new URL(url).origin))].sort();
const { geo, images } = PRODUCTION_HOSTS;

test('script-tag', async ({ page, network }) => {
  const check = await open(page, 'script-tag');
  await expect(page.locator('#caption')).toContainText(`Image ${id(START)}, taken on ${DRIVE[START]!.properties.capture_time!.slice(0, 10)}`);
  await expectTown(page, DRIVE[START]!);
  await picture(page).press('PageDown');
  await expect(page.locator('#caption')).toContainText(`Image ${id(START + 1)}`);
  await expectTown(page, DRIVE[START + 1]!);
  await network.quiet();
  expect(asked(network)).toEqual([images, geo].sort());
  await check();
});

test('element', async ({ page, network }) => {
  const check = await open(page, 'element');
  await expect(page.locator('#caption')).toHaveText(`Image ${id(START)}`);
  await expectTown(page, DRIVE[START]!);
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open this image on Mapilio' })).toBeHidden();
  await page.getByRole('combobox', { name: 'Controls' }).selectOption('none');
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeHidden();
  await network.quiet();
  expect(asked(network)).toEqual([images, geo].sort());
  await check();
});

test('own-images', async ({ page, network }) => {
  const check = await open(page, 'own-images');
  await expect(page.locator('#caption')).toHaveText('north-1, 2024-05-14');
  await picture(page).press('PageDown');
  await expect(page.locator('#caption')).toHaveText('north-2, 2024-05-14');
  await page.getByRole('button', { name: 'More dates' }).click();
  await page.getByRole('button', { name: /2026/ }).click();
  await expect(page.locator('#caption')).toHaveText('south-4, 2026-06-02');
  await expect(page.getByText('An invented street')).toBeVisible();
  await network.quiet();
  expect(asked(network)).toEqual([]);
  await check();
});

test('core', async ({ page, network }) => {
  const check = await open(page, 'core');
  await expect(page.locator('#readout')).toHaveText('0° / 0° / 100°');
  const ROAD = 440;
  const SKY = 20;
  const brightness = async (y: number): Promise<number> => (await colourAt(page, 480, y))[0]!;
  await expect.poll(() => brightness(ROAD)).toBeLessThan(115);
  expect(await brightness(SKY)).toBeGreaterThan(140);

  await page.getByRole('button', { name: 'Turn right' }).click();
  await expect(page.locator('#readout')).toHaveText('30° / 0° / 100°');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(page.locator('#readout')).toHaveText('30° / 0° / 70°');
  await expect(page.getByRole('button', { name: 'Go south' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Go north' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Go south' })).toHaveCount(1);
  await picture(page).press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Go south' })).toHaveCount(0);
  await network.quiet();
  expect(asked(network)).toEqual([]);
  await check();
});

test('overlays', async ({ page, network }) => {
  const check = await open(page, 'overlays');
  for (const [name, caption] of [['Road sign', 'The road sign'], ['Kerb', 'The kerb'], ['House number 2', 'House number 2'], ['Front door', 'The front door']] as const) {
    await page.getByRole('button', { name }).press('Enter');
    await expect(page.locator('#caption')).toHaveText(caption);
  }
  const isKerb = ([r, g, b]: number[]): boolean => r! > 235 && Math.abs(g! - 212) < 12 && b! < 40;
  const kerb = async (): Promise<boolean> => {
    const { width, height, at } = readPng(await page.screenshot());
    for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) if (isKerb(at(x, y))) return true;
    return false;
  };
  await expect.poll(kerb).toBe(true);
  await page.getByLabel('Show the overlays').uncheck();
  await expect.poll(kerb).toBe(false);
  await expect(page.getByRole('button', { name: 'Road sign' })).toHaveCount(0);
  await network.quiet();
  expect(asked(network)).toEqual([]);
  await check();
});

test('react', async ({ page, network }) => {
  const check = await open(page, 'react');
  await expectTown(page, DRIVE[START]!);
  await page.getByRole('button', { name: 'Forward', exact: true }).click();
  await expect(page.getByText(`Image ${id(START + 1)}`, { exact: true })).toBeVisible();
  await expectTown(page, DRIVE[START + 1]!);
  await page.getByRole('button', { name: 'Play', exact: true }).last().click();
  await expect(page.getByText(`Image ${id(START + 2)}`, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Pause', exact: true }).last().click();
  await network.quiet();
  expect(asked(network)).toEqual([images, geo].sort());
  await check();
});

test('embed', async ({ page, network }) => {
  const check = await open(page, 'embed');
  await expect(page.locator('#caption')).toHaveText(`Image ${id(START)}`);
  await expectTown(page, DRIVE[START]!);
  await page.getByRole('button', { name: 'Forward', exact: true }).click();
  await expect(page.locator('#caption')).toHaveText(`Image ${id(START + 1)}`);
  await expectTown(page, DRIVE[START + 1]!);
  const frame = page.frames().find((one: Frame) => one !== page.mainFrame())!;
  expect(new URL(frame.url()).pathname).toBe('/embed/v1/');
  await network.quiet();
  expect(asked(network)).toEqual([images, geo].sort());
  await check();
});

test('maplibre', async ({ page, network }) => {
  const result = await build({ absWorkingDir: ROOT.pathname, entryPoints: ['tests/examples/map.ts'], bundle: true, write: false, format: 'esm' });
  const files: string[] = [];
  await page.route(MAPLIBRE, async (route) => {
    files.push(new URL(route.request().url()).pathname);
    const isScript = route.request().url().endsWith('.mjs');
    await route.fulfill({
      headers: { 'access-control-allow-origin': '*', 'content-type': isScript ? 'text/javascript' : 'text/css' },
      body: isScript ? result.outputFiles[0]!.text : '',
    });
  });
  const check = await open(page, 'maplibre');
  await expectTown(page, DRIVE[START]!);
  expect(files.sort()).toEqual(['/maplibre-gl@6.23.1/dist/maplibre-gl.css', '/maplibre-gl@6.23.1/dist/maplibre-gl.mjs']);

  const layers = (): Promise<string[]> => page.evaluate(() => window.maps[0]!.ids.filter((name) => name.startsWith('mapilio')));
  expect((await layers()).map((name) => name.replace(/-\d+-/, ' '))).toEqual(['mapilio-viewer lines', 'mapilio-viewer points', 'mapilio-viewer cone', 'mapilio-viewer dot']);
  const camera = (): Promise<[number, number]> =>
    page.evaluate(() => {
      const [, source] = [...window.maps[0]!.sources].find(([name]) => name.endsWith('camera'))!;
      return source.data!.features.find(({ geometry }) => geometry.type === 'Point')!.geometry.coordinates;
    });
  const before = DRIVE[START]!.lngLat;
  expect(await camera()).toEqual(before);

  const [lng, lat] = DRIVE[START + 3]!.lngLat;
  await page.evaluate((lngLat) => window.maps[0]!.fire('click', { lngLat }), { lng, lat });
  await expect.poll(camera).not.toEqual(before);
  expect(metresBetween(await camera(), [lng, lat])).toBeLessThan(50);
  await network.quiet();
  expect(asked(network)).toEqual([images, geo].sort());
  await check();
});

test('every example is opened, and has a policy and a line in the list', () => {
  const list = readFileSync(new URL('examples/README.md', ROOT), 'utf8');
  const names = examples();
  expect(names.length).toBe(8);
  for (const name of names) {
    expect(existsSync(new URL(`examples/${name}/index.html.headers`, ROOT)), name).toBe(true);
    expect(list).toContain(`(${name}/)`);
  }
});
