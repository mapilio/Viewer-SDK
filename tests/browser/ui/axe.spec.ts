import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test as sealed } from '../../fixtures/network.ts';
import { watched } from '../viewer/bench.ts';
import { button, loosen, menu, open, ratio, set, style, TOUCH } from './bench.ts';
import type { Scene } from './pages/ui.ts';

const test = watched(sealed);

const startMarking = async (page: Page): Promise<void> => {
  await button(page, 'More').click();
  await menu(page).getByRole('button', { name: 'Blur a face or plate' }).click();
};

const states: Record<string, { options?: object; scene?: Scene; covers?: boolean; act?(page: Page): Promise<void> }> = {
  plain: { options: { controls: { scrubber: true } }, scene: { credited: true } },
  more: {
    covers: true,
    scene: { detections: true, capabilities: { report: true } },
    act: (page) => button(page, 'More').click(),
  },
  days: { act: (page) => button(page, 'More dates').click() },
  keys: {
    act: async (page) => {
      await button(page, 'More').click();
      await menu(page).getByText('Keyboard shortcuts').click();
    },
  },
  marking: {
    scene: { blur: true },
    act: async (page) => {
      await startMarking(page);
      await button(page, 'Add a box').click();
      await button(page, 'Add a box').click();
      await expect(page.locator('.mark')).toHaveCount(2);
    },
  },
  error: { options: { image: '1' }, act: (page) => expect(button(page, 'Try again')).toBeVisible() },
  empty: { options: { image: undefined }, act: (page) => expect(page.locator('.msg')).toBeVisible() },
  poster: { options: { start: 'poster' }, act: (page) => expect(button(page, 'Start viewer')).toBeVisible() },
  still: { scene: { capabilities: { webgl2: false } } },
  hint: {
    act: async (page) => {
      await expect(button(page, 'Next photo')).toBeVisible();
      await page.evaluate(() => window.uiBench.viewer.mock.emit('gesturehint', { kind: 'touch' }));
    },
  },
  loading: {
    act: async (page) => {
      await expect(button(page, 'Next photo')).toBeVisible();
      await page.evaluate(() => {
        const { viewer } = window.uiBench;
        viewer.mock.hold('base');
        void viewer.moveTo('900000014');
      });
      await expect(page.locator('.load')).toBeVisible();
    },
  },
  turkish: { covers: true, scene: { turkish: true }, act: (page) => button(page, 'Daha fazla').click() },
};

