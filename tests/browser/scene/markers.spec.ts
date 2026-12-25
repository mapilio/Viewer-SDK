import type { Page } from '@playwright/test';
import type { GroundMarker } from '../../../src/types/index.ts';
import { expect, test } from '../../fixtures/network.ts';
import { HOST, open, pano, photo } from './town.ts';

test.use({ worldOptions: { images: HOST, fileWidth: 2048 } });

const markers: GroundMarker[] = [
  { id: 'next', bearing: 0, distance: 6, label: 'Go forward, 6 m' },
  { id: 'side', bearing: 40, distance: 6, kind: 'branch', label: 'Go right, 14 m' },
  { id: 'back', bearing: 180, distance: 6, label: 'Go back, 6 m' },
];

const place = (page: Page, set: GroundMarker[] = markers): Promise<void> =>
  page.evaluate(async (list) => {
    window.scene.core.setGroundMarkers(list);
    await window.scene.settled();
  }, set);

const pad = { x: 480, y: 540 - 64 - 36 };

const log = (page: Page): Promise<string[]> => page.evaluate(() => window.scene.log.splice(0));

const inked = (page: Page, point: { x: number; y: number }): Promise<boolean> => page.evaluate((at) => window.scene.inked(at, 4), point);

const ground = (page: Page, bearing: number, distance: number): Promise<{ x: number; y: number }> =>
  page.evaluate(
    ([to, far]) => {
      const { core } = window.scene;
      const [lng, lat] = core.getImage()!.lngLat!;
      const angle = (to! * Math.PI) / 180;
      const metre = 1 / 111_320;
      return core.project({ space: 'geo', lngLat: [lng + (Math.sin(angle) * far! * metre) / Math.cos((lat * Math.PI) / 180), lat + Math.cos(angle) * far! * metre] })!;
    },
    [bearing, distance] as const,
  );

test('arrows lie on the road at their places and are clicked there', async ({ page }) => {
  await open(page, pano());
  await place(page);
  const [next, side] = [await ground(page, 0, 6), await ground(page, 40, 6)];
  expect(await inked(page, next)).toBe(true);
  expect(await inked(page, side)).toBe(true);
  expect(await inked(page, { x: pad.x + 72, y: pad.y + 36 })).toBe(false);
  await page.mouse.click(next.x, next.y);
  await page.mouse.click(side.x, side.y);
  await page.mouse.click(200, 100);
  expect(await log(page)).toEqual(['marker next pointer', 'marker side pointer', 'scene']);
});

test('looking up brings the arrows to the pad, which turns with the view', async ({ page }) => {
  await open(page, pano());
  await place(page);
  await page.evaluate(() => window.scene.core.setView({ pitch: 45 }));
  await expect.poll(() => inked(page, pad)).toBe(true);
  expect(await inked(page, { x: pad.x, y: pad.y + 72 })).toBe(true);
  await page.mouse.click(pad.x, pad.y);
  await page.evaluate(() => window.scene.core.setView({ bearing: 90 }));
  await expect.poll(() => inked(page, pad)).toBe(false);
  await page.mouse.click(pad.x - 72, pad.y + 36);
  expect(await log(page)).toEqual(['marker next pointer', 'marker next pointer']);
});

test('a photo of unknown width has its arrows on the pad', async ({ page }) => {
  await open(page, photo());
  await place(page);
  await page.mouse.click(pad.x, pad.y);
  expect(await log(page)).toEqual(['marker next pointer']);
});

test('the pointer lights up what it can press', async ({ page }) => {
  await open(page, pano());
  await place(page, [{ id: 'next', bearing: 0, label: 'Go forward' }]);
  const color = (): Promise<number[]> =>
    page.evaluate(({ x, y }) => [...window.scene.canvas()!.getContext('2d')!.getImageData(x, y - 5, 1, 1).data.slice(0, 3)], pad);
  const cursor = (): Promise<string> => page.evaluate(() => getComputedStyle(window.scene.stage.element).cursor);
  const isWhite = async (): Promise<boolean> => (await color()).every((part) => part > 250);
  await expect.poll(isWhite).toBe(true);
  await page.mouse.move(pad.x, pad.y);
  await expect.poll(color).toEqual([0, 86, 241]);
  expect(await cursor()).toBe('pointer');
  await page.mouse.move(200, 200);
  await expect.poll(isWhite).toBe(true);
  expect(await cursor()).toBe('grab');
  await page.mouse.down();
  await page.mouse.move(260, 200, { steps: 4 });
  expect(await cursor()).toBe('grabbing');
  await page.mouse.up();
  expect(await cursor()).toBe('grab');
});

test('marks and overlays are reached and pressed by keyboard', async ({ page }) => {
  await open(page, pano());
  await page.evaluate(() => {
    const { scene } = window;
    scene.core.addOverlay(new scene.Marker({ position: { space: 'sphere', yaw: 10, pitch: 10 }, label: 'Door', data: 'door' }));
    scene.core.addOverlay(new scene.Box({ box: [0.98, 0.45, 0.02, 0.55], label: 'Exit sign', data: 'exit' }));
  });
  await place(page);
  const focused = (): Promise<string | null> => page.evaluate(() => document.activeElement!.textContent);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('region', { name: 'Street' })).toBeFocused();
  await page.keyboard.press('Tab');
  expect(await focused()).toBe('Go forward, 6 m');
  await page.keyboard.press('Enter');
  await page.keyboard.press('End');
  expect(await focused()).toBe('Go back, 6 m');
  await page.evaluate(() => window.scene.settled());
  expect(await inked(page, { x: pad.x, y: pad.y + 72 })).toBe(true);
  await page.keyboard.press('Space');
  await page.keyboard.press('Tab');
  expect(await focused()).toBe('Door');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  expect(await focused()).toBe('Exit sign');
  await expect.poll(() => page.evaluate(() => Math.round(window.scene.core.getView().bearing))).toBe(180);
  await page.evaluate(() => window.scene.settled());
  await page.keyboard.press('Enter');
  expect(await log(page)).toEqual([
    'marker next keyboard',
    'marker back keyboard',
    expect.stringMatching(/^overlay "door" keyboard /),
    expect.stringMatching(/^overlay "exit" keyboard 480,270 [01]\.00$/),
  ]);
  await page.keyboard.press('Shift+Tab');
  expect(await focused()).toBe('Go back, 6 m');
  await page.evaluate(() => {
    window.scene.core.setGroundMarkers([]);
    window.scene.core.setGroundMarkers([{ id: 'on', bearing: 170, label: 'Go on' }]);
  });
  expect(await focused()).toBe('Go on');
});

