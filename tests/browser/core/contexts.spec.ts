import type { Page } from '@playwright/test';
import { mapilioSource } from '../../../src/shared/mapilio-source.ts';
import type { ImageDescriptor } from '../../../src/types/index.ts';
import { expect, test } from '../../fixtures/network.ts';
import { sequence } from '../../fixtures/town.ts';
import type { TownPoint } from '../../fixtures/town.ts';
import type {} from './pages/many.ts';
import { readPng } from './png.ts';

const HOST = 'https://cdn.example.invalid';
const PLAIN = { url: '/tests/assets/pano/base.png', projection: 'equirectangular' } as const;
const [FIRST] = sequence('main-east').points as [TownPoint];

test.use({ worldOptions: { images: HOST } });

const tiled = (): ImageDescriptor => {
  const { width, height, properties } = FIRST;
  return { id: 'tiled', bearing: 68, source: { ...mapilioSource({ hash: properties.uploaded_hash, filename: properties.filename, width, height, imageHost: HOST }), throttled: false } };
};

async function open(page: Page): Promise<void> {
  await page.goto('/tests/browser/core/pages/many.html');
  await page.waitForFunction(() => 'many' in window);
}

const near = (a: number[], b: number[], tolerance = 6): boolean => a.every((value, i) => Math.abs(value - b[i]!) <= tolerance);

test('17 viewers live on one page, each shows its picture, and the map of the page keeps its context', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { many } = window;
    const shown = await Promise.all(
      Array.from({ length: 17 }, (_, i) => many.show(many.open().core, { ...image, id: `v${i}`, bearing: 40 })),
    );
    await many.wait(1500);
    const { made } = many.contexts;
    await many.wait(1500);
    return { shown, contexts: many.contexts, restless: many.contexts.made - made, mapLost: many.mapLost, slots: many.record.contexts.size, last: many.viewers.map(({ log }) => log.filter((line) => !/base|sharp/.test(line)).pop()) };
  }, PLAIN);
  expect(result.shown).toEqual(new Array(17).fill('shown'));
  expect(result.mapLost).toBe(false);
  expect(result.contexts.most).toBeLessThanOrEqual(9);
  expect(result.slots).toBe(8);
  expect(result.restless).toBe(0);
  expect(result.last.filter((state) => state === 'released')).toHaveLength(9);
  const picture = readPng(await page.screenshot());
  const centres = Array.from({ length: 17 }, (_, i) => picture.at((i % 6) * 160 + 80, Math.floor(i / 6) * 90 + 45));
  expect(centres[0]![0]).toBeGreaterThan(30);
  for (const centre of centres) expect(near(centre, centres[0]!), `${centres.join(' | ')}`).toBe(true);
});

for (const count of [17, 30]) {
  test(`${count} viewers that all change at once take turns, and then it is quiet`, async ({ page }) => {
    await open(page);
    const result = await page.evaluate(
      async ([image, length]) => {
        const { many } = window;
        const shown = await Promise.all(Array.from({ length }, (_, i) => many.show(many.open().core, { ...image, id: `v${i}`, bearing: 40 })));
        await many.quiet();
        for (const { core, box } of many.viewers) {
          box.style.width = '150px';
          void core.setView({ bearing: 130 });
        }
        await many.quiet();
        return { shown: new Set(shown).size, made: many.contexts.made, most: many.contexts.most, mapLost: many.mapLost, slots: many.record.contexts.size };
      },
      [PLAIN, count] as const,
    );
    expect(result).toMatchObject({ shown: 1, mapLost: false, slots: 8 });
    expect(result.made).toBeLessThanOrEqual(9);
    const picture = readPng(await page.screenshot());
    const centres = Array.from({ length: count }, (_, i) => picture.at((i % 6) * 150 + 75, Math.floor(i / 6) * 90 + 45));
    expect(near(centres[0]!, [191, 128, 70], 10), String(centres[0])).toBe(true);
    for (const centre of centres) expect(near(centre, centres[0]!), `${centres.join(' | ')}`).toBe(true);
  });
}

