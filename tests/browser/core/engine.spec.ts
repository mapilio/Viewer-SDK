import type { Page } from '@playwright/test';
import { expect, test } from '../../fixtures/network.ts';
import { POSITION_TOLERANCE, pictureCode, positionTolerance, readPixel } from '../../fixtures/pictures.ts';
import { sequence } from '../../fixtures/town.ts';
import type { CameraModel, DeviceClass, ImageLevel } from '../../../src/types/index.ts';
import type { lab as Lab, Rgb } from './pages/engine.ts';

const EAST = sequence('main-east').points[0]!;
const GREY: Rgb = [90, 90, 90];
const RED: Rgb = [255, 0, 0];
const GREEN: Rgb = [0, 255, 0];

test.use({ worldOptions: { images: 'https://cdn.example.invalid' } });

type LabWindow = { lab: typeof Lab };

const panorama = (width: number): CameraModel => ({ projection: 'equirectangular', width, height: width / 2 });

const tiled = (width: number, height: number, tile: number): Partial<ImageLevel> => ({
  width,
  height,
  tileWidth: tile,
  tileHeight: tile,
  cols: Math.ceil(width / tile),
  rows: Math.ceil(height / tile),
  url: '',
});

const near = (got: readonly number[], want: readonly number[], tolerance = 3): boolean => want.every((value, i) => Math.abs(got[i]! - value) <= tolerance);

async function load(page: Page): Promise<void> {
  await page.goto('/tests/browser/core/pages/engine.html');
  await page.waitForFunction(() => 'lab' in window);
}

async function open(page: Page, width = 256, height = 128, device: DeviceClass = 'high'): Promise<void> {
  await load(page);
  await page.evaluate(([w, h, d]) => (window as unknown as LabWindow).lab.mount(w, h, d), [width, height, device] as const);
}

test('the self-test passes and the context has no antialiasing and no depth buffer', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (camera) => {
    const { lab } = window;
    await lab.show('a', camera, { paint: 'gradient', width: 512, height: 256 });
    const { alpha, antialias, depth, stencil, preserveDrawingBuffer } = document.querySelector('canvas')!.getContext('webgl2')!.getContextAttributes()!;
    return { events: lab.events, error: lab.glError(), attributes: { alpha, antialias, depth, stencil, preserveDrawingBuffer } };
  }, panorama(4096));
  expect(result.events).toEqual([
    { state: 'ready', deviceClass: 'high', selfTest: { seam: expect.any(Boolean), pageTable: true, direction: true, mipBlit: true } },
  ]);
  expect(result.error).toBe(0);
  expect(result.attributes).toEqual({ alpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
});

test('a panorama is seen along the compass', async ({ page }) => {
  await open(page);
  const seen = await page.evaluate(async (camera) => {
    const { lab } = window;
    await lab.show('a', camera, { paint: 'gradient', width: 512, height: 256 });
    const result: Record<string, number[]> = {};
    await lab.look({ fov: 80 });
    result.centre = await lab.pixel();
    result.right = (await lab.pixels([[0.999, 0.5]]))[0]!;
    await lab.look({ fov: 80, bearing: 90 });
    result.east = await lab.pixel();
    await lab.look({ fov: 80, pitch: 45 });
    result.up = await lab.pixel();
    await lab.look({ fov: 200 });
    result.wide = (await lab.pixels([[0.999, 0.5]]))[0]!;
    await lab.look({ fov: 60, pitch: 90 });
    result.zenith = await lab.pixel();
    await lab.look({ fov: 60, pitch: -90 });
    result.nadir = await lab.pixel();
    lab.use('a', 'a', 90);
    await lab.look({ fov: 80, bearing: 90 });
    result.turned = await lab.pixel();
    return result;
  }, panorama(4096));
  const across = (degrees: number): number => (0.5 + degrees / 360) * 255;
  expect(near(seen.centre!, [128, 128, 128, 255])).toBe(true);
  expect(near(seen.right!, [across(40), 128, 128])).toBe(true);
  expect(near(seen.east!, [across(90), 128, 128])).toBe(true);
  expect(near(seen.up!, [128, 64, 128])).toBe(true);
  expect(near(seen.wide!, [across(100), 128, 128])).toBe(true);
  expect(seen.zenith![1]).toBeLessThanOrEqual(20);
  expect(seen.nadir![1]).toBeGreaterThanOrEqual(235);
  expect(near(seen.turned!, [128, 128, 128])).toBe(true);
});

test('the shader and the CPU agree on every direction, through all lenses', async ({ page }) => {
  await open(page);
  const errors = await page.evaluate(async (camera) => {
    const { lab } = window;
    const result: number[] = [];
    await lab.base('warm-up', [0, 0, 0], 4, 2);
    lab.withoutMips();
    const views = [
      { bearing: 40, pitch: 17, fov: 11 },
      { bearing: 40, pitch: 17, fov: 60 },
      { bearing: 215, pitch: -38, fov: 100 },
      { bearing: 300, pitch: 25, fov: 120 },
      { bearing: 80, pitch: -60, fov: 200 },
    ];
    for (const [axis, paint] of [[0, 'fineAcross'], [1, 'fineDown']] as const) {
      const size = axis ? { width: 1, height: 1024 } : { width: 2048, height: 1 };
      await lab.show('a', camera, { paint, ...size });
      for (const view of views) {
        await lab.look(view);
        result.push(await lab.directionError('a', axis, axis ? 1024 : 2048, 640, 360));
      }
    }
    return result;
  }, panorama(4096));
  expect(errors).toHaveLength(10);
  expect(errors.map((error) => (error < 1 ? 0 : error))).toEqual(new Array(10).fill(0));
});

test('the seam of a panorama stays clean, also between tiles', async ({ page }) => {
  await open(page);
  const bad = await page.evaluate(
    async ([camera, level]) => {
      const { lab } = window;
      const red: Rgb = [255, 0, 0];
      await lab.show('a', camera, { paint: 'seamBand', width: 1024, height: 512 }, [level]);
      const base: number[] = [];
      for (let i = -3; i <= 3; i++) {
        await lab.look({ bearing: 180 + i * 0.03, fov: 17 });
        base.push(await lab.others(red));
        await lab.look({ bearing: 180 + i * 0.03, pitch: 60, fov: 6 });
        base.push(await lab.others(red));
      }
      await lab.look({ bearing: 180, fov: 17 });
      const wanted = lab.wanted('a').tiles;
      await lab.tiles('a', wanted, () => red);
      const tiles: number[] = [];
      for (let i = -3; i <= 3; i++) {
        await lab.look({ bearing: 180 + i * 0.03, fov: 17 });
        tiles.push(await lab.others(red));
      }
      return { base, wanted: wanted.map(({ col, row }) => `${col},${row}`).sort(), tiles };
    },
    [panorama(4096), tiled(4096, 2048, 512)] as const,
  );
  expect(bad.base).toEqual(new Array(14).fill(0));
  expect(bad.wanted).toEqual(['0,1', '0,2', '7,1', '7,2']);
  expect(bad.tiles).toEqual(new Array(7).fill(0));
});

test('the self-test finds out whether the driver keeps the seam clean with the filter against slanted views', async ({ page }) => {
  await open(page);
  const { seam, others } = await page.evaluate(async (camera) => {
    const { lab } = window;
    lab.alwaysFilter();
    await lab.show('a', camera, { paint: 'seamBand', width: 1024, height: 512 });
    let count = 0;
    for (const lens of [{ fov: 17 }, { pitch: 60, fov: 6 }, { pitch: -40, fov: 11 }]) {
      for (let i = -3; i <= 3; i++) {
        await lab.look({ bearing: 180 + i * 0.03, ...lens });
        count += await lab.others([255, 0, 0]);
      }
    }
    return { seam: lab.events[0]!.selfTest!.seam, others: count };
  }, panorama(4096));
  expect(seam, `${others} pixels are wrong`).toBe(others === 0);
});

for (const size of [672, 720, 960, 1024]) {
  test(`tiles of ${size} px land in their cells`, async ({ page }) => {
    await open(page);
    const result = await page.evaluate(
      async ([camera, level, tile]) => {
        const { lab } = window;
        await lab.show('a', camera, { paint: [90, 90, 90], width: 4, height: 2 }, [level]);
        const seen: number[][] = [];
        const colour = (i: number): Rgb => [(i * 37) % 256, (i * 91) % 256, (i * 53 + 17) % 256];
        for (let i = 0; i < 8; i++) {
          await lab.look({ bearing: (((i % 4) + 0.5) / 4 - 0.5) * 360, pitch: i < 4 ? 45 : -45, fov: 20 });
          const [wanted] = lab.wanted('a').tiles;
          await lab.tiles('a', [wanted!], () => colour(i), tile, tile);
        }
        for (let i = 0; i < 8; i++) {
          await lab.look({ bearing: (((i % 4) + 0.5) / 4 - 0.5) * 360, pitch: i < 4 ? 45 : -45, fov: 5 });
          seen.push(await lab.pixel(), colour(i));
        }
        return { seen, error: lab.glError() };
      },
      [panorama(size * 4), tiled(size * 4, size * 2, size), size] as const,
    );
    for (let i = 0; i < 16; i += 2) expect(near(result.seen[i]!, result.seen[i + 1]!, 1), `cell ${i / 2}`).toBe(true);
    expect(result.error).toBe(0);
  });
}

