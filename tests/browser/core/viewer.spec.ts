import type { Page } from '@playwright/test';
import { mapilioSource } from '../../../src/shared/mapilio-source.ts';
import type { Engine } from '../../../src/core/gl/renderer.ts';
import type { CoreOptions, ImageDescriptor } from '../../../src/types/index.ts';
import { expect, test } from '../../fixtures/network.ts';
import { pictureCode, positionTolerance, readPixel } from '../../fixtures/pictures.ts';
import { sequence } from '../../fixtures/town.ts';
import type { TownPoint } from '../../fixtures/town.ts';
import type { bench as Bench } from './pages/viewer.ts';

const [FIRST, SECOND, THIRD] = sequence('main-east').points as [TownPoint, TownPoint, TownPoint];
const PHOTO = sequence('cross-phone').points[0]!;
const PORTRAIT = sequence('gallery').points[5]!;

const HOST = 'https://cdn.example.invalid';

test.use({ worldOptions: { images: HOST, fileWidth: 4096 } });

type BenchWindow = { bench: typeof Bench };

function describe(point: TownPoint, bearing: number | null = 68): ImageDescriptor {
  const { width, height, properties } = point;
  const { uploaded_hash: hash, filename } = properties;
  return {
    id: String(point.id),
    source: { ...mapilioSource({ hash, filename, width, height, imageHost: HOST }), throttled: false },
    lngLat: [point.lngLat[0], point.lngLat[1]],
    ...(bearing === null ? {} : { bearing }),
    ...(point.pano ? {} : { projection: 'perspective' as const }),
  };
}

async function open(page: Page, options: Pick<CoreOptions, 'view' | 'deviceClass' | 'reducedMotion' | 'quality'> = {}): Promise<void> {
  await page.goto('/tests/browser/core/pages/viewer.html');
  await page.waitForFunction(() => 'bench' in window);
  await page.evaluate((set) => (window as unknown as BenchWindow).bench.open(set), options);
}

async function openPlain(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const { getContext } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return type === 'webgl2' ? null : (getContext as (...args: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof getContext;
  });
  await open(page);
}

test('an image comes up with its base, then its tiles, at the view asked for', async ({ page, network }) => {
  await open(page, { view: { fov: 40 } });
  const result = await page.evaluate(async (image) => {
    const { bench } = window;
    const shown = await bench.show(image);
    const base = await bench.pixel();
    await bench.until(`load ${image.id} sharp`);
    return { shown, base, sharp: await bench.pixel(), log: bench.log, view: bench.core.getView(), same: bench.core.getImage()?.id, camera: bench.core.getImage()?.camera };
  }, describe(FIRST));
  expect(result.shown).toBe('shown');
  expect(result.log).toEqual(['renderer ready', `load ${FIRST.id} base`, `load ${FIRST.id} sharp`]);
  expect(result.view).toMatchObject({ bearing: 68, pitch: 0, yaw: 0, fov: 40, width: 640, height: 360, bearingAccuracy: 'approximate' });
  expect(result.same).toBe(String(FIRST.id));
  expect(result.camera).toEqual({ projection: 'equirectangular', width: 7680, height: 3840 });
  for (const [pixel, rendition] of [[result.base, 'base'], [result.sharp, 'tile']] as const) {
    const read = readPixel(pixel)!;
    expect(read).toMatchObject({ code: pictureCode(FIRST), rendition });
    expect(Math.abs(read.u - 0.5)).toBeLessThanOrEqual(positionTolerance(4));
    expect(Math.abs(read.v - 0.5)).toBeLessThanOrEqual(positionTolerance(4));
  }
  await network.quiet();
});

test('half of a portrait photo comes in one piece, and every part of it lies where it belongs', async ({ page, network }) => {
  await open(page, { view: { fov: 50 } });
  const places = [[8, 18], [20, 4], [32, 18], [44, 32], [58, 30], [60, 6]].map(([x, y]) => [(x! + 0.5) / 64, (y! + 0.5) / 36] as const);
  const pixels = await page.evaluate(
    async ([image, at]) => {
      const { bench } = window;
      await bench.show(image);
      await bench.until(`load ${image.id} sharp`);
      return Promise.all(at.map(([x, y]) => bench.pixel(x, y)));
    },
    [{ ...describe(PORTRAIT), camera: { projection: 'perspective', width: 3000, height: 4000, hfov: 70, hfovSource: 'table' } }, places] as const,
  );
  const part = Math.tan((25 * Math.PI) / 180) / Math.tan((35 * Math.PI) / 180);
  places.forEach(([x, y], i) => {
    const read = readPixel(pixels[i]!)!;
    expect(read).toMatchObject({ code: pictureCode(PORTRAIT), rendition: 'tile' });
    expect(Math.abs(read.u - 0.5 - (x - 0.5) * part)).toBeLessThanOrEqual(positionTolerance(4));
    expect(Math.abs(read.v - 0.5 - (y - 0.5) * part * (360 / 640) * (3000 / 4000))).toBeLessThanOrEqual(positionTolerance(4));
  });
  expect(network.requests.map(({ url }) => url.split('/').slice(-5).join('/'))).toEqual(['3000/4000/0/0/1024', '3000/4000/0/0/2000']);
});

test('who steps on and straight back finds the first image with its tiles', async ({ page, network }) => {
  await open(page, { view: { fov: 40 } });
  network.world.behave('crop', { delay: ({ url }) => (url.endsWith('/0/0/1024') ? 40 : 1200) });
  await page.evaluate(
    async ([first, second]) => {
      const { bench } = window;
      const walk = (bearing: number) => ({ keepView: true, transition: { walk: { bearing, distance: 5 } } });
      await bench.core.preload(second);
      await bench.show(first);
      await bench.wait(700);
      void bench.show(second, walk(68));
      await bench.wait(200);
      await bench.show(first, walk(248));
    },
    [describe(FIRST), describe(SECOND)] as const,
  );
  await expect.poll(async () => readPixel(await page.evaluate(() => window.bench.pixel()))?.rendition).toBe('tile');
});

test('without HD an image keeps to its base, until the option is changed', async ({ page, network }) => {
  await open(page, { view: { fov: 40 }, quality: 'low' });
  await page.evaluate(async (image) => {
    const { bench } = window;
    await bench.show(image);
    await bench.until(`load ${image.id} sharp limited`);
  }, describe(FIRST));
  const rendition = async (): Promise<string | undefined> => readPixel(await page.evaluate(() => window.bench.pixel()))?.rendition;
  expect([await rendition(), network.requests.length]).toEqual(['base', 1]);
  await page.evaluate(() => window.bench.core.setOptions({ quality: 'high' }));
  await expect.poll(rendition).toBe('tile');
});

test('an image is sharp again after its memory has changed', async ({ page }) => {
  await open(page, { view: { fov: 40 } });
  await page.evaluate((image) => window.bench.show(image), describe(FIRST));
  const rendition = async (): Promise<string | undefined> => readPixel(await page.evaluate(() => window.bench.pixel()))?.rendition;
  await expect.poll(rendition).toBe('tile');
  for (const memoryBudget of [200, 90]) {
    await page.evaluate((budget) => window.bench.core.setOptions({ memoryBudget: budget }), memoryBudget);
    await page.evaluate(() => window.bench.wait(100));
    await expect.poll(rendition).toBe('tile');
  }
});

test('tiles come at once where an image is opened, and wait where the view goes on from the one before', async ({ page, network }) => {
  await open(page);
  network.world.behave('crop', { delay: 150 });
  const result = await page.evaluate(
    async ([first, second, third]) => {
      const { bench } = window;
      const { loader } = bench.parts;
      const seen: (boolean | undefined)[] = [];
      const { setCurrent } = loader;
      loader.setCurrent = (key, isOpened) => {
        seen.push(isOpened);
        setCurrent(key, isOpened);
      };
      const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 32 });
      canvas.getContext('2d')!.fillRect(0, 0, 64, 32);
      const data = canvas.toDataURL('image/png').split(',')[1]!;
      const goes = async (image: ImageDescriptor, options: Parameters<typeof bench.show>[1]): Promise<void> => {
        await bench.show(image, options);
        await bench.wait(100);
      };
      await goes({ ...first, source: { ...first.source!, placeholder: { type: 'image/png', data, width: 64, height: 32 } } }, { transition: 'cut', keepView: true });
      await goes(second, { keepView: true });
      await goes(third, { transition: 'cut' });
      await goes(second, { keepView: true, transition: 'cut' });
      await goes(third, { keepView: true, isOpened: true });
      return { seen, previews: bench.log.filter((line) => / preview/.test(line)).length };
    },
    [describe(FIRST), describe(SECOND), describe(THIRD)] as const,
  );
  expect(result).toEqual({ seen: [true, false, true, false, true], previews: 1 });
});

test('the view is kept in the world, or in the image where a direction is unknown', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(
    async ([first, second, unknown]) => {
      const { bench } = window;
      const look = (): number[] => {
        const { bearing, yaw, pitch, fov } = bench.core.getView();
        return [bearing, yaw, pitch, fov].map(Math.round);
      };
      const looks = [];
      await bench.show(first);
      looks.push(look());
      await bench.core.setView({ bearing: 100, pitch: 12, fov: 60 });
      await bench.show(second, { keepView: true, transition: 'cut' });
      looks.push(look());
      await bench.show(unknown, { keepView: true, transition: 'cut' });
      looks.push(look());
      await bench.show(first, { transition: 'cut' });
      looks.push(look());
      await bench.show(second, { transition: 'cut', view: { bearing: 10, fov: 50 } });
      looks.push(look());
      return looks;
    },
    [describe(FIRST), describe(SECOND, 80), describe(THIRD, null)] as const,
  );
  expect(result).toEqual([
    [68, 0, 0, 100],
    [100, 20, 12, 60],
    [20, 20, 12, 60],
    [68, 0, 0, 100],
    [10, -70, 0, 50],
  ]);
});

const photos = (...views: [bearing: number, width?: number, height?: number][]): ImageDescriptor[] =>
  views.map(([bearing, width = 4000, height = 2256], i) => ({
    ...describe(sequence('cross-phone').points[i]!, bearing),
    camera: { projection: 'perspective', width, height, hfov: 70, hfovSource: 'table' },
  }));