test('a snapshot of a viewer that gave its context up out of sight has the picture', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { many } = window;
    const { core, log } = many.open({}, 320, 180);
    await many.show(core, image);
    const read = async (width?: number): Promise<number[]> => {
      const bitmap = await createImageBitmap(await core.snapshot({ type: 'image/png', width }));
      const canvas = document.createElement('canvas');
      Object.assign(canvas, { width: bitmap.width, height: bitmap.height });
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0);
      return [bitmap.width, bitmap.height, ...ctx.getImageData(bitmap.width / 2, bitmap.height / 2, 1, 1).data];
    };
    const before = await read();
    many.move(0, true);
    await many.until(() => log.includes('released'));
    return { before, away: await read(), wide: await read(640) };
  }, PLAIN);
  expect(result.before.slice(0, 2)).toEqual([320, 180]);
  expect(result.before[2]).toBeGreaterThan(30);
  expect(result.away).toEqual(result.before);
  expect(result.wide.slice(0, 2)).toEqual([640, 360]);
  expect(near(result.wide.slice(2), result.before.slice(2))).toBe(true);
});

test('a viewer without an image has none after its context comes back either', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { many } = window;
    const { core, box, log } = many.open({}, 320, 180);
    await many.show(core, image);
    many.move(0, true);
    await many.until(() => log.includes('released'));
    many.internals(core).clear();
    many.move(0, false);
    await many.wait(500);
    return { image: core.getImage(), canvases: box.querySelectorAll('canvas').length };
  }, PLAIN);
  expect(result).toEqual({ image: null, canvases: 1 });
  expect(readPng(await page.screenshot()).at(160, 90).slice(0, 3)).toEqual([9, 9, 9]);
});

test('a frozen viewer comes back to life when it has something else to show', async ({ page }) => {
  await open(page);
  const states = await page.evaluate(async (image) => {
    const { many } = window;
    for (let i = 0; i < 9; i++) await many.show(many.open().core, { ...image, id: `v${i}`, bearing: 40 });
    await many.wait(100);
    const frozen = many.viewers.findIndex(({ log }) => log[log.length - 1] === 'released');
    const { core, log } = many.viewers[frozen]!;
    core.setGroundMarkers([{ id: 'ahead', bearing: 40, label: 'Ahead' }]);
    await many.wait(300);
    const marked = log[log.length - 1];
    await core.setView({ bearing: 130 });
    await many.until(() => log.includes('restored'));
    await many.wait(300);
    return { frozen, marked, slots: many.record.contexts.size, released: many.viewers.filter(({ log }) => log[log.length - 1] === 'released').length, mapLost: many.mapLost };
  }, PLAIN);
  expect(states).toEqual({ frozen: 0, marked: 'released', slots: 8, released: 1, mapLost: false });
  const picture = readPng(await page.screenshot());
  expect(near(picture.at(80, 20), picture.at(240, 20))).toBe(false);
  expect(picture.at(80, 20)[0]).toBeGreaterThan(30);
});

test('the viewer out of sight for longest gives its context up first', async ({ page }) => {
  await open(page);
  const released = await page.evaluate(async (image) => {
    const { many } = window;
    many.linger = 5000;
    for (let i = 0; i < 8; i++) await many.show(many.open().core, { ...image, id: `v${i}` });
    many.move(5, true);
    await many.wait(60);
    many.move(2, true);
    await many.wait(60);
    await many.show(many.open().core, { ...image, id: 'more' });
    await many.wait(20);
    return many.viewers.flatMap(({ log }, i) => (log.includes('released') ? [i] : []));
  }, PLAIN);
  expect(released).toEqual([5]);
});

test('17 viewers one after the other share one context', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { many } = window;
    const shown = [];
    for (let i = 0; i < 17; i++) {
      const { core, box, log } = many.open();
      shown.push(await many.show(core, { ...image, id: `v${i}` }));
      if (log.join() !== 'ready,base') shown.push(log.join());
      core.destroy();
      box.remove();
    }
    await many.wait(100);
    return { shown, made: many.contexts.made <= 2, live: many.contexts.live, mapLost: many.mapLost, pool: many.record.pool.length <= 2, slots: many.record.contexts.size, gpu: many.record.gpu.size };
  }, PLAIN);
  expect(result).toEqual({ shown: new Array(17).fill('shown'), made: true, live: 0, mapLost: false, pool: true, slots: 0, gpu: 0 });
});