test('a tile of the coarser level covers four cells until a finer one comes', async ({ page }) => {
  await open(page);
  const seen = await page.evaluate(
    async ([camera, ...levels]) => {
      const { lab } = window;
      await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 }, [...levels]);
      const at = async (u: number, v: number): Promise<number[]> => {
        await lab.look({ bearing: (u - 0.5) * 360, pitch: (0.5 - v) * 180, fov: 4 });
        return lab.pixel();
      };
      await lab.look({ bearing: -90, pitch: 20, fov: 100 });
      const coarse = lab.wanted('a').tiles;
      await lab.tiles('a', [{ level: 1, col: 0, row: 0 }], () => 'halves');
      const before = [await at(0.06, 0.4), await at(0.19, 0.4), await at(0.4, 0.4)];
      await lab.look({ bearing: -165, pitch: 10, fov: 8 });
      const fine = lab.wanted('a').tiles;
      await lab.tiles('a', [fine[0]!], () => [0, 0, 255]);
      const after = [await at(0.04, 0.44), await at(0.2, 0.44)];
      return { coarse, before, fine, after };
    },
    [panorama(4096), tiled(2048, 1024, 512), tiled(4096, 2048, 512)] as const,
  );
  expect(seen.coarse.every(({ level }) => level === 1)).toBe(true);
  expect(near(seen.before[0]!, RED)).toBe(true);
  expect(near(seen.before[1]!, GREEN)).toBe(true);
  expect(near(seen.before[2]!, GREY)).toBe(true);
  expect(seen.fine[0]).toEqual({ level: 2, col: 0, row: 1 });
  expect(near(seen.after[0]!, [0, 0, 255])).toBe(true);
  expect(near(seen.after[1]!, GREEN)).toBe(true);
});

test('a layer that is used again shows nothing of the tile before, at every mip level', async ({ page }) => {
  await open(page, 1024, 768, 'low');
  const camera: CameraModel = { projection: 'perspective', width: 2560, height: 1440, hfov: 60, hfovSource: 'table' };
  const result = await page.evaluate(
    async ([photo, level]) => {
      const { lab } = window;
      const flat = { paint: [0, 255, 0] as Rgb, width: 640, height: 360 };
      await lab.show('old', photo, flat, [{ ...level, width: 4096, height: 2048 }]);
      const fill = async (key: string, colour: Rgb): Promise<number> => {
        let count = 0;
        for (const yaw of [-22, 0, 22]) {
          await lab.look({ bearing: yaw, pitch: yaw / 4, fov: 24 });
          for (const tile of lab.wanted(key).tiles) {
            const size = key === 'old' ? [1024, 1024] : [Math.min(1024, 2560 - tile.col * 1024), Math.min(1024, 1440 - tile.row * 1024)];
            if (!lab.hasTile(key, tile) && (await lab.tile(key, tile, colour, size[0]!, size[1]!))) count++;
          }
        }
        return count;
      };
      const before = await fill('old', [255, 0, 0]);
      await lab.show('new', photo, flat, [level]);
      const after = await fill('new', [0, 255, 0]);
      const red: number[] = [];
      for (const fov of [6, 14, 24, 40, 60]) {
        for (const [bearing, pitch] of [[29.5, 0], [0, -17], [28, -16], [0, 0]] as const) {
          await lab.look({ bearing, pitch, fov });
          red.push(Math.max(0, ...(await lab.pixels(Array.from({ length: 4096 }, (_, i) => [(i % 64) / 64, Math.floor(i / 64) / 64]), 512, 384)).map(([r, g]) => r! - g!)));
        }
      }
      return { before, after, red };
    },
    [camera, tiled(2560, 1440, 1024)] as const,
  );
  expect(result.before).toBeGreaterThanOrEqual(4);
  expect(result.after).toBeGreaterThanOrEqual(4);
  expect(result.red).toEqual(new Array(20).fill(0));
});

test('position-coded pictures come back from the place and the level they were cut for', async ({ page, network }) => {
  const { world } = network;
  await open(page, 480, 270);
  const cell = EAST.width / 8;
  const urls = {
    base: world.cropUrl(EAST, { x0: 0, y0: 0, x1: EAST.width, y1: EAST.height }, 1024),
    tiles: Object.fromEntries(
      Array.from({ length: 32 }, (_, i) => {
        const [col, row] = [i % 8, i >> 3];
        const box = { x0: col * cell, y0: row * cell, x1: (col + 1) * cell, y1: (row + 1) * cell };
        return [`${col},${row}`, world.cropUrl(EAST, box, cell)];
      }),
    ),
  };
  const views = [
    { bearing: 0, pitch: 0, fov: 40 },
    { bearing: 178, pitch: 5, fov: 40 },
    { bearing: 77, pitch: -65, fov: 40 },
    { bearing: 210, pitch: 82, fov: 40 },
    { bearing: 100, pitch: -10, fov: 24 },
  ];
  const points = Array.from({ length: 48 }, (_, i): [number, number] => [((i % 8) + 0.5) / 8, (Math.floor(i / 8) + 0.5) / 6]);
  const seen = await page.evaluate(
    async ([camera, level, { base, tiles }, looks, at]) => {
      const { lab } = window;
      await lab.show('a', camera, { paint: { url: base }, width: 2048, height: 1024 }, [level]);
      const results = [];
      for (const target of looks) {
        await lab.look(target);
        const before = await lab.pixels(at, 480, 270);
        await lab.tiles('a', lab.wanted('a').tiles, ({ col, row }) => ({ url: tiles[`${col},${row}`]! }));
        results.push({ before, after: await lab.pixels(at, 480, 270), places: lab.places('a', at, 480, 270) });
      }
      return results;
    },
    [panorama(EAST.width), tiled(EAST.width, EAST.height, cell), urls, views, points] as const,
  );
  const code = pictureCode(EAST);
  let compared = 0;
  for (const { before, after, places } of seen) {
    places.forEach((uv, i) => {
      const [u, v] = uv!;
      const tile = readPixel(after[i]!)!;
      expect(tile).toMatchObject({ code, rendition: 'tile' });
      const first = readPixel(before[i]!)!;
      expect(first.code).toBe(code);
      expect(Math.abs(tile.v - v)).toBeLessThanOrEqual(POSITION_TOLERANCE);
      if (u < 0.02 || u > 0.98 || v < 0.03 || v > 0.97) return;
      expect(Math.abs(tile.u - u)).toBeLessThanOrEqual(POSITION_TOLERANCE);
      expect(Math.abs(first.u - u)).toBeLessThanOrEqual(positionTolerance(4));
      compared++;
    });
  }
  expect(compared).toBeGreaterThan(200);
});

test('a flat photo ends at its edges and follows its lens', async ({ page }) => {
  await open(page);
  const flat: CameraModel = { projection: 'perspective', width: 1600, height: 1200, hfov: 60, hfovSource: 'table' };
  const points: [number, number][] = [[0.5, 0.5], [0.3, 0.4], [0.62, 0.7], [0.45, 0.2], [0.98, 0.5]];
  const result = await page.evaluate(
    async ([plain, at]) => {
      const { lab } = window;
      const base = { paint: 'gradient' as const, width: 512, height: 384 };
      const seen = [];
      for (const camera of [plain, { ...plain, k1: -0.3 }, { ...plain, k1: 0.1, k2: 0.05 }]) {
        await lab.show('a', camera, base);
        await lab.look({ bearing: 4, pitch: -3, fov: 100 });
        seen.push({ pixels: await lab.pixels(at), places: lab.places('a', at) });
      }
      await lab.show('a', plain, base);
      await lab.look({ bearing: 15, fov: 34 });
      return { seen, right: await lab.pixel(), error: lab.glError() };
    },
    [flat, points] as const,
  );
  for (const { pixels, places } of result.seen) {
    places.forEach((uv, i) => {
      if (uv) expect(near(pixels[i]!, [uv[0] * 255, uv[1] * 255, 128, 255], 2)).toBe(true);
      else {
        expect(pixels[i]![3]).toBe(255);
        expect(Math.max(...pixels[i]!.slice(0, 3))).toBeLessThan(60);
      }
    });
    expect(places.filter(Boolean)).toHaveLength(4);
  }
  expect(near(result.right, [(0.5 + Math.tan(Math.PI / 12) / (2 * Math.tan(Math.PI / 6))) * 255, 128, 128])).toBe(true);
  expect(result.error).toBe(0);
});