test('every picture has a view of its own until somebody zooms', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(
    async ([first, second, [flat, tall, next]]) => {
      const { bench } = window;
      const { core } = bench;
      const seen: Record<string, number[]> = {};
      const go = async (name: string, image: ImageDescriptor | undefined, options = {}): Promise<void> => {
        await bench.show(image!, { keepView: true, transition: 'cut', ...options });
        const { bearing, yaw, pitch, fov } = core.getView();
        seen[name] = [bearing, yaw, pitch, fov].map(Math.round);
      };
      await go('a panorama', first);
      await core.setView({ bearing: 150, pitch: 20 });
      await go('a photo elsewhere', flat);
      await core.setView({ bearing: 80, pitch: 8 });
      await go('a photo after it', tall);
      await go('a panorama again', second);
      await core.setView({ bearing: 75, pitch: 5, fov: 40 });
      await go('close up', flat);
      await go('close up in the next photo', next);
      await go('close up in a panorama', first);
      await core.setView({ bearing: 200 });
      await go('close up, elsewhere', flat);
      await go('as asked for', second, { view: { fov: 55 } });
      await go('as asked for before', first);
      return seen;
    },
    [describe(FIRST), describe(SECOND), photos([60], [20, 2256, 4000], [90])] as const,
  );
  expect(result).toEqual({
    'a panorama': [68, 0, 0, 100],
    'a photo elsewhere': [60, 0, 0, 70],
    'a photo after it': [20, 0, 0, 131],
    'a panorama again': [20, -48, 0, 100],
    'close up': [75, 15, 5, 40],
    'close up in the next photo': [105, 15, 5, 40],
    'close up in a panorama': [105, 37, 5, 40],
    'close up, elsewhere': [60, 0, 0, 70],
    'as asked for': [60, -8, 0, 55],
    'as asked for before': [60, -8, 0, 55],
  });
});

test('a photo that follows another fits a frame that changes', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async ([flat, next]) => {
    const { bench } = window;
    const { core } = bench;
    const box = document.getElementById('photo')!;
    const wide = [box.style.width, box.style.height] as const;
    const shape = async (width: string, height: string): Promise<number> => {
      Object.assign(box.style, { width, height });
      await bench.wait(100);
      return core.getView().fov;
    };
    const run = async (keepView: boolean): Promise<number[]> => {
      await bench.show(next!, { keepView, transition: 'cut' });
      return [core.getView().fov, await shape('300px', '600px'), await shape(...wide)];
    };
    await bench.show(flat!);
    const opened = await run(false);
    await bench.show(flat!);
    const stepped = await run(true);
    await bench.show(flat!);
    await core.setView({ fov: 50 });
    return { opened, stepped, zoomed: await run(true) };
  }, photos([60], [50]));
  expect(result.stepped).toEqual(result.opened);
  expect(result.opened[1]).toBeGreaterThan(result.opened[0]!);
  expect(result.zoomed).toEqual([50, 50, 50]);
});

test('images fade over, and what was seen before does not jump', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(
    async ([first, second]) => {
      const { bench } = window;
      await bench.show(first);
      await bench.core.setView({ bearing: 100, fov: 90 });
      await bench.core.preload(second);
      const before = await bench.pixel();
      const mark = bench.log.length;
      const start = performance.now();
      const shown = bench.show(second, { view: { bearing: 250 } });
      await bench.frame();
      await bench.frame();
      const at = await bench.pixel();
      await shown;
      return { before, at, after: await bench.pixel(), time: performance.now() - start, log: bench.log.slice(mark, mark + 1) };
    },
    [describe(FIRST), describe(SECOND)] as const,
  );
  expect(readPixel(result.before)!.u).toBeCloseTo(0.5 + 32 / 360, 1);
  expect(readPixel(result.at)?.u ?? 1).toBeGreaterThan(0.3);
  expect(readPixel(result.after)).toMatchObject({ code: pictureCode(SECOND) });
  expect(result.time).toBeGreaterThan(150);
  expect(result.log).toEqual([`load ${SECOND.id} base`]);
});

test('the latest call of show() wins, a signal ends one, and a failure is told once', async ({ page, network }) => {
  await open(page);
  const { world } = network;
  world.behave('crop', { delay: 150 });
  const codes = await page.evaluate(
    async ([first, second, third]) => {
      const { bench } = window;
      const { core } = bench;
      const early = bench.show(first);
      const late = bench.show(second);
      const results = [await early, await late, core.getImage()?.id];
      const controller = new AbortController();
      const cancelled = bench.show(third, { signal: controller.signal });
      setTimeout(() => controller.abort(), 30);
      results.push(await cancelled, core.getImage()?.id);
      results.push(await bench.show({} as ImageDescriptor), await bench.show({ id: 'x', projection: 'equirectangular' }));
      results.push(await bench.code(core.setView({ fov: NaN })));
      results.push(await bench.show({ url: '/tests/assets/nothing.png', projection: 'equirectangular' }));
      results.push(core.getImage()?.id, bench.log.filter((line) => line.startsWith('error')).join());
      return results;
    },
    [describe(FIRST), describe(SECOND), describe(THIRD)] as const,
  );
  expect(codes).toEqual([
    'superseded',
    'shown',
    String(SECOND.id),
    'aborted',
    String(SECOND.id),
    'invalid_options',
    'invalid_options',
    'invalid_options',
    'image_unavailable',
    String(SECOND.id),
    'error image_unavailable',
  ]);
});

test('far away from the screen and in a hidden page nothing is made and nothing is asked for', async ({ page, network }) => {
  await open(page);
  const made = await page.evaluate(
    async ([first, second]) => {
      const { bench } = window;
      bench.core.destroy();
      document.getElementById('photo')!.style.marginTop = '20000px';
      bench.open();
      bench.log.length = 0;
      const { made } = bench.contexts;
      void bench.show(first).then((code) => bench.log.push(code));
      void bench.code(bench.core.preload(second)).then((code) => bench.log.push(code));
      await bench.wait(700);
      return bench.contexts.made - made;
    },
    [describe(FIRST), describe(SECOND)] as const,
  );
  expect([made, network.requests.length]).toEqual([0, 0]);
  await page.evaluate(async (third) => {
    const { bench } = window;
    bench.hide(true);
    document.getElementById('photo')!.style.marginTop = '0';
    await bench.wait(300);
    void bench.code(bench.core.preload(third)).then((code) => bench.log.push(code));
    await bench.wait(400);
  }, describe(THIRD));
  expect(network.requests.length).toBe(0);
  const log = await page.evaluate(async (id) => {
    const { bench } = window;
    const before = bench.log.length;
    bench.hide(false);
    await bench.until(`load ${id} sharp`);
    const over = (): string[] => bench.log.filter((line) => /shown|done/.test(line)).sort();
    while (over().length < 3) await bench.wait(20);
    return [before, over()];
  }, FIRST.id);
  expect(log).toEqual([0, ['done', 'done', 'shown']]);
});

test('one window away from the screen an image loads, and farther away the next one waits', async ({ page, network }) => {
  await open(page);
  const near = await page.evaluate(
    async ([first, second]) => {
      const { bench } = window;
      document.getElementById('photo')!.style.marginTop = '900px';
      await bench.wait(100);
      return [await bench.show(first), await bench.show(second), bench.core.getImage()?.id];
    },
    [describe(FIRST), describe(SECOND)] as const,
  );
  expect(near).toEqual(['shown', 'shown', String(SECOND.id)]);
  await network.quiet();
  const before = network.requests.length;
  const far = await page.evaluate(async (third) => {
    const { bench } = window;
    document.getElementById('photo')!.style.marginTop = '20000px';
    await bench.wait(100);
    return [await Promise.race([bench.show(third), bench.wait(800)]), bench.core.getImage()?.id];
  }, describe(THIRD));
  expect(far).toEqual([undefined, String(SECOND.id)]);
  expect(network.requests.length).toBe(before);
});

test('a fade ends when nobody looks any more', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(
    async ([first, second]) => {
      const { bench } = window;
      await bench.show(first);
      await bench.core.preload(second);
      const shown = bench.show(second);
      await bench.wait(60);
      const during = bench.core.getImage()?.id;
      bench.hide(true);
      return [during, await Promise.race([shown, bench.wait(1000)])];
    },
    [describe(FIRST), describe(SECOND)] as const,
  );
  expect(result).toEqual([String(SECOND.id), 'shown']);
});

test('a listener that asks for the next image does not take back the one on screen', async ({ page }) => {
  await open(page);
  const codes = await page.evaluate(
    async ([first, second]) => {
      const { bench } = window;
      const { core } = bench;
      let next: Promise<string> | undefined;
      core.once('load', () => (next = bench.show(second, { transition: { walk: { bearing: 0, distance: 5 } } })));
      return [await bench.show(first), await next, core.getImage()?.id];
    },
    [describe(FIRST), describe(SECOND)] as const,
  );
  expect(codes).toEqual(['shown', 'shown', String(SECOND.id)]);
});

test('the view asked for at the start waits for the first image that comes up', async ({ page, network }) => {
  await open(page, { view: { fov: 50, pitch: 7 } });
  const { world } = network;
  world.behave('file', { delay: 400, fail: 404 });
  const url = world.fileUrl(FIRST);
  const previewUrl = world.cropUrl(FIRST, { x0: 0, y0: 0, x1: FIRST.width, y1: FIRST.height }, 128);
  const result = await page.evaluate(
    async ([broken, image]) => {
      const { bench } = window;
      const failed = bench.show(broken);
      await bench.until('load null preview');
      await bench.core.setView({ pitch: 9 });
      const codes = [await failed, await bench.show(image)];
      const { fov, pitch } = bench.core.getView();
      return { codes, fov, pitch };
    },
    [{ url, previewUrl, projection: 'equirectangular' }, describe(SECOND)] as const,
  );
  expect(result).toEqual({ codes: ['image_unavailable', 'shown'], fov: 50, pitch: 9 });
});

