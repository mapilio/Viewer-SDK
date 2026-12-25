import type { CoreViewer } from '../../../src/core/viewer.ts';
import type { LngLat, ViewState } from '../../../src/types/index.ts';
import { angleDiff } from '../../../src/shared/angles.ts';
import { expect, test as sealed } from '../../fixtures/network.ts';
import { sequence } from '../../fixtures/town.ts';
import type { Page } from '@playwright/test';
import { DRIVE, id, lines, mark, open, place, shown, until, watched } from './bench.ts';

const test = watched(sealed);

const viewOf = (page: Page): Promise<ViewState> => page.evaluate(() => window.viewerBench.viewer.getView());
const resize = (page: Page, name: string): Promise<void> =>
  page.evaluate(async (to) => {
    const { viewerBench: bench } = window;
    const from = bench.log.length;
    document.getElementById('photo')!.className = to;
    while (!bench.log.slice(from).some(({ type }) => type === 'resize')) await bench.wait(10);
    await bench.wait(50);
  }, name);

const horizon = async (page: Page): Promise<number> => {
  const { bearing, height, bearingAccuracy } = await viewOf(page);
  expect(bearingAccuracy).not.toBe('none');
  const yaw = await page.evaluate((to) => ((to - window.viewerBench.viewer.getImage()!.pose.bearing! + 540) % 360) - 180, bearing);
  return (await place(page, { space: 'sphere', yaw, pitch: 0 }))!.y / height;
};

test('a panorama opens along the road with the horizon below the middle', async ({ page }) => {
  await open(page, { image: id(5) });
  const travel = await page.evaluate(() => window.viewerBench.viewer.getImage()!.pose.travelBearing!);
  expect(angleDiff((await viewOf(page)).bearing, travel)).toBeLessThan(5);
  expect((await viewOf(page)).fov).toBe(100);
  expect(await horizon(page)).toBeCloseTo(0.6, 3);
  await resize(page, 'tall');
  expect(await horizon(page)).toBeCloseTo(0.565, 3);
  await resize(page, 'photo');
  expect(await horizon(page)).toBeCloseTo(0.6, 3);

  await page.mouse.move(400, 300);
  await page.mouse.down();
  await page.mouse.move(400, 200, { steps: 4 });
  await page.waitForTimeout(200);
  await page.mouse.up();
  const { pitch } = await viewOf(page);
  await resize(page, 'tall');
  expect((await viewOf(page)).pitch).toBeCloseTo(pitch, 6);

  await page.evaluate(() => window.viewerBench.viewer.focus());
  await page.keyboard.press('Home');
  await expect.poll(async () => (await horizon(page)).toFixed(3)).toBe('0.565');
});

test('a mount offset turns the opening view towards the road, not to the centre of the image', async ({ page }) => {
  await open(page, { image: id(5), poseCorrections: [{ sequenceId: sequence('main-east').id, mountOffset: 90 }] });
  const { yaw, travel, bearing } = await page.evaluate(() => {
    const { viewer } = window.viewerBench;
    return { yaw: viewer.getView().yaw, travel: viewer.getImage()!.pose.travelBearing!, bearing: viewer.getView().bearing };
  });
  expect(Math.abs(yaw - 90)).toBeLessThan(5);
  expect(angleDiff(travel, bearing)).toBeLessThan(5);
});

test('what the host asks for comes before the resting view', async ({ page }) => {
  await open(page, { image: id(5), restPitch: 0 });
  expect((await viewOf(page)).pitch).toBe(0);
  await page.evaluate(() => window.viewerBench.viewer.setOptions({ restPitch: 12 }));
  expect((await viewOf(page)).pitch).toBe(12);
  await page.evaluate(() => window.viewerBench.viewer.setOptions({ restPitch: NaN }));
  expect(await horizon(page)).toBeCloseTo(0.6, 3);
  await page.evaluate(() => window.viewerBench.viewer.destroy());
  await open(page, { image: id(5), view: { bearing: 200, pitch: -10, fov: 60 } });
  expect(await viewOf(page)).toMatchObject({ bearing: 200, pitch: -10, fov: 60 });
  await resize(page, 'tall');
  expect((await viewOf(page)).pitch).toBe(-10);
});

test('the horizon rests where it belongs at the field of view that was asked for', async ({ page }) => {
  await open(page, { image: id(5), view: { fov: 60 } });
  expect(await horizon(page)).toBeCloseTo(0.6, 3);
  await page.evaluate(() => window.viewerBench.viewer.step('next'));
  await page.evaluate(() => window.viewerBench.viewer.setPoseCorrection({ imageId: window.viewerBench.viewer.getImage()!.id, bearing: 60 }));
  await resize(page, 'tall');
  expect(await horizon(page)).toBeCloseTo(0.565, 3);
  expect((await viewOf(page)).fov).toBe(60);
});

