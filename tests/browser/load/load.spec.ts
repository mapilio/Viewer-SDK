import type { Page } from '@playwright/test';
import { mapilioSource } from '../../../src/shared/mapilio-source.ts';
import type { ImageSource } from '../../../src/types/index.ts';
import { expect, mockNetwork, test } from '../../fixtures/network.ts';
import { pictureCode, readPixel, wholePicture } from '../../fixtures/pictures.ts';
import { sequence } from '../../fixtures/town.ts';
import type { TownPoint } from '../../fixtures/town.ts';
import { World } from '../../fixtures/world.ts';
import type { Harness, Picture } from './load.ts';

declare const harness: Harness;

const image = sequence('main-east').points[3]!;
const HOST = 'https://cdn.example.invalid';
const OPTIONS = { premultiplyAlpha: 'none', colorSpaceConversion: 'default', imageOrientation: 'from-image' };

function sourceOf(point: TownPoint): ImageSource {
  const { uploaded_hash: hash, filename } = point.properties;
  return { ...mapilioSource({ hash, filename, width: point.width, height: point.height, imageHost: HOST }), throttled: true, maxConcurrent: 3 };
}

const source = sourceOf(image);
const TILES = [
  { level: 2, col: 3, row: 1 },
  { level: 2, col: 4, row: 1 },
  { level: 2, col: 3, row: 2 },
  { level: 1, col: 2, row: 1 },
];

async function open(page: Page, tiles = TILES): Promise<void> {
  await page.goto('/tests/browser/load/load.html');
  await page.waitForFunction(() => 'harness' in window);
  await page.evaluate((list) => harness.open(list), tiles);
}

const seen = (page: Page): Promise<{ pictures: Picture[]; events: string[]; options: unknown[]; unclosed: number; violations: string[] }> =>
  page.evaluate(() => {
    const { pictures, events, options, unclosed, violations } = harness;
    return { pictures, events, options, unclosed, violations };
  });

const load = (page: Page, descriptor: object, priority: 0 | 2 = 0): Promise<string> =>
  page.evaluate(([what, urgency]) => harness.load(what, urgency), [descriptor, priority] as const);

test.use({ worldOptions: { images: HOST, fileWidth: 4096 } });

test('a base and its tiles arrive, decoded as asked, under a strict policy', async ({ page, network }) => {
  await open(page);
  expect(await load(page, { source })).toBe('7680x3840');
  await page.evaluate((key) => harness.show(key), source.key);
  await expect.poll(async () => (await seen(page)).events).toEqual(['base true false', 'sharp true false']);
  const { pictures, options, unclosed, violations } = await seen(page);
  const expected = ['base 2048x1024', ...TILES.map(({ level, col, row }) => `${level}/${col}/${row} 960x960`)];
  expect(pictures.map(({ what, width, height }) => `${what} ${width}x${height}`).sort()).toEqual(expected.sort());
  const files = 4;
  const isCut = (one: unknown): boolean => 'resizeWidth' in (one as object);
  expect(options.filter((one) => !isCut(one))).toEqual(Array(files).fill(OPTIONS));
  expect(options.filter(isCut)).toEqual(TILES.map(() => ({ ...OPTIONS, resizeWidth: 960, resizeHeight: 960, resizeQuality: 'high' })));
  expect(unclosed).toBe(0);
  expect(violations).toEqual([]);
  const places: Record<string, [number, number]> = { base: [0.5, 0.5], '2/3/1': [3.5 / 8, 1.5 / 4], '2/4/1': [4.5 / 8, 1.5 / 4], '2/3/2': [3.5 / 8, 2.5 / 4], '1/2/1': [2.5 / 4, 1.5 / 2] };
  for (const { what, pixel } of pictures) {
    const { code, u, v } = readPixel(pixel)!;
    const [x, y] = places[what]!;
    expect(code).toBe(pictureCode(image));
    expect(Math.abs(u - x)).toBeLessThan(0.005);
    expect(Math.abs(v - y)).toBeLessThan(0.005);
  }
  expect(network.peak()).toBeLessThanOrEqual(3);
  expect(network.requests).toHaveLength(files);
  expect(network.requests.every(({ headers }) => Object.keys(headers).length === 0)).toBe(true);
});