test('a plain file is shown with its preview first', async ({ page, network }) => {
  await open(page, { view: { fov: 90, pitch: 5 } });
  network.world.behave('file', { delay: 400 });
  const url = network.world.fileUrl(FIRST);
  const previewUrl = network.world.cropUrl(FIRST, { x0: 0, y0: 0, x1: FIRST.width, y1: FIRST.height }, 128);
  const result = await page.evaluate(
    async (image) => {
      const { bench } = window;
      const shown = bench.show(image);
      await bench.until('load null preview');
      const draft = bench.core.getView();
      await shown;
      await bench.wait(1500);
      return { log: bench.log, draft, view: bench.core.getView(), camera: bench.core.getImage()?.camera };
    },
    { url, previewUrl, projection: 'equirectangular' } as const,
  );
  expect(result.log).toEqual(['renderer ready', 'load null preview', 'load null base', 'load null sharp']);
  expect(result.draft).toMatchObject({ fov: 90, pitch: 5 });
  expect(result.view).toMatchObject({ fov: 90, pitch: 5, bearingAccuracy: 'none' });
  expect(result.camera!.width).toBe(result.camera!.height * 2);
});

test('an address is all it takes to show a picture', async ({ page, network }) => {
  await open(page, { view: { fov: 90 } });
  const { world } = network;
  const [panorama, photo] = [world.fileUrl(FIRST), world.fileUrl(PHOTO)];
  world.behave('file', { delay: 300 });
  const previewUrl = world.cropUrl(FIRST, { x0: 0, y0: 0, x1: FIRST.width, y1: FIRST.height }, 128);
  const result = await page.evaluate(
    async ([first, second]) => {
      const { bench } = window;
      const { core } = bench;
      const seen = [];
      for (const image of [first, second]) {
        let entered: unknown = 'not told';
        const code = await bench.show(image, { transition: 'cut', onEnter: () => (entered = core.getImage()) });
        const { camera, source } = core.getImage()!;
        seen.push({ code, camera, source, same: entered === core.getImage(), pixel: await bench.pixel() });
      }
      const copy = core.getImage()!;
      const again = await bench.show({ ...copy, id: 'copy', source: { ...copy.source!, key: 'copy' } });
      return { seen, again, log: bench.log };
    },
    [{ url: panorama, previewUrl }, { id: 'flat', url: photo, hfov: 95 }] as const,
  );
  const [first, second] = result.seen as [(typeof result.seen)[0], (typeof result.seen)[0]];
  expect([first.code, second.code, result.again]).toEqual(['shown', 'shown', 'shown']);
  expect([first.same, second.same]).toEqual([true, true]);
  expect(first.camera).toEqual({ projection: 'equirectangular', width: 4096, height: 2048 });
  expect(first.source).toMatchObject({ key: panorama, width: 4096, height: 2048, levels: [{ url: panorama, width: 4096, height: 2048 }] });
  expect(second.camera).toMatchObject({ projection: 'perspective', width: 4000, hfov: 95, hfovSource: 'measured' });
  expect(second.source!.key).toBe('flat');
  expect(readPixel(first.pixel)).toMatchObject({ code: pictureCode(FIRST) });
  expect(readPixel(second.pixel)).toMatchObject({ code: pictureCode(PHOTO) });
  expect(result.log.filter((line) => line.includes('preview') || line.startsWith('error'))).toEqual([]);
  expect(network.requests.some(({ url }) => url === previewUrl)).toBe(false);
});

test('a picture whose size is told only by its file is announced with its base', async ({ page, network }) => {
  await open(page);
  const { world } = network;
  world.behave('file', { delay: 900 });
  const previewUrl = world.cropUrl(FIRST, { x0: 0, y0: 0, x1: FIRST.width, y1: FIRST.height }, 128);
  const log = await page.evaluate(
    async ([open, stated]) => {
      const { bench } = window;
      const enter = (): void => void bench.log.push(`enter ${bench.core.getImage()!.source!.width}`);
      await bench.show(open, { onEnter: enter });
      bench.core.destroy();
      bench.open();
      await bench.show(stated, { onEnter: enter });
      return bench.log.filter((line) => /^(load|enter)/.test(line) && !line.includes('sharp'));
    },
    [
      { id: 'a', url: world.fileUrl(FIRST), previewUrl, projection: 'equirectangular' },
      { id: 'b', url: world.fileUrl(SECOND), previewUrl, camera: { projection: 'equirectangular', width: 4096, height: 2048 } },
    ] as const,
  );
  expect(log).toEqual(['load a preview', 'enter 4096', 'load a base', 'load b preview', 'enter 4096', 'load b base']);
});

test('only what is said about the picture on screen changes', async ({ page }) => {
  await open(page, { view: { bearing: 100, fov: 60 } });
  const result = await page.evaluate(
    async ([image, blind, other]) => {
      const { bench } = window;
      const { core } = bench;
      const look = (): number[] => [core.getView().bearing, core.getView().yaw].map(Math.round);
      const seen: Record<string, unknown> = {};
      await bench.show(blind);
      seen.blind = look();
      const before = await bench.pixel();
      await bench.until(`load ${image.id} sharp`);
      const mark = bench.log.length;
      const started = performance.now();
      await bench.show(image);
      seen.found = look();
      await bench.show({ ...image, bearing: 80 }, { keepView: true });
      seen.kept = look();
      await core.setView({ bearing: 120 });
      const turned = await bench.pixel();
      await bench.show({ ...image, bearing: 50, description: 'A street' });
      seen.turned = look();
      seen.time = performance.now() - started;
      const after = await bench.pixel();
      await bench.show({ ...image, bearing: 50 }, { view: { bearing: 200, pitch: 5 } });
      seen.asked = [...look(), Math.round(core.getView().pitch)];
      await bench.show({ ...image, bearing: 60 });
      seen.askedBefore = look();
      await bench.wait(400);
      const log = bench.log.slice(mark).filter((line) => !line.includes('sharp'));
      await bench.show(other, { transition: 'cut' });
      await bench.show({ ...other, bearing: 30 });
      seen.opened = look();
      return { seen, before, turned, after, log };
    },
    [describe(FIRST), describe(FIRST, null), describe(SECOND)] as const,
  );
  const { time, ...seen } = result.seen;
  expect(seen).toEqual({ blind: [100, 100], found: [100, 32], kept: [100, 20], turned: [90, 40], asked: [200, 150, 5], askedBefore: [200, 140], opened: [30, 0] });
  expect(result.log).toEqual([]);
  expect(Math.abs(readPixel(result.turned)!.u - readPixel(result.after)!.u)).toBeLessThan(0.01);
  expect(readPixel(result.before)!.code).toBe(pictureCode(FIRST));
});

test('a key belongs to the page unless somebody uses it', async ({ page }) => {
  await open(page);
  await page.evaluate(async (image) => {
    const { bench } = window;
    const { core } = bench;
    await bench.show(image);
    core.on('keyaction', ({ action, originalEvent }) => {
      bench.log.push(action);
      if (action === 'next') originalEvent.preventDefault();
    });
    addEventListener('keydown', ({ key }) => bench.log.push(`page ${key}`));
    core.focus();
    bench.log.length = 0;
  }, describe(FIRST));
  for (const key of ['PageDown', 'Escape', 'ArrowLeft', 'Home']) await page.keyboard.press(key);
  expect(await page.evaluate(() => window.bench.log.filter((line) => !line.startsWith('load')))).toEqual(['next', 'escape', 'page Escape']);
});

test('a key that a button of the scene has no use for is for the picture', async ({ page }) => {
  await open(page);
  await page.evaluate(async (image) => {
    const { bench } = window;
    const { core } = bench;
    await bench.show(image);
    core.setGroundMarkers([
      { id: 'ahead', bearing: 68, label: 'Go forward' },
      { id: 'back', bearing: 248, label: 'Go back' },
    ]);
    core.on('keyaction', ({ action }) => bench.log.push(action));
    core.on('groundmarkerclick', ({ marker }) => bench.log.push(marker.id));
  }, describe(FIRST));
  await page.getByRole('button', { name: 'Go forward' }).focus();
  const look = async (...keys: string[]): Promise<unknown> => {
    await page.evaluate(() => void (window.bench.log.length = 0));
    const before = await page.evaluate(() => window.bench.core.getView());
    for (const key of keys) await page.keyboard.press(key);
    await page.waitForTimeout(400);
    return page.evaluate(({ bearing, pitch, fov }) => {
      const { core, log } = window.bench;
      const now = core.getView();
      const active = document.activeElement!;
      return [now.bearing === bearing, now.pitch > pitch, now.fov < fov, (active.shadowRoot?.activeElement ?? active).textContent, log.filter((line) => !line.startsWith('load'))];
    }, before);
  };
  expect(await look('PageDown')).toEqual([true, false, false, 'Go forward', ['next']]);
  expect(await look('+')).toEqual([true, false, true, 'Go forward', []]);
  expect(await look('Shift+ArrowUp')).toEqual([true, true, false, 'Go forward', []]);
  expect(await look('ArrowRight', 'Enter', ' ')).toEqual([true, false, false, 'Go back', ['back', 'back']]);
});

test('two presses on the picture are a pair, and two on a marker are not', async ({ page }) => {
  await open(page);
  await page.evaluate(async (image) => {
    const { bench } = window;
    const { core, parts } = bench;
    await bench.show(image);
    core.setGroundMarkers([{ id: 'ahead', bearing: 68, label: 'Go forward' }]);
    core.on('sceneclick', () => bench.log.push('press'));
    core.on('groundmarkerclick', ({ marker }) => bench.log.push(marker.id));
    parts.onPair(() => bench.log.push('pair'));
    await bench.wait(300);
    bench.log.length = 0;
  }, describe(FIRST));
  const fov = (): Promise<number> => page.evaluate(() => Math.round(window.bench.core.getView().fov));
  const clicks = { clickCount: 2, delay: 10 };
  await page.mouse.click(320, 100, clicks);
  await page.waitForTimeout(500);
  expect(await fov()).toBe(70);
  await page.evaluate(() => window.bench.core.setView({ fov: 100 }));
  await page.waitForTimeout(300);
  const box = await page.evaluate(() => {
    const { core } = window.bench;
    const { width, height } = core.getView();
    const { stage } = window.bench.parts;
    for (let y = height - 1; y > 0; y -= 4) if (stage.hitTest(width / 2, y)) return { x: width / 2, y: y - 6 };
    return null;
  });
  await page.mouse.click(box!.x, box!.y, clicks);
  await page.waitForTimeout(500);
  expect(await fov()).toBe(100);
  expect(await page.evaluate(() => window.bench.log.filter((line) => !line.startsWith('load')))).toEqual(['press', 'press', 'pair', 'ahead', 'ahead']);
});