test('a photo fills the frame when little of it is cut off, opens whole otherwise, and halfway where that would be small', async ({ page }) => {
  const photo = sequence('cross-phone').points[3]!;
  await open(page, { image: String(photo.id) });
  const { hfov, vfov } = await viewOf(page);
  const { across, shape } = await page.evaluate(() => {
    const { camera } = window.viewerBench.viewer.getImage()!;
    return { across: camera.projection === 'perspective' ? camera.hfov : 0, shape: camera.width / camera.height };
  });
  const down = (2 * Math.atan(Math.tan((across * Math.PI) / 360) / shape) * 180) / Math.PI;
  const fits = Math.min(shape / (960 / 540), 960 / 540 / shape) >= 7 / 8;
  if (fits) expect(Math.min(across - hfov, down - vfov)).toBeCloseTo(0, 3);
  else expect(Math.min(hfov - across, vfov - down)).toBeCloseTo(0, 3);
  const half = (angle: number): number => Math.tan((angle * Math.PI) / 360);
  await resize(page, 'tall');
  const tall = await viewOf(page);
  const share = tall.width / tall.height / shape;
  expect(share).toBeLessThan(0.5);
  expect(half(tall.hfov) / half(across)).toBeCloseTo(Math.sqrt(share), 3);
  expect(half(down) / half(tall.vfov)).toBeCloseTo(Math.sqrt(share), 3);
  await page.evaluate(() => window.viewerBench.viewer.destroy());
  await open(page, { image: String(photo.id), photoFit: 'contain' });
  await resize(page, 'tall');
  expect((await viewOf(page)).hfov).toBeCloseTo(across, 3);
  await page.evaluate(() => window.viewerBench.viewer.destroy());
  await open(page, { image: String(photo.id), photoFit: 'cover' });
  await resize(page, 'tall');
  expect((await viewOf(page)).vfov).toBeCloseTo(down, 3);
});

test('another fit counts from the next photo on, for the picture and for its arrows', async ({ page }) => {
  const [first, second] = sequence('cross-phone').points.slice(3, 5).map(({ id }) => String(id)) as [string, string];
  await open(page, { image: first, photoFit: 'contain' });
  await resize(page, 'tall');
  await page.evaluate(() => {
    const core = window.viewerBench.viewer.core as CoreViewer;
    const set = core.setGroundMarkers.bind(core);
    core.setGroundMarkers = (markers) => {
      document.body.dataset.arrows = JSON.stringify(markers.map(({ distance }) => distance));
      set(markers);
    };
  });
  const fit = (photoFit: 'contain' | 'cover', height?: number): Promise<{ covers: number; arrows: number[] }> =>
    page.evaluate(
      async ([photoFit, height]) => {
        const { viewer, wait } = window.viewerBench;
        if (height) document.getElementById('photo')!.style.height = `${height}px`;
        viewer.setOptions({ photoFit });
        await wait(400);
        const { hfov, vfov } = viewer.getView();
        const { camera } = viewer.getImage()!;
        const half = (angle: number): number => Math.tan((angle * Math.PI) / 360);
        const across = camera.projection === 'perspective' ? half(camera.hfov) : 0;
        return {
          covers: Math.min(across / half(hfov), 1) * Math.min((across * camera.height) / camera.width / half(vfov), 1),
          arrows: JSON.parse(document.body.dataset.arrows!) as number[],
        };
      },
      [photoFit, height] as const,
    );
  const before = await fit('contain');
  expect(before.covers).toBeLessThan(0.5);
  expect(before.arrows.length).toBeGreaterThan(0);
  expect(await fit('cover')).toEqual(before);
  const { height } = await viewOf(page);
  expect((await fit('cover', height - 2)).covers).toBeCloseTo(before.covers, 1);
  await page.evaluate((id) => window.viewerBench.viewer.moveTo(id), second);
  const after = await fit('cover');
  expect(after.covers).toBeCloseTo(1, 3);
  expect(after.arrows[0]).not.toBeCloseTo(before.arrows[0]!, 1);
});