test('the stored file stands in for the base, scaled down', async ({ page, network }) => {
  network.world.behave('crop', { fail: 500 });
  await open(page, []);
  expect(await load(page, { source })).toBe('7680x3840');
  const { pictures, options, unclosed } = await seen(page);
  expect(pictures.map(({ what, width, height }) => [what, width, height])).toEqual([['base', 2048, 1024]]);
  expect(options).toEqual([{ ...OPTIONS, resizeWidth: 2048, resizeHeight: 1024, resizeQuality: 'high' }]);
  expect(readPixel(pictures[0]!.pixel)!.code).toBe(pictureCode(image));
  expect(unclosed).toBe(0);
  expect(network.requests.map(({ route }) => route)).toEqual(['crop', 'file']);
});

test('a url alone is decoded once and made into a base', async ({ page, network }) => {
  await open(page, []);
  expect(await load(page, { url: 'ftp://a.example.invalid/a.png', projection: 'equirectangular' })).toBe('invalid_options');
  expect(await load(page, { url: network.world.fileUrl(image), projection: 'equirectangular' })).toBe('4096x2048');
  const { pictures, options, unclosed } = await seen(page);
  expect(pictures.map(({ width, height }) => [width, height])).toEqual([[2048, 1024]]);
  expect(options).toHaveLength(2);
  expect(unclosed).toBe(0);
  expect(network.requests).toHaveLength(1);
});

test('a file that somebody has picked needs no server', async ({ page, network }) => {
  const picture = network.world.fileUrl(image);
  await open(page, []);
  for (const kind of ['blob', 'data']) {
    const url = await page.evaluate(async ([from, what]) => {
      const file = await (await fetch(from!)).blob();
      if (what === 'blob') return URL.createObjectURL(file);
      const bytes = new Uint8Array(await file.arrayBuffer());
      return `data:${file.type};base64,${btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))}`;
    }, [picture, kind]);
    const asked = network.requests.length;
    expect(await load(page, { url, projection: 'equirectangular' })).toBe('4096x2048');
    expect(network.requests).toHaveLength(asked);
  }
});

test('files that are gone do not hold up the others of the page', async ({ page, network }) => {
  await open(page, []);
  const urls = await page.evaluate(async (from) => {
    const file = await (await fetch(from)).blob();
    const urls = [0, 1, 2, 3, 4, 5].map(() => URL.createObjectURL(file));
    for (const url of urls.slice(0, 5)) URL.revokeObjectURL(url);
    return urls;
  }, network.world.fileUrl(image));
  const seen: string[] = [];
  for (const url of urls) seen.push(await load(page, { url, projection: 'equirectangular' }));
  expect(seen).toEqual([...Array<string>(5).fill('network'), '4096x2048']);
});

test('the inline placeholder is decoded without a request of its own', async ({ page, network }) => {
  network.world.behave('crop', { delay: 400 });
  await open(page, []);
  const data = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 32 });
    canvas.getContext('2d')!.fillRect(0, 0, 64, 32);
    return canvas.toDataURL('image/png').split(',')[1]!;
  });
  await load(page, { source: { ...source, placeholder: { type: 'image/png', data, width: 64, height: 32 } } });
  const { pictures, events, violations } = await seen(page);
  expect(pictures.map(({ what, width }) => [what, width])).toEqual([['placeholder', 64], ['base', 2048]]);
  expect(events).toEqual(['preview true false', 'base true false']);
  expect(violations).toEqual([]);
  expect(network.requests).toHaveLength(1);
});