test('an arrow keeps its place while the view jumps to a photo that looks another way', async ({ page }) => {
  await open(page);
  const seen = await page.evaluate(async (image) => {
    const { bench } = window;
    const { core, parts } = bench;
    const camera = { projection: 'perspective', width: 4000, height: 2256, hfov: 70, hfovSource: 'table' } as const;
    const ahead = { id: 'ahead', kind: 'next', distance: 8, label: 'Go forward' } as const;
    const middle = (): number => {
      const { width, height } = core.getView();
      const at: number[] = [];
      for (let y = 0; y < height; y += 6) for (let x = 0; x < width; x += 4) if (parts.stage.hitTest(x, y)) at.push(x);
      return at.length ? (Math.min(...at) + Math.max(...at)) / 2 : NaN;
    };
    await bench.show({ ...image, camera });
    core.setGroundMarkers([{ ...ahead, bearing: 158 }]);
    await bench.wait(400);
    const before = middle();
    await bench.show({ ...image, id: 'bend', url: '/tests/assets/pano/base.png', source: undefined, camera, bearing: 172 }, { transition: 'cut', keepView: true });
    await bench.wait(200);
    const between = middle();
    core.setGroundMarkers([{ ...ahead, bearing: 172 }]);
    await bench.wait(500);
    return [before, between, middle()].map((x) => Math.round(x - before));
  }, describe(PHOTO, 158));
  expect(Math.abs(seen[1]!)).toBeLessThanOrEqual(4);
  expect(Math.abs(seen[2]!)).toBeLessThanOrEqual(4);
});

test('a flat photo opens whole and ends the view at its edges', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { bench } = window;
    const { core } = bench;
    await bench.show({ ...image, camera: { projection: 'perspective', width: 4000, height: 2256, hfov: 70, hfovSource: 'table' } });
    const opened = core.getView();
    const corners = [await bench.pixel(0.02, 0.5), await bench.pixel(0.5, 0.5)];
    await core.setView({ bearing: 250, pitch: 80, fov: 300 });
    const { yaw, pitch, fov, maxFov } = core.getView();
    return { opened, corners, yaw, pitch, fov, maxFov, ground: core.unproject({ x: 320, y: 340 })?.ground };
  }, describe(PHOTO, 158));
  expect(result.opened.hfov).toBeGreaterThanOrEqual(69.9);
  expect(result.opened.vfov).toBeGreaterThan(43);
  expect(result.corners[1]![3]).toBe(255);
  expect(result.yaw).toBeCloseTo(35, 0);
  expect(result.pitch).toBeLessThan(23);
  expect(result.fov).toBeCloseTo(result.maxFov, 6);
  expect(result.maxFov).toBeCloseTo(84, 0);
});

test('a flat photo has straight edges in a tall frame', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { bench } = window;
    const { core } = bench;
    Object.assign(document.querySelector<HTMLElement>('#photo')!.style, { width: '195px', height: '422px' });
    while (core.getView().height !== 422) await bench.wait(20);
    const { width, height } = core.getView();
    await bench.show({ ...image, camera: { projection: 'perspective', width: 4000, height: 3000, hfov: 100, hfovSource: 'table' } });
    const corner = (u: number, v: number): { x: number; y: number } | null => core.project({ space: 'image', u, v });
    return { width, height, view: core.getView(), left: [0, 0.25, 0.5, 0.75, 1].map((v) => corner(0, v)!), top: [0, 0.5, 1].map((u) => corner(u, 0)!) };
  }, describe(PHOTO, 158));
  expect(result.height).toBeGreaterThan(result.width);
  expect(result.view.flat).toBe(true);
  expect(result.view.fov).toBeGreaterThan(130);
  for (const { x } of result.left) expect(Math.abs(x)).toBeLessThan(0.5);
  for (const { y } of result.top) expect(Math.abs(y - result.top[0]!.y)).toBeLessThan(0.5);
});

test('points of the screen and places of the world go back and forth', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { bench } = window;
    const { core } = bench;
    const none = [core.project({ space: 'image', u: 0.5, v: 0.5 }), core.unproject({ x: 10, y: 10 })?.accuracy];
    await bench.show({ ...image, pose: { cameraHeight: 2, hiddenBelow: 60 } });
    await core.setView({ pitch: -20, fov: 90 });
    const there = core.unproject({ x: 400, y: 200 })!;
    const down = core.unproject({ x: 320, y: 180 })!;
    await core.setView({ pitch: -80 });
    const carrier = core.unproject({ x: 320, y: 180 })!;
    const flat = async (hfovSource: 'table' | 'stored'): Promise<unknown> => {
      await bench.show({ ...image, id: hfovSource, camera: { projection: 'perspective', width: 7680, height: 3840, hfov: 90, hfovSource } }, { transition: 'cut' });
      return core.unproject({ x: 320, y: 340 })!.ground;
    };
    const photos = [await flat('table'), await flat('stored')].map(Boolean);
    await bench.show({ ...image, pose: { cameraHeight: 2 } }, { view: { fov: 90, pitch: -20 }, transition: 'cut' });
    await core.setView({ pitch: -3 });
    const far = core.unproject({ x: 320, y: 180 })!.ground;
    await core.setView({ pitch: -20 });
    return {
      none,
      photos,
      far,
      there,
      down,
      carrier: carrier.ground,
      outside: core.unproject({ x: 700, y: 10 }),
      back: [
        core.project({ space: 'image', ...there.image! }),
        core.project({ space: 'sphere', ...there.sphere }),
        core.project({ space: 'geo', lngLat: there.ground!.lngLat! }),
      ],
      behind: core.project({ space: 'image', u: 0, v: 0.5 }),
    };
  }, describe(FIRST));
  expect(result.none).toEqual([null, 'none']);
  expect(result.there.accuracy).toBe('approximate');
  expect(result.down.pitch).toBeCloseTo(-20, 6);
  expect(result.down.bearing).toBeCloseTo(68, 6);
  expect(result.down.ground!.distance).toBeCloseTo(2 / Math.tan((20 * Math.PI) / 180), 6);
  expect(result.carrier).toBeNull();
  expect(result.far).toBeNull();
  expect(result.photos).toEqual([true, false]);
  expect(result.outside).toBeNull();
  for (const point of result.back) {
    expect(point!.x).toBeCloseTo(400, 1);
    expect(point!.y).toBeCloseTo(200, 1);
  }
  expect(result.behind).toBeNull();
});

test('zooming keeps to the limits and tells about every step once per frame', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { bench } = window;
    const { core } = bench;
    await bench.show(image);
    const events: { moving: boolean; reason: string; fov: number }[] = [];
    let frames = 0;
    const count = (): void => {
      frames++;
      requestAnimationFrame(count);
    };
    requestAnimationFrame(count);
    core.on('view', ({ moving, reason, fov }) => events.push({ moving, reason, fov }));
    core.zoomIn();
    await bench.wait(500);
    const once = core.getView().fov;
    for (let i = 0; i < 12; i++) {
      core.zoomIn();
      await bench.wait(300);
    }
    return { events, frames, once, view: core.getView() };
  }, describe(FIRST));
  expect(result.once).toBeCloseTo(70, 6);
  expect(result.view.fov).toBeCloseTo(result.view.minFov, 6);
  expect(result.view.minFov).toBeCloseTo((2 * Math.atan(320 / (3 * (7680 / (2 * Math.PI)))) * 180) / Math.PI, 1);
  expect(result.events.length).toBeLessThanOrEqual(result.frames + 1);
  expect(result.events[result.events.length - 1]).toMatchObject({ moving: false });
});

test('every zoom step counts, also when they come faster than they are shown', async ({ page }) => {
  await open(page);
  const fovs = await page.evaluate(async (image) => {
    const { bench } = window;
    const { core } = bench;
    await bench.show(image);
    core.zoomIn();
    core.zoomIn();
    await bench.wait(100);
    core.zoomIn();
    await bench.wait(1200);
    const near = core.getView().fov;
    core.zoomOut();
    await bench.wait(50);
    await core.setView({ fov: 60 });
    core.zoomOut();
    await bench.wait(1200);
    return [near, core.getView().fov];
  }, describe(FIRST));
  expect(fovs[0]).toBeCloseTo(34.3, 6);
  expect(fovs[1]).toBeCloseTo(60 / 0.7, 6);
});

test('a photo that was opened out of sight is whole when its container gets a size', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { bench } = window;
    bench.core.destroy();
    const box = document.getElementById('photo')!;
    box.style.display = 'none';
    bench.open();
    const { core } = bench;
    const shown = bench.show({ ...image, camera: { projection: 'perspective', width: 4000, height: 3000, hfov: 70, hfovSource: 'table' } });
    await bench.wait(200);
    box.style.display = '';
    await shown;
    await bench.wait(100);
    const opened = core.getView();
    box.style.width = '300px';
    await bench.wait(100);
    const narrow = core.getView();
    await core.setView({ fov: 30 });
    box.style.width = '640px';
    await bench.wait(100);
    return { opened, narrow, kept: core.getView().fov };
  }, describe(PHOTO, 158));
  for (const { hfov, vfov } of [result.opened, result.narrow]) {
    expect(hfov).toBeGreaterThanOrEqual(69.9);
    expect(vfov).toBeGreaterThanOrEqual(55.3);
    expect(Math.min(hfov - 70, vfov - 55.4)).toBeLessThan(0.2);
  }
  expect(result.kept).toBe(30);
});