test('viewers that go at any moment leave no context behind', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { many } = window;
    for (const ms of [0, 1, 3, 8, 20, 40, 60, 100, 200]) {
      const { core, box } = many.open();
      void many.show(core, { ...image, id: `v${ms}` });
      await many.wait(ms);
      if (ms > 50) many.move(many.viewers.length - 1, true);
      if (ms > 90) await many.wait(350);
      if (ms > 150) many.move(many.viewers.length - 1, false);
      core.destroy();
      box.remove();
    }
    await many.wait(500);
    const { core } = many.open();
    const shown = await many.show(core, image);
    return { shown, live: many.contexts.live, made: many.contexts.made <= 3, pool: many.record.pool.length <= 2, slots: many.record.contexts.size, mapLost: many.mapLost };
  }, PLAIN);
  expect(result).toEqual({ shown: 'shown', live: 1, made: true, pool: true, slots: 1, mapLost: false });
});

test('a context that the browser brings back late is kept for the next viewer', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { many } = window;
    const { core, box, log } = many.open();
    await many.show(core, image);
    const loss = box.querySelector('canvas')!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
    loss.loseContext();
    await many.until(() => log.includes('restored'));
    const pool = many.record.pool.length;
    loss.restoreContext();
    await many.wait(200);
    const seen = [many.contexts.live, many.record.contexts.size, many.record.pool.length - pool];
    const { made } = many.contexts;
    await many.show(many.open().core, image);
    return { seen, more: many.contexts.made - made, log };
  }, PLAIN);
  expect(result).toEqual({ seen: [1, 1, 1], more: 0, log: ['ready', 'base', 'lost', 'restored', 'sharp'] });
});

test('contexts that the browser takes and returns in a crowd come to rest', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { many } = window;
    await Promise.all(Array.from({ length: 12 }, (_, i) => many.show(many.open().core, { ...image, id: `v${i}` })));
    await many.quiet();
    const losses = many.viewers
      .filter(({ log }) => log.filter((line) => !/base|sharp/.test(line)).pop() !== 'released')
      .map(({ box }) => [...box.querySelectorAll('canvas')].pop()!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!);
    for (const loss of losses) loss.loseContext();
    for (const { core } of many.viewers) void core.setView({ bearing: 90 });
    await many.wait(50);
    for (const loss of losses) loss.restoreContext();
    await many.quiet();
    return { losses: losses.length, most: many.contexts.most, slots: many.record.contexts.size, live: many.contexts.live, mapLost: many.mapLost, blank: many.viewers.filter(({ box }) => !box.querySelector('canvas')).length };
  }, PLAIN);
  expect(result.most).toBeLessThanOrEqual(9);
  expect(result).toMatchObject({ losses: 8, slots: 8, live: 8, mapLost: false, blank: 0 });
  const picture = readPng(await page.screenshot());
  const centres = Array.from({ length: 12 }, (_, i) => picture.at((i % 6) * 160 + 80, Math.floor(i / 6) * 90 + 45));
  expect(centres[0]![0]).toBeGreaterThan(150);
  for (const centre of centres) expect(near(centre, centres[0]!), `${centres.join(' | ')}`).toBe(true);
});

test('a viewer in a frame leaves nothing to the page when the frame goes', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (image) => {
    const { many } = window;
    const shown = [];
    for (let i = 0; i < 3; i++) {
      const frame = document.body.insertBefore(document.createElement('iframe'), document.body.firstChild);
      const box = frame.contentDocument!.body.appendChild(frame.contentDocument!.createElement('div'));
      box.style.height = '100px';
      const core = new many.CoreViewer({ container: box, deviceClass: 'high' });
      shown.push(await many.show(core, { ...image, id: `v${i}` }), box.querySelector('canvas')!.ownerDocument === frame.contentDocument);
      core.destroy();
      await many.wait(50);
      frame.remove();
    }
    const { core, log } = many.open();
    shown.push(await many.show(core, image));
    core.destroy();
    await many.wait(50);
    return { shown, log, pool: many.record.pool.map(({ canvas }) => canvas.ownerDocument === document), mapLost: many.mapLost };
  }, PLAIN);
  expect(result.shown).toEqual(['shown', true, 'shown', true, 'shown', true, 'shown']);
  expect(result.log).toEqual(['ready', 'base']);
  expect(result.pool.length).toBeGreaterThan(0);
  expect(result.pool.every(Boolean)).toBe(true);
  expect(result.mapLost).toBe(false);
});

