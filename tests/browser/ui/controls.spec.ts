import type { ControlName } from '../../../src/types/index.ts';
import { PATHS } from '../../../src/ui/icons.ts';
import { expect, test as sealed } from '../../fixtures/network.ts';
import { watched } from '../viewer/bench.ts';
import { button, calls, clashes, menu, open, part, reach, rows, set, style, TOUCH } from './bench.ts';

const test = watched(sealed);

const FULL = { width: 1280, height: 720 };

test('previous, next and play', async ({ page }) => {
  await open(page);
  await button(page, 'Next photo').click();
  await expect.poll(() => calls(page, 'uiHost.step')).toEqual([['next', {}, 'control']]);
  await button(page, 'Previous photo').click();
  await expect.poll(() => calls(page, 'uiHost.step')).toHaveLength(2);
  await button(page, 'Play').click();
  await button(page, 'Pause').click();
  await expect(button(page, 'Play')).toBeVisible();
  expect(await calls(page, 'pause')).toHaveLength(1);
});

test('at the end of a sequence next stays, but does nothing', async ({ page }) => {
  await open(page);
  const next = button(page, 'Next photo');
  await expect(next).toHaveAttribute('aria-disabled', 'false');
  await page.evaluate(() => {
    const { viewer } = window.uiBench;
    viewer.mock.setLinks(viewer.getLinks()!.filter(({ kind }) => kind !== 'next'));
  });
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  await expect(button(page, 'Play')).toHaveAttribute('aria-disabled', 'true');
  await next.click({ force: true });
  expect(await calls(page, 'uiHost.step')).toEqual([]);
});

test('playback goes on into the sequence that continues, so its button does not stop before it', async ({ page }) => {
  await open(page);
  const next = button(page, 'Next photo');
  await expect(next).toHaveAttribute('aria-disabled', 'false');
  await page.evaluate(() => {
    const { viewer } = window.uiBench;
    viewer.mock.setLinks(viewer.getLinks()!.map((link) => (link.kind === 'next' ? { ...link, kind: 'continue' } : link)));
  });
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  await expect(button(page, 'Play')).toHaveAttribute('aria-disabled', 'false');
});

test('zoom, compass and full screen', async ({ page }) => {
  await page.setViewportSize(FULL);
  await open(page, { view: { bearing: 40, fov: 90 } });
  await button(page, 'Zoom in').click();
  await button(page, 'Zoom out').click();
  expect([await calls(page, 'zoomIn'), await calls(page, 'zoomOut')]).toEqual([[[]], [[]]]);
  await button(page, 'Turn to north').click();
  expect(await calls(page, 'setView')).toEqual([[{ bearing: 0 }, { duration: 300 }]]);
  await button(page, 'Full screen').click();
  await button(page, 'Exit full screen').click();
  expect(await calls(page, 'setFullscreen')).toEqual([[true], [false]]);
});

test('the needle points north and zoom ends where the photo does', async ({ page }) => {
  await page.setViewportSize(FULL);
  await open(page, { view: { bearing: 40, fov: 60 } });
  const needle = page.locator('.needle');
  await expect(needle).toHaveAttribute('style', /rotate\(-40deg\)/);
  await page.evaluate(() => {
    const { viewer } = window.uiBench;
    viewer.mock.look({ bearing: 300, fov: viewer.getView().minFov });
  });
  await expect(needle).toHaveAttribute('style', /rotate\(60deg\)/);
  await expect(button(page, 'Zoom in')).toHaveAttribute('aria-disabled', 'true');
  await expect(button(page, 'Zoom out')).toHaveAttribute('aria-disabled', 'false');
});

test('"more" holds what is needed now and then, in its order', async ({ page }) => {
  await page.setViewportSize(FULL);
  await open(page, { onReport: undefined }, { detections: true, capabilities: { report: true } });
  await button(page, 'More').click();
  expect(await rows(page)).toEqual(['Look around', 'Detected objects', 'Speed', 'Photo quality', 'Follow device movement', 'Share', 'Report photo', 'Keyboard shortcuts']);
  await page.setViewportSize({ width: 330, height: 250 });
  await expect.poll(() => rows(page)).toEqual(['Full screen', 'Look around', 'Zoom', 'Detected objects', 'Speed', 'Photo quality', 'Follow device movement', 'Share', 'Report photo', 'Keyboard shortcuts']);
  expect(await clashes(page)).toEqual([]);
});