test('the size follows the container, and a page without a layout is told about', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { bench } = window;
    const { core } = bench;
    await bench.show(image);
    const sizes: number[][] = [];
    core.on('resize', ({ width, height }) => sizes.push([width, height]));
    core.container.style.width = '300px';
    await bench.wait(100);
    const canvas = document.querySelector('canvas')!;
    const small = [canvas.width, canvas.height];
    core.destroy();
    document.getElementById('photo')!.style.height = '0';
    bench.open();
    await core.ready;
    await bench.wait(50);
    return { sizes, small, log: bench.log.slice(-2) };
  }, describe(FIRST));
  expect(result).toEqual({ sizes: [[300, 360]], small: [300, 360], log: ['destroy', 'error zero_size'] });
});

test.describe('on a dense screen', () => {
  test.use({ deviceScaleFactor: 3 });

  test('the drawing buffer keeps to the ratio that is allowed', async ({ page }) => {
    await open(page);
    await page.evaluate((image) => window.bench.show(image), describe(FIRST));
    const size = (): Promise<number[]> =>
      page.evaluate(() => {
        const { width, height } = document.querySelector('canvas')!;
        return [width, height, window.bench.core.getView().pixelRatio];
      });
    expect(await size()).toEqual([1280, 720, 2]);
    await page.evaluate(() => window.bench.core.setOptions({ maxPixelRatio: 1 }));
    await expect.poll(size).toEqual([640, 360, 1]);
    await page.evaluate(() => window.bench.core.setOptions({ maxPixelRatio: undefined }));
    await expect.poll(size).toEqual([1280, 720, 2]);
  });
});

test('a picture comes back after the context was lost', async ({ page }) => {
  await open(page, { view: { fov: 40 } });
  const result = await page.evaluate(async (image) => {
    const { bench } = window;
    await bench.show(image);
    await bench.until(`load ${image.id} sharp`);
    const before = await bench.pixel();
    const loss = document.querySelector('canvas')!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
    loss.loseContext();
    await bench.until('renderer lost');
    const mark = bench.log.length;
    loss.restoreContext();
    await bench.until(`load ${image.id} sharp`, mark);
    return { before, after: await bench.pixel(), log: bench.log.slice(mark) };
  }, describe(FIRST));
  expect(result.after).toEqual(result.before);
  expect(result.log).toEqual(['renderer restored', `load ${FIRST.id} sharp`]);
});

test('when no context can be kept, a plain picture takes over and nothing stays pending', async ({ page }) => {
  await open(page, { deviceClass: 'low' });
  const result = await page.evaluate(
    async (image) => {
      const { bench } = window;
      const { core } = bench;
      await bench.show(image);
      const turned = bench.code(core.setView({ bearing: 90 }, { duration: 60_000 }));
      const lose = (): void => bench.parts.renderer.canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
      lose();
      await bench.until('renderer restored');
      lose();
      const mark = bench.log.length;
      await bench.until('load plain base', mark);
      const picture = document.querySelector('img')!;
      return {
        turned: await turned,
        bearing: core.getView().bearing,
        canvases: document.querySelectorAll('canvas').length,
        src: new URL(picture.src).pathname,
        next: await bench.show({ ...image, id: 'other' }),
        id: core.getImage()?.id,
      };
    },
    { id: 'plain', url: '/tests/assets/pano/base.png', projection: 'equirectangular' } as const,
  );
  expect(result).toEqual({ turned: 'done', bearing: 90, canvases: 0, src: '/tests/assets/pano/base.png', next: 'shown', id: 'other' });
});

test('without WebGL 2 the viewer shows a plain picture', async ({ page }) => {
  await openPlain(page);
  const result = await page.evaluate(
    async (image) => {
      const { bench } = window;
      const shown = await bench.show(image);
      const picture = document.querySelector('img')!;
      return {
        shown,
        log: bench.log,
        width: picture.naturalWidth,
        alt: picture.alt,
        text: document.querySelector('[role=img]')!.getAttribute('aria-label'),
        cors: picture.crossOrigin,
        canvases: document.querySelectorAll('canvas').length,
        id: bench.core.getImage()?.id,
        snapshot: await bench.code(bench.core.snapshot()),
        turned: await Promise.race([bench.code(bench.core.setView({ bearing: 40 }, { duration: 100 })), bench.wait(1000)]),
        bearing: bench.core.getView().bearing,
      };
    },
    { id: 'plain', url: '/tests/assets/pano/base.png', projection: 'equirectangular', description: 'A street' } as const,
  );
  expect(result).toEqual({
    shown: 'shown',
    log: ['renderer static', 'error webgl2_unavailable', 'load plain base'],
    width: 512,
    alt: '',
    text: 'A street',
    cors: 'anonymous',
    canvases: 0,
    id: 'plain',
    snapshot: 'unsupported',
    turned: 'done',
    bearing: 40,
  });
});

test('without WebGL 2 as well a wrong description is a matter of the caller', async ({ page }) => {
  await openPlain(page);
  const image = describe(FIRST);
  const result = await page.evaluate(async (wrong) => [await window.bench.show(wrong), window.bench.log], { ...image, source: { ...image.source!, poster: undefined, width: 0 } });
  expect(result).toEqual(['invalid_options', ['renderer static', 'error webgl2_unavailable']]);
});

test('without WebGL 2 as well an image is complete, and is told once', async ({ page }) => {
  await openPlain(page);
  const result = await page.evaluate(async () => {
    const { bench } = window;
    const [url, previewUrl] = ['/tests/assets/pano/file.png', '/tests/assets/pano/base.png'];
    const seen = [];
    for (const image of [{ id: 'a', url, previewUrl }, { id: 'a', url, previewUrl, bearing: 40 }, { id: 'b', url, previewUrl, camera: { projection: 'equirectangular', width: 5000, height: 2500 } as const }]) {
      await bench.show(image);
      const { camera, source, bearing } = bench.core.getImage()!;
      seen.push([new URL(document.querySelector('img')!.src).pathname.split('/').pop(), camera!.projection, source!.width, bearing]);
    }
    return { seen, natural: document.querySelector('img')!.naturalWidth, log: bench.log.filter((line) => line.startsWith('load')) };
  });
  expect(result.seen.map(([file, , , bearing]) => [file, bearing])).toEqual([['file.png', undefined], ['file.png', 40], ['base.png', undefined]]);
  expect(result.seen[2]).toEqual(['base.png', 'equirectangular', 5000, undefined]);
  expect(result.seen[0]![2]).toBeGreaterThan(result.natural);
  expect(result.log).toEqual(['load a base', 'load b base']);
});

test('17 viewers in a row leave nothing behind', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { bench } = window;
    const shown: string[] = [];
    bench.core.destroy();
    for (let i = 0; i < 17; i++) {
      bench.open();
      shown.push(await bench.show(image));
      const pending = bench.code(bench.core.setView({ bearing: 5 }, { duration: 1000 }));
      bench.core.destroy();
      bench.core.destroy();
      shown.push(await pending);
    }
    await bench.wait(200);
    return {
      shown,
      contexts: bench.contexts,
      children: document.getElementById('photo')!.childElementCount,
      errors: bench.log.filter((line) => line.startsWith('error')),
      late: await bench.show(image),
    };
  }, describe(FIRST));
  expect(result.shown).toEqual(new Array(17).fill(['shown', 'destroyed']).flat());
  expect(result.contexts.open).toBe(0);
  expect(result.contexts.made).toBe(1);
  expect(result.children).toBe(0);
  expect(result.errors).toEqual([]);
  expect(result.late).toBe('destroyed');
});

test('an image is shown once it is on screen, also when the context is lost on the way', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(
    async ([first, second]) => {
      const { bench } = window;
      await bench.show(first);
      const lose = (): void => bench.parts.renderer.canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
      lose();
      const mark = bench.log.length;
      const shown = bench.show(second).then((code) => bench.log.push(code));
      await shown;
      return { log: bench.log.slice(mark).filter((line) => !line.includes('sharp')), pixel: await bench.pixel(), id: bench.core.getImage()?.id };
    },
    [describe(FIRST), describe(SECOND)] as const,
  );
  expect(result.log).toEqual(['renderer lost', 'renderer restored', `load ${SECOND.id} base`, 'shown']);
  expect(readPixel(result.pixel)).toMatchObject({ code: pictureCode(SECOND) });
  expect(result.id).toBe(String(SECOND.id));
});

test('numbers that are none are refused, and leave the viewer as it was', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { bench } = window;
    const { core } = bench;
    const flat = { projection: 'perspective', width: 400, height: 300, hfov: 60, hfovSource: 'table' } as const;
    const bad: ImageDescriptor[] = [
      { ...image, bearing: NaN },
      { ...image, bearing: '68' as unknown as number },
      { ...image, pose: { pitch: NaN } },
      { ...image, pose: { bearing: Infinity } },
      { ...image, camera: { ...flat, hfov: NaN } },
      { ...image, camera: { ...flat, hfov: 180 } },
      { ...image, camera: { ...flat, width: 0 } },
      { ...image, camera: { ...flat, k1: NaN } },
    ];
    const codes = [];
    for (const one of bad) codes.push(await bench.show(one), await bench.code(core.preload(one)));
    await bench.show({ ...image, pose: { bearing: null } });
    const before = core.getView();
    core.setOptions({ minFov: NaN, maxFov: NaN, maxScale: NaN, maxPixelRatio: NaN, memoryBudget: NaN });
    await bench.wait(100);
    const thrown = (['minFov', 'maxPixelRatio', 'memoryBudget'] as const).map((name) => {
      try {
        bench.open({ [name]: NaN });
        return null;
      } catch (error) {
        return (error as { code: string }).code;
      }
    });
    return { codes: [...new Set(codes)], same: JSON.stringify(before) === JSON.stringify(core.getView()), thrown };
  }, describe(FIRST));
  expect(result).toEqual({ codes: ['invalid_options'], same: true, thrown: new Array(3).fill('invalid_options') });
});