test('two images are mixed, the first keeps its tiles meanwhile, and the second says which it will need', async ({ page }) => {
  await open(page);
  const seen = await page.evaluate(
    async ([camera, level]) => {
      const { lab } = window;
      await lab.show('b', camera, { paint: [0, 0, 200], width: 64, height: 32 }, [level]);
      await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 }, [level]);
      await lab.look({ fov: 30, bearing: 20, pitch: 10 });
      const [tile] = lab.wanted('a').tiles;
      await lab.tiles('a', [tile!], () => [200, 0, 0]);
      lab.use('b', 'b');
      const pixels = [];
      for (const mix of [0, 0.25, 1]) {
        lab.mix(mix);
        pixels.push(await lab.pixel());
      }
      const during = [lab.wanted('a').tiles, lab.wanted('b').tiles];
      const taken = await lab.tile('b', during[1]![0]!, [0, 200, 0], 512, 512);
      lab.use('a', 'b');
      lab.use('b', null);
      lab.mix(null);
      return { pixels, during, taken, after: lab.wanted('b').tiles, last: await lab.pixel() };
    },
    [panorama(4096), tiled(4096, 2048, 512)] as const,
  );
  expect(near(seen.pixels[0]!, [200, 0, 0])).toBe(true);
  expect(near(seen.pixels[1]!, [150, 0, 50])).toBe(true);
  expect(near(seen.pixels[2]!, [0, 0, 200])).toBe(true);
  expect(seen.after.length).toBeGreaterThan(0);
  expect(seen.during).toEqual([[], seen.after]);
  expect(seen.taken).toBe(false);
  expect(near(seen.last, [0, 0, 200])).toBe(true);
});

test('the bases that came last stay, and those on screen always do', async ({ page }) => {
  await open(page, 256, 128, 'low');
  const kept = await page.evaluate(async (camera) => {
    const { lab } = window;
    await lab.show('a', camera, { paint: [10, 10, 10], width: 64, height: 32 });
    for (const key of ['b', 'c']) await lab.base(key, [20, 20, 20], 64, 32);
    const first = ['a', 'b', 'c'].map(lab.hasBase);
    await lab.base('d', [20, 20, 20], 64, 32);
    return [first, ['a', 'b', 'c', 'd'].map(lab.hasBase)];
  }, panorama(4096));
  expect(kept).toEqual([[true, false, true], [true, false, false, true]]);
});

test('a base that waits for its turn outlives the one that was on screen', async ({ page }) => {
  await open(page, 256, 128, 'mid');
  const kept = await page.evaluate(async (camera) => {
    const { lab } = window;
    const small = { paint: [10, 10, 10] as [number, number, number], width: 64, height: 32 };
    await lab.show('a', camera, small);
    for (const key of ['b', 'c']) await lab.base(key, [20, 20, 20], 64, 32);
    lab.retain(['a', 'b']);
    await lab.base('d', [20, 20, 20], 64, 32);
    const moving = ['a', 'b', 'c', 'd'].map(lab.hasBase);
    await lab.base('c', [20, 20, 20], 64, 32);
    lab.use('a', 'b', 0, undefined, camera);
    lab.retain(['b']);
    await lab.base('e', [20, 20, 20], 64, 32);
    return [moving, ['a', 'b', 'c', 'e'].map(lab.hasBase)];
  }, panorama(4096));
  expect(kept).toEqual([[true, true, false, true], [false, true, true, true]]);
});

test('a level is kept while the screen is near its limit', async ({ page }) => {
  await open(page, 1000, 500);
  const levels = await page.evaluate(
    async ([camera, ...tiles]) => {
      const { lab } = window;
      await lab.show('a', camera, { paint: [90, 90, 90], width: 2048, height: 1024 }, [...tiles]);
      const level = async (density: number): Promise<number> => {
        await lab.lookAtDensity(density);
        return lab.wanted('a').tiles[0]?.level ?? 0;
      };
      const base = 2048 / (2 * Math.PI);
      const half = 4096 / (2 * Math.PI);
      const seen: number[] = [];
      for (const density of [base * 0.6, base * 0.79, base * 0.81, half * 0.79, half * 0.81, half * 0.65, half * 0.63, base * 0.65, base * 0.63]) seen.push(await level(density));
      return seen;
    },
    [panorama(8192), tiled(4096, 2048, 512), tiled(8192, 4096, 512)] as const,
  );
  expect(levels).toEqual([0, 0, 1, 1, 2, 2, 1, 1, 0]);
});

test('every pixel is drawn from the mip level its place in the image asks for', async ({ page }) => {
  await load(page);
  const seen = await page.evaluate(
    async ([camera, ...levels]) => {
      const { lab } = window;
      lab.codedMips();
      await lab.mount(1000, 500);
      await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 }, [...levels]);
      const finest = 8192 / (2 * Math.PI);
      const at = async (reduced: number, pitch: number, x = 0.5): Promise<{ reduced: number; pitch: number; x: number; fov: number; level: number; pixel: number[] }> => {
        await lab.lookAtDensity(finest / 2 ** reduced);
        const { fov } = lab.view();
        await lab.look({ fov, pitch, bearing: 3 });
        const { tiles } = lab.wanted('a');
        await lab.tiles('a', tiles, () => [255, 0, 0]);
        await lab.wait(50);
        return { reduced, pitch, x, fov, level: tiles[0]!.level, pixel: (await lab.pixels([[x, 0.5]], 1000, 500))[0]! };
      };
      const all = [];
      const places: [reduced: number, pitch: number, x?: number][] = [[-1, 3], [0.9, 3], [1.25, 3], [1.25, 60], [1.25, 3, 0.8], [1.25, 3, 0.95], [2.1, 3], [2.1, 3, 0.02], [-1, 75]];
      for (const place of places) all.push(await at(...place));
      return { events: lab.events, all };
    },
    [panorama(8192), tiled(4096, 2048, 512), tiled(8192, 4096, 512)] as const,
  );
  const levelOf = ([red, green, blue]: number[]): number => (green! + 2 * blue!) / (red! + green! + blue!);
  const RADIANS = Math.PI / 180;
  expect(seen.events[0]!.selfTest).toMatchObject({ mipBlit: false, pageTable: true });
  expect(seen.all.map(({ level }) => level)).toEqual([2, 2, 2, 2, 2, 2, 1, 1, 2]);
  for (const { reduced, pitch, x, fov, level, pixel } of seen.all.filter(({ fov: wide }) => wide <= 90)) {
    const aside = Math.atan((2 * x - 1) * Math.tan((fov / 2) * RADIANS));
    const height = Math.asin(Math.sin(pitch * RADIANS) * Math.cos(aside));
    const want = reduced + 0.5 * Math.log2(Math.cos(aside) ** 3 / Math.cos(height)) - 0.6 - (2 - level);
    expect(Math.abs(levelOf(pixel) - Math.max(want, 0)), `${reduced} ${pitch} ${x}: ${levelOf(pixel)}, not ${want}`).toBeLessThan(0.03);
  }
  const [middle, edge] = seen.all.filter(({ level }) => level === 1).map(({ pixel }) => levelOf(pixel));
  expect(edge!).toBeLessThan(middle! - 0.1);
});

test('a base is reduced as little as the tiles are', async ({ page }) => {
  await load(page);
  const pixels = await page.evaluate(async (camera) => {
    const { lab } = window;
    lab.codedBase(2048, 1024);
    await lab.mount(200, 100);
    await lab.show('a', camera, { paint: [255, 0, 0], width: 2048, height: 1024 });
    const seen = [];
    for (const reduced of [0.5, 1.2, 1.7]) {
      await lab.lookAtDensity(1024 / Math.PI / 2 ** reduced);
      seen.push((await lab.pixels([[0.5, 0.5]], 200, 100))[0]!);
    }
    return seen;
  }, panorama(2048));
  const levels = pixels.map(([red, green, blue]) => (green! + 2 * blue!) / (red! + green! + blue!));
  [0, 0.6, 1.1].forEach((want, i) => expect(Math.abs(levels[i]! - want), `${levels}`).toBeLessThan(0.05));
});

test('where the driver makes no mip levels, the browser does', async ({ page }) => {
  await load(page);
  const pixel = await page.evaluate(
    async ([camera, level]) => {
      const { lab } = window;
      lab.withoutBlit();
      await lab.mount(1000, 500);
      await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 }, [level]);
      await lab.look({ fov: 120, bearing: 3, pitch: 3 });
      await lab.tiles('a', lab.wanted('a').tiles, () => [200, 30, 0]);
      await lab.wait(100);
      return (await lab.pixels([[0.5, 0.5]], 250, 125))[0]!;
    },
    [panorama(8192), tiled(8192, 4096, 512)] as const,
  );
  expect(near(pixel, [200, 30, 0])).toBe(true);
});

