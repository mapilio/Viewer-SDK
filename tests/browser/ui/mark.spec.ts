import type { Locator, Page } from '@playwright/test';
import type { BlurRequest } from '../../../src/types/index.ts';
import { expect, test as sealed } from '../../fixtures/network.ts';
import { sequence } from '../../fixtures/town.ts';
import { readPng } from '../core/png.ts';
import { id, load, open as openViewer, routes, shown, spoken, watched } from '../viewer/bench.ts';
import { button, clashes, focused, loosen, menu, part, ratio, reach, style, TOUCH } from './bench.ts';

const test = watched(sealed);

const VIEW = { bearing: 90, pitch: 0, fov: 60 };
const FLAT = String(sequence('cross-phone').points[3]!.id);

const boxes = (page: Page): Locator => page.locator('.mark');

const patches = (page: Page): Locator => page.locator('.patch');

const begin = async (page: Page): Promise<void> => {
  await button(page, 'More').click();
  await menu(page).getByRole('button', { name: 'Blur a face or plate' }).click();
  await expect(part(page, 'marking').first()).toBeVisible();
};

const open = async (page: Page, options: object = {}): Promise<void> => {
  await openViewer(page, { ui: 'full', image: id(12), view: VIEW, reducedMotion: true, ...options });
  await begin(page);
};

const draw = async (page: Page, from: [number, number], to: [number, number]): Promise<void> => {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
  await page.mouse.move(...to);
  await page.mouse.up();
};

const rect = async (locator: Locator): Promise<number[]> => {
  const { x, y, width, height } = (await locator.boundingBox())!;
  return [x, y, x + width, y + height].map(Math.round);
};

const near = (found: number[], wanted: number[], by = 2): void => found.forEach((value, i) => expect(Math.abs(value - wanted[i]!), `${found} for ${wanted}`).toBeLessThanOrEqual(by));

const view = (page: Page): Promise<{ bearing: number; pitch: number; fov: number }> => page.evaluate(() => window.viewerBench.viewer.getView());

const take = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const taken: { request?: BlurRequest; resolve?(): void; reject?(error: Error): void } = {};
    Object.assign(window, { taken });
    window.viewerBench.viewer.setOptions({ onBlurRequest: (request) => new Promise<void>((resolve, reject) => Object.assign(taken, { request, resolve, reject })) });
  });

const taken = (page: Page): Promise<BlurRequest> => page.evaluate(() => (window as unknown as { taken: { request: BlurRequest } }).taken.request);

const handles = async (page: Page): Promise<boolean[]> => {
  const { x, y, width, height } = (await boxes(page).boundingBox())!;
  const clip = { x: Math.round(x) - 2, y: Math.round(y) - 2, width: Math.round(width) + 4, height: Math.round(height) + 4 };
  const picture = (await page.screenshot({ clip, scale: 'css' })).toString('base64');
  return page.evaluate(async (data) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))]));
    const context = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d')!;
    context.drawImage(image, 0, 0);
    const [right, bottom] = [image.width - 1, image.height - 1];
    return ([[0, 0], [right, 0], [0, bottom], [right, bottom]] as const).map(([left, top]) => context.getImageData(left, top, 1, 1).data.every((value) => value > 250));
  }, picture);
};

const colours = async (page: Page, [left, top, right, bottom]: [number, number, number, number]): Promise<number[][][]> => {
  const picture = readPng(await page.screenshot({ clip: { x: left, y: top, width: right - left, height: bottom - top }, scale: 'css' }));
  return Array.from({ length: picture.height }, (_, y) => Array.from({ length: picture.width }, (_, x) => picture.at(x, y)));
};

const contrast = (rows: number[][][]): number =>
  Math.max(...rows.flatMap((row) => row.slice(1).flatMap((colour, i) => colour.map((value, channel) => Math.abs(value - row[i]![channel]!)))));

const mean = (rows: number[][][]): number[] => [0, 1, 2].map((channel) => rows.flat().reduce((sum, colour) => sum + colour[channel]!, 0) / rows.flat().length);

const settle = (page: Page, how: 'resolve' | 'reject'): Promise<void> =>
  page.evaluate((name) => (window as unknown as { taken: Record<string, (error: Error) => void> }).taken[name]!(new Error('Not now')), how);

test.use({ viewport: { width: 1000, height: 600 } });