test('a viewer that is hidden for a while keeps its zoom', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { bench } = window;
    const { core } = bench;
    const box = document.getElementById('photo')!;
    box.style.height = '200px';
    await bench.show({ ...image, camera: { projection: 'perspective', width: 4000, height: 3000, hfov: 70, hfovSource: 'table' } });
    await core.setView({ fov: 150 });
    const sizes: number[] = [];
    core.on('resize', ({ width }) => sizes.push(width));
    const before = core.getView().fov;
    box.style.display = 'none';
    await bench.wait(200);
    const hidden = core.getView().fov;
    box.style.display = '';
    await bench.wait(200);
    return { before, hidden, after: core.getView().fov, sizes };
  }, describe(PHOTO, 158));
  expect(result.before).toBeGreaterThan(115);
  expect([result.hidden, result.after]).toEqual([result.before, result.before]);
  expect(result.sizes).toEqual([]);
});

test('a preload is given up only when nobody waits for it any more', async ({ page, network }) => {
  await open(page);
  network.world.behave('crop', { delay: 200 });
  const result = await page.evaluate(
    async ([first, second, third]) => {
      const { bench } = window;
      const { core } = bench;
      const [one, other] = [new AbortController(), new AbortController()];
      const codes = [bench.code(core.preload(first, one)), bench.code(core.preload(first)), bench.code(core.preload(second, other))];
      await bench.wait(50);
      one.abort();
      other.abort();
      codes.push(bench.show(first));
      const replaced = bench.code(core.preload(first));
      await bench.wait(20);
      codes.push(bench.show(third), replaced);
      const signal = { count: 0, aborted: false, addEventListener: () => signal.count++, removeEventListener: () => signal.count-- };
      const done = await Promise.all(codes);
      const late = bench.code(core.preload(second, { signal: signal as unknown as AbortSignal }));
      core.destroy();
      return [...done, await late, signal.count];
    },
    [describe(FIRST), describe(SECOND), describe(THIRD)] as const,
  );
  expect(result).toEqual(['aborted', 'done', 'aborted', 'superseded', 'shown', 'done', 'destroyed', 0]);
});

test('a repeated call during a fade corrects the image on its way in', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(
    async ([first, second]) => {
      const { bench } = window;
      const { core } = bench;
      await bench.show(first);
      await core.preload(second);
      const mark = bench.log.length;
      const start = performance.now();
      const shown = [bench.show(second, { keepView: true })];
      while (core.getImage()?.id !== second.id) await bench.wait(5);
      const yaw = core.getView().yaw;
      shown.push(bench.show({ ...second, bearing: 60 }, { keepView: true }));
      await bench.wait(20);
      const during = core.getView();
      const codes = await Promise.all(shown);
      const time = performance.now() - start;
      return { codes, time, kept: [Math.round(yaw), Math.round(during.yaw), Math.round(during.bearing)], pixel: await bench.pixel(), log: bench.log.slice(mark).filter((line) => !line.includes('sharp')) };
    },
    [describe(FIRST), describe(SECOND, 70)] as const,
  );
  expect(result.codes).toEqual(['superseded', 'shown']);
  expect(result.time).toBeGreaterThan(150);
  expect(result.kept).toEqual([-2, -2, 58]);
  expect(result.log).toEqual([`load ${SECOND.id} base`]);
  expect(readPixel(result.pixel)!.u).toBeCloseTo(0.5 - 2 / 360, 1);
});

const WALK = { walk: { bearing: 68, distance: 3 } };

test('a walk takes its time, hides what is drawn over the picture and leaves the image where a fade does', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(
    async ([first, second, transition]) => {
      const { bench } = window;
      const { core, parts } = bench;
      await bench.show(first);
      await core.preload(second);
      bench.pace(() => 1000 / 60);
      const layer = new bench.CustomLayer({ draw: () => void bench.log.push('drawn') });
      core.addOverlay(layer);
      const states: Parameters<typeof parts.renderer.setTransition>[0][] = [];
      const walking: boolean[] = [];
      const { setTransition } = parts.renderer;
      parts.renderer.setTransition = (state) => {
        states.push(state);
        setTransition(state);
      };
      parts.renderer.onFrame((frame) => walking.push(frame.walking));
      await bench.wait(400);
      bench.log.length = walking.length = 0;
      const start = performance.now();
      const shown = await bench.show(second, { keepView: true, transition });
      const time = performance.now() - start;
      let arrival = -1;
      while (arrival < 0 || !bench.log.includes('drawn', arrival)) {
        await bench.wait(20);
        arrival = bench.log.findIndex((line) => line.startsWith('load '));
      }
      await bench.wait(200);
      const [onTheWay, after] = [bench.log.slice(0, arrival), bench.log.slice(arrival)].map((lines) => lines.filter((line) => line === 'drawn').length);
      return { shown, time, states, walking, onTheWay, after, pixel: await bench.pixel(), bearing: core.getView().bearing };
    },
    [describe(FIRST), describe(SECOND), WALK] as const,
  );
  expect(result.shown).toBe('shown');
  expect(result.time).toBeGreaterThan(200);
  const states = result.states.filter((state) => state !== null);
  expect(result.states[result.states.length - 1]).toBeNull();
  expect(states[0]).toMatchObject({ mix: 0, offsetA: [0, 0, 0], cameraHeight: 2, farRadius: 16 });
  for (const { mix, offsetA, offsetB } of states) {
    const [gone, left] = [offsetA, offsetB].map((offset) => Math.hypot(...offset)) as [number, number];
    expect(gone + left).toBeCloseTo(3, 6);
    if (gone) expect((Math.atan2(offsetA[0], offsetA[2]) * 180) / Math.PI).toBeCloseTo(68, 6);
    const part = Math.min(1, Math.max(0, (gone / 3 - 0.15) / 0.7));
    expect(mix).toBeCloseTo(6 * part ** 5 - 15 * part ** 4 + 10 * part ** 3, 6);
  }
  expect(states.length).toBeGreaterThan(21);
  expect(states.length).toBeLessThan(29);
  expect(result.walking[0]).toBe(true);
  expect(result.onTheWay).toBeLessThan(3);
  expect(result.after).toBeGreaterThan(0);
  expect(readPixel(result.pixel)).toMatchObject({ code: pictureCode(SECOND) });
  expect(result.bearing).toBeCloseTo(68, 6);
});

test('a walk of 25 m has a larger sphere, and a step that is no walk fades', async ({ page }) => {
  await open(page);
  const radii = await page.evaluate(
    async ([panorama, second, unknown, [flat, bend, corner, other]]) => {
      const { bench } = window;
      const { core, parts } = bench;
      let first = panorama;
      const seen: Record<string, number | null> = {};
      bench.pace(() => 1000 / 60);
      const { setTransition } = parts.renderer;
      let radius: number | null = null;
      parts.renderer.setTransition = (state) => {
        if (state) radius = state.farRadius;
        setTransition(state);
      };
      const go = async (name: string, image: ImageDescriptor | undefined, distance: number, view = {}): Promise<void> => {
        await bench.show(first, { transition: 'cut' });
        await core.preload(image!);
        radius = null;
        await bench.show(image!, { keepView: true, view, transition: { walk: { bearing: 68, distance } } });
        seen[name] = radius;
      };
      await go('long', second, 25);
      await go('too long', second, 26);
      await go('too short', second, 1);
      await go('no direction', unknown, 5);
      await go('another camera', flat, 5);
      await go('a turned view', second, 5, { bearing: 120 });
      await go('a zoomed view', second, 5, { fov: 50 });
      first = flat!;
      await go('a photo in a bend', bend, 5);
      await go('a photo round a corner', corner, 5);
      await go('a photo of another shape', other, 5);
      core.setOptions({ reducedMotion: true });
      await go('no motion', bend, 5);
      return seen;
    },
    [describe(FIRST), describe(SECOND), describe(SECOND, null), photos([60], [40], [100], [60, 2256, 4000])] as const,
  );
  expect(radii).toEqual({
    long: 32.5,
    'too long': 0,
    'too short': 0,
    'no direction': 0,
    'another camera': 0,
    'a turned view': 0,
    'a zoomed view': 0,
    'a photo in a bend': 16,
    'a photo round a corner': 0,
    'a photo of another shape': 0,
    'no motion': 0,
  });
});

test('on a device that could not keep up images are cut, not faded', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(
    async ([first, second, third, transition]) => {
      const { bench } = window;
      const { core, parts } = bench;
      await bench.show(first);
      await core.preload(second);
      await core.preload(third);
      const { setTransition } = parts.renderer;
      let states = 0;
      parts.renderer.setTransition = (state) => {
        if (state) states++;
        setTransition(state);
      };
      const period = 1000 / 60;
      bench.pace((width) => Math.ceil((38 * (width / 640) ** 2) / period) * period);
      const seen = [];
      for (let i = 0; i < 12; i++) {
        states = 0;
        await bench.show(i % 2 ? first : second, { transition: i % 3 ? 'fade' : transition });
        seen.push(states > 0);
      }
      return seen;
    },
    [describe(FIRST), describe(SECOND), describe(THIRD), WALK] as const,
  );
  expect(result[0]).toBe(true);
  expect(result.slice(-3)).toEqual([false, false, false]);
});

test('without motion a view is reached at once', async ({ page }) => {
  await open(page, { reducedMotion: true });
  const bearing = await page.evaluate(async (image) => {
    const { core } = window.bench;
    await window.bench.show(image);
    void core.setView({ bearing: 200 }, { duration: 5000 });
    return core.getView().bearing;
  }, describe(FIRST));
  expect(bearing).toBe(200);
});

test('a fade to a picture of another field of view leaves the old one where it was', async ({ page }) => {
  await open(page, { view: { fov: 100 } });
  const result = await page.evaluate(
    async ([first, photo]) => {
      const { bench } = window;
      const { core } = bench;
      await bench.show(first);
      await core.setView({ bearing: 75, pitch: 5 });
      await core.preload(photo);
      const at = async (): Promise<number[][]> => [await bench.pixel(0.1, 0.5), await bench.pixel(0.5, 0.5), await bench.pixel(0.9, 0.2)];
      const before = await at();
      bench.pace(() => 0);
      await bench.wait(100);
      void bench.show(photo);
      await bench.wait(100);
      const { fov } = core.getView();
      return { before, during: await at(), fov, id: core.getImage()?.id };
    },
    [describe(FIRST), { ...describe(PHOTO, 158), camera: { projection: 'perspective', width: 4000, height: 2256, hfov: 40, hfovSource: 'table' } }] as const,
  );
  expect(result.id).toBe(String(PHOTO.id));
  expect(result.fov).toBeLessThan(60);
  result.during.forEach((pixel, i) => {
    const [now, before] = [readPixel(pixel)!, readPixel(result.before[i]!)!];
    expect(Math.hypot(now.u - before.u, now.v - before.v)).toBeLessThan(0.02);
  });
});

