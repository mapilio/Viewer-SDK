import type { Page } from '@playwright/test';
import { expect, test, type Network } from '../../fixtures/network.ts';
import { sequence } from '../../fixtures/town.ts';
import type { StaticItem } from '../../../src/types/index.ts';
import { angleDiff, RAD, signedDiff } from '../../../src/shared/angles.ts';
import { fromLocal, localFrame } from '../../../src/shared/local.ts';

const DRIVE = sequence('main-east').points;
const id = (i: number): string => String(DRIVE[i]!.id);

test.use({ worldOptions: { images: 'https://cdn.example.invalid', geo: 'https://geo.example.invalid' } });

async function open(page: Page, first: number, options: { prefetch?: boolean } = {}, throttled = false): Promise<void> {
  await page.goto('/tests/browser/nav/pages/nav.html');
  await page.waitForFunction(() => 'navBench' in window);
  await page.evaluate(
    async ([image, set, careful]) => {
      const { navBench: bench } = window;
      bench.open(set, careful);
      await bench.nav.moveTo(image, { view: { fov: 40 } });
      while (!bench.nav.getLinks()?.length) await bench.wait(20);
    },
    [id(first), options, throttled] as const,
  );
}

function pictures({ requests }: Network): { bases: string[]; tiles: number } {
  const crops = requests.filter(({ route }) => route === 'crop').map(({ url }) => new URL(url).pathname.split('/'));
  const bases = crops.filter((path) => path.slice(-3).join('/') === '0/0/1024').map((path) => path.slice(-7, -5).join('/'));
  const known = new Map(DRIVE.map((point) => [`${point.properties.uploaded_hash}/${point.properties.filename}`.toLowerCase(), String(point.id)]));
  return { bases: bases.map((name) => known.get(name.toLowerCase()) ?? name), tiles: crops.length - bases.length };
}

test('a press begins to load at once, moves after the wait and asks for the picture once', async ({ page, network }) => {
  await open(page, 20, { prefetch: false });
  network.world.behave('crop', { delay: 150 });
  const log = await page.evaluate(async (target) => {
    const { navBench: bench } = window;
    bench.log.length = 0;
    const { bearing } = bench.nav.getLinks()!.find(({ kind }) => kind === 'next')!;
    bench.press(bearing, 5);
    await bench.until(`navigate end ${target}`);
    return bench.log;
  }, id(21));
  const at = (text: string): number => log.find((entry) => entry.text === text)!.ms;
  expect(at(`navigate start ${id(21)}`) - at(`sceneclick ${id(21)}`)).toBeGreaterThanOrEqual(249);
  await network.quiet();
  expect(pictures(network).bases.filter((name) => name === id(21))).toHaveLength(1);
});

test('a double click leaves the image where it is', async ({ page, network }) => {
  await open(page, 20, { prefetch: false });
  network.world.behave('crop', { delay: 400 });
  const shown = await page.evaluate(async () => {
    const { navBench: bench } = window;
    const { bearing } = bench.nav.getLinks()!.find(({ kind }) => kind === 'next')!;
    bench.press(bearing, 5);
    await bench.wait(80);
    bench.press(bearing, 5);
    bench.nav.dropPress();
    await bench.wait(700);
    return [bench.nav.getImage()!.id, bench.log.filter(({ text }) => text.startsWith('navigate')).length];
  });
  expect(shown).toEqual([id(20), 2]);
});