test('a box is drawn, stays on its place in the picture and keeps the shape of the pointer', async ({ page }) => {
  await open(page);
  await draw(page, [300, 200], [420, 240]);
  await expect(boxes(page)).toHaveCount(1);
  near(await rect(boxes(page)), [300, 200, 420, 240]);
  await expect(page.getByRole('button', { name: 'Number plate', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await view(page)).bearing).toBeGreaterThan(95);
  await expect.poll(async () => (await rect(boxes(page)))[0]).toBeLessThan(250);
  await page.evaluate((to) => window.viewerBench.viewer.setView(to), VIEW);
  await expect.poll(async () => Math.abs((await rect(boxes(page)))[0]! - 300)).toBeLessThanOrEqual(2);
  await page.mouse.move(500, 300);
  await page.mouse.wheel(0, -300);
  await expect.poll(async () => (await view(page)).fov).toBeLessThan(58);
  expect(await shown(page)).toBe(id(12));
});

test('a click puts a box of the usual size down and never leads to another photo', async ({ page }) => {
  await open(page);
  await page.mouse.click(500, 420);
  await page.mouse.click(700, 300);
  await expect(boxes(page)).toHaveCount(2);
  near(await rect(boxes(page).first()), [470, 390, 530, 450]);
  await expect(boxes(page).nth(1)).toHaveAttribute('aria-current', 'true');
  await expect(button(page, 'Face')).toHaveAttribute('aria-pressed', 'true');
  for (const key of ['ArrowUp', 'ArrowDown', '.', ',', ' ']) await page.keyboard.press(key);
  await page.waitForTimeout(300);
  expect(await shown(page)).toBe(id(12));
  expect(await page.evaluate(() => window.viewerBench.viewer.getPlayback().state)).not.toBe('playing');
});

test('a box is moved, pulled by its corners and removed', async ({ page }) => {
  await open(page);
  await draw(page, [300, 200], [380, 280]);
  await draw(page, [340, 240], [440, 300]);
  await expect(boxes(page)).toHaveCount(1);
  near(await rect(boxes(page)), [400, 260, 480, 340]);
  await draw(page, [480, 340], [560, 350]);
  near(await rect(boxes(page)), [400, 260, 560, 350]);
  await draw(page, [400, 260], [600, 400]);
  near(await rect(boxes(page)), [560, 350, 600, 400]);
  await draw(page, [600, 400], [560, 350]);
  const [left, top, right, bottom] = await rect(boxes(page));
  expect(right! - left!).toBeGreaterThanOrEqual(7);
  expect(bottom! - top!).toBeGreaterThanOrEqual(7);
  await button(page, 'Remove').click();
  await expect(boxes(page)).toHaveCount(0);
  await expect(button(page, 'Send')).toHaveAttribute('aria-disabled', 'true');
  expect(await spoken(page)).toBe('Box removed');
});

test('what somebody says a box is stays when its shape changes', async ({ page }) => {
  await open(page);
  await draw(page, [300, 200], [360, 260]);
  await button(page, 'Number plate').click();
  await draw(page, [360, 260], [340, 300]);
  await expect(button(page, 'Number plate')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('application', { name: 'Number plate 1' })).toBeVisible();
});

test('everything can be done with the keyboard', async ({ page, browserName }) => {
  await openViewer(page, { ui: 'full', image: id(12), view: VIEW, reducedMotion: true });
  await take(page);
  await button(page, 'More').focus();
  await page.keyboard.press('Enter');
  await menu(page).getByRole('button', { name: 'Blur a face or plate' }).focus();
  await page.keyboard.press('Enter');
  expect(await focused(page)).toBe('Add a box');
  expect(await spoken(page)).toBe('Draw a box around the face or number plate');
  await page.keyboard.press('Enter');
  expect(await focused(page)).toBe('Face 1');
  await expect(boxes(page)).toHaveAccessibleDescription('Arrow keys move the box, with Shift they change its size. Delete removes it.');
  const before = await rect(boxes(page));
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowUp']) await page.keyboard.press(key);
  near(await rect(boxes(page)), [before[0]! + 10, before[1]! - 5, before[2]! + 10, before[3]! - 5]);
  for (let i = 0; i < 12; i++) await page.keyboard.press('Shift+ArrowRight');
  near(await rect(boxes(page)), [before[0]! + 10, before[1]! - 5, before[2]! + 70, before[3]! - 5]);
  expect(await focused(page)).toBe('Number plate 1');
  expect((await view(page)).bearing).toBeCloseTo(90, 5);
  await button(page, 'Add a box').focus();
  await page.keyboard.press('Enter');
  await expect(boxes(page)).toHaveCount(2);
  await page.keyboard.press('Delete');
  await expect(boxes(page)).toHaveCount(1);
  expect(await focused(page)).toBe('Add a box');
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  expect(await focused(page)).toBe('Send');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await taken(page))?.areas.length).toBe(1);
  await settle(page, 'resolve');
  await expect(part(page, 'marking').first()).toBeHidden();
  expect(await focused(page)).toBe('More');
});