test('a full array gives up the tiles of other images first, then those not used for longest', async ({ page }) => {
  await open(page, 256, 128, 'low');
  const kept = await page.evaluate(
    async ([camera, level]) => {
      const { lab } = window;
      const picture = { paint: [90, 90, 90] as Rgb, width: 64, height: 32 };
      const cells = [0, 1, 2, 3, 4, 5, 6, 7].map((col) => ({ level: 1, col, row: 1 }));
      const look = async (key: string, col: number): Promise<void> => {
        await lab.look({ bearing: (col - 3.5) * 45, pitch: 22, fov: 10 });
        await lab.tiles(key, lab.wanted(key).tiles.filter((tile) => !lab.hasTile(key, tile)), () => [200, 0, 0], 960, 960);
      };
      const has = (key: string): string => cells.filter((tile) => lab.hasTile(key, tile)).map(({ col }) => col).join('');
      await lab.show('a', camera, picture, [level]);
      for (const col of [0, 1, 2, 3, 4]) await look('a', col);
      const seen = [has('a')];
      await look('a', 0);
      await look('a', 5);
      seen.push(has('a'));
      await look('a', 6.5);
      seen.push(has('a'));
      await lab.show('b', camera, picture, [level]);
      for (const col of [0, 1, 2]) await look('b', col);
      seen.push(has('b'));
      for (const col of [3, 4]) await look('b', col);
      seen.push(has('b'), has('a'));
      return seen;
    },
    [panorama(7680), tiled(7680, 3840, 960)] as const,
  );
  expect(kept).toEqual(['01234', '02345', '04567', '012', '01234', '']);
});

test('tiles are put away and come back without being loaded again', async ({ page }) => {
  await open(page);
  const seen = await page.evaluate(
    async ([camera, level]) => {
      const { lab } = window;
      await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 }, [level]);
      await lab.look({ fov: 100, bearing: 5, pitch: 5 });
      await lab.tiles('a', lab.wanted('a').tiles, () => [200, 0, 0], 960, 960);
      const state = async (): Promise<unknown[]> => {
        await lab.frame();
        const { tiles, limited } = lab.wanted('a');
        return [await lab.pixel(), tiles.length > 0, limited, lab.counts.tiles];
      };
      const before = await state();
      const calls = lab.wantedCalls.length;
      lab.showTiles(false);
      const without = await state();
      lab.showTiles(true);
      return { before, without, after: await state(), told: lab.wantedCalls.length - calls };
    },
    [panorama(7680), tiled(7680, 3840, 960)] as const,
  );
  expect(seen.before.slice(0, 3)).toEqual([[200, 0, 0, 255], true, false]);
  expect(seen.without).toEqual([[90, 90, 90, 255], false, true, seen.before[3]]);
  expect(seen.after).toEqual(seen.before);
  expect(seen.told).toBe(2);
});

test('an array that does not fit into memory is tried at half the size', async ({ page }) => {
  await open(page, 1000, 500, 'low');
  const wanted = await page.evaluate(
    async ([camera, level]) => {
      const { lab } = window;
      await lab.base('warm-up', [0, 0, 0], 4, 2);
      lab.shortOfMemory(1);
      await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 }, [level]);
      await lab.look({ fov: 100, bearing: 5, pitch: 5 });
      const { tiles, limited } = lab.wanted('a');
      await lab.tiles('a', tiles, () => [200, 0, 0], 960, 960);
      return { count: tiles.length, limited, pixel: await lab.pixel() };
    },
    [panorama(7680), tiled(7680, 3840, 960)] as const,
  );
  expect(wanted).toEqual({ count: 2, limited: true, pixel: [200, 0, 0, 255] });
});

test('while the view turns, tiles are chosen again after a quarter of a cell', async ({ page }) => {
  await open(page);
  const counts = await page.evaluate(
    async ([camera, level]) => {
      const { lab } = window;
      await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 }, [level]);
      const columns = (): string => [...new Set(lab.wanted('a').tiles.map(({ col }) => col))].sort().join('');
      const turn = async (steps: number): Promise<string> => {
        for (let i = 0; i < steps; i++) {
          lab.turn(1);
          await lab.frame();
        }
        return columns();
      };
      const start = async (): Promise<string> => {
        await lab.look({ bearing: 14.5 + 22.5, pitch: 22, fov: 10 });
        await lab.frame();
        return columns();
      };
      const seen = [await start(), await turn(6)];
      await lab.wait(400);
      seen.push(columns(), await start(), await turn(13));
      return seen;
    },
    [panorama(7680), tiled(7680, 3840, 960)] as const,
  );
  expect(counts).toEqual(['4', '4', '45', '4', '45']);
});

test('a view is steady while it rests or turns slowly, in sight or near it', async ({ page }) => {
  await open(page);
  const seen = await page.evaluate(
    async ([camera, level]) => {
      const { lab } = window;
      await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 }, [level]);
      await lab.look({ fov: 60 });
      await lab.wait(300);
      lab.pace(() => 20);
      const steady = (): boolean => lab.wanted('a').steady;
      const turn = async (degrees: number): Promise<boolean> => {
        for (let i = 0; i < 12; i++) {
          if (i % 2) lab.turn(2 * degrees);
          await lab.frame();
        }
        return steady();
      };
      const result = { rest: steady(), slow: await turn(0.3), fast: await turn(1.2), zoomed: false, over: false, far: false };
      await lab.wait(400);
      lab.zoom(0.9);
      await lab.frame();
      result.zoomed = steady();
      await lab.wait(400);
      result.over = steady();
      const viewer = document.querySelector('canvas')!.parentElement!;
      viewer.style.marginTop = '900px';
      await lab.wait(100);
      const near = steady();
      viewer.style.marginTop = '9000px';
      await lab.wait(100);
      result.far = steady();
      return { ...result, near, tiles: lab.wanted('a').tiles.length > 0 };
    },
    [panorama(7680), tiled(7680, 3840, 960)] as const,
  );
  expect(seen).toEqual({ rest: true, slow: true, fast: false, zoomed: false, over: true, near: true, far: false, tiles: true });
});

test('a slow device draws fewer pixels while the view moves, and all of them at rest', async ({ page }) => {
  await open(page);
  const seen = await page.evaluate(async (camera) => {
    const { lab } = window;
    await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 });
    await lab.wait(500);
    const period = 1000 / 60;
    lab.pace((width) => Math.ceil((38 * (width / 256) ** 2) / period) * period);
    const before = lab.strained();
    for (let i = 0; i < 50; i++) {
      lab.pan(3, 0);
      await lab.frame();
    }
    const moving = [lab.canvas().width, lab.view().pixelRatio];
    await lab.wait(600);
    return { before, moving, rest: [lab.canvas().width, lab.view().pixelRatio], after: lab.strained() };
  }, panorama(4096));
  expect(seen).toEqual({ before: false, moving: [128, 0.5], rest: [256, 1], after: true });
});

test('uploads are spread over frames while the view moves', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(
    async ([camera, level]) => {
      const { lab } = window;
      await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 }, [level]);
      await lab.look({ fov: 90 });
      const { tiles } = lab.wanted('a');
      await lab.frame();
      const four = tiles.slice(0, 4);
      const first = await lab.burst('a', four, [200, 0, 0]);
      const known = four.every((tile) => lab.hasTile('a', tile));
      const counted: number[] = [lab.counts.tiles];
      for (let i = 0; i < 8; i++) {
        await lab.stir();
        counted.push(lab.counts.tiles);
      }
      return { known, steps: counted.slice(1).map((count, i) => count - counted[i]!), first };
    },
    [panorama(4096), tiled(4096, 2048, 512)] as const,
  );
  expect(result.known).toBe(true);
  expect(result.first).toBeLessThanOrEqual(1);
  expect(Math.max(...result.steps)).toBe(1);
  expect(result.steps.reduce((sum, step) => sum + step, result.first)).toBe(4);
});

test.describe('on a phone', () => {
  test.use({ deviceScaleFactor: 2, viewport: { width: 390, height: 844 } });

  test('wanted 12 with room for 5 gives exactly 5 uploads, then no upload and no draw', async ({ page }) => {
    await open(page, 390, 844, 'low');
    const result = await page.evaluate(
      async ([camera, level]) => {
        const { lab } = window;
        await lab.show('a', camera, { paint: [90, 90, 90], width: 2048, height: 1024 }, [level]);
        await lab.look({ fov: 100, pitch: -45, bearing: 10 });
        const taken: boolean[] = [];
        const upload = async (): Promise<void> => {
          for (const tile of lab.wanted('a').tiles) if (!lab.hasTile('a', tile)) taken.push(await lab.tile('a', tile, [200, 0, 0], 960, 960));
        };
        const { limited, tiles } = lab.wanted('a');
        await upload();
        const calls = lab.wantedCalls.length;
        await lab.wait(700);
        await upload();
        await lab.wait(400);
        const { draws } = lab.counts;
        const refused = await lab.tile('a', { level: 1, col: 5, row: 0 }, [200, 0, 0], 960, 960);
        await lab.wait(500);
        return { limited, tiles: tiles.length, taken, uploads: lab.counts.tiles, draws: lab.counts.draws - draws, refused, calls: lab.wantedCalls.length - calls, canvas: lab.canvas() };
      },
      [panorama(7680), tiled(7680, 3840, 960)] as const,
    );
    expect(result).toEqual({
      limited: true,
      tiles: 5,
      taken: [true, true, true, true, true],
      uploads: 5,
      draws: 0,
      refused: false,
      calls: 0,
      canvas: { width: 780, height: 1688, same: true },
    });
  });
});