test('two clicks either zoom or move, however long the second one takes', async ({ page }) => {
  await open(page, 20, { prefetch: false });
  await page.evaluate(() => {
    Object.assign(window, { stamps: [] });
    document.addEventListener('pointerup', ({ timeStamp }) => window.stamps.push(timeStamp), true);
  });
  const pair = async (wait: number): Promise<{ apart: number; zoomed: boolean; moved: boolean }> => {
    await page.evaluate(async () => {
      const { navBench: bench } = window;
      while (!bench.nav.getLinks()?.length) await bench.wait(20);
      const { bearing } = bench.nav.getLinks()!.find(({ kind }) => kind === 'next')!;
      await bench.core.setView({ bearing, pitch: 10, fov: 80 });
      await bench.wait(400);
      bench.log.length = window.stamps.length = 0;
    });
    await page.mouse.click(320, 180);
    await page.waitForTimeout(wait);
    await page.mouse.click(320, 180);
    await page.waitForTimeout(1200);
    return page.evaluate(() => {
      const { navBench: bench, stamps } = window;
      return {
        apart: stamps[1]! - stamps[0]!,
        zoomed: bench.core.getView().fov < 79,
        moved: bench.log.some(({ text }) => text.startsWith('navigate start')),
      };
    });
  };
  let quick = await pair(60);
  for (let i = 0; quick.apart > 240 && i < 4; i++) quick = await pair(0);
  expect(quick.apart).toBeLessThanOrEqual(240);
  expect(quick).toMatchObject({ zoomed: true, moved: false });
  let between = 0;
  let wait = 250;
  for (let i = 0; between < 3 && i < 11; i++) {
    const { apart, zoomed, moved } = await pair(wait);
    wait = Math.max(0, wait + (275 - apart) / 2);
    if (apart <= 252 || apart > 298) continue;
    between++;
    expect({ zoomed, moved }, `${apart} ms apart`).toEqual({ zoomed: false, moved: true });
  }
  expect(between).toBeGreaterThan(0);
});

test('playback over a throttled source: four images per second at most, and no tiles until it stops', async ({ page, network }) => {
  await open(page, 5, {}, true);
  await page.evaluate(() => window.navBench.nav.play({ speed: 4 }));
  await page.waitForTimeout(700);
  const before = pictures(network).tiles;
  const { log, last } = await page.evaluate(async () => {
    const { navBench: bench } = window;
    await bench.wait(5000);
    bench.nav.pause();
    return { log: [...bench.log], last: bench.nav.getImage()!.id };
  });
  const during = pictures(network);
  expect(during.tiles).toBe(before);
  const images = log.filter(({ text }) => text.startsWith('image'));
  const ids = images.map(({ text }) => text.split(' ')[1]);
  const places = ids.map((one) => DRIVE.findIndex((point) => String(point.id) === one));
  expect(places).toEqual([...new Set(places)].sort((a, b) => a - b));
  expect(places[0]).toBe(5);
  expect(ids.length).toBeGreaterThanOrEqual(6);
  const gaps = images.slice(2).map(({ ms }, i) => ms - images[i + 1]!.ms);
  expect(gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length).toBeGreaterThanOrEqual(240);
  expect(new Set(during.bases).size).toBe(during.bases.length);
  expect(log.filter(({ text }) => text.startsWith('error'))).toEqual([]);
  await expect.poll(() => pictures(network).tiles, { timeout: 10_000 }).toBeGreaterThan(before);
  expect(await page.evaluate(() => window.navBench.nav.getImage()!.id)).toBe(last);
});