test('the keyboard brings a box back into sight', async ({ page }) => {
  await open(page);
  await button(page, 'Add a box').click();
  await page.evaluate(() => window.viewerBench.viewer.setView({ bearing: 270 }));
  await expect(boxes(page)).toHaveClass(/away/);
  await button(page, 'Send').focus();
  await boxes(page).focus();
  await expect.poll(async () => (await view(page)).bearing).toBeCloseTo(90, 1);
  await expect(boxes(page)).not.toHaveClass(/away/);
});

test('who changes the kind of a box out of sight is turned to it', async ({ page }) => {
  await open(page);
  await page.mouse.click(300, 300);
  await page.evaluate(() => window.viewerBench.viewer.setView({ bearing: 100 }));
  await button(page, 'Number plate').click();
  await page.waitForTimeout(300);
  expect((await view(page)).bearing).toBeCloseTo(100, 1);
  for (const bearing of [270, 160]) {
    await page.evaluate((to) => window.viewerBench.viewer.setView({ bearing: to }), bearing);
    await button(page, bearing > 200 ? 'Face' : 'Number plate').click();
    await expect.poll(async () => (await view(page)).bearing).toBeCloseTo(90, 1);
  }
});

test('ten boxes are the most, and whoever wants more is told', async ({ page }) => {
  await open(page);
  for (let i = 0; i < 11; i++) await page.mouse.click(100 + 80 * i, 300);
  await expect(boxes(page)).toHaveCount(10);
  expect(await spoken(page)).toBe('Ten boxes at most. Send them first.');
  await expect(part(page, 'marking').first()).toContainText('Ten boxes at most. Send them first.');
  await expect(button(page, 'Add a box')).toHaveAttribute('aria-disabled', 'true');
});

test('all boxes that are added in a narrow frame are in sight', async ({ page }) => {
  await page.setViewportSize({ width: 240, height: 400 });
  await openViewer(page, { ui: 'full', image: id(12), view: VIEW, reducedMotion: true });
  await page.evaluate(() => document.getElementById('photo')!.style.setProperty('width', '240px'));
  await begin(page);
  for (let i = 0; i < 10; i++) await button(page, 'Add a box').click();
  await expect(boxes(page)).toHaveCount(10);
  const middles = await boxes(page).evaluateAll((all) => all.map((box) => (box.getBoundingClientRect().left + box.getBoundingClientRect().right) / 2));
  for (const middle of middles) expect(middle >= 0 && middle <= 240, String(middle)).toBe(true);
});