test('nothing is drawn at rest or out of sight', async ({ page }) => {
  await open(page);
  const drawn = await page.evaluate(async (camera) => {
    const { lab } = window;
    await lab.show('a', camera, { paint: [0, 200, 0], width: 64, height: 32 });
    await lab.wait(500);
    const drawsIn = async (ms: number, act: () => void): Promise<number> => {
      const { draws } = lab.counts;
      act();
      await lab.wait(ms);
      return lab.counts.draws - draws;
    };
    const viewer = document.querySelector('canvas')!.parentElement!;
    const rest = await drawsIn(300, () => {});
    const turn = await drawsIn(300, () => lab.pan(5, 0));
    await drawsIn(300, () => (viewer.style.marginTop = '9000px'));
    const hidden = await drawsIn(300, () => lab.pan(5, 0));
    await lab.frame();
    const back = await drawsIn(300, () => (viewer.style.marginTop = '0'));
    return { rest, turn: turn > 0 && turn < 4, hidden, back: back > 0 };
  }, panorama(4096));
  expect(drawn).toEqual({ rest: 0, turn: true, hidden: 0, back: true });
});

test('a lost context comes back, on its own canvas or on a new one', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (camera) => {
    const { lab } = window;
    const picture = { paint: [0, 200, 0] as Rgb, width: 64, height: 32 };
    const lose = (): WEBGL_lose_context => {
      const loss = document.querySelector('canvas')!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
      loss.loseContext();
      return loss;
    };
    await lab.show('a', camera, picture);
    const first = document.querySelector('canvas');
    const loss = lose();
    await lab.wait(100);
    const lost = lab.hasBase('a');
    loss.restoreContext();
    await lab.wait(100);
    const same = document.querySelector('canvas') === first;
    await lab.base('a', picture.paint, 64, 32);
    const restored = await lab.pixel();
    lose();
    await lab.wait(1500);
    const replaced = document.querySelector('canvas') !== first && document.querySelectorAll('canvas').length === 1;
    await lab.base('a', picture.paint, 64, 32);
    return { lost, same, restored, replaced, recreated: await lab.pixel(), states: lab.events.map(({ state }) => state) };
  }, panorama(4096));
  expect(result).toEqual({
    lost: false,
    same: true,
    restored: [0, 200, 0, 255],
    replaced: true,
    recreated: [0, 200, 0, 255],
    states: ['ready', 'lost', 'restored', 'lost', 'restored'],
  });
});

test('a context that is lost while it is checked is no broken renderer', async ({ page }) => {
  await load(page);
  const result = await page.evaluate(async (camera) => {
    const { lab } = window;
    const gl = WebGL2RenderingContext.prototype;
    const { getProgramParameter } = gl;
    gl.getProgramParameter = function (...args) {
      gl.getProgramParameter = getProgramParameter;
      this.getExtension('WEBGL_lose_context')!.loseContext();
      return getProgramParameter.apply(this, args);
    };
    await lab.mount(256, 128);
    await lab.show('a', camera, { paint: [0, 200, 0], width: 64, height: 32 });
    await lab.wait(1500);
    await lab.base('a', [0, 200, 0], 64, 32);
    return { states: lab.events.map(({ state }) => state), pixel: await lab.pixel() };
  }, panorama(4096));
  expect(result).toEqual({ states: ['lost', 'restored'], pixel: [0, 200, 0, 255] });
});

test('a context that was lost comes back only when the viewer is in sight', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (camera) => {
    const { lab } = window;
    await lab.show('a', camera, { paint: [0, 200, 0], width: 64, height: 32 });
    const states = (): string => lab.events.map(({ state }) => state).join();
    const viewer = document.querySelector('canvas')!.parentElement!;
    document.querySelector('canvas')!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
    await lab.wait(100);
    viewer.style.marginTop = '9000px';
    await lab.wait(1500);
    const hidden = states();
    viewer.style.marginTop = '0';
    await lab.wait(1500);
    return [hidden, states()];
  }, panorama(4096));
  expect(result).toEqual(['ready,lost', 'ready,lost,restored']);
});

test('an engine that a listener ends takes no more pictures', async ({ page }) => {
  await load(page);
  const result = await page.evaluate(async (camera) => {
    const { lab } = window;
    const mounted = lab.mount(256, 128);
    lab.endWhenReady();
    await mounted;
    try {
      await lab.show('a', camera, { paint: [0, 200, 0], width: 64, height: 32 });
      return { canvases: document.querySelectorAll('canvas').length, base: lab.hasBase('a') };
    } catch (error) {
      return String(error);
    }
  }, panorama(4096));
  expect(result).toEqual({ canvases: 0, base: false });
});

test('a context that keeps getting lost is given up', async ({ page }) => {
  await open(page);
  const states = await page.evaluate(async (camera) => {
    const { lab } = window;
    await lab.show('a', camera, { paint: [0, 200, 0], width: 64, height: 32 });
    for (let i = 0; i < 4; i++) {
      document.querySelector<HTMLCanvasElement>('canvas:last-of-type')?.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
      await lab.wait(1300);
    }
    return { events: lab.events.map((event) => [event.state, (event as { code?: string }).code ?? event.deviceClass]), canvases: document.querySelectorAll('canvas').length };
  }, panorama(4096));
  expect(states.events).toEqual([
    ['ready', 'high'],
    ['lost', 'mid'],
    ['restored', 'mid'],
    ['lost', 'low'],
    ['restored', 'low'],
    ['lost', 'low'],
    ['restored', 'low'],
    ['lost', 'low'],
    ['static', 'low'],
    ['static', 'context_lost'],
  ]);
  expect(states.canvases).toBe(0);
});

const GRID = Array.from({ length: 96 }, (_, i): [number, number] => [((i % 12) + 0.5) / 12, (Math.floor(i / 12) + 0.5) / 8]);

test('a walk begins with one image and ends with the other', async ({ page }) => {
  await open(page);
  const pixels = await page.evaluate(
    async ([camera, points]) => {
      const { lab } = window;
      const size = { width: 1024, height: 512 };
      await lab.show('b', camera, { paint: 'mirrored', ...size });
      await lab.look({ bearing: 30, pitch: -25, fov: 95 });
      const second = await lab.pixels(points);
      await lab.show('a', camera, { paint: 'gradient', ...size });
      const first = await lab.pixels(points);
      lab.use('b', 'b');
      const seen = [];
      for (const step of [3, 25]) {
        lab.walk({ part: 0, mix: 0, step, bearing: 40, hidden: 40 });
        seen.push(await lab.pixels(points));
        lab.walk({ part: 1, mix: 1, step, bearing: 40, hidden: 40 });
        seen.push(await lab.pixels(points));
      }
      return { first, second, seen };
    },
    [panorama(4096), GRID] as const,
  );
  const far = (got: number[][], want: number[][]): number => Math.max(...got.flatMap((pixel, i) => pixel.map((value, j) => Math.abs(value - want[i]![j]!))));
  expect(pixels.seen.map((seen, i) => far(seen, i % 2 ? pixels.second : pixels.first) <= 1)).toEqual([true, true, true, true]);
  expect(far(pixels.first, pixels.second)).toBeGreaterThan(100);
});

for (const [step, turn] of [[3, 0], [25, 0], [10, 25]] as const) {
  test(`on a step of ${step} m and ${turn} degrees both images lie on the ground and on the far sphere`, async ({ page }) => {
    await open(page);
    const seen = await page.evaluate(
      async ([camera, points, metres, degrees]) => {
        const { lab } = window;
        const size = { width: 1024, height: 512 };
        await lab.show('b', camera, { paint: 'mirrored', ...size });
        await lab.show('a', camera, { paint: 'gradient', ...size });
        lab.use('b', 'b');
        const result = [];
        for (const part of [0.25, 0.5, 0.8]) {
          for (const look of [{ bearing: 70, pitch: -10 }, { bearing: 160, pitch: -50 }, { bearing: 250, pitch: 15 }]) {
            await lab.look({ ...look, fov: 95 });
            const way = { part, mix: 0.4, step: metres, bearing: 70, turn: degrees };
            lab.walk(way);
            result.push({ pixels: await lab.pixels(points), ways: lab.ways(way, points) });
          }
        }
        return { result, error: lab.glError() };
      },
      [panorama(4096), GRID, step, turn] as const,
    );
    let compared = 0;
    let moved = 0;
    for (const { pixels, ways } of seen.result) {
      pixels.forEach((pixel, i) => {
        const [a, b] = ways.map((way) => way[i]!.uv) as [[number, number], [number, number]];
        if ([a, b].some(([u]) => u < 0.03 || u > 0.97)) return;
        const want = [0.6 * a[0] * 255 + 0.4 * (255 - b[0] * 255), (0.6 * a[1] + 0.4 * b[1]) * 255, 0.6 * 128 + 0.4 * 20];
        expect(near(pixel, want, 3), `${pixel} for ${want}`).toBe(true);
        compared++;
        if (Math.abs(a[0] - b[0]) > 0.05) moved++;
      });
    }
    expect(compared).toBeGreaterThan(600);
    expect(moved).toBeGreaterThan(50);
    expect(seen.error).toBe(0);
  });
}

type Parts = Record<'first' | 'second' | 'both', number[][]>;

