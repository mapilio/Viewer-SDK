import { pathToFileURL } from 'node:url';
import { buildDevicePage } from '../../scripts/device-page.mjs';
import { expect, test } from '../fixtures/network.ts';

const FIGURES: Record<string, RegExp> = {
  Page: /^viewer \d+\.\d+\.\d+, \d{4}-\d\d-\d\dT[\d:.]+Z, quick run$/,
  Browser: /Mozilla/,
  Device: /\d+ cores, .* touch points$/,
  Screen: /^\d+x\d+, window 390x700, pixel ratio 2$/,
  GPU: /\w/,
  Limits: /^texture \d{4,}, layers \d{3,}, renderbuffer \d{4,}$/,
  Extensions: /WEBGL_lose_context yes/,
  'Device class': /^(low|mid|high): \d+ MiB of tiles \(\d+ of 960 px\), \d bases$/,
  'Shader, new': /^compile [\d.]+ ms, link [\d.]+ ms, first draw [\d.]+ ms$/,
  'Shader, again': /^compile [\d.]+ ms, link [\d.]+ ms, first draw [\d.]+ ms$/,
  'Self-test': /^seam .*, pageTable ok, direction ok, mipBlit ok \([\d.]+ ms\)$/,
  'Tile upload': /^[\d.]+ ms for one of 960 px/,
  Picture: /^81 of 81 pixels come from tiles, .*, ok$/,
  'Partial tile': /^level 0 ok, level 1 ok, level 2 ok$/,
  ...Object.fromEntries(
    [['1', '780x1400'], ['0.75', '585x1050'], ['0.5', '390x700'], ['0.375', '293x525']].flatMap(([rung, size]) => [
      [`Frame at ${rung}, ms`, new RegExp(`^tiles [\\d.]+ .*, base [\\d.]+ .*, fade [\\d.]+ .*, walk [\\d.]+ .* at ${size}$`)],
      [`Intervals at ${rung}`, /^median [\d.]+, 90% below [\d.]+, longest [\d.]+ ms, \d+ of 5 late$/],
    ]),
  ),
  'Frame for comparison, ms': / at 780x1688$/,
  'Intervals, nothing drawn': /^median [\d.]+/,
...Object.fromEntries(['at rest', 'moving'].map((name) => [`500 boxes, ${name}`, /^script [\d.]+ ms, intervals median [\d.]+, .* late, 780x1400$/])),
  'Engine, one turn': /^median [\d.]+, .*, resolution [\d. ]+, (not )?strained, \d+ tiles$/,
  'Contexts, none released': /\d+ live at once$/,
  'Contexts, each released': /^(no loss in|the first is lost once) \d+/,
  'Largest tile array': /^8 layers of 960 px, 37 MiB, more was not tried$/,
};

test.use({ viewport: { width: 390, height: 700 }, deviceScaleFactor: 2 });
test.setTimeout(120_000);

test('the built page measures everything without a network', async ({ page, network }, info) => {
  const file = await buildDevicePage(info.outputPath('index.html'));
  const asked: string[] = [];
  const failures: string[] = [];
  page.on('request', (request) => asked.push(request.url()));
  page.on('pageerror', (error) => failures.push(error.message));
  await page.goto(`${pathToFileURL(file)}?quick=1&layers=8`);
  await expect(page.locator('#report')).toBeVisible({ timeout: 100_000 });
  const text = await page.locator('#report').innerText();
  const lines = new Map(text.split('\n').map((line): [string, string] => [line.slice(0, line.indexOf(': ')), line.slice(line.indexOf(': ') + 2)]));
  for (const [name, figure] of Object.entries(FIGURES)) expect(lines.get(name) ?? `no line ${name}`, name).toMatch(figure);
  expect(text).not.toMatch(/WRONG|FAILED|failed|NaN|undefined/);
  expect(failures).toEqual([]);
  expect(asked.filter((url) => !url.startsWith('file:'))).toEqual([]);
  expect(network.requests).toEqual([]);

  await page.getByRole('button', { name: 'Copy' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
});

test('a run that the browser ended goes on with the step after it', async ({ page }, info) => {
  const file = await buildDevicePage(info.outputPath('index.html'));
  const url = `${pathToFileURL(file)}?quick=1&layers=4`;
  await page.addInitScript(() => localStorage.setItem('viewer-device-report', JSON.stringify({ lines: ['GPU: one'], step: 7 })));
  await page.goto(url);
  await expect(page.locator('#report')).toBeVisible({ timeout: 100_000 });
  const lines = (await page.locator('#report').innerText()).split('\n');
  expect(lines.slice(0, 2)).toEqual(['GPU: one', 'Ended early: the page was closed during: Engine']);
  expect(lines.slice(2).map((line) => line.split(': ')[0])).toEqual(['Contexts, none released', 'Contexts, each released', 'Largest tile array']);
});