for (const [name, { options = {}, scene = {}, covers, act }] of Object.entries(states)) {
  test(`axe finds nothing: ${name}`, async ({ page }) => {
    for (const [theme, photo, width, height] of [['light', 'white', 1280, 720], ['dark', 'black', 1280, 720], ['light', 'black', 330, 250], ['dark', 'white', 390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await open(page, { theme, reducedMotion: true, ...options }, { photo, ...scene });
      await act?.(page);
      const axe = new AxeBuilder({ page }).include('.mapilio-viewer');
      if (covers) axe.exclude({ fromShadowDom: ['.mapilio-viewer', '.bottom'] });
      const { violations } = await axe.options({ rules: { 'target-size': { enabled: true } } }).analyze();
      expect(violations.map(({ id, nodes }) => [id, ...nodes.map(({ target, failureSummary }) => `${target}: ${failureSummary}`)])).toEqual([]);
    }
  });
}

async function contrast(page: Page, selector: string): Promise<number> {
  const clip = (await page.locator(selector).first().boundingBox())!;
  const picture = (await page.screenshot({ clip, scale: 'css' })).toString('base64');
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [image.width, image.height];
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const counts = new Map<number, number>();
    for (let i = 0; i < pixels.length; i += 4) {
      const colour = (pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!;
      counts.set(colour, (counts.get(colour) ?? 0) + 1);
    }
    const light = (colour: number): number => {
      const [r, g, b] = [colour >> 16, (colour >> 8) & 255, colour & 255].map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const behind = light([...counts].sort((a, b) => b[1] - a[1])[0]![0]);
    return Math.max(...[...counts.keys()].map((colour) => (Math.max(light(colour), behind) + 0.05) / (Math.min(light(colour), behind) + 0.05)));
  }, picture);
}

for (const theme of ['light', 'dark'] as const) {
  for (const photo of ['white', 'black'] as const) {
    test(`texts and icons stand out in the ${theme} theme over a ${photo} photo`, async ({ page }) => {
      await loosen(page);
      await page.setViewportSize({ width: 1280, height: 720 });
      await open(page, { theme, reducedMotion: true, controls: { scrubber: true } }, { photo, credited: true, detections: true });
      const texts = ['.credits span', '.dates .t', '.count'];
      const icons = ['button.more .ic', 'button.c.fullscreen .ic', 'button.prev .ic', 'button.play .ic', 'button.next .ic', '.column button.zoom-in .ic', '.compass .ic', 'button.dates .ic'];
      await expect(button(page, 'More dates')).toBeVisible();
      for (const selector of texts) expect.soft(await contrast(page, selector), selector).toBeGreaterThan(4.5);
      for (const selector of icons) expect.soft(await contrast(page, selector), selector).toBeGreaterThan(3);
      await button(page, 'More').click();
      for (const selector of ['.pop .item:not([hidden]) > .t', '.speed .t']) expect.soft(await contrast(page, selector), selector).toBeGreaterThan(4.5);
      for (const selector of ['.pop button.turn-left .ic', '.pop .share .ic', '.switch']) expect.soft(await contrast(page, selector), selector).toBeGreaterThan(3);
      await page.evaluate(() => window.uiBench.viewer.mock.emit('gesturehint', { kind: 'touch' }));
      expect.soft(await contrast(page, '.note'), 'hint').toBeGreaterThan(4.5);
    });
  }
}

for (const [accent, theme] of [['#ffd400', 'light'], ['#ffd400', 'dark'], ['#002060', 'light'], ['#002060', 'dark'], ['#00aa77', 'light'], ['#0056f1', 'dark']] as const) {
  test(`words and marks stand out with the accent ${accent} in the ${theme} theme`, async ({ page }) => {
    await open(page, { theme }, { detections: true });
    await expect(button(page, 'Next photo')).toBeVisible();
    await page.evaluate((colour) => window.uiBench.viewer.element.style.setProperty('--mv-color-accent', colour), accent);
    await set(page, {});
    await button(page, 'More').click();
    await page.locator('button.detections').click();
    const surface = await style(page, '.pop', 'background-color');
    expect(ratio(await style(page, '.speed[aria-pressed="true"]', 'border-top-color', '::before'), surface)).toBeGreaterThanOrEqual(3);
    const on = await style(page, '.detections .switch', 'background-color');
    expect(ratio(on, surface)).toBeGreaterThanOrEqual(3);
    expect(ratio(on, await style(page, '.detections .switch', 'background-color', '::before'))).toBeGreaterThanOrEqual(3);
    await page.evaluate(() => window.uiBench.viewer.moveTo('1').catch(() => {}));
    await expect(button(page, 'Try again')).toBeVisible();
    const back = await style(page, '.retry', 'background-color');
    expect(ratio(back, `rgb(${accent.match(/\w\w/g)!.map((c) => parseInt(c, 16)).join()})`)).toBe(1);
    expect(ratio(back, await style(page, '.retry', 'color'))).toBeGreaterThanOrEqual(4.5);
  });
}

test.describe('on a dense screen', () => {
  test.use({ deviceScaleFactor: 2 });

  test('words stand in the middle of their row and of the card', async ({ page }) => {
    await loosen(page);
    await page.setViewportSize({ width: 640, height: 500 });
    await open(page, { theme: 'light', reducedMotion: true, timeTravel: false });
    test.skip(!(await page.evaluate(() => CSS.supports('text-box: trim-both cap alphabetic'))), 'Without it the font decides');
    await button(page, 'More').click();
    for (const [size, words, row] of [['12px', '.credits span', '.info'], ['13px', '.credits span', '.info'], ['12px', '.pop .help .t', '.pop .help'], ['13px', '.pop .help .t', '.pop .help']] as const) {
      await page.evaluate((value) => window.uiBench.viewer.element.style.setProperty('--mv-font-size', value), size);
      const found = await page.evaluate(
        ([text, box]) => {
          const root = window.uiBench.viewer.element.shadowRoot!;
          const node = document.createTreeWalker(root.querySelector(text)!, NodeFilter.SHOW_TEXT).nextNode()!;
          const range = document.createRange();
          range.setStart(node, 0);
          range.setEnd(node, 1);
          const { x, y, width, height } = range.getBoundingClientRect();
          const { top, bottom } = root.querySelector(box)!.getBoundingClientRect();
          return { clip: { x: Math.floor(x), y: Math.floor(y), width: Math.ceil(width), height: Math.ceil(height) }, middle: (top + bottom) / 2 };
        },
        [words, row] as const,
      );
      const picture = (await page.screenshot({ clip: found.clip })).toString('base64');
      const [first, last] = await page.evaluate(async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        [canvas.width, canvas.height] = [image.width, image.height];
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        const lines = Array.from({ length: image.height }, (_, y) => {
          const greens = [...context.getImageData(0, y, image.width, 1).data].filter((_, i) => i % 4 === 1);
          return Math.max(...greens) - Math.min(...greens) > 90;
        });
        return [lines.indexOf(true), lines.lastIndexOf(true) + 1];
      }, picture);
      expect(Math.abs(found.clip.y + (first! + last!) / 4 - found.middle), `${words} at ${size}`).toBeLessThanOrEqual(0.75);
    }
  });
});

test.describe('with a finger', () => {
  test.skip(({ browserName }) => browserName === 'firefox', 'It has no touch emulation');
  test.use({ ...TOUCH, viewport: { width: 390, height: 844 } });

  test('axe finds nothing on a phone', async ({ page }) => {
    for (const [width, height] of [[390, 844], [317, 272]] as const) {
      await page.setViewportSize({ width, height });
      await open(page, { reducedMotion: true }, { credited: true });
      await expect(button(page, 'More dates')).toBeVisible();
      const { violations } = await new AxeBuilder({ page }).include('.mapilio-viewer').options({ rules: { 'target-size': { enabled: true } } }).analyze();
      expect(violations.map(({ id, nodes }) => [id, ...nodes.map(({ target }) => `${target}`)])).toEqual([]);
    }
  });
});

test.describe('with the colours of the system', () => {
  test('more contrast gives the controls a solid ground, an edge and one colour of text', async ({ page }) => {
    await page.emulateMedia({ contrast: 'more' });
    for (const theme of ['light', 'dark'] as const) {
      await open(page, { theme });
      await expect(button(page, 'More dates')).toBeVisible();
      for (const selector of ['.info', 'button.more']) {
        expect(await style(page, selector, 'background-color')).toBe('rgb(32, 33, 36)');
        expect(await style(page, selector, 'box-shadow')).toContain('rgb(255, 255, 255)');
      }
      expect(await style(page, '.dates', 'color')).toBe('rgb(255, 255, 255)');
      await button(page, 'More').click();
      expect(await style(page, '.pop .item > .ic', 'color')).toBe(await style(page, '.pop', 'color'));
    }
  });

  test('forced colours keep the edges and the state of a switch', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Only Chromium can be asked for them');
    await page.emulateMedia({ forcedColors: 'active' });
    await page.setViewportSize({ width: 1280, height: 720 });
    await open(page, {}, { detections: true });
    await expect(page.locator('.info')).toHaveCSS('border-top-width', '1px');
    await button(page, 'More').click();
    await expect(menu(page)).toHaveCSS('border-top-width', '1px');
    const toggle = page.locator('.detections .switch');
    const colour = (): Promise<string> => toggle.evaluate((element) => getComputedStyle(element).backgroundColor);
    const before = await colour();
    await page.locator('button.detections').click();
    expect(await colour()).not.toBe(before);
    expect(await contrast(page, '.speed[aria-pressed="true"]')).toBeGreaterThan(4.5);
  });
});