test('looking around without dragging', async ({ page }) => {
  await open(page, { view: { bearing: 100, pitch: 0 } });
  await button(page, 'More').click();
  const { bearing, pitch } = await page.evaluate(() => window.uiBench.viewer.getView());
  for (const name of ['Turn left', 'Look up']) await menu(page).getByRole('button', { name }).click();
  expect((await calls(page, 'setView')).map(([view]) => view)).toEqual([
    { bearing: bearing - 15, pitch },
    { bearing: expect.any(Number), pitch: pitch + 15 },
  ]);
  await expect(menu(page)).toBeVisible();
});

test('speed is one choice of three', async ({ page }) => {
  await open(page);
  await button(page, 'More').click();
  const speed = page.getByRole('toolbar', { name: 'Speed' });
  await expect(speed.getByRole('button', { pressed: true })).toHaveText('1×');
  await speed.getByRole('button', { name: '2×' }).click();
  await expect(speed.getByRole('button', { pressed: true })).toHaveText('2×');
  expect(await calls(page, 'setOptions')).toEqual([[{ speed: 2 }]]);
});

test('HD is one press away, and says what is on', async ({ page }) => {
  await page.setViewportSize(FULL);
  await open(page);
  const hd = button(page, 'HD photos');
  const quality = page.getByRole('toolbar', { name: 'Photo quality' });
  const chosen = async (): Promise<string[]> => [
    await quality.locator('[aria-pressed="true"]').innerText(),
    (await hd.getAttribute('aria-pressed'))!,
    (await hd.locator('path').getAttribute('d')) === PATHS.hd ? 'badge' : 'struck out',
  ];
  await button(page, 'More').click();
  expect(await chosen()).toEqual(['Auto', 'true', 'badge']);
  await hd.click();
  await button(page, 'More').click();
  expect(await chosen()).toEqual(['SD', 'false', 'struck out']);
  await hd.click();
  await button(page, 'More').click();
  expect(await chosen()).toEqual(['HD', 'true', 'badge']);
  for (const [name, state] of [['SD', 'false'], ['Auto', 'true'], ['HD', 'true']] as const) {
    await quality.getByRole('button', { name, exact: true }).click();
    expect((await chosen()).slice(0, 2)).toEqual([name, state]);
  }
  expect((await calls(page, 'setOptions')).map(([options]) => options)).toEqual(['low', 'high', 'low', 'auto', 'high'].map((quality) => ({ quality })));
  await expect(part(page, 'hint')).toBeHidden();
});

test('the HD button follows the connection, which is said once each way', async ({ page }) => {
  await open(page);
  const hint = part(page, 'hint');
  const connect = (good: boolean): Promise<void> => page.evaluate((is) => window.uiBench.viewer.mock.setConnection(is), good);
  await connect(false);
  await expect(button(page, 'HD photos')).toHaveAttribute('aria-pressed', 'false');
  await expect(hint).toHaveText('Slow connection, HD is off');
  await connect(true);
  await expect(button(page, 'HD photos')).toHaveAttribute('aria-pressed', 'true');
  await expect(hint).toHaveText('HD is on again');
  await connect(false);
  await button(page, 'HD photos').click();
  await expect(button(page, 'HD photos')).toHaveAttribute('aria-pressed', 'true');
  expect(await calls(page, 'setOptions')).toEqual([[{ quality: 'high' }]]);
});