test('the controls make room meanwhile and come back', async ({ page }) => {
  await open(page);
  for (const name of ['More', 'Next photo', 'Zoom in', 'Full screen']) await expect(button(page, name)).toBeHidden();
  await expect(part(page, 'attribution')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(part(page, 'marking').first()).toBeHidden();
  await expect(button(page, 'Next photo')).toBeVisible();
  expect(await focused(page)).toBe('More');
  await begin(page);
  await page.mouse.click(300, 300);
  await part(page, 'marking').getByRole('button', { name: 'Close' }).click();
  await expect(boxes(page)).toHaveCount(0);
  await button(page, 'Next photo').click();
  await expect.poll(() => shown(page)).toBe(id(13));
});

test('the request of the provider names the photo and the places in it', async ({ page, network }) => {
  const posts: string[] = [];
  page.on('request', (request) => request.method() === 'POST' && posts.push(`${request.url()}\n${request.postData()}`));
  await open(page);
  await draw(page, [300, 200], [340, 250]);
  await draw(page, [500, 300], [580, 330]);
  await button(page, 'Send').click();
  await expect(part(page, 'hint')).toHaveText('Sent. The photo will be checked.');
  expect(await spoken(page)).toBe('Sent. The photo will be checked.');
  expect(posts).toHaveLength(1);
  expect(routes(network)).toContain('report');
  const [url, body] = posts[0]!.split('\n') as [string, string];
  expect(url).toBe('https://end.example.invalid/api/image-report');
  const form = new URLSearchParams(body);
  expect(form.get('imagery_id')).toBe(id(12));
  const [title, link, data] = form.get('message')!.split('\n') as [string, string, string];
  expect([title, link]).toEqual(['Blur request: 1 face, 1 number plate', `https://mapilio.com/app?pId=${id(12)}`]);
  expect(JSON.parse(data).blur.map(({ kind }: { kind: string }) => kind)).toEqual(['face', 'plate']);
});

test('the box that is sent holds everything that was drawn, and no more than it has to', async ({ page }) => {
  await open(page, { view: { ...VIEW, pitch: 35 } });
  await take(page);
  await draw(page, [300, 200], [420, 260]);
  await button(page, 'Send').click();
  await expect.poll(async () => (await taken(page))?.areas.length).toBe(1);
  const { areas, image, permalink } = await taken(page);
  expect(image.id).toBe(id(12));
  expect(permalink).toBeTruthy();
  const [x0, y0, x1, y1] = areas[0]!.box;
  const points = await page.evaluate(() => {
    const host = window.viewerBench.uiHost();
    return Array.from({ length: 13 * 7 }, (_, i) => host.imagePoint({ x: 300 + (i % 13) * 10, y: 200 + Math.floor(i / 13) * 10 })!);
  });
  for (const [u, v] of points) expect(u >= x0 && u <= x1 && v >= y0 && v <= y1, `${[u, v]} in ${[x0, y0, x1, y1]}`).toBe(true);
  const us = points.map(([u]) => u);
  expect(x1 - x0).toBeLessThan((Math.max(...us) - Math.min(...us)) * 1.02);
});

test('a wide box and one near a pole are held to a pixel as well', async ({ page }) => {
  await open(page, { view: { bearing: 358, pitch: 85, fov: 83 } });
  await take(page);
  for (const [bearing, pitch, fov, from, to] of [
    [358, 85, 83, [100, 80], [554, 198]],
    [87, -32, 67, [159, 286], [756, 464]],
    [200, -78, 90, [60, 100], [900, 500]],
  ] as [number, number, number, [number, number], [number, number]][]) {
    await page.evaluate((next) => window.viewerBench.viewer.setView(next), { bearing, pitch, fov });
    await draw(page, from, to);
    await button(page, 'Send').click();
    const stray = await page.evaluate(
      ([[left, top], [right, bottom]]) => {
        const [x0, y0, x1, y1] = (window as unknown as { taken: { request: BlurRequest } }).taken.request.areas[0]!.box;
        const host = window.viewerBench.uiHost();
        const pixel = 1 / 5760;
        return Array.from({ length: 101 * 101 }, (_, i) => host.imagePoint({ x: left + ((right - left) * (i % 101)) / 100, y: top + ((bottom - top) * Math.floor(i / 101)) / 100 })!).filter(
          ([u, v]) => v < y0 - pixel || v > y1 + pixel || (x0 < x1 ? u < x0 - pixel || u > x1 + pixel : u < x0 - pixel && u > x1 + pixel),
        );
      },
      [from, to] as const,
    );
    expect(stray).toEqual([]);
    await page.keyboard.press('Escape');
    await begin(page);
  }
});

test('a box keeps its size however often the view turns and it is moved', async ({ page }) => {
  await open(page, { view: { ...VIEW, fov: 90 } });
  await draw(page, [450, 250], [550, 350]);
  for (const to of [{ bearing: 115, pitch: 15 }, { bearing: 90, pitch: 0 }, { bearing: 65, pitch: -15 }, { bearing: 90, pitch: 0 }]) {
    await page.evaluate((next) => {
      window.viewerBench.viewer.setView(next);
      return window.viewerBench.wait(100);
    }, to);
    const [left, top, right, bottom] = await rect(boxes(page));
    const [x, y] = [(left! + right!) / 2, (top! + bottom!) / 2];
    await draw(page, [x, y], [x + 10, y]);
    await draw(page, [x + 10, y], [x, y]);
  }
  near(await rect(boxes(page)), [450, 250, 550, 350], 8);
});

test('the keys do not size a box beyond the picture', async ({ page }) => {
  await open(page);
  await button(page, 'Add a box').focus();
  await page.keyboard.press('Enter');
  for (const key of ['Shift+ArrowRight', 'Shift+ArrowDown']) for (let i = 0; i < 120; i++) await page.keyboard.press(key);
  const { x, y, width, height } = (await page.locator('.mapilio-viewer').boundingBox())!;
  near((await rect(boxes(page))).slice(2), [x + width, y + height]);
});

test('the wheel zooms over a box as well', async ({ page }) => {
  await open(page);
  await draw(page, [250, 100], [700, 420]);
  await page.mouse.move(470, 260);
  await page.mouse.wheel(0, -300);
  await expect.poll(async () => (await view(page)).fov).toBeLessThan(50);
  await page.mouse.wheel(0, 300);
  await expect.poll(async () => (await view(page)).fov).toBeGreaterThan(55);
});

test('there is nothing to mark beside a flat photo', async ({ page }) => {
  await openViewer(page, { ui: 'full', reducedMotion: true });
  await page.evaluate((image) => window.viewerBench.viewer.moveTo(image), FLAT);
  await page.evaluate(() => window.viewerBench.viewer.setView({ fov: 170 }));
  const x = await page.evaluate(() => window.viewerBench.viewer.project({ space: 'image', u: 0, v: 0.5 })!.x);
  expect(x).toBeGreaterThan(40);
  await begin(page);
  await page.mouse.click(x - 20, 300);
  await expect(boxes(page)).toHaveCount(0);
  await page.mouse.click(x + 40, 300);
  await expect(boxes(page)).toHaveCount(1);
  for (let i = 0; i < 9; i++) await button(page, 'Add a box').click();
  await expect(boxes(page)).toHaveCount(10);
});

test('a flat photo has edges, and a box stays inside', async ({ page }) => {
  await openViewer(page, { ui: 'full', reducedMotion: true });
  await page.evaluate((image) => window.viewerBench.viewer.moveTo(image), FLAT);
  await begin(page);
  await take(page);
  const { left, top } = await page.evaluate(() => {
    const { viewer } = window.viewerBench;
    const corner = viewer.project({ space: 'image', u: 0, v: 0 })!;
    return { left: Math.max(corner.x, 0), top: Math.max(corner.y, 0) };
  });
  await draw(page, [left + 60, top + 80], [left + 120, top + 140]);
  await expect(boxes(page)).toHaveCount(1);
  const size = await rect(boxes(page));
  await boxes(page).focus();
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowLeft');
  const moved = await rect(boxes(page));
  expect(Math.abs(moved[2]! - moved[0]! - (size[2]! - size[0]!))).toBeLessThanOrEqual(2);
  await button(page, 'Send').click();
  await expect.poll(async () => (await taken(page))?.areas.length).toBe(1);
  const { box } = (await taken(page)).areas[0]!;
  for (const value of box) expect(value >= 0 && value <= 1).toBe(true);
  expect(box[0]).toBeLessThan(box[2]);
});

test('sending is said, a failure keeps the boxes, and the next try succeeds', async ({ page }) => {
  await open(page);
  await take(page);
  await page.mouse.click(300, 300);
  await button(page, 'Send').click();
  await expect(button(page, 'Sending')).toHaveAttribute('aria-disabled', 'true');
  await page.mouse.click(600, 300);
  await expect(boxes(page)).toHaveCount(1);
  await settle(page, 'reject');
  await expect(part(page, 'marking').first()).toContainText('Could not be sent. Try again.');
  expect(await spoken(page)).toBe('Could not be sent. Try again.');
  await expect(boxes(page)).toHaveCount(1);
  await button(page, 'Send').click();
  await expect(button(page, 'Sending')).toBeVisible();
  await settle(page, 'resolve');
  await expect(part(page, 'hint')).toHaveText('Sent. The photo will be checked.');
  await expect(patches(page)).toHaveCount(1);
});

test('a server that fails counts as a failure', async ({ page, network }) => {
  await open(page);
  network.world.behave('report', { fail: 429 });
  await page.mouse.click(300, 300);
  await button(page, 'Send').click();
  await expect(part(page, 'marking').first()).toContainText('Could not be sent. Try again.');
});

test('the places that were sent stay blurred, also on the way back', async ({ page }) => {
  await open(page);
  await draw(page, [300, 200], [420, 280]);
  await button(page, 'Send').click();
  await expect(patches(page)).toHaveCount(1);
  near(await rect(patches(page)), [300, 200, 420, 280]);
  await page.evaluate((to) => window.viewerBench.viewer.moveTo(to), id(13));
  await expect(patches(page)).toHaveCount(0);
  await page.evaluate((to) => window.viewerBench.viewer.moveTo(to), id(12));
  await expect(patches(page)).toHaveCount(1);
  await page.evaluate((to) => window.viewerBench.viewer.setView(to), VIEW);
  await expect.poll(async () => Math.abs((await rect(patches(page)))[0]! - 300)).toBeLessThanOrEqual(2);
});

test('nothing can be made out in a place that was sent', async ({ page }) => {
  await loosen(page);
  await load(page);
  await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 1600, height: 960 });
    const context = canvas.getContext('2d')!;
    for (let x = 0; x < 1600; x += 20) {
      context.fillStyle = x % 40 ? '#ffffff' : '#c02020';
      context.fillRect(x, 0, 20, 960);
    }
    const file = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    const item = { id: 'stripes', lngLat: [29, 41] as [number, number], url: URL.createObjectURL(file!), fov: 60 };
    window.viewerBench.open({ ui: 'full', items: [item], image: 'stripes', reducedMotion: true, onBlurRequest: () => Promise.resolve() });
  });
  await expect.poll(() => shown(page)).toBe('stripes');
  await begin(page);
  await draw(page, [300, 200], [420, 280]);
  const before = await colours(page, [314, 214, 406, 266]);
  await button(page, 'Send').click();
  await expect(patches(page)).toHaveCount(1);
  await expect.poll(async () => contrast(await colours(page, [302, 202, 418, 278]))).toBeLessThan(25);
  const after = await colours(page, [302, 202, 418, 278]);
  expect(contrast(before)).toBeGreaterThan(80);
  near(mean(after), mean(before), 25);
});