test('a panorama and a flat photo each come with a view of their own, and a close-up stays one', async ({ page }) => {
  const phone = sequence('cross-phone').points;
  const go = (to: string): Promise<unknown> => page.evaluate((id) => window.viewerBench.viewer.moveTo(id), to);
  const photo = String(phone[Math.floor(phone.length / 2)]!.id);
  await open(page, { image: photo });
  const own = await viewOf(page);
  await go(id(5));
  const { bearing, fov } = await viewOf(page);
  expect([bearing, fov]).toEqual([own.bearing, 100]);
  expect(await horizon(page)).toBeCloseTo(0.6, 3);
  await page.evaluate(() => window.viewerBench.viewer.setView({ bearing: 200, pitch: 30 }));
  await go(photo);
  expect(await viewOf(page)).toEqual(own);
  await go(String(phone[Math.floor(phone.length / 2) + 1]!.id));
  await resize(page, 'tall');
  const stepped = await viewOf(page);
  await go(photo);
  await resize(page, 'photo');
  expect(await viewOf(page)).toEqual(own);
  await page.evaluate((view) => window.viewerBench.viewer.setView(view), { bearing: own.bearing + 10, fov: 30 });
  await go(id(5));
  expect((await viewOf(page)).fov).toBe(30);
  expect((await viewOf(page)).bearing).toBeCloseTo(own.bearing + 10, 6);
  await page.evaluate(() => window.viewerBench.viewer.destroy());
  await open(page, { image: photo });
  await resize(page, 'tall');
  expect(stepped.fov).toBeCloseTo((await viewOf(page)).fov, 6);
});

test('a press ahead moves after a moment, two presses zoom and move nowhere', async ({ page }) => {
  await open(page, { image: id(5), prefetch: false, linkMarkers: 'none' });
  const start = await mark(page);
  const { fov } = await viewOf(page);
  await page.mouse.dblclick(480, 200);
  await page.waitForTimeout(700);
  expect((await lines(page, start)).filter((line) => /sceneclick|navigate|image/.test(line)).map((line) => line.split(' ')[0])).toEqual(['sceneclick', 'sceneclick']);
  expect((await viewOf(page)).fov).toBeCloseTo(fov * 0.7, 3);
  expect(await shown(page)).toBe(id(5));

  const again = await mark(page);
  await page.mouse.click(480, 200);
  await until(page, `navigate end ${id(6)} click`, again);
  const log = await lines(page, again, 'links', 'alternates', 'load');
  expect(log.slice(0, 2)).toEqual([`sceneclick ${id(6)}`, `navigate start ${id(6)} click`]);
  await page.evaluate(() => window.viewerBench.viewer.setOptions({ clickToGo: false }));
  const off = await mark(page);
  await page.mouse.click(480, 200);
  await until(page, 'sceneclick null', off);
  await page.waitForTimeout(400);
  expect(await shown(page)).toBe(id(6));
});

test('the mark follows the road up to 100 m, and a press goes to the image there', async ({ page }) => {
  await open(page, { image: id(3), prefetch: false, linkMarkers: 'none' });
  await page.evaluate(() => {
    const seen: unknown[] = [];
    const { stage } = window.viewerBench.internals();
    const { setCursor } = stage;
    stage.setCursor = (cursor) => (seen.push(cursor), setCursor(cursor));
    Object.assign(window, { seen });
    window.viewerBench.viewer.setView({ fov: 40, pitch: 0 });
  });
  const point = async (i: number): Promise<unknown> => {
    const { x, y } = (await place(page, { space: 'geo', lngLat: [...DRIVE[i]!.lngLat] as LngLat }))!;
    await page.mouse.move(x, y + 60);
    await page.mouse.move(x, y);
    return page.evaluate(() => (window as unknown as { seen: unknown[] }).seen.slice(-1)[0]);
  };
  await expect.poll(() => point(20)).toMatchObject({ state: 'go', label: expect.stringMatching(/^8[4-6] m$/) });
  expect(await point(24)).toBeNull();
  await point(20);
  const start = await mark(page);
  await page.mouse.down();
  await page.mouse.up();
  await until(page, `navigate end ${id(20)} click`, start);
  const reach = await page.evaluate(() => {
    const { viewer, uiHost } = window.viewerBench;
    const { cameraHeight } = viewer.getImage()!.pose;
    return [20, 80, 99, 101, -50].map((metres) => uiHost().onGround((-Math.atan(cameraHeight / metres) * 180) / Math.PI));
  });
  expect(reach).toEqual([true, true, true, false, false]);
});

test('the pointer carries a mark with the distance over the road', async ({ page }) => {
  await open(page, { image: id(5), linkMarkers: 'none' });
  const cursors = await page.evaluate(() => {
    const seen: unknown[] = [];
    const { stage } = window.viewerBench.internals();
    const { setCursor } = stage;
    stage.setCursor = (cursor) => (seen.push(cursor), setCursor(cursor));
    Object.assign(window, { seen });
    return seen.length;
  });
  expect(cursors).toBe(0);
  await page.mouse.move(480, 420);
  await page.mouse.move(482, 425);
  await expect.poll(() => page.evaluate(() => (window as unknown as { seen: ({ label: string; state: string } | null)[] }).seen.filter(Boolean).pop())).toMatchObject({ state: 'go', label: expect.stringMatching(/^\d+ m$/) });
});