test('more items than there are buttons are all reached by keyboard', async ({ page }) => {
  await open(page, pano());
  await page.evaluate(async () => {
    const { scene } = window;
    const layer = scene.core.addOverlay(new scene.DetectionsLayer({ source: 'manual' }));
    const at = (i: number): [number, number, number, number] => [0.42 + i / 320, 0.45, 0.423 + i / 320, 0.5];
    layer.setData(String(scene.core.getImage()!.id), Array.from({ length: 50 }, (_, i) => ({ key: `sign ${i}`, class: `sign ${i}`, box: at(i) })));
    await scene.settled();
  });
  const settled = (): Promise<void> => page.evaluate(() => window.scene.settled());
  const focused = page.locator(':focus');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await settled();
  await expect(focused).toHaveText('sign 0');
  await page.keyboard.press('End');
  await settled();
  await expect(focused).toHaveText('+10');
  await page.keyboard.press('Enter');
  await settled();
  await expect(focused).toHaveText('sign 40');
  await page.keyboard.press('Enter');
  expect(await log(page)).toEqual([expect.stringMatching(/^overlay .*"key":"sign 40".* keyboard /)]);
});

test('the cursor lies on the ground as a circle of 0.6 m, faint where one cannot go', async ({ page }) => {
  await open(page, pano());
  const look = (state: 'go' | 'none') =>
    page.evaluate(async (now) => {
      const { scene } = window;
      scene.core.setGroundCursor({ bearing: 0, distance: 6, state: now });
      await scene.settled();
      const { left, right, top, bottom } = scene.ink(20)!;
      const [x, y] = [Math.round((left + right) / 2), Math.round((top + bottom) / 2)];
      const { data } = scene.canvas()!.getContext('2d')!.getImageData(x, y, 1, 1);
      return { left, right, y, inside: data[3]!, peak: scene.peak() };
    }, state);
  const [go, none] = [await look('go'), await look('none')];
  const [west, east] = await page.evaluate(() => {
    const { core } = window.scene;
    const turn = (Math.atan(0.6 / 6) * 180) / Math.PI;
    const down = (-Math.atan(core.getView().pitch === 0 ? 2 / Math.hypot(6, 0.6) : NaN) * 180) / Math.PI;
    return [-turn, turn].map((yaw) => core.project({ space: 'sphere', yaw, pitch: down })!.x);
  });
  expect(Math.abs(go.left - west!)).toBeLessThan(4);
  expect(Math.abs(go.right - east!)).toBeLessThan(4);
  expect(go.inside).toBeGreaterThan(50);
  expect(none.inside).toBe(0);
  expect(go.peak).toBe(255);
  expect(none.peak).toBeLessThan(160);
});

test('an element of the host moves with the picture and answers a click', async ({ page }) => {
  await open(page, pano());
  await page.evaluate(async () => {
    const { scene } = window;
    const element = Object.assign(document.createElement('button'), { textContent: 'Note', id: 'note' });
    scene.core.addOverlay(new scene.Marker({ position: { space: 'sphere', yaw: 0, pitch: 0 }, element, data: 'note' }));
    await scene.settled();
  });
  const box = (await page.locator('#note').boundingBox())!;
  expect(box.x + box.width / 2).toBeCloseTo(480, 0);
  expect(box.y + box.height / 2).toBeCloseTo(270, 0);
  await page.locator('#note').click();
  expect(await log(page)).toEqual([expect.stringMatching(/^overlay "note" pointer 480,270/)]);
  await page.evaluate(async () => {
    await window.scene.core.setView({ bearing: 180 });
    await window.scene.settled();
  });
  await expect(page.locator('#note')).toBeHidden();
});

test('the scene works under a strict content security policy with trusted types', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy|TrustedHTML|TrustedScript/.test(message.text())) violations.push(message.text());
  });
  await open(page, pano(), { path: 'strict' });
  await place(page);
  await page.evaluate(async () => {
    const { scene } = window;
    const element = Object.assign(document.createElement('b'), { textContent: 'Note' });
    scene.core.addOverlay(new scene.Marker({ position: { space: 'sphere', yaw: 20, pitch: 10 }, element }));
    scene.core.addOverlay(new scene.Box({ box: [0.4, 0.4, 0.45, 0.45], label: 'Sign' }));
    scene.core.setGroundCursor({ bearing: -20, distance: 8, state: 'go', label: '8 m' });
    scene.core.announce('Moved');
    await scene.settled();
  });
  const next = await ground(page, 0, 6);
  expect(await inked(page, next)).toBe(true);
  await page.mouse.click(next.x, next.y);
  expect(await log(page)).toEqual(['marker next pointer']);
  expect(violations).toEqual([]);
});