test('on the way neither image shows its carrier where the other one has the ground', async ({ page }) => {
  await open(page);
  const seen = await page.evaluate(
    async ([camera, points]) => {
      const { lab } = window;
      const picture = { paint: 'carrier' as const, width: 1024, height: 512 };
      await lab.show('b', camera, picture);
      await lab.show('a', camera, picture);
      lab.use('b', 'b');
      const result = [];
      for (const hidden of [38, 0]) {
        const way = { part: 0.5, mix: 0.5, step: 3, hidden };
        lab.walk(way);
        for (const bearing of [0, 180]) {
          await lab.look({ bearing, pitch: -55, fov: 100 });
          result.push({ pixels: await lab.pixels(points), ways: lab.ways(way, points) });
        }
      }
      return result;
    },
    [panorama(4096), GRID] as const,
  );
  const [ahead, back, ...plain] = seen.map(({ pixels, ways }) => {
    const parts: Parts = { first: [], second: [], both: [] };
    pixels.forEach((pixel, i) => {
      const [first, second] = ways.map((way) => way[i]!.elevation) as [number, number];
      if (first < -42 && second < -42) parts.both.push(pixel);
      else if (first < -42 && second > -34) parts.first.push(pixel);
      else if (second < -42 && first > -34) parts.second.push(pixel);
    });
    return parts;
  }) as [Parts, Parts, Parts, Parts];
  for (const [only, both] of [[ahead.second, ahead.both], [back.first, back.both]] as const) {
    expect(only.length).toBeGreaterThan(5);
    expect(only.every((pixel) => near(pixel, GREEN, 4))).toBe(true);
    expect(both.length).toBeGreaterThan(5);
    expect(both.every((pixel) => near(pixel, RED, 4))).toBe(true);
  }
  expect([...plain[0]!.second, ...plain[1]!.first].every((pixel) => near(pixel, [128, 128, 0], 6))).toBe(true);
});

const WIDE: CameraModel = { projection: 'perspective', width: 2048, height: 1024, hfov: 120, hfovSource: 'table' };

test('on the way the one flat photo goes on beside the other, and at the ends each is alone', async ({ page }) => {
  await open(page);
  const seen = await page.evaluate(
    async ([camera, points]) => {
      const { lab } = window;
      const size = { width: 1024, height: 512 };
      await lab.show('b', camera, { paint: [0, 0, 220], ...size });
      const alone: Record<string, number[][]> = {};
      const look = async (name: string, fov: number): Promise<void> => {
        await lab.look({ fov });
        alone[name] = await lab.pixels(points);
      };
      await look('second', 118);
      await look('second in a wide view', 150);
      await lab.show('a', camera, { paint: [0, 220, 0], ...size });
      await look('first', 118);
      await look('first in a wide view', 150);
      lab.use('b', 'b');
      const walks: Record<string, number[][]> = {};
      const walk = async (name: string, fov: number, way: { part: number; mix: number; step?: number; turn?: number }): Promise<void> => {
        await lab.look({ fov });
        lab.walk({ step: 5, ...way });
        walks[name] = await lab.pixels(points);
      };
      await walk('half the way', 118, { part: 0.5, mix: 0.5 });
      await walk('in a bend', 104, { part: 0.5, mix: 0.5, turn: 10 });
      await walk('nearly there', 118, { part: 0.9, mix: 1 });
      await walk('backwards', 118, { part: 0.1, mix: 0, step: -5 });
      for (const [name, part] of [['first', 0], ['second', 1]] as const) {
        await walk(name, 118, { part, mix: part, turn: 10 });
        await walk(`${name} in a wide view`, 150, { part, mix: part, turn: 10 });
      }
      return { alone, walks };
    },
    [WIDE, [...GRID, ...GRID.map(([x, y]): [number, number] => [x < 0.5 ? 0.004 : 0.996, y])]] as [CameraModel, [number, number][]],
  );

  for (const [name, want] of Object.entries(seen.alone)) expect(seen.walks[name], name).toEqual(want);
  expect(seen.alone['first in a wide view']!.some((pixel) => Math.max(...pixel.slice(0, 3)) < 90)).toBe(true);
  for (const name of ['half the way', 'in a bend', 'nearly there', 'backwards']) {
    const pixels = seen.walks[name]!;
    expect(pixels.every(([red, green, blue]) => red! < 3 && Math.abs(green! + blue! - 220) < 4), name).toBe(true);
    expect(new Set(pixels.map(([, green]) => green! > 215)).size, name).toBe(2);
  }
});

for (const [what, first, second] of [
  ['an image', panorama(4096), panorama(4096)],
  ['a flat photo', WIDE, panorama(4096)],
  ['a panorama', panorama(4096), WIDE],
] as const) {
  test(`${what} that leaves keeps its own view`, async ({ page }) => {
    await open(page);
    const result = await page.evaluate(
      async ([leaves, comes, points]) => {
        const { lab } = window;
        const size = { width: 1024, height: 512 };
        await lab.show('b', comes, { paint: 'mirrored', ...size });
        await lab.show('a', leaves, { paint: 'gradient', ...size });
        await lab.look({ bearing: 20, pitch: 10, fov: 110 });
        const before = await lab.pixels(points);
        lab.use('a', 'b');
        await lab.look({ bearing: 60, pitch: -20, fov: 40 });
        lab.use('a', 'a', 0, { bearing: -40, pitch: 30, fov: 110 / 40 });
        lab.use('b', 'b');
        lab.mix(0);
        return { before, after: await lab.pixels(points) };
      },
      [first, second, GRID] as const,
    );
    expect(result.after.every((pixel, i) => near(pixel, result.before[i]!, 1))).toBe(true);
  });
}

test('beside a flat photo its edge goes on, dark and out of focus', async ({ page }) => {
  await open(page);
  const flat: CameraModel = { projection: 'perspective', width: 1600, height: 900, hfov: 60, hfovSource: 'table' };
  const seen = await page.evaluate(async (camera) => {
    const { lab } = window;
    await lab.show('a', camera, { paint: 'leftGreen', width: 1024, height: 576 });
    const row = Array.from({ length: 256 }, (_, i): [number, number] => [(i + 0.5) / 256, 0.5]);
    await lab.look({ fov: 100 });
    const rest = await lab.pixels(row);
    await lab.look({ bearing: 30, fov: 60 });
    const dragged = await lab.pixels(row);
    await lab.look({ bearing: 180, fov: 60 });
    return { rest, dragged, behind: await lab.pixel(), clear: await lab.pixels([[0.02, 0.02], [0.98, 0.98], [0.5, 0.98]]) };
  }, flat);
  const bright = (pixel: number[]): number => Math.max(...pixel.slice(0, 3));
  const edge = Math.tan(Math.PI / 6) / Math.tan((50 * Math.PI) / 180);
  const at = (x: number): number[] => seen.rest[Math.floor(((x + 1) / 2) * 256)]!;
  expect([...seen.rest, ...seen.dragged, ...seen.clear, seen.behind].every(([, , , alpha]) => alpha === 255)).toBe(true);
  expect(near(at(-edge + 0.03), [0, 220, 0])).toBe(true);
  expect(near(at(edge - 0.03), [0, 0, 220])).toBe(true);
  const [left, right] = [at(-edge - 0.03), at(edge + 0.03)];
  expect(left[1]! - left[2]!).toBeGreaterThan(15);
  expect(right[2]! - right[1]!).toBeGreaterThan(5);
  expect(bright(left)).toBeLessThan(90);
  expect(bright(at(-0.95))).toBeLessThan(bright(left));
  expect(seen.behind).toEqual([10, 14, 22, 255]);
  expect(near(seen.dragged[100]!, [0, 0, 220])).toBe(true);
  expect(bright(seen.dragged[160]!)).toBeLessThan(90);
});

test('around the poles a panorama is as fine as anywhere else', async ({ page }) => {
  await open(page, 900, 506);
  const worst = await page.evaluate(async (camera) => {
    const { lab } = window;
    await lab.show('a', camera, { paint: 'gradient', width: 2048, height: 1024 });
    const result: number[] = [];
    for (const pitch of [-90, 90]) {
      await lab.look({ pitch, fov: 100 });
      const points = Array.from({ length: 900 }, (_, i): [number, number] => [(450.5 + (i % 30) - 15) / 900, (253.5 + Math.floor(i / 30) - 15) / 506]);
      const pixels = await lab.pixels(points, 900, 506);
      const errors = lab.places('a', points, 900, 506).map((uv, i) => {
        const [u, v] = uv!;
        const rough = 1 / (2 * Math.PI * Math.hypot((i % 30) - 14.5, Math.floor(i / 30) - 14.5));
        return u < 0.03 + rough || u > 0.97 - rough ? 0 : Math.max(Math.abs(pixels[i]![0]! - u * 255) - rough * 255, Math.abs(pixels[i]![1]! - v * 255));
      });
      result.push(Math.max(...errors));
    }
    return result;
  }, panorama(4096));
  expect(Math.max(...worst)).toBeLessThan(4);
});

