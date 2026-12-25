import type { Page } from '@playwright/test';
import { expect, test as sealed } from '../../fixtures/network.ts';
import { id, lines, load, mark, open as openViewer, shown, watched } from '../viewer/bench.ts';
import { button, focused, menu, part, style } from './bench.ts';

const test = watched(sealed);

const open = (page: Page, options: object = {}): Promise<void> => openViewer(page, { ui: 'full', image: id(12), ...options });

const isAt = (page: Page, wanted: string): Promise<void> => expect.poll(() => shown(page)).toBe(wanted);

test('one walks along the street with the buttons', async ({ page }) => {
  await open(page);
  await button(page, 'Next photo').click();
  await isAt(page, id(13));
  await button(page, 'Previous photo').click();
  await isAt(page, id(12));
  expect(await lines(page, 0, 'load', 'links', 'alternates', 'sequence', 'ready', 'image')).toEqual(expect.arrayContaining([`navigate start ${id(13)} control`]));
  await expect(part(page, 'attribution')).toContainText(/\d{4}/);
});

test('the view turns, tilts, zooms and finds north', async ({ page }) => {
  await open(page, { view: { bearing: 90, fov: 80 } });
  const view = (): Promise<{ bearing: number; pitch: number; fov: number }> => page.evaluate(() => window.viewerBench.viewer.getView());
  const before = await view();
  await button(page, 'Zoom in').click();
  await expect.poll(async () => (await view()).fov).toBeLessThan(before.fov - 1);
  await button(page, 'More').click();
  await menu(page).getByRole('button', { name: 'Turn right' }).click();
  await expect.poll(async () => (await view()).bearing).toBeCloseTo(105, 0);
  await menu(page).getByRole('button', { name: 'Look up' }).click();
  await expect.poll(async () => (await view()).pitch).toBeCloseTo(before.pitch + 15, 0);
  await page.keyboard.press('Escape');
  await button(page, 'Turn to north').click();
  await expect.poll(async () => Math.cos(((await view()).bearing * Math.PI) / 180)).toBeCloseTo(1, 3);
});

test('presses in a row turn and tilt by as many steps', async ({ page }) => {
  await open(page, { view: { bearing: 90, pitch: 0, fov: 60 } });
  await button(page, 'More').click();
  const turned = await page.evaluate(async () => {
    const { viewer, wait } = window.viewerBench;
    const root = viewer.element.shadowRoot!;
    for (const name of ['turn-right', 'tilt-up']) {
      for (let i = 0; i < 3; i++) {
        root.querySelector<HTMLElement>(`button.${name}`)!.click();
        await wait(60);
      }
    }
    await wait(500);
    const { bearing, pitch } = viewer.getView();
    await viewer.setView({ bearing: 0 });
    root.querySelector<HTMLElement>('button.turn-left')!.click();
    await wait(500);
    return [bearing, pitch, viewer.getView().bearing];
  });
  expect(turned.map(Math.round)).toEqual([135, 45, 345]);
});

test('another day keeps the direction of the view', async ({ page }) => {
  await open(page, { view: { bearing: 70 } });
  await button(page, 'More dates').click();
  const from = await mark(page);
  await page.getByRole('dialog', { name: 'Capture dates' }).locator('button:not([aria-current])').first().click();
  await expect.poll(async () => (await lines(page, from)).filter((line) => /^navigate end .* timetravel$/.test(line))).toHaveLength(1);
  expect(await page.evaluate(() => window.viewerBench.viewer.getView().bearing)).toBeCloseTo(70, 0);
});

test('a photo that fails is said, and the next one takes the message away', async ({ page, network }) => {
  await open(page);
  await page.evaluate(() => window.viewerBench.viewer.moveTo('123456789').catch(() => {}));
  await expect(page.locator('.msg')).toContainText('This photo is not available');
  await expect(button(page, 'Try again')).toBeVisible();
  await button(page, 'Next photo').click();
  await expect(page.locator('.msg')).toBeHidden();
  await isAt(page, id(13));
  await network.quiet();
});

test('the photo on screen, asked for once more, takes the message away', async ({ page }) => {
  await open(page);
  const seen = await page.evaluate(async () => {
    const { viewer, log } = window.viewerBench;
    await viewer.moveTo('123456789').catch(() => {});
    const before = log.length;
    await viewer.moveTo(viewer.getImage()!.id);
    return log.length - before;
  });
  expect(seen).toBe(0);
  await expect(page.locator('.msg')).toBeHidden();
});

test('a slow photo gets its line', async ({ page, network }) => {
  await open(page);
  network.world.behave('crop', { delay: 1500 });
  await page.evaluate((next) => void window.viewerBench.viewer.moveTo(next), id(30));
  await expect(page.locator('.load')).toBeVisible();
  await expect(page.locator('.load')).toBeHidden();
});

test('keys that mean the interface reach it from the picture', async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.viewerBench.viewer.focus());
  await page.keyboard.press('?');
  const keys = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(keys).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(keys).toBeHidden();
  expect(await focused(page)).toBe('stage');
  await page.keyboard.press('PageDown');
  await isAt(page, id(13));
});

test('a poster loads nothing but itself until its button is pressed', async ({ page }) => {
  await page.goto('/tests/browser/viewer/pages/viewer.html');
  await page.waitForFunction(() => 'viewerBench' in window);
  await page.evaluate((image) => void window.viewerBench.open({ image, start: 'poster', ui: 'full' }), id(12));
  await expect(button(page, 'Start viewer')).toBeVisible();
  await button(page, 'Start viewer').click();
  await expect(button(page, 'Next photo')).toBeVisible();
  await expect(button(page, 'Start viewer')).toBeHidden();
});