test('detected objects come and go with their switch', async ({ page }) => {
  await open(page, {}, { detections: true });
  const count = (): Promise<number> => page.evaluate(() => window.uiBench.viewer.mock.overlays.length);
  expect(await count()).toBe(0);
  await button(page, 'More').click();
  const toggle = page.getByRole('switch', { name: 'Detected objects' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  expect(await count()).toBe(1);
  await set(page, { controls: { detections: false } });
  await expect(toggle).toBeHidden();
  expect(await count()).toBe(0);
});

test('device movement, sharing, reporting and the keys', async ({ page }) => {
  await open(page, {}, { capabilities: { report: true, share: 'clipboard' } });
  const press = async (name: string): Promise<void> => {
    if (!(await menu(page).isVisible())) await button(page, 'More').click();
    await menu(page).getByText(name).click();
  };
  await press('Follow device movement');
  await expect(page.getByRole('switch', { name: 'Follow device movement' })).toBeChecked();
  await press('Copy link');
  await expect(menu(page)).toBeHidden();
  await expect(part(page, 'hint')).toHaveText('Link copied');
  await press('Report photo');
  expect(await calls(page, 'uiHost.report')).toHaveLength(1);
  await press('Keyboard shortcuts');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toContainText('Shift + Up arrow');
});

test('a refusal is said', async ({ page }) => {
  await open(page, {}, { capabilities: { motion: 'needs-permission' } });
  await page.evaluate(() => {
    const { viewer } = window.uiBench;
    viewer.mock.allowMotion(false);
    viewer.share = () => Promise.reject(Object.assign(new Error(), { code: 'unsupported' }));
  });
  const hint = part(page, 'hint');
  await button(page, 'More').click();
  await page.getByRole('switch', { name: 'Follow device movement' }).click();
  await expect(hint).toHaveText('Not available here');
  await expect(page.getByRole('switch', { name: 'Follow device movement' })).not.toBeChecked();
  await expect(hint).toBeHidden({ timeout: 5000 });
  await menu(page).getByText('Share').click();
  await expect(hint).toHaveText('Not available here');
});

test('a control goes by its name, and "more" with the last thing in it', async ({ page }) => {
  await page.setViewportSize(FULL);
  await open(page, {}, { detections: true, blur: true, capabilities: { report: true } });
  const where: [ControlName, string][] = [
    ['step', 'button.next'],
    ['play', 'button.play'],
    ['compass', 'button.compass'],
    ['zoom', '.column button.zoom-in'],
    ['fullscreen', 'button.c.fullscreen'],
    ['dateRail', 'button.dates'],
    ['look', 'button.turn-left'],
    ['detections', 'button.detections'],
    ['quality', 'button.hd'],
    ['motion', 'button.motion'],
    ['share', 'button.share'],
    ['report', 'button.report'],
    ['blur', 'button.blur'],
    ['help', 'button.help'],
  ];
  await expect(page.locator('.dates')).toBeVisible();
  await button(page, 'More').click();
  const controls: Partial<Record<ControlName, boolean>> = {};
  for (const [name, selector] of where) {
    await expect(page.locator(selector)).toBeVisible();
    controls[name] = false;
    await set(page, { controls });
    await expect(page.locator(selector)).toBeHidden();
  }
  await expect(button(page, 'More')).toBeHidden();
  await expect(menu(page)).toBeHidden();
  await expect(part(page, 'attribution')).toBeVisible();
});

test('the minimal interface', async ({ page }) => {
  await open(page, { ui: 'minimal' });
  await expect(button(page, 'Next photo')).toBeVisible();
  await expect(part(page, 'attribution')).toBeVisible();
  for (const name of ['More', 'Play', 'Turn to north', 'Zoom in', 'Full screen']) await expect(button(page, name)).toBeHidden();
  await page.evaluate(() => window.uiBench.viewer.play());
  await button(page, 'Pause').click();
  await expect(button(page, 'Play')).toBeHidden();
});

test('the card names the provider, the day, who made the photo and the licence', async ({ page }) => {
  await open(page, {}, { credited: true });
  await expect(part(page, 'attribution')).toHaveText(/^Example Imagery[A-Z][a-z]{2} \d+, \d{4}Ada ExampleCC BY-SA 4\.0$/);
  const links = part(page, 'attribution').getByRole('link');
  for (const link of await links.all()) await link.click();
  expect(await page.evaluate(() => window.uiBench.links)).toEqual([
    { url: 'https://photos.example.invalid/1', kind: 'attribution' },
    { url: 'https://licence.example.invalid/by-sa', kind: 'license' },
  ]);
  await expect(links.last()).toHaveAttribute('href', 'https://licence.example.invalid/by-sa');
});

test('a card with nothing in it is not there', async ({ page }) => {
  await open(page, { timeTravel: false }, { nameless: true });
  await expect(button(page, 'Next photo')).toBeVisible();
  await expect(page.locator('.info')).toBeHidden();
  await page.evaluate(() => window.uiBench.open({}, { nameless: true }));
  await expect(page.locator('.info').last()).toHaveText('More dates');
});

test('without a way to open a link the card has none', async ({ page }) => {
  await open(page, { onLink: undefined }, { credited: true, capabilities: { popups: false } });
  await expect(part(page, 'attribution')).toContainText('CC BY-SA 4.0');
  await expect(part(page, 'attribution').getByRole('link')).toHaveCount(0);
});

test('another day keeps the view', async ({ page }) => {
  await open(page);
  await button(page, 'More dates').click();
  const days = page.getByRole('dialog', { name: 'Capture dates' });
  const current = days.locator('[aria-current="date"]');
  await expect(current).toHaveCount(1);
  await expect(current).toBeFocused();
  const names = await days.getByRole('button').allTextContents();
  expect(names.length).toBeGreaterThan(1);
  expect(names.map((name) => Date.parse(name))).toEqual(names.map((name) => Date.parse(name)).sort((a, b) => b - a));
  await days.locator('button:not([aria-current])').first().click();
  await expect(days).toBeHidden();
  expect(await calls(page, 'uiHost.moveTo')).toEqual([[expect.any(String), { keepView: true }, 'timetravel']]);
});

test('the slider is there on request, from 480 px on', async ({ page }) => {
  await open(page);
  const slider = page.getByRole('slider', { name: 'Place in sequence' });
  await expect(button(page, 'Next photo')).toBeVisible();
  await expect(slider).toBeHidden();
  await set(page, { controls: { scrubber: true } });
  await expect(slider).toBeVisible();
  const before = +(await slider.inputValue());
  await expect(page.locator('.count')).toHaveText(new RegExp(`^${before} / \\d+$`));
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => calls(page, 'uiHost.moveTo')).toHaveLength(1);
  await expect(slider).toHaveValue(String(before + 1));
  await page.setViewportSize({ width: 480, height: 540 });
  await expect(slider).toBeVisible();
  const [bar, next] = await Promise.all([slider.boundingBox(), button(page, 'Next photo').boundingBox()]);
  expect(bar!.width).toBeGreaterThan(120);
  expect(bar!.y).toBeGreaterThan(next!.y);
  await page.setViewportSize({ width: 479, height: 540 });
  await expect(slider).toBeHidden();
});

for (const [width, height, size] of [[1440, 900, 'full'], [600, 700, 'full'], [599, 700, 'compact'], [480, 480, 'compact'], [390, 844, 'compact'], [401, 300, 'compact'], [400, 320, 'small'], [317, 272, 'small']] as const) {
  test(`nothing touches at ${width} x ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, { controls: { scrubber: true } }, { credited: true, long: true });
    await expect(button(page, 'More dates mnop')).toBeVisible();
    await expect(page.locator('[part~="root"]')).toHaveAttribute('data-size', size);
    expect(await clashes(page)).toEqual([]);
    await page.locator('.more').click();
    expect(await clashes(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await page.locator('.dates').click();
    expect(await clashes(page)).toEqual([]);
  });
}

test.describe('with a finger', () => {
  test.skip(({ browserName }) => browserName === 'firefox', 'It has no touch emulation');
  test.use({ ...TOUCH, viewport: { width: 390, height: 844 } });

  test('controls answer to 44 px, links to 24, and nothing has a tooltip', async ({ page }) => {
    await open(page, {}, { credited: true });
    await expect(button(page, 'Next photo')).toBeVisible();
    await expect(button(page, 'More dates')).toBeVisible();
    for (const [width, height] of [[390, 844], [317, 272]] as const) {
      await page.setViewportSize({ width, height });
      await expect(page.locator('[part~="root"]')).toHaveAttribute('data-size', height > 320 ? 'compact' : 'small');
      const buttons = await reach(page, 'button');
      expect(buttons.map(({ name }) => name)).toEqual(['More dates', ...(height > 320 ? ['HD photos'] : []), 'More', 'Previous photo', 'Play', 'Next photo', 'Turn to north']);
      expect(buttons.filter((one) => one.width < 43 || one.height < 43)).toEqual([]);
      const links = await reach(page, '.credits a');
      expect(links).toHaveLength(2);
      expect(links.filter((one) => one.width < 24 || one.height < 24)).toEqual([]);
    }
    await button(page, 'More').tap();
    await expect(menu(page)).toBeVisible();
    expect(await rows(page)).not.toContain('Keyboard shortcuts');
    expect(await rows(page)).toContain('Zoom');
    await expect(page.locator('.tip')).toBeHidden();
    expect(await clashes(page)).toEqual([]);
  });

  test('two buttons of the page fit beside those of the viewer on a narrow phone', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    for (const turkish of [false, true]) {
      await open(page, {}, { turkish, credited: true });
      await expect(page.locator('button.hd')).toBeVisible();
      await page.evaluate(() => {
        for (const slot of ['top-end', 'close']) {
          const own = document.createElement('button');
          own.slot = slot;
          own.textContent = 'x';
          own.style.cssText = 'width: var(--mv-control-size); height: var(--mv-control-size)';
          window.uiBench.viewer.element.append(own);
        }
      });
      expect(await clashes(page)).toEqual([]);
      const tops = await page.locator('.corner:has(button.more)').evaluate((corner) => {
        const slotted = [...corner.querySelectorAll('slot')].flatMap((slot) => slot.assignedElements());
        return [...slotted, ...corner.querySelectorAll('button.c.hd, button.c.more')].map((element) => element.getBoundingClientRect().top);
      });
      expect(tops).toHaveLength(4);
      expect(new Set(tops).size).toBe(1);
      await page.locator('button.more').tap();
      expect(await clashes(page)).toEqual([]);
    }
  });

  test('a list leaves the button that opened it in reach', async ({ page }) => {
    for (const [width, height] of [[317, 272], [390, 844], [844, 390]] as const) {
      await page.setViewportSize({ width, height });
      await open(page, {}, { detections: true });
      await expect(button(page, 'More dates')).toBeVisible();
      for (const name of ['More', 'More dates']) {
        const { x, y, width: w, height: h } = (await button(page, name).boundingBox())!;
        const press = (): Promise<void> => page.touchscreen.tap(x + w / 2, y + h / 2);
        await press();
        await expect(page.locator('.pop:visible')).toHaveCount(1);
        expect(await clashes(page)).toEqual([]);
        await press();
        await expect(page.locator('.pop:visible')).toHaveCount(0);
      }
    }
  });

  test('a list that does not fit ends in the middle of a row', async ({ page }) => {
    for (const [width, height] of [[330, 250], [320, 240], [317, 272], [844, 390]] as const) {
      await page.setViewportSize({ width, height });
      await open(page, {}, { detections: true, capabilities: { report: true } });
      await button(page, 'More').tap();
      const { left, seen } = await menu(page).evaluate((list) => {
        const end = list.getBoundingClientRect().bottom;
        const parts = [...list.children].map((row) => row.getBoundingClientRect()).map(({ top, bottom, height: size }) => (size ? (end - top) / (bottom - top) : 1));
        return { left: list.scrollHeight - list.clientHeight, seen: parts.find((part) => part < 1) };
      });
      if (left) expect(seen).toBeCloseTo(0.5, 1);
      expect(left > 0 || height > 300).toBe(true);
    }
  });

  test('a choice at the end of a list does not scroll it back', async ({ page }) => {
    await page.setViewportSize({ width: 317, height: 272 });
    await open(page, {}, { detections: true });
    await button(page, 'More').tap();
    await menu(page).evaluate((list) => (list.scrollTop = 1000));
    const scrolled = (): Promise<number> => menu(page).evaluate((list) => list.scrollTop);
    const before = await scrolled();
    expect(before).toBeGreaterThan(0);
    await set(page, { speed: 4 });
    expect(await scrolled()).toBe(before);
  });
});

test('in small frames the button for the days has a tooltip instead of words', async ({ page }) => {
  await page.setViewportSize({ width: 330, height: 250 });
  await open(page);
  const tip = page.locator('.tip');
  await button(page, 'More dates').hover();
  await expect(tip).toHaveText('More dates');
  await page.mouse.move(165, 125);
  await expect(tip).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 720 });
  await button(page, 'More dates').hover();
  await page.waitForTimeout(700);
  await expect(tip).toBeHidden();
});

test('only what can be pressed lights up under the mouse', async ({ page }) => {
  await open(page, {}, { detections: true });
  await button(page, 'More').click();
  await menu(page).getByText('Look around').hover();
  expect(await style(page, '.pop .item', 'background-image')).toBe('none');
  await page.locator('button.detections').hover();
  expect(await style(page, 'button.detections', 'background-image')).toContain('gradient');
});

test('the days go with the option that brings them', async ({ page }) => {
  await open(page);
  await expect(button(page, 'More dates')).toBeVisible();
  await set(page, { timeTravel: false });
  await expect(button(page, 'More dates')).toBeHidden();
});