for (const [name, times, want] of [
  ['a base that finds no memory at first gets the place of what is not on screen', 1, { code: 'done', size: 512, kept: [true, false, true], pixel: [0, 0, 200, 255] }],
  ['a base that finds no memory at all comes at half the size', 2, { code: 'done', size: 256, kept: [true, false, true], pixel: [0, 0, 200, 255] }],
  ['a base for which there is no memory is told about', 9, { code: 'image_decode_failed', size: undefined, kept: [true, false, false], pixel: [90, 90, 90, 255] }],
] as const) {
  test(name, async ({ page }) => {
    await open(page);
    const result = await page.evaluate(
      async ([camera, level, count]) => {
        const { lab } = window;
        await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 }, [level]);
        await lab.base('other', [1, 2, 3], 64, 32);
        await lab.look({ fov: 40 });
        const { tiles } = lab.wanted('a');
        await lab.tiles('a', tiles, () => [90, 90, 90]);
        lab.shortOfMemory(count, 'texStorage2D');
        const code = await lab.base('b', [0, 0, 200], 512, 256).then(() => 'done', (error: { code: string }) => error.code);
        const lost = tiles.some((tile) => lab.hasTile('a', tile));
        const size = lab.sizeOf('b')?.width;
        const kept = ['a', 'other', 'b'].map(lab.hasBase);
        if (code === 'done') lab.use('a', 'b', 0, undefined, camera);
        return { lost, result: { code, size, kept, pixel: await lab.pixel() }, again: lab.wanted('a').tiles.length };
      },
      [panorama(4096), tiled(4096, 2048, 512), times] as const,
    );
    expect(result.result).toEqual(want);
    expect(result.lost).toBe(false);
    if (want.code !== 'done') expect(result.again).toBeGreaterThan(0);
  });
}

test('a base that came during a transition is counted when it ends', async ({ page }) => {
  await open(page, 256, 128, 'low');
  const kept = await page.evaluate(async (camera) => {
    const { lab } = window;
    const size = { width: 64, height: 32 };
    await lab.show('a', camera, { paint: [1, 1, 1], ...size });
    await lab.base('b', [2, 2, 2], 64, 32);
    lab.use('b', 'b', 0, undefined, camera);
    lab.mix(0.5);
    await lab.base('c', [3, 3, 3], 64, 32);
    const during = ['a', 'b', 'c'].map(lab.hasBase);
    lab.mix(null);
    lab.use('a', 'b');
    lab.use('b', null);
    return [during, ['a', 'b', 'c'].map(lab.hasBase)];
  }, panorama(4096));
  expect(kept).toEqual([[true, true, true], [false, true, true]]);
});

test('another pixel ratio is noticed where the element keeps its size', async ({ page }) => {
  await page.addInitScript(() => {
    let ratio = 1;
    const asked = new Map<string, (event: object) => void>();
    Object.defineProperty(window, 'devicePixelRatio', { get: () => ratio });
    const { matchMedia } = window;
    window.matchMedia = (query) => {
      if (!query.includes('resolution')) return matchMedia.call(window, query);
      const remove = (): void => void asked.delete(query);
      return { matches: true, addEventListener: (_: string, listener: (event: object) => void) => asked.set(query, listener), removeEventListener: remove } as unknown as MediaQueryList;
    };
    Object.assign(window, {
      ratios: asked,
      go(next: number) {
        const old = asked.get(`(resolution: ${ratio}dppx)`)!;
        ratio = next;
        old({ matches: false });
      },
    });
  });
  await open(page);
  const seen = await page.evaluate(async (camera) => {
    const { lab } = window;
    const { go, ratios } = window as unknown as { go(ratio: number): void; ratios: Map<string, unknown> };
    await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 });
    const sizes = [];
    for (const ratio of [2, 1.5]) {
      go(ratio);
      await lab.frame();
      const { width, height } = lab.canvas();
      sizes.push([width, height, lab.view().pixelRatio, [...ratios.keys()].join()]);
    }
    lab.remove();
    return [...sizes, ratios.size];
  }, panorama(4096));
  expect(seen).toEqual([[512, 256, 2, '(resolution: 2dppx)'], [384, 192, 1.5, '(resolution: 1.5dppx)'], 0]);
});

for (const [name, most, device] of [
  ['a GPU with small textures counts as a small device', 4096, 'low'],
  ['a context that is lost already says nothing about the device', null, 'high'],
] as const) {
  test(name, async ({ page }) => {
    await load(page);
    const seen = await page.evaluate(
      async ([camera, size]) => {
        const { lab } = window;
        lab.limit('MAX_TEXTURE_SIZE', size);
        await lab.mount(256, 128, 'auto');
        await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 });
        return lab.events.map(({ state, deviceClass }) => [state, deviceClass]);
      },
      [panorama(4096), most] as const,
    );
    expect(seen).toEqual([['ready', device]]);
  });
}

for (const [name, drawing, test_] of [
  ['the page table', 1, 'pageTable'],
  ['a direction', 2, 'direction'],
] as const) {
  test(`a driver that gets ${name} wrong is not drawn with`, async ({ page }) => {
    await load(page);
    const result = await page.evaluate(
      async ([camera, spoiled]) => {
        const { lab } = window;
        lab.spoil(spoiled);
        await lab.mount(256, 128);
        await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 });
        return { events: lab.events, canvases: document.querySelectorAll('canvas').length };
      },
      [panorama(4096), drawing] as const,
    );
    expect(result.events.map((event) => [event.state, (event as { code?: string }).code])).toEqual([
      ['static', undefined],
      ['static', 'renderer_selftest_failed'],
    ]);
    expect(result.events[0]!.selfTest).toMatchObject({ [test_]: false });
    expect(result.canvases).toBe(0);
  });
}

test('the filter against slanted views is off in a transition, and for good where the seam is not clean', async ({ page, browserName }) => {
  const run = async (spoiled: number[]): Promise<number[]> => {
    await load(page);
    return page.evaluate(
      async ([camera, drawings]) => {
        const { lab } = window;
        lab.spoil(...drawings);
        await lab.mount(256, 128);
        await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 });
        await lab.base('b', [9, 9, 9], 64, 32);
        await lab.frame();
        const seen = [lab.filters.pop()!];
        lab.use('b', 'b', 0, undefined, camera);
        lab.mix(0.5);
        await lab.frame();
        seen.push(lab.filters.pop()!);
        lab.mix(null);
        await lab.frame();
        seen.push(lab.filters.pop()!);
        return seen;
      },
      [panorama(4096), spoiled] as const,
    );
  };
  if (browserName === 'chromium') expect(await run([])).toEqual([4, 1, 4]);
  expect((await run([0])).slice(0, 1)).toEqual([1]);
});

test('at rest uploads take a part of every frame, not all of it', async ({ page }) => {
  await open(page, 1000, 500);
  const steps = await page.evaluate(
    async ([camera, level]) => {
      const { lab } = window;
      await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 }, [level]);
      await lab.look({ fov: 90, bearing: 3, pitch: 3 });
      const { tiles } = lab.wanted('a');
      await lab.wait(300);
      lab.slowUploads(3.5);
      const counted = [lab.counts.tiles, lab.counts.tiles + (await lab.hand('a', tiles.slice(0, 6), [200, 0, 0]))];
      while (counted[counted.length - 1]! < 6) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        if (lab.counts.tiles > counted[counted.length - 1]!) counted.push(lab.counts.tiles);
      }
      return counted.slice(1).map((count, i) => count - counted[i]!);
    },
    [panorama(4096), tiled(4096, 2048, 512)] as const,
  );
  expect(steps.reduce((sum, step) => sum + step)).toBe(6);
  expect(Math.max(...steps)).toBe(2);
});

test('a memory budget leaves the tiles what the bases do not need', async ({ page }) => {
  const rooms = [];
  for (const memoryBudget of [50, 70, 400]) {
    await load(page);
    rooms.push(
      await page.evaluate(
        async ([camera, level, budget]) => {
          const { lab } = window;
          await lab.mount(1000, 500, 'high', { memoryBudget: budget });
          await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 }, [level]);
          await lab.look({ fov: 100, bearing: 5, pitch: -30 });
          const { tiles, limited } = lab.wanted('a');
          return [tiles.length, limited];
        },
        [panorama(7680), tiled(7680, 3840, 960), memoryBudget] as const,
      ),
    );
  }
  expect(rooms[0]).toEqual([0, true]);
  expect(rooms[1]).toEqual([5, true]);
  expect(rooms[2]![1]).toBe(false);
});

test('a level that has no room for the whole view gives way to the one before it, if that is nearly enough', async ({ page }) => {
  const seen: [number[], boolean][] = [];
  for (const [memoryBudget, fov] of [[400, 80], [70, 80], [70, 65]] as const) {
    await load(page);
    seen.push(
      await page.evaluate(
        async ([camera, half, full, budget, wide]) => {
          const { lab } = window;
          await lab.mount(1000, 500, 'high', { memoryBudget: budget });
          await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 }, [half, full]);
          await lab.look({ fov: wide, bearing: 5, pitch: -40 });
          const { tiles, limited } = lab.wanted('a');
          return [tiles.map(({ level }) => level), limited];
        },
        [panorama(7680), tiled(3840, 1920, 960), tiled(7680, 3840, 960), memoryBudget, fov] as const,
      ),
    );
  }
  expect(new Set(seen[0]![0])).toEqual(new Set([2]));
  expect(seen[0]![0].length).toBeGreaterThan(5);
  expect(new Set(seen[1]![0])).toEqual(new Set([1]));
  expect(new Set(seen[2]![0])).toEqual(new Set([2]));
  expect(seen.map(([, limited]) => limited)).toEqual([false, false, true]);
});