test.describe('pictures of one\'s own', () => {
  test.use({ worldOptions: { images: 'https://cdn.example.invalid', geo: 'https://geo.example.invalid', fileWidth: 4096 } });

  const RADIUS = 38;
  const bend = (network: Network, more: Partial<StaticItem> = {}): StaticItem[] =>
    Array.from({ length: 7 }, (_, i) => {
      const turn = i * 15 * RAD;
      return {
        id: String(i),
        lngLat: fromLocal(localFrame([20, 40]), RADIUS * Math.sin(turn), RADIUS * (Math.cos(turn) - 1)),
        url: network.world.fileUrl(DRIVE[i]!),
        bearing: 110,
        sequenceId: 'bend',
        ...more,
      };
    });

  const begin = async (page: Page, items: StaticItem[], first: string): Promise<void> => {
    await page.goto('/tests/browser/nav/pages/nav.html');
    await page.waitForFunction(() => 'navBench' in window);
    await page.evaluate(
      async ([list, image]) => {
        const { navBench: bench } = window;
        bench.open({}, false, list);
        await bench.nav.moveTo(image, { view: { bearing: 100 } });
        while (!bench.nav.getLinks()?.length) await bench.wait(20);
      },
      [items, first] as const,
    );
  };

  test('playback turns the view with the road, and a correction leaves the picture in its place', async ({ page, network }) => {
    await begin(page, bend(network), '1');
    const seen = await page.evaluate(async () => {
      const { navBench: bench } = window;
      const state = (): { id: string; travel: number; view: number; yaw: number } => {
        const { bearing, yaw } = bench.core.getView();
        const { id, pose } = bench.nav.getImage()!;
        return { id, travel: pose.travelBearing!, view: bearing, yaw };
      };
      const found = [state()];
      bench.nav.play({ speed: 4 });
      while (found.length < 5) {
        await bench.until(`navigate end ${found.length + 1}`);
        found.push(state());
      }
      bench.nav.pause();
      bench.log.length = 0;
      bench.nav.setPoseCorrections([{ sequenceId: 'bend', bearing: 140 }]);
      await bench.wait(300);
      const corrected = state();
      const log = bench.log.map(({ text }) => text);
      await bench.nav.moveTo('3', { view: { bearing: 10 } });
      bench.nav.setPoseCorrections([]);
      await bench.wait(300);
      return { found, corrected, asked: state(), log };
    });
    const { found, corrected, asked } = seen;
    expect(found.map(({ id }) => id)).toEqual(['1', '2', '3', '4', '5']);
    for (const [i, { travel, view }] of found.slice(1).entries()) {
      const before = found[i]!;
      expect(signedDiff(before.travel, travel)).toBeGreaterThan(5);
      expect(angleDiff(signedDiff(before.view, view), signedDiff(before.travel, travel))).toBeLessThan(0.01);
    }
    const { id, view, yaw } = found[4]!;
    expect(corrected.id).toBe(id);
    expect(angleDiff(corrected.yaw, yaw)).toBeLessThan(0.01);
    expect(angleDiff(corrected.view, view + 30)).toBeLessThan(0.01);
    expect(angleDiff(asked.view, 10)).toBeLessThan(0.01);
    expect(seen.log.filter((text) => /^(load base|image|error)/.test(text))).toEqual([]);
  });

  test('where nothing is loaded ahead the view turns too, from wherever somebody has turned it meanwhile', async ({ page, network }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true, effectiveType: '4g' } }));
    await begin(page, bend(network), '1');
    network.world.behave('file', { delay: 300 });
    const steps = await page.evaluate(async () => {
      const { navBench: bench } = window;
      const travel = (): number => bench.nav.getImage()!.pose.travelBearing!;
      const view = (): number => bench.core.getView().bearing;
      const seen = [];
      bench.nav.play({ speed: 4 });
      for (const to of [2, 3, 4]) {
        await bench.until(`navigate start ${to}`);
        await bench.wait(60);
        if (to === 4) await bench.core.setView({ bearing: view() + 50 });
        const before = { id: bench.nav.getImage()!.id, travel: travel(), view: view() };
        await bench.until(`navigate end ${to}`);
        seen.push({ before, id: bench.nav.getImage()!.id, travel: travel(), view: view() });
      }
      bench.nav.pause();
      return seen;
    });
    expect(steps.map(({ before, id }) => [before.id, id])).toEqual([['1', '2'], ['2', '3'], ['3', '4']]);
    for (const { before, travel, view } of steps) {
      const turn = signedDiff(before.travel, travel);
      expect(turn).toBeGreaterThan(5);
      expect(angleDiff(before.view + turn, view)).toBeLessThan(0.01);
    }
    expect(angleDiff(steps[2]!.view, 195)).toBeLessThan(0.01);
  });

  test('the height of the camera is the same whether the size of the picture was stated or found', async ({ page, network }) => {
    const heights: number[] = [];
    for (const size of [{}, { width: 4096, height: 2048 }]) {
      const items = bend(network, size);
      await begin(page, items, '2');
      const { camera, height, y } = await page.evaluate(([lngLat]) => {
        const { navBench: bench } = window;
        const { camera, pose } = bench.nav.getImage()!;
        return { camera, height: pose.cameraHeight, y: bench.core.project({ space: 'geo', lngLat: lngLat!, alt: 0 })!.y };
      }, [items[3]!.lngLat]);
      expect(camera).toEqual({ projection: 'equirectangular', width: 4096, height: 2048 });
      expect(height).toBe(2);
      heights.push(y);
    }
    expect(heights[0]).toBeCloseTo(heights[1]!, 6);
  });
});

declare global {
  interface Window {
    stamps: number[];
  }
}