test('a snapshot has the size, the kind and the parts that were asked for', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { bench } = window;
    const { core } = bench;
    const none = await bench.code(core.snapshot());
    await bench.show(image);
    await core.setView({ pitch: 5, bearing: 80 });
    core.addOverlay(new bench.CustomLayer({
      draw(ctx) {
        ctx.fillStyle = 'rgb(255, 0, 255)';
        ctx.fillRect(100, 50, 40, 40);
      },
    }));
    const read = async (options: Parameters<typeof core.snapshot>[0], ...points: [number, number][]) => {
      const blob = await core.snapshot(options);
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      Object.assign(canvas, { width: bitmap.width, height: bitmap.height });
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0);
      return { type: blob.type, size: [bitmap.width, bitmap.height], pixels: points.map(([x, y]) => [...ctx.getImageData(Math.floor(x * bitmap.width), Math.floor(y * bitmap.height), 1, 1).data]) };
    };
    const same: [number, number][] = [[0.1, 0.9], [0.5, 0.5], [0.9, 0.1], [120 / 640, 70 / 360]];
    const png = await read({ type: 'image/png' }, ...same);
    const screen = [await bench.pixel(0.5, 0.5)];
    const bare = await read({ type: 'image/png', overlays: false, width: 1280 }, ...same);
    const signed = await read({ type: 'image/png', overlays: false, attribution: 'Somebody, 2026, a licence of theirs' });
    const plain = await read({ type: 'image/png', overlays: false });
    const count = async (options: Parameters<typeof core.snapshot>[0]): Promise<number> => (await core.snapshot(options)).size;
    return {
      none,
      jpeg: await read({}),
      png,
      screen,
      bare,
      signed: signed.size.join() === plain.size.join() && (await count({ type: 'image/png', overlays: false, attribution: 'Somebody' })) !== (await count({ type: 'image/png', overlays: false })),
      tall: (await read({ height: 720 })).size,
      square: (await read({ width: 300, height: 300 })).size,
      huge: (await read({ width: 9000 })).size,
      upright: (await read({ width: 3000, height: 12_000 })).size,
      small: (await read({ quality: 0.1 })).type,
      lighter: (await count({ quality: 0.1 })) < (await count({ quality: 1 })),
      bad: [await bench.code(core.snapshot({ width: 0 })), await bench.code(core.snapshot({ height: NaN }))],
      canvases: document.querySelectorAll('canvas').length,
    };
  }, describe(FIRST));
  expect(result.none).toBe('not_ready');
  expect(result.jpeg).toMatchObject({ type: 'image/jpeg', size: [640, 360] });
  expect(result.png).toMatchObject({ type: 'image/png', size: [640, 360] });
  expect(result.png.pixels[3]).toEqual([255, 0, 255, 255]);
  result.png.pixels[1]!.forEach((value, i) => expect(Math.abs(value - result.screen[0]![i]!)).toBeLessThanOrEqual(3));
  expect(result.bare.size).toEqual([1280, 720]);
  expect(result.bare.pixels[3]![2]).toBeLessThan(250);
  expect(readPixel(result.bare.pixels[1]!)).toMatchObject({ code: pictureCode(FIRST) });
  expect(result.signed).toBe(true);
  expect(result.tall).toEqual([1280, 720]);
  expect(result.square).toEqual([300, 300]);
  expect(result.huge).toEqual([4096, 2304]);
  expect(result.upright).toEqual([1024, 4096]);
  expect(result.lighter).toBe(true);
  expect(result.bad).toEqual(['invalid_options', 'invalid_options']);
});

test('a snapshot on a small device has at most 8 megapixels, and one of a viewer without a context waits for it', async ({ page }) => {
  await open(page, { deviceClass: 'low' });
  const result = await page.evaluate(async (image) => {
    const { bench } = window;
    const { core } = bench;
    await bench.show(image);
    const size = async (options: Parameters<typeof core.snapshot>[0]): Promise<number[]> => {
      const { width, height } = await createImageBitmap(await core.snapshot(options));
      return [width, height];
    };
    const big = await size({ width: 4096 });
    bench.parts.renderer.canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
    await bench.until('renderer lost');
    const late = await size({});
    return { big, late, log: bench.log.filter((line) => line.startsWith('renderer')) };
  }, describe(FIRST));
  expect(result.big[0]! * result.big[1]!).toBeLessThanOrEqual(8e6);
  expect(result.big[0]! * result.big[1]!).toBeGreaterThan(7.9e6);
  expect(result.late).toEqual([640, 360]);
  expect(result.log).toEqual(['renderer ready', 'renderer lost', 'renderer restored']);
});

test('without WebGL 2 the picture is asked for the way the host wants, and the stage describes it', async ({ page }) => {
  await openPlain(page);
  const result = await page.evaluate(async () => {
    const { bench } = window;
    const { core } = bench;
    const base = '/tests/assets/pano/base.png';
    const level = { width: 512, height: 256, url: `${base}?{x1}x{y1}` };
    const source = (key: string) => ({ key, width: 2048, height: 1024, levels: [level] });
    const kinds: string[] = [];
    core.setOptions({
      transformRequest: (url, kind) => {
        kinds.push(kind);
        return url.includes('private') ? { url: url.replace('private', 'token=1'), credentials: 'include' } : `${url}&token=1`;
      },
    });
    const seen = [];
    for (const image of [{ id: 'a', source: source('a'), description: 'First' }, { id: 'b', source: { ...source('b'), poster: `${base}?private` }, description: 'Second' }, { id: 'b', source: source('b'), description: 'Second again' }]) {
      const code = await bench.show(image);
      const picture = document.querySelector('img')!;
      const { search } = new URL(picture.src);
      seen.push([code, search, picture.crossOrigin, picture.alt, document.querySelector('[role=img]')!.getAttribute('aria-label')]);
    }
    return { seen, kinds };
  });
  expect(result.seen).toEqual([
    ['shown', '?2048x1024&token=1', 'anonymous', '', 'First'],
    ['shown', '?token=1', 'use-credentials', '', 'Second'],
    ['shown', '?token=1', 'use-credentials', '', 'Second again'],
  ]);
  expect(result.kinds).toEqual(['image', 'image']);
});

test('without WebGL 2 a call that was given up leaves the picture alone', async ({ page }) => {
  await openPlain(page);
  const result = await page.evaluate(async () => {
    const { bench } = window;
    const url = '/tests/assets/pano/base.png';
    await bench.show({ id: 'p', url: `${url}?p` });
    const controller = new AbortController();
    const given = bench.show({ id: 'q', url: `${url}?q&delay=200` }, { signal: controller.signal });
    await bench.wait(20);
    controller.abort();
    const code = await given;
    await bench.wait(400);
    return [code, bench.core.getImage()?.id, new URL(document.querySelector('img')!.src).search, document.querySelectorAll('img').length];
  });
  expect(result).toEqual(['aborted', 'p', '?p', 1]);
});

test('without WebGL 2 pictures wait for their turn at the host, and those nobody wants any more are left out', async ({ page, network }) => {
  await openPlain(page);
  network.world.behave('crop', { delay: 400 });
  const images = sequence('main-east').points.slice(0, 24).map((point) => {
    const image = describe(point);
    return { ...image, source: { ...image.source!, throttled: true } };
  });
  const outcomes = await page.evaluate(async (list) => {
    const { bench } = window;
    const calls = [];
    for (const image of list) {
      calls.push(bench.show(image));
      await bench.wait(40);
    }
    return Promise.all(calls);
  }, images);
  expect(outcomes).toEqual([...Array(images.length - 1).fill('superseded'), 'shown']);
  const { requests, world } = network;
  expect(world.peak(world.hosts.images)).toBeLessThanOrEqual(3);
  expect(requests.length).toBeLessThanOrEqual(10);
  expect(await page.evaluate(() => [window.bench.core.getImage()?.id, document.querySelectorAll('img').length])).toEqual([images[images.length - 1]!.id, 1]);
});

test('a plain picture that does not load after the context is gone for good is told about', async ({ page }) => {
  await open(page, { deviceClass: 'low' });
  const log = await page.evaluate(async () => {
    const { bench } = window;
    const url = '/tests/assets/pano/base.png';
    await bench.show({ id: 'p', url, previewUrl: `${url}?fail=404`, projection: 'equirectangular' });
    const lose = (): void => bench.parts.renderer.canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
    lose();
    await bench.until('renderer restored');
    lose();
    await bench.until('error context_lost');
    await bench.wait(300);
    return bench.log.slice(bench.log.indexOf('renderer static'));
  });
  expect(log).toEqual(['renderer static', 'error context_lost', 'error image_unavailable']);
});

test('a viewer that a listener ends when it becomes static asks for nothing more', async ({ page, network }) => {
  await open(page, { deviceClass: 'low' });
  const result = await page.evaluate(async (image) => {
    const { bench } = window;
    await bench.show(image);
    bench.core.on('renderer', ({ state }) => state === 'static' && bench.core.destroy());
    const lose = (): void => bench.parts.renderer.canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
    lose();
    await bench.until('renderer restored');
    lose();
    await bench.until('destroy');
    return document.querySelectorAll('img').length;
  }, describe(FIRST));
  await network.quiet();
  expect(result).toBe(0);
  expect(network.requests.filter(({ url }) => url.includes('/512'))).toEqual([]);
});