test('a viewer without an image says so, but not while one is on its way', async ({ page }) => {
  await page.goto('/tests/browser/viewer/pages/viewer.html');
  await page.waitForFunction(() => 'viewerBench' in window);
  const seen = await page.evaluate(async (image) => {
    const { viewerBench: bench } = window;
    const flashes = async (options: object): Promise<boolean> => {
      const viewer = bench.open({ ui: 'full', ...options });
      let seen = false;
      const until = performance.now() + 1000;
      while (performance.now() < until && !viewer.getImage()) {
        seen ||= !viewer.element.shadowRoot!.querySelector<HTMLElement>('.msg')!.hidden;
        await bench.wait(5);
      }
      viewer.destroy();
      return seen;
    };
    return [await flashes({ image }), await flashes({})];
  }, id(12));
  expect(seen).toEqual([false, true]);
});

test('options change the interface and destroy takes it away', async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.viewerBench.viewer.setOptions({ ui: 'minimal', theme: 'dark' }));
  await expect(button(page, 'More')).toBeHidden();
  await expect(button(page, 'Next photo')).toBeVisible();
  await page.evaluate(() => window.viewerBench.viewer.setOptions({ ui: 'none' }));
  await expect(button(page, 'Next photo')).toHaveCount(0);
  await expect(part(page, 'attribution')).toHaveCount(0);
  await page.evaluate(() => window.viewerBench.viewer.setOptions({ ui: 'full' }));
  await expect(button(page, 'More')).toBeVisible();
});

test('the interface comes back into a full screen that is not one of the browser', async ({ page }) => {
  await page.addInitScript(() => {
    for (const name of ['requestFullscreen', 'webkitRequestFullscreen']) Reflect.deleteProperty(Element.prototype, name);
  });
  await open(page);
  await page.evaluate(async () => {
    const { viewer } = window.viewerBench;
    await viewer.setFullscreen(true);
    viewer.setOptions({ ui: 'none' });
    viewer.setOptions({ ui: 'full' });
  });
  await button(page, 'More').click();
  await expect(menu(page)).toBeVisible();
  await page.evaluate(() => window.viewerBench.viewer.setFullscreen(false));
  await expect(page.locator('dialog')).toHaveCount(0);
  await expect(button(page, 'Next photo')).toBeVisible();
});

test('a host that throws is told in the console and nowhere else', async ({ page }) => {
  await load(page);
  const said = await page.evaluate(async (image) => {
    const { viewerBench: bench } = window;
    const words: string[] = [];
    console.error = (error: Error) => words.push(error.message);
    const viewer = bench.open({ image, ui: 'full', onReport: () => { throw new Error('report'); }, onLink: () => { throw new Error('link'); } });
    await bench.links();
    const root = viewer.element.shadowRoot!;
    for (const selector of ['button.report', '.credits a']) root.querySelector<HTMLElement>(selector)!.click();
    return words;
  }, id(12));
  expect(said).toEqual(['report', 'link']);
});

test('refreshTheme brings a new accent into the interface', async ({ page }) => {
  await open(page, { theme: 'dark' });
  const accent = (): Promise<string> => style(page, '.load', 'background-color', '::before');
  const before = await accent();
  await page.evaluate(() => {
    const { viewer } = window.viewerBench;
    viewer.element.style.setProperty('--mv-color-accent', 'rgb(200, 0, 0)');
    viewer.refreshTheme();
  });
  expect(await accent()).not.toBe(before);
  expect(await accent()).toMatch(/^rgb\(2\d\d(\.\d+)?, 7\d(\.\d+)?, 7\d(\.\d+)?\)$/);
});

test('a script page brings its languages in a global', async ({ page }) => {
  await page.goto('/tests/browser/viewer/pages/viewer.html');
  await page.waitForFunction(() => 'viewerBench' in window);
  await page.evaluate(async (image) => {
    const path = '/src/locales/tr.ts';
    const { tr } = await import(path);
    Object.assign(window, { mapilio: { locales: { tr } } });
    window.viewerBench.open({ image, ui: 'full', lang: 'tr' });
  }, id(12));
  await expect(button(page, 'Sonraki fotoğraf')).toBeVisible();
  await expect(part(page, 'root')).toHaveAttribute('lang', 'tr');
});

test('turning the view costs the interface nothing', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium counts layouts');
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, { view: { fov: 80 } });
  await page.waitForTimeout(500);
  const session = await page.context().newCDPSession(page);
  await session.send('Performance.enable');
  const count = async (): Promise<number> => (await session.send('Performance.getMetrics')).metrics.find(({ name }) => name === 'LayoutCount')!.value;
  const turn = async (ui: 'full' | 'none'): Promise<number> => {
    await page.evaluate((mode) => window.viewerBench.viewer.setOptions({ ui: mode }), ui);
    await page.waitForTimeout(300);
    const before = await count();
    await page.evaluate(async () => {
      for (let i = 0; i < 40; i++) {
        void window.viewerBench.viewer.setView({ bearing: i * 4 });
        await new Promise(requestAnimationFrame);
      }
    });
    return (await count()) - before;
  };
  const [bare, dressed] = [await turn('none'), await turn('full')];
  expect(dressed).toBeLessThan(bare + 8);
});