test('a load that is cancelled is over at once, and its request stays with the spared host', async ({ page, network }) => {
  network.world.behave('crop', { delay: 700, first: 2 });
  await open(page, []);
  const others = [4, 5].map((i) => sourceOf(sequence('main-east').points[i]!));
  const result = await page.evaluate(
    async ([first, second, third]) => {
      const started = performance.now();
      const loads = [harness.load({ source: first! }, 2), harness.load({ source: second! }, 2), harness.load({ source: third! }, 2)];
      await new Promise((resolve) => setTimeout(resolve, 100));
      harness.cancel(first!.key);
      const states = [await loads[0]];
      const early = performance.now() - started;
      states.push(await loads[2]);
      return { states, early, late: performance.now() - started, again: await harness.load({ source: first! }, 0) };
    },
    [source, ...others],
  );
  expect(result.states).toEqual(['aborted', '7680x3840']);
  expect(result.early).toBeLessThan(600);
  expect(result.late).toBeGreaterThanOrEqual(700);
  expect(result.again).toBe('7680x3840');
  await network.quiet();
  expect(network.requests.map(({ outcome }) => outcome)).toEqual(['answered', 'answered', 'answered']);
});

test('elsewhere it is aborted', async ({ page, network }) => {
  network.world.behave('crop', { hang: true });
  await open(page, []);
  const state = await page.evaluate(async (one) => {
    const loaded = harness.load({ source: one }, 0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    harness.cancel(one.key);
    return loaded;
  }, { ...source, throttled: false });
  expect(state).toBe('aborted');
  await network.quiet();
  expect(network.requests.map(({ outcome }) => outcome)).toEqual(['aborted']);
});

const CELLS = [
  { level: 1, col: 1, row: 1 },
  { level: 1, col: 3, row: 0 },
  { level: 1, col: 0, row: 1 },
];

for (const [deviceClass, width, fileWidth] of [['high', 4096, 4096], ['low', 4096, 7680], ['high', 3000, 3000]] as const) {
  test(`a file of ${fileWidth} px is cut as one of ${width} px on class ${deviceClass}, each from its place`, async ({ page, network }) => {
    network.world.behave('file', { answer: (_, usual) => ({ ...usual(), body: wholePicture(image, { width: fileWidth }) }) });
    await open(page, CELLS.filter(({ col }) => col * 1024 < width));
    await page.evaluate((name) => harness.setClass(name), deviceClass);
    const height = fileWidth / 2;
    const levels = [source.levels[0]!, { url: network.world.fileUrl(image), width: fileWidth, height }];
    await load(page, { source: { key: 'files', width: fileWidth, height, levels } });
    await page.evaluate(() => harness.show('files'));
    await expect.poll(async () => (await seen(page)).events).toEqual(['base true false', 'sharp true false']);
    const { pictures, options, unclosed, violations } = await seen(page);
    const side = width / Math.ceil(width / 1024);
    for (const { what, width: w, height: h, pixel } of pictures.slice(1)) {
      const [, col, row] = what.split('/').map(Number) as [number, number, number];
      const { code, u, v } = readPixel(pixel)!;
      expect([w, h]).toEqual([side, Math.min(side, width / 2 - row * side)]);
      expect(code).toBe(pictureCode(image));
      expect(Math.abs(u - (col * side + w / 2) / width)).toBeLessThan(0.005);
      expect(Math.abs(v - (row * side + h / 2) / (width / 2))).toBeLessThan(0.005);
    }
    expect(options).toHaveLength(pictures.length + 1);
    expect(options[1]).toEqual(deviceClass === 'low' ? { ...OPTIONS, resizeWidth: 4096, resizeHeight: 2048, resizeQuality: 'high' } : OPTIONS);
    expect(unclosed).toBe(0);
    expect(violations).toEqual([]);
    expect(network.requests.map(({ route }) => route)).toEqual(['crop', 'file']);
  });
}

test('while the tile route fails the tiles come from the stored file', async ({ page, network }) => {
  await open(page, [...TILES, { level: 2, col: 5, row: 1 }]);
  await load(page, { source });
  network.world.behave('crop', { fail: 500 });
  await page.evaluate((key) => harness.show(key), source.key);
  await expect.poll(async () => (await seen(page)).events, { timeout: 10_000 }).toEqual(['base true false', 'error image_route_degraded', 'sharp true false']);
  const { pictures, unclosed } = await seen(page);
  expect(pictures).toHaveLength(6);
  for (const { what, width, height, pixel } of pictures.slice(1)) {
    const [level, col, row] = what.split('/').map(Number) as [number, number, number];
    const { code, u, v } = readPixel(pixel)!;
    expect([code, width, height]).toEqual([pictureCode(image), 960, 960]);
    expect(Math.abs(u - (col + 0.5) / (4 * level))).toBeLessThan(0.005);
    expect(Math.abs(v - (row + 0.5) / (2 * level))).toBeLessThan(0.005);
  }
  expect(unclosed).toBe(0);
  expect(network.requests.filter(({ route }) => route === 'file')).toHaveLength(1);
});

for (const sandboxed of [false, true]) {
  test(`frames ${sandboxed ? 'in a sandbox load without' : 'of one origin share'} the slots of a spared host`, async ({ page, network }) => {
    network.world.behave('crop', { delay: 150 });
    await page.goto('/tests/browser/load/frames.html');
    await page.evaluate((isolated) => {
      for (let i = 0; i < 3; i++) {
        const frame = document.createElement('iframe');
        if (isolated) frame.sandbox.add('allow-scripts');
        frame.src = './load.html';
        document.body.append(frame);
      }
    }, sandboxed);
    await expect.poll(() => page.frames().length).toBe(4);
    const frames = page.frames().slice(1);
    const { points } = sequence('main-east');
    await Promise.all(frames.map((frame) => frame.waitForFunction(() => 'harness' in window)));
    const loads = await Promise.all(
      frames.map((frame, i) =>
        frame.evaluate(
          (sources) => {
            harness.open([]);
            return Promise.all(sources.map((source) => harness.load({ source }, 2)));
          },
          [0, 1, 2, 3].map((k) => sourceOf(points[i * 4 + k]!)),
        ),
      ),
    );
    expect(loads.flat()).toEqual(Array(12).fill('7680x3840'));
    if (sandboxed) expect(network.peak()).toBeGreaterThan(3);
    else expect(network.peak()).toBeLessThanOrEqual(3);
  });
}

test('a tab that stands still in a dialog holds another one up only once', async ({ page, network, context }) => {
  const [first, second, third, fourth] = [4, 5, 6, 7].map((i) => sourceOf(sequence('main-east').points[i]!));
  network.world.behave('crop', { delay: 300 });
  await open(page, []);
  const other = await context.newPage();
  const { requests, assertNoStrays } = await mockNetwork(other, { world: new World({ images: HOST, fileWidth: 1024 }) });
  await open(other, []);
  const dialog = page.waitForEvent('dialog');
  page.on('dialog', () => {});
  await page.evaluate(
    (sources) => {
      for (const source of sources) void harness.load({ source: source! }, 2);
      setTimeout(() => alert('Wait'), 100);
    },
    [first, second],
  );
  const { dismiss } = await dialog.then((shown) => ({ dismiss: () => shown.dismiss() }));
  const times = await other.evaluate(
    async (sources) => {
      const list: number[] = [];
      for (const source of sources) {
        const from = performance.now();
        await harness.load({ source: source! }, 0);
        list.push(performance.now() - from);
      }
      return list;
    },
    [third, fourth],
  );
  expect(times[0]).toBeGreaterThan(5500);
  expect(times[0]).toBeLessThan(9000);
  expect(times[1]).toBeLessThan(3000);
  expect(requests).toHaveLength(2);
  await dismiss();
  assertNoStrays();
  await other.close();
});