test('an image that was on its way when the context is gone for good comes as a plain picture', async ({ page }) => {
  await open(page, { deviceClass: 'low' });
  const result = await page.evaluate(async () => {
    const { bench } = window;
    const url = '/tests/assets/pano/base.png';
    const image = { projection: 'equirectangular' } as const;
    await bench.show({ ...image, id: 'a', url: `${url}?a` });
    bench.lose();
    await bench.until('renderer restored');
    bench.lose();
    await bench.until('renderer lost', bench.log.indexOf('renderer restored'));
    const mark = bench.log.length;
    const shown = await bench.show({ ...image, id: 'b', url: `${url}?b&delay=50` });
    const { src, naturalWidth } = document.querySelector('img')!;
    await bench.wait(300);
    return { shown, src: new URL(src).search, naturalWidth, id: bench.core.getImage()?.id, log: bench.log.slice(mark) };
  });
  expect(result).toEqual({ shown: 'shown', src: '?b&delay=50', naturalWidth: 512, id: 'b', log: ['renderer static', 'error context_lost', 'load b base'] });
});

test('without WebGL 2 a corrected pose does not cost the picture that is loading', async ({ page }) => {
  await open(page, { deviceClass: 'low' });
  const result = await page.evaluate(async () => {
    const { bench } = window;
    let query = '';
    const image = { id: 'a', url: '/tests/assets/pano/base.png?a', projection: 'equirectangular' } as const;
    bench.core.setOptions({ transformRequest: (url) => url + query });
    await bench.show(image);
    bench.lose();
    await bench.until('renderer restored');
    query = '&delay=300';
    bench.lose();
    await bench.until('renderer static');
    const mark = bench.log.length;
    const shown = await bench.show({ ...image, bearing: 20 });
    const { naturalWidth } = document.querySelector('img')!;
    await bench.wait(500);
    return { shown, naturalWidth, bearing: bench.core.getImage()?.bearing, log: bench.log.slice(mark), pictures: document.querySelectorAll('img').length };
  });
  expect(result).toEqual({ shown: 'shown', naturalWidth: 512, bearing: 20, log: ['load a base'], pictures: 1 });
});

for (const [part, want] of [
  ['FLAT', { shown: ['shown', 'shown'], log: ['renderer ready', 'load a base', 'renderer static', 'error renderer_selftest_failed', 'load b base'], pictures: 1, cuts: true }],
  ['SECOND', { shown: ['shown', 'shown'], log: ['renderer ready', 'load a base', 'load b base'], pictures: 0, cuts: true }],
] as const) {
  test(`a driver that cannot link the shader with ${part} leaves nothing pending`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript((name) => {
      const gl = WebGL2RenderingContext.prototype;
      const { shaderSource, attachShader, getProgramParameter } = gl;
      const bad = new WeakSet<object>();
      gl.shaderSource = function (shader, source) {
        if (source.includes(`#define ${name}`)) bad.add(shader);
        shaderSource.call(this, shader, source);
      };
      gl.attachShader = function (program, shader) {
        if (bad.has(shader)) bad.add(program);
        attachShader.call(this, program, shader);
      };
      gl.getProgramParameter = function (program, what) {
        return what === this.LINK_STATUS && bad.has(program) ? false : getProgramParameter.call(this, program, what);
      };
    }, part);
    await open(page);
    const result = await page.evaluate(async (isFlat) => {
      const { bench } = window;
      const shown = [
        await bench.show({ id: 'a', url: '/tests/assets/pano/base.png', projection: 'equirectangular' }),
        await bench.show(isFlat ? { id: 'b', url: '/tests/assets/photo/base.png', projection: 'perspective' } : { id: 'b', url: '/tests/assets/pano/base.png?b', projection: 'equirectangular' }),
      ];
      return { shown, log: bench.log.filter((line) => !line.includes('sharp')), pictures: document.querySelectorAll('img').length, cuts: (bench.parts.renderer as Engine).strained };
    }, part === 'FLAT');
    expect(result).toEqual(want);
    expect(errors).toEqual([]);
  });
}

test('null is the same as nothing, and no call throws or stays pending', async ({ page }) => {
  await page.addInitScript(() => addEventListener('unhandledrejection', ({ reason }) => window.bench.log.push(`unhandled ${reason}`)));
  await open(page);
  const result = await page.evaluate(async () => {
    const { bench } = window;
    const { core } = bench;
    const none = null as unknown as undefined;
    let count = 0;
    const image = (more: object = {}): ImageDescriptor => ({ id: `n${count++}`, url: '/tests/assets/pano/base.png', projection: 'equirectangular', ...more });
    await bench.show(image());
    const before = core.getView();
    const walk = (value: unknown) => ({ transition: value }) as unknown as { transition: 'fade' };
    const calls: Record<string, () => Promise<unknown>> = {
      pose: () => core.show(image({ pose: null, camera: null, bearing: null, source: null })),
      members: () => core.show(image({ pose: { bearing: null, pitch: null, roll: null, tier: null, cameraHeight: null, hiddenBelow: null } })),
      options: () => core.show(image(), none),
      transition: () => core.show(image(), walk(null)),
      empty: () => core.show(image(), walk({})),
      walk: () => core.show(image({ bearing: 1 }), walk({ walk: null })),
      half: () => core.show(image({ bearing: 1 }), walk({ walk: { distance: 5 } })),
      view: () => core.show(image(), { view: none, signal: none }),
      angles: () => core.show(image(), { view: { bearing: none, pitch: none, fov: none, hfov: none } }),
      preload: () => core.preload(image(), none),
      still: () => core.setView({ bearing: 7, fov: none }, none),
      snapshot: () => core.snapshot(none),
      width: () => core.snapshot({ width: none, quality: none }),
      nothing: () => core.show(none as unknown as ImageDescriptor),
      nowhere: () => core.setView(none as unknown as object),
    };
    const codes: Record<string, unknown> = {};
    for (const [name, call] of Object.entries(calls)) {
      try {
        codes[name] = await Promise.race([bench.code(call()), bench.wait(1500).then(() => 'pending')]);
      } catch (error) {
        codes[name] = `thrown ${error}`;
      }
    }
    return { codes, before, view: core.getView(), log: bench.log.filter((line) => !line.startsWith('load')) };
  });
  const { nothing, nowhere, ...rest } = result.codes;
  expect([nothing, nowhere]).toEqual(['invalid_options', 'invalid_options']);
  expect(rest).toEqual(Object.fromEntries(Object.keys(rest).map((name) => [name, 'done'])));
  expect(result.view).toEqual({ ...result.before, bearing: 7, yaw: 7 });
  expect(result.log).toEqual(['renderer ready']);
});

test('after a loss nothing shows of an image that is not the current one', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { bench } = window;
    const canvases = (): number => document.querySelectorAll('#photo canvas').length;
    const seen = [];
    await bench.show({ id: 'a', url: '/tests/assets/pano/base.png', projection: 'equirectangular' });
    await bench.wait(700);
    await bench.show({ id: 'b', url: '/tests/assets/photo/base.png', projection: 'perspective' }, { transition: 'cut' });
    bench.lose();
    await bench.until('renderer lost');
    seen.push(canvases());
    await bench.until('renderer restored');
    await bench.wait(700);
    const mark = bench.log.length;
    bench.lose();
    await bench.until('renderer lost', mark);
    seen.push(canvases());
    await bench.until('renderer restored', mark);
    await bench.wait(700);
    bench.parts.clear();
    bench.lose();
    await bench.until('renderer lost', bench.log.length);
    seen.push(canvases());
    return seen;
  });
  expect(result).toEqual([1, 2, 1]);
});

test('the text under a snapshot is made to fit', async ({ page }) => {
  await open(page);
  const changed = await page.evaluate(async (image) => {
    const { bench } = window;
    await bench.show(image);
    const read = async (attribution?: string): Promise<Uint8ClampedArray> => {
      const bitmap = await createImageBitmap(await bench.core.snapshot({ width: 320, type: 'image/png', attribution }));
      const canvas = document.createElement('canvas');
      Object.assign(canvas, { width: bitmap.width, height: bitmap.height });
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0);
      return ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
    };
    const [plain, signed] = [await read(), await read('One of many contributors, 2026, under a licence with a long name. '.repeat(3))];
    const columns = new Set<number>();
    signed.forEach((value, i) => Math.abs(value - plain[i]!) > 60 && columns.add((i >> 2) % 320));
    return [Math.min(...columns), Math.max(...columns)];
  }, describe(FIRST));
  expect(changed[0]).toBeGreaterThanOrEqual(3);
  expect(changed[0]).toBeLessThan(12);
  expect(changed[1]).toBeGreaterThan(308);
  expect(changed[1]).toBeLessThan(317);
});

test('a snapshot for which there is no memory comes smaller', async ({ page }) => {
  await page.addInitScript(() => {
    const gl = WebGL2RenderingContext.prototype;
    const { renderbufferStorage } = gl;
    gl.renderbufferStorage = function (target, format, width, height) {
      if (width * height <= 2e6) renderbufferStorage.call(this, target, format, width, height);
    };
  });
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { bench } = window;
    await bench.show(image);
    const bitmap = await createImageBitmap(await bench.core.snapshot({ width: 3200, type: 'image/png' }));
    const canvas = document.createElement('canvas');
    Object.assign(canvas, { width: bitmap.width, height: bitmap.height });
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    return { size: [bitmap.width, bitmap.height], centre: [...ctx.getImageData(bitmap.width / 2, bitmap.height / 2, 1, 1).data] };
  }, describe(FIRST));
  expect(result.size).toEqual([1600, 900]);
  expect(readPixel(result.centre)).toMatchObject({ code: pictureCode(FIRST) });
});

test('a snapshot that waits for a picture ends when there will be none', async ({ page }) => {
  await open(page);
  const codes = await page.evaluate(async () => {
    const { bench } = window;
    const { core } = bench;
    let query = '';
    core.setOptions({ transformRequest: (url) => url + query });
    const image = (id: string): ImageDescriptor => ({ id, url: `/tests/assets/pano/base.png?${id}`, projection: 'equirectangular' });
    await bench.show(image('a'));
    bench.lose();
    await bench.until('renderer lost');
    query = '&fail=404';
    const gone = await bench.code(core.snapshot());
    await bench.wait(200);
    query = '&delay=300';
    void bench.show(image('b'));
    await bench.until('load b base');
    bench.lose();
    await bench.until('renderer lost', bench.log.length);
    const cleared = bench.code(core.snapshot());
    bench.parts.clear();
    return [gone, await cleared];
  });
  expect(codes).toEqual(['image_unavailable', 'not_ready']);
});