test('a place that was sent gets its colours once it is in view', async ({ page }) => {
  await open(page);
  await draw(page, [300, 200], [420, 280]);
  await button(page, 'Send').click();
  const dots = (): Promise<number> => patches(page).evaluate((patch) => (patch as HTMLCanvasElement).width);
  await expect.poll(dots).toBeGreaterThan(0);
  await page.evaluate(() => {
    window.viewerBench.viewer.setView({ bearing: 180 });
    for (const ui of ['none', 'full'] as const) window.viewerBench.viewer.setOptions({ ui });
  });
  expect(await dots()).toBe(0);
  await page.evaluate((to) => window.viewerBench.viewer.setView(to), VIEW);
  await expect.poll(dots).toBeGreaterThan(0);
  expect(await dots()).toBeLessThan(8);
});

test('a photo with a place that was sent is not walked away from or to', async ({ page }) => {
  await open(page, { reducedMotion: false });
  await page.mouse.click(480, 300);
  await button(page, 'Send').click();
  await expect(patches(page)).toHaveCount(1);
  const frames = (to: string): Promise<number> =>
    page.evaluate(async (next) => {
      const { viewer } = window.viewerBench;
      let count = 0;
      const tick = (): void => {
        count++;
        requestAnimationFrame(tick);
      };
      viewer.on('image', () => requestAnimationFrame(tick));
      await viewer.moveTo(next);
      return count;
    }, to);
  expect(await frames(id(13))).toBeLessThan(4);
  expect(await frames(id(12))).toBeLessThan(4);
  await expect(patches(page)).toHaveCount(1);
  expect(await frames(id(13))).toBeLessThan(4);
  expect(await frames(id(14))).toBeGreaterThan(8);
});