test('a viewer out of sight gives its context up after a while, and has it back in sight', async ({ page, network }) => {
  await open(page);
  const away = await page.evaluate(async (image) => {
    const { many } = window;
    const { core, box, log } = many.open({ view: { fov: 40 } }, 640, 360);
    await many.show(core, image);
    await many.until(() => log.includes('sharp'));
    many.move(0, true);
    await many.wait(100);
    const kept = log.includes('released');
    await many.wait(500);
    return { kept, log: [...log], live: many.contexts.live, bytes: many.record.gpu.size, copy: box.querySelectorAll('canvas').length };
  }, tiled());
  expect(away).toEqual({ kept: false, log: ['ready', 'base', 'sharp', 'released'], live: 0, bytes: 0, copy: 2 });
  await network.quiet();
  const asked = network.requests.length;
  const back = await page.evaluate(async () => {
    const { many } = window;
    const { box, log } = many.viewers[0]!;
    many.move(0, false);
    await many.until(() => log.length > 5);
    await many.wait(100);
    return { log: log.slice(4), copy: box.querySelectorAll('canvas').length, made: many.contexts.made <= 2 };
  });
  expect(back).toEqual({ log: ['restored', 'sharp'], copy: 1, made: true });
  expect(network.requests.length).toBe(asked);
});

for (const [device, most] of [['low', 1], ['high', 2]] as const) {
  test(`on a device of class ${device} the viewers of a page have ${most} set of tiles`, async ({ page }) => {
    await open(page);
    const result = await page.evaluate(
      async ([image, deviceClass]) => {
        const { many } = window;
        for (const width of [300, 320, 310]) {
          const { core, log } = many.open({ deviceClass, view: { fov: 40 } }, width, 200);
          await many.show(core, image);
          await many.until(() => /sharp/.test(log.join()));
        }
        await many.wait(1000);
        const last = (): string[] => many.viewers.map(({ log }) => log[log.length - 1]!);
        const seen = [many.holders(), last()];
        many.viewers[2]!.box.querySelector('[role=region]')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        await many.wait(1200);
        seen.push(many.holders(), last());
        many.viewers[2]!.core.destroy();
        await many.wait(1200);
        return [...seen, many.holders(), last().slice(0, 2)];
      },
      [tiled(), device] as const,
    );
    const [first, told, second, toldThen, third, toldLast] = result as [boolean[], string[], boolean[], string[], boolean[], string[]];
    expect(first).toEqual(most === 1 ? [false, true, false] : [false, true, true]);
    expect(told[2]).toBe(most === 1 ? 'sharp limited' : 'sharp');
    expect(second).toEqual(most === 1 ? [false, false, true] : [false, true, true]);
    expect(toldThen[2]).toBe('sharp');
    expect(third).toEqual(most === 1 ? [false, true] : [true, true]);
    expect(toldLast).toEqual([most === 1 ? 'sharp limited' : 'sharp', 'sharp']);
  });
}

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('three viewers have a context at a time', async ({ page, browserName }) => {
    test.skip(browserName === 'firefox', 'Firefox has no mobile emulation');
    await open(page);
    const result = await page.evaluate(async (image) => {
      const { many } = window;
      for (let i = 0; i < 5; i++) await many.show(many.open({}, 180, 100).core, { ...image, id: `v${i}` });
      await many.wait(200);
      return [matchMedia('(pointer: coarse)').matches, many.record.contexts.size, many.mapLost];
    }, PLAIN);
    expect(result).toEqual([true, 3, false]);
  });

  test('ten viewers that all change at once take turns', async ({ page, browserName }) => {
    test.skip(browserName === 'firefox', 'Firefox has no mobile emulation');
    await open(page);
    const result = await page.evaluate(async (image) => {
      const { many } = window;
      await Promise.all(Array.from({ length: 10 }, (_, i) => many.show(many.open({}, 180, 100).core, { ...image, id: `v${i}` })));
      await many.quiet();
      for (const { box } of many.viewers) box.style.width = '170px';
      await many.quiet();
      return { made: many.contexts.made <= 4, slots: many.record.contexts.size, mapLost: many.mapLost };
    }, PLAIN);
    expect(result).toEqual({ made: true, slots: 3, mapLost: false });
  });
});