test('a level whose tiles have room in one direction and not in the next is not taken in turns', async ({ page }) => {
  await load(page);
  const seen = await page.evaluate(
    async ([camera, half, full]) => {
      const { lab } = window;
      await lab.mount(1000, 500, 'high', { memoryBudget: 75 });
      await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 }, [half, full]);
      const turn = async (fov: number): Promise<number[]> => {
        const levels: number[] = [];
        for (let bearing = 0; bearing < 180; bearing += 15) {
          await lab.look({ fov, bearing, pitch: -20 });
          levels.push(lab.wanted('a').tiles[0]!.level);
        }
        return levels;
      };
      return [await turn(90), await turn(60), await turn(90)];
    },
    [panorama(7680), tiled(3840, 1920, 960), tiled(7680, 3840, 960)] as const,
  );
  const changes = seen.map((levels) => levels.filter((level, i) => i && level !== levels[i - 1]).length);
  expect(changes[0]).toBeLessThanOrEqual(1);
  expect(changes[2]).toBeLessThanOrEqual(1);
  expect(seen.map((levels) => levels.pop())).toEqual([1, 2, 1]);
});

test('after a loss the tiles have the memory of the next class at most, whatever the budget', async ({ page }) => {
  const rooms: number[][] = [];
  for (const [device, losses] of [['high', 2], ['low', 0]] as const) {
    await load(page);
    rooms.push(
      await page.evaluate(
        async ([camera, level, deviceClass, count]) => {
          const { lab } = window;
          const seen: number[] = [];
          await lab.mount(1000, 500, deviceClass, deviceClass === 'high' ? { memoryBudget: 400 } : {});
          for (let i = 0; i <= count; i++) {
            if (i) {
              document.querySelector<HTMLCanvasElement>('canvas:last-of-type')!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
              await lab.wait(1300);
            }
            await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 }, [level]);
            await lab.look({ fov: 100, bearing: 5, pitch: -30 });
            seen.push(lab.wanted('a').tiles.length);
          }
          return seen;
        },
        [panorama(7680), tiled(7680, 3840, 960), device, losses] as const,
      ),
    );
  }
  const [[first, , last], [low]] = rooms as [number[], number[]];
  expect(first).toBeGreaterThan(low!);
  expect(last).toBe(low);
});

test('the copy for the time after a loss does not wait for a shader', async ({ page }) => {
  await load(page);
  const asked = await page.evaluate(
    async ([camera, photo]) => {
      const { lab } = window;
      lab.compiling(0);
      await lab.mount(256, 128);
      await lab.show('a', camera, { paint: [0, 200, 0], width: 64, height: 32 });
      await lab.frame();
      const questions = lab.compiling(Infinity);
      await lab.show('b', photo, { paint: [0, 0, 200], width: 64, height: 32 });
      await lab.wait(800);
      return questions.filter((question) => question === 'link');
    },
    [panorama(4096), { projection: 'perspective', width: 400, height: 200, hfov: 100, hfovSource: 'table' }] as const,
  );
  expect(asked).toEqual([]);
});

test('a shader is waited for without holding up the page, the first one and one for another kind of picture', async ({ page }) => {
  await load(page);
  const seen = await page.evaluate(
    async ([camera, photo]) => {
      const { lab } = window;
      const asked = lab.compiling(4);
      await lab.mount(256, 128);
      await lab.show('a', camera, { paint: [0, 200, 0], width: 64, height: 32 });
      const pixel = await lab.pixel();
      const first = [...asked];
      const { draws } = lab.counts;
      const again = lab.compiling(3);
      await lab.show('b', photo, { paint: [0, 0, 200], width: 64, height: 32 });
      while (again.length < 2) await new Promise((resolve) => requestAnimationFrame(resolve));
      const during = lab.counts.draws - draws;
      await lab.frame();
      return { first, pixel, during, again, states: lab.events.map(({ state }) => state), last: await lab.pixel(), drawn: lab.counts.draws - draws };
    },
    [panorama(4096), { projection: 'perspective', width: 400, height: 200, hfov: 100, hfovSource: 'table' }] as const,
  );
  expect(seen.first).toEqual(['done?', 'done?', 'done?', 'done?', 'done?', 'link']);
  expect(seen.states).toEqual(['ready']);
  expect(seen.pixel).toEqual([0, 200, 0, 255]);
  expect(seen.during).toBe(0);
  expect(seen.again).toEqual(['done?', 'done?', 'done?', 'done?', 'link']);
  expect(near(seen.last, [0, 0, 200])).toBe(true);
  expect(seen.drawn).toBeGreaterThan(0);
});

test('a tile whose smaller versions cannot be made is asked for again, and no bitmap stays open', async ({ page }) => {
  await load(page);
  const result = await page.evaluate(
    async ([camera, level]) => {
      const { lab } = window;
      lab.withoutBlit();
      await lab.mount(1000, 500);
      await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 }, [level]);
      await lab.look({ fov: 120, bearing: 3, pitch: 3 });
      const bitmaps = lab.countBitmaps((width) => width === 128);
      const [tile] = lab.wanted('a').tiles;
      const calls = lab.wantedCalls.length;
      const taken = await lab.tile('a', tile!, [200, 30, 0], 512, 512);
      await lab.wait(100);
      return { taken, bitmaps, calls: lab.wantedCalls.length - calls, has: lab.hasTile('a', tile!) };
    },
    [panorama(8192), tiled(8192, 4096, 512)] as const,
  );
  expect(result).toEqual({ taken: true, bitmaps: { made: 2, closed: 2 }, calls: 1, has: false });
});

test('while a lost context is away the last picture shows', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(
    async ([camera, points]) => {
      const { lab } = window;
      await lab.show('a', camera, { paint: 'gradient', width: 1024, height: 512 });
      await lab.look({ bearing: 30, fov: 90 });
      await lab.wait(700);
      const before = await lab.pixels(points);
      document.querySelector('canvas')!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
      await lab.wait(300);
      const copy = document.querySelector('canvas')!;
      const { width, height } = copy.getBoundingClientRect();
      const ctx = copy.getContext('2d')!;
      const during = points.map(([x, y]) => [...ctx.getImageData(Math.floor(x * copy.width), Math.floor(y * copy.height), 1, 1).data]);
      const states = [lab.events.map(({ state }) => state).join()];
      await lab.wait(900);
      const waiting = document.querySelectorAll('canvas').length;
      await lab.base('a', [0, 200, 0], 64, 32);
      await lab.frame();
      states.push(lab.events.map(({ state }) => state).join());
      return { before, during, size: [width, height], states, canvases: [waiting, document.querySelectorAll('canvas').length] };
    },
    [panorama(4096), GRID] as const,
  );
  expect(result.during.every((pixel, i) => near(pixel, result.before[i]!, 2))).toBe(true);
  expect(result.size).toEqual([256, 128]);
  expect(result.states).toEqual(['ready,lost', 'ready,lost,restored']);
  expect(result.canvases).toEqual([2, 1]);
});

test('a context that the browser returns while nobody looks is filled when somebody does', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async (camera) => {
    const { lab } = window;
    await lab.show('a', camera, { paint: [0, 200, 0], width: 64, height: 32 });
    const states = (): string => lab.events.map(({ state }) => state).join();
    const viewer = document.querySelector('canvas')!.parentElement!;
    const loss = document.querySelector('canvas')!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
    loss.loseContext();
    await lab.wait(100);
    viewer.style.marginTop = '9000px';
    await lab.wait(100);
    loss.restoreContext();
    await lab.wait(300);
    const hidden = [states(), lab.refills.count];
    viewer.style.marginTop = '0';
    await lab.wait(300);
    return [hidden, [states(), lab.refills.count]];
  }, panorama(4096));
  expect(result).toEqual([['ready,lost', 0], ['ready,lost,restored', 1]]);
});

test('the context is asked for the way the host prefers', async ({ page }) => {
  await load(page);
  const asked = await page.evaluate(async (camera) => {
    const { lab } = window;
    const seen: unknown[] = [];
    const { getContext } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      if (args[0] === 'webgl2') seen.push((args[1] as WebGLContextAttributes).powerPreference);
      return (getContext as (...args: unknown[]) => unknown).apply(this, args);
    } as typeof getContext;
    for (const powerPreference of [undefined, 'low-power', 'high-performance', 'low-power'] as const) {
      await lab.mount(64, 64, 'high', powerPreference && { powerPreference });
      await lab.show('a', camera, { paint: [90, 90, 90], width: 64, height: 32 });
      lab.remove();
      await lab.wait(50);
    }
    return seen;
  }, panorama(4096));
  expect(asked).toEqual(['default', 'low-power', 'high-performance']);
});