test('an interface that was away knows the places that were sent', async ({ page }) => {
  await open(page);
  await page.mouse.click(300, 300);
  await button(page, 'Send').click();
  await expect(patches(page)).toHaveCount(1);
  for (const ui of ['none', 'full'] as const) await page.evaluate((to) => window.viewerBench.viewer.setOptions({ ui: to }), ui);
  await expect(patches(page)).toHaveCount(1);
});

test('the marking ends where the control is switched off', async ({ page }) => {
  await open(page);
  await page.mouse.click(300, 300);
  await page.evaluate(() => window.viewerBench.viewer.setOptions({ controls: { blur: false } }));
  await expect(part(page, 'marking').first()).toBeHidden();
  await expect(boxes(page)).toHaveCount(0);
});

test('with forced colours a box stays light with dark edges, and the kind can be told', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only there forced colours can be emulated');
  await page.emulateMedia({ forcedColors: 'active' });
  await open(page);
  await draw(page, [300, 200], [360, 260]);
  const look = await boxes(page).evaluate((element) => [getComputedStyle(element).borderColor, getComputedStyle(element).boxShadow]);
  expect(look[0]).toBe('rgb(255, 255, 255)');
  expect(look[1]).not.toBe('none');
  const [on, off] = await page.locator('.kind').evaluateAll((all) => all.map((element) => getComputedStyle(element).color));
  expect(on).not.toBe(off);
});