test('the marks on the road are named after the direction one looks in', async ({ page }) => {
  await open(page, { image: id(5) });
  const names = (): Promise<string[]> =>
    page.evaluate(() => [...window.viewerBench.internals().stage.element.querySelectorAll('button')].map((button) => button.getAttribute('aria-label') ?? button.textContent!).filter((name) => name.startsWith('Go ')));
  await expect.poll(names).toContain('Go forward, 10 m');
  const ahead = await names();
  await page.evaluate(() => window.viewerBench.viewer.setView({ bearing: window.viewerBench.viewer.getView().bearing + 180 }));
  const turn = (name: string): string => name.replace(/forward|back|left|right/, (side) => ({ forward: 'back', back: 'forward', left: 'right', right: 'left' })[side]!);
  await expect.poll(names).toEqual(ahead.map(turn));
});

test('keys that are used are kept from the page, the others reach it', async ({ page }) => {
  await open(page, { image: id(5) });
  await page.evaluate(() => {
    Object.assign(window, { keys: [] });
    document.addEventListener('keydown', ({ key }) => (window as unknown as { keys: string[] }).keys.push(key));
    window.viewerBench.viewer.focus();
  });
  const from = await mark(page);
  await page.keyboard.press('ArrowUp');
  await until(page, `navigate end ${id(6)} keyboard`, from);
  await page.keyboard.press('Escape');
  await page.keyboard.press('?');
  await page.keyboard.press('x');
  expect(await page.evaluate(() => (window as unknown as { keys: string[] }).keys)).toEqual(['Escape', '?', 'x']);
});

test('the keys go on working after a press on a button', async ({ page }) => {
  await open(page, { image: id(5), ui: 'full' });
  const press = async (key: string, image: string): Promise<void> => {
    const from = await mark(page);
    await page.keyboard.press(key);
    await until(page, `navigate end ${image} keyboard`, from);
  };
  const next = page.getByRole('button', { name: 'Next photo' });
  const from = await mark(page);
  await next.click();
  await until(page, `navigate end ${id(6)} control`, from);
  await press('ArrowUp', id(7));
  await next.focus();
  await press('PageUp', id(6));
});

test('the picture has a ring when the focus comes with the keyboard', async ({ page, browserName }) => {
  await open(page, { image: id(5), ui: 'full' });
  const picture = page.locator('[part="stage"] [role="region"]');
  const ring = (): Promise<string[]> =>
    picture.evaluate((element) => {
      const { outlineStyle, outlineColor, boxShadow } = getComputedStyle(element);
      return [outlineStyle, outlineColor, boxShadow.includes('inset') ? 'edge' : boxShadow];
    });
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  await picture.click({ position: { x: 480, y: 120 } });
  await expect(picture).toBeFocused();
  expect(await ring()).toEqual(['none', expect.any(String), 'none']);
  await page.keyboard.press(tab);
  await expect(picture).not.toBeFocused();
  await page.keyboard.press(`Shift+${tab}`);
  await expect(picture).toBeFocused();
  expect(await ring()).toEqual(['solid', 'rgb(255, 255, 255)', 'edge']);
});

test('the view turns to places, and what is said about the pose holds at once', async ({ page }) => {
  await open(page, { image: id(5) });
  const result = await page.evaluate(async (lngLat) => {
    const { viewer } = window.viewerBench;
    const tier = await viewer.lookAt(lngLat);
    const at = viewer.project({ space: 'geo', lngLat });
    const back = viewer.unproject(at!);
    viewer.setPoseCorrection({ imageId: viewer.getImage()!.id, bearing: 33 });
    const { bearing, tier: stated } = viewer.getImage()!.pose;
    return { tier, at, distance: back!.ground!.distance, bearing, stated, corrections: viewer.getPoseCorrections() };
  }, [...DRIVE[8]!.lngLat] as [number, number]);
  expect(result.tier).toBe('assumed');
  expect(result.at!.x).toBeCloseTo(480, 0);
  expect(result.distance).toBeGreaterThan(5);
  expect([result.bearing, result.stated]).toEqual([33, 'approximate']);
  expect(result.corrections).toEqual([{ imageId: id(5), bearing: 33 }]);
});

test('zooming before the first image counts for it', async ({ page }) => {
  await open(page);
  const fov = await page.evaluate(async (to) => {
    const { viewer } = window.viewerBench;
    viewer.zoomIn();
    viewer.zoomIn();
    await viewer.moveTo(to);
    return viewer.getView().fov;
  }, id(5));
  expect(fov).toBeCloseTo(49, 6);
});