test('another photo ends the marking without sending', async ({ page, network }) => {
  await open(page);
  await page.mouse.click(300, 300);
  await page.evaluate((to) => window.viewerBench.viewer.moveTo(to), id(13));
  await expect(part(page, 'marking').first()).toBeHidden();
  await expect(boxes(page)).toHaveCount(0);
  await expect(button(page, 'Next photo')).toBeVisible();
  expect(routes(network)).not.toContain('report');
});

test('whoever leaves while it is sent is told the outcome', async ({ page }) => {
  await open(page);
  await take(page);
  await page.mouse.click(300, 300);
  await button(page, 'Send').click();
  await expect(button(page, 'Sending')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(part(page, 'marking').first()).toBeHidden();
  await settle(page, 'reject');
  await expect(part(page, 'hint')).toHaveText('Could not be sent. Try again.');
  await expect(patches(page)).toHaveCount(0);
});

test('playback stops for it', async ({ page }) => {
  await openViewer(page, { ui: 'full', image: id(12), view: VIEW });
  await page.evaluate(() => window.viewerBench.viewer.play());
  await begin(page);
  expect(await page.evaluate(() => window.viewerBench.viewer.getPlayback().state)).toBe('paused');
});

test('the bar and the line of help fit into a small frame, in long words and from right to left', async ({ page }) => {
  await page.setViewportSize({ width: 330, height: 250 });
  await open(page);
  await page.mouse.click(165, 110);
  expect(await clashes(page)).toEqual([]);
  await draw(page, [100, 60], [220, 150]);
  await button(page, 'Remove').click();
  await expect(boxes(page)).toHaveCount(1);
  await page.evaluate(() => {
    document.documentElement.dir = 'rtl';
    window.viewerBench.viewer.element.style.setProperty('--mv-font-size', '24px');
  });
  await page.setViewportSize({ width: 390, height: 640 });
  expect(await clashes(page)).toEqual([]);
});

for (const dir of ['ltr', 'rtl']) {
  test(`the corners of a box can be seen where they are pulled, ${dir}`, async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'There a picture of the page needs a style that the policy of this page refuses');
    await page.addInitScript((to) => addEventListener('DOMContentLoaded', () => (document.documentElement.dir = to)), dir);
    await open(page);
    await page.mouse.click(500, 300);
    expect(await handles(page)).toEqual([true, true, true, true]);
  });
}

test('the chosen kind can be read on controls of any colour', async ({ page }) => {
  await open(page);
  await page.mouse.click(500, 300);
  for (const [fg, bg] of [['', ''], ['#1f2328', '#ffffff'], ['#ffffff', '#003366']] as const) {
    await page.evaluate(
      ([text, surface]) => {
        const { style } = window.viewerBench.viewer.element;
        style.setProperty('--mv-color-fg', text);
        style.setProperty('--mv-color-bg', surface);
      },
      [fg, bg] as const,
    );
    const chosen = '.kind[aria-pressed="true"]';
    expect(ratio(await style(page, chosen, 'color'), await style(page, chosen, 'background-color')), fg).toBeGreaterThan(4.5);
  }
});

test('the smallest frame leaves room for a box, and a way out in large words', async ({ page }) => {
  await openViewer(page, { ui: 'full', image: id(12), view: VIEW, reducedMotion: true });
  await page.evaluate(() => Object.assign(document.getElementById('photo')!.style, { width: '240px', height: '180px' }));
  await expect.poll(() => page.evaluate(() => window.viewerBench.viewer.getView().height)).toBe(180);
  await begin(page);
  await expect(button(page, 'Face')).toBeHidden();
  expect(await clashes(page)).toEqual([]);
  await button(page, 'Add a box').click();
  const bar = (await page.locator('.bar').boundingBox())!;
  const [, top, , bottom] = await rect(boxes(page));
  expect(top).toBeGreaterThanOrEqual(0);
  expect(bottom).toBeLessThanOrEqual(bar.y);
  await expect(button(page, 'Face')).toBeVisible();
  expect(await clashes(page)).toEqual([]);
  await page.evaluate(() => window.viewerBench.viewer.element.style.setProperty('--mv-font-size', '24px'));
  await button(page, 'Close').click();
  await expect(boxes(page)).toHaveCount(0);
});

test('the button that removes a box can always be reached', async ({ page }) => {
  await open(page);
  for (const [from, to] of [[[300, 250], [380, 300]], [[300, 60], [380, 300]], [[300, 20], [380, 530]]] as [[number, number], [number, number]][]) {
    await draw(page, from, to);
    await button(page, 'Remove').click();
    await expect(boxes(page)).toHaveCount(0);
  }
});

test.describe('with a finger', () => {
  test.skip(({ browserName }) => browserName === 'firefox', 'It has no touch emulation');
  test.use({ ...TOUCH, viewport: { width: 390, height: 844 } });

  const openTall = async (page: Page): Promise<void> => {
    await openViewer(page, { ui: 'full', image: id(12), view: VIEW, reducedMotion: true });
    await page.evaluate(() => (document.getElementById('photo')!.className = 'tall'));
    await expect.poll(() => page.evaluate(() => window.viewerBench.viewer.getView().width)).toBe(390);
  };

  test('a tap puts a box down, and its handles are large enough', async ({ page }) => {
    await openTall(page);
    await button(page, 'More').tap();
    await menu(page).getByRole('button', { name: 'Blur a face or plate' }).tap();
    await expect(part(page, 'marking').first()).toContainText('Tap the face or number plate');
    await page.touchscreen.tap(200, 350);
    await expect(boxes(page)).toHaveCount(1);
    near(await rect(boxes(page)), [170, 320, 230, 380]);
    expect(await shown(page)).toBe(id(12));
    for (const { width, height } of await reach(page, '.mark > i')) expect(Math.min(width, height)).toBeGreaterThanOrEqual(43);
    for (const { width, height } of await reach(page, '.remove, .bar button, .advice button')) expect(Math.min(width, height)).toBeGreaterThanOrEqual(43);
    await button(page, 'Remove').tap();
    await expect(boxes(page)).toHaveCount(0);
    await button(page, 'Add a box').tap();
    await expect(boxes(page)).toHaveCount(1);
    await expect(part(page, 'marking').first().locator('.t').first()).toHaveText('Tap the face or number plate');
  });

  test('two fingers zoom over a box, which stays where it was', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Only there two fingers can be sent');
    await openTall(page);
    await begin(page);
    await page.touchscreen.tap(200, 350);
    const client = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...at: [number, number][]) => client.send('Input.dispatchTouchEvent', { type, touchPoints: at.map(([x, y], id) => ({ x, y, id })) });
    for (const across of [120, 180]) {
      await page.evaluate(() => window.viewerBench.viewer.setView({ bearing: 90, pitch: 0, fov: 20 }));
      await expect.poll(async () => (await boxes(page).boundingBox())!.width).toBeGreaterThan(190);
      const [left, top, right, bottom] = await rect(boxes(page));
      const [x, y] = [left! + 30, (top! + bottom!) / 2];
      expect(x + across > right!).toBe(across > 170);
      await touch('touchStart', [x - 20, y]);
      await touch('touchMove', [x, y]);
      await touch('touchStart', [x, y], [x + across, y]);
      await touch('touchMove', [x + 15, y], [x + across - 15, y]);
      await touch('touchMove', [x + 30, y], [x + across - 30, y]);
      await touch('touchEnd');
      expect((await view(page)).fov).toBeGreaterThan(28);
    }
    await page.evaluate((to) => window.viewerBench.viewer.setView(to), VIEW);
    await expect.poll(async () => Math.abs((await rect(boxes(page)))[0]! - 170)).toBeLessThanOrEqual(2);
    near(await rect(boxes(page)), [170, 320, 230, 380]);
  });

  test('a finger looks around by dragging, and pulls a box by its corner', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Only there a drag of a finger can be sent');
    await openTall(page);
    await begin(page);
    const client = await page.context().newCDPSession(page);
    const drag = async (...points: [number, number][]): Promise<void> => {
      for (const [i, [x, y]] of points.entries()) await client.send('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart', touchPoints: [{ x, y }] });
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await drag([300, 350], [240, 350], [180, 350]);
    await expect.poll(async () => (await view(page)).bearing).toBeGreaterThan(95);
    await expect(boxes(page)).toHaveCount(0);
    await page.waitForTimeout(500);
    await page.touchscreen.tap(200, 350);
    await expect(boxes(page)).toHaveCount(1);
    const { bearing } = await view(page);
    await drag([245, 395], [265, 405], [285, 415]);
    near(await rect(boxes(page)), [170, 320, 270, 400]);
    await drag([210, 360], [200, 380], [190, 400]);
    near(await rect(boxes(page)), [150, 360, 250, 440]);
    expect((await view(page)).bearing).toBeCloseTo(bearing, 5);
  });
});
