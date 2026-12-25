import { expect, test as sealed } from '../../fixtures/network.ts';
import { watched } from '../viewer/bench.ts';
import { button, calls, clashes, focused, open, part, set, TOUCH } from './bench.ts';

const test = watched(sealed);

const load = '[part~="root"] > .load';

test('a line shows while a photo is on its way, but not at once', async ({ page }) => {
  await open(page);
  await expect(button(page, 'Next photo')).toBeVisible();
  const waited = await page.evaluate(async () => {
    const { viewer } = window.uiBench;
    const line = viewer.element.shadowRoot!.querySelector<HTMLElement>('.load')!;
    viewer.mock.hold('base');
    const begun = performance.now();
    void viewer.moveTo('900000014');
    while (line.hidden) await new Promise(requestAnimationFrame);
    return performance.now() - begun;
  });
  expect(waited).toBeGreaterThan(380);
  await expect(page.getByRole('progressbar', { name: 'Loading photo' })).toBeAttached();
  await page.evaluate(() => window.uiBench.viewer.mock.release('base'));
  await expect(page.locator(load)).toBeHidden();
});

test('moves that replace each other count as one wait', async ({ page }) => {
  await open(page);
  await expect(button(page, 'Next photo')).toBeVisible();
  const waited = await page.evaluate(async () => {
    const { viewer } = window.uiBench;
    const line = viewer.element.shadowRoot!.querySelector<HTMLElement>('.load')!;
    const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
    viewer.mock.hold('base');
    const begun = performance.now();
    for (const id of ['900000014', '900000016', '900000018']) {
      viewer.moveTo(id).catch(() => {});
      await wait(150);
    }
    while (line.hidden) await new Promise(requestAnimationFrame);
    return performance.now() - begun;
  });
  expect(waited).toBeLessThan(800);
});

test('a photo that is not there is said, and can be asked for again', async ({ page }) => {
  await open(page, { image: '900000012' });
  await expect(button(page, 'Next photo')).toBeVisible();
  const fail = (): Promise<void> =>
    page.evaluate(() => {
      const { viewer } = window.uiBench;
      viewer.mock.failNext('image_not_found');
      viewer.moveTo('900000014').catch(() => {});
    });
  const card = page.locator('.msg');
  await fail();
  await expect(card).toContainText('This photo is not available');
  await button(page, 'Close').click();
  await expect(card).toBeHidden();
  await fail();
  await expect(card).toBeVisible();
  await button(page, 'Try again').focus();
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
  expect(await focused(page)).toBe('stage');
  await fail();
  await button(page, 'Try again').click();
  await expect(card).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.uiBench.viewer.getImage()!.id)).toBe('900000014');
});

test('a failure before the first photo cannot be closed', async ({ page }) => {
  await open(page, { image: '1' });
  await expect(page.locator('.msg')).toContainText('This photo is not available');
  await expect(button(page, 'Try again')).toBeVisible();
  await expect(page.locator('.msg .close')).toBeHidden();
});

test('a failure that has no text shows nothing', async ({ page }) => {
  await open(page);
  await expect(button(page, 'Next photo')).toBeVisible();
  await page.evaluate(async () => {
    const { viewer } = window.uiBench;
    const stop = new AbortController();
    viewer.mock.hold('resolve');
    const move = viewer.moveTo('900000014', { signal: stop.signal }).catch(() => {});
    stop.abort();
    await move;
  });
  await expect(page.locator('.msg')).toBeHidden();
});

test('a viewer without a photo', async ({ page }) => {
  await open(page, { image: undefined });
  await expect(page.locator('.msg p')).toHaveText('No photo selected');
  await expect(button(page, 'Next photo')).toBeHidden();
  await expect(button(page, 'More')).toBeHidden();
  await page.evaluate(() => window.uiBench.viewer.moveTo('900000012'));
  await expect(page.locator('.msg')).toBeHidden();
  await expect(button(page, 'Next photo')).toBeVisible();
});

test('the empty message does not flash before the first photo', async ({ page }) => {
  await page.goto('/tests/browser/ui/pages/ui.html');
  await page.waitForFunction(() => 'uiBench' in window);
  const seen = await page.evaluate(async () => {
    window.uiBench.open({}, { delays: { resolve: 200 } });
    const message = window.uiBench.viewer.element.shadowRoot!.querySelector<HTMLElement>('.msg')!;
    let shown = false;
    while (!window.uiBench.viewer.getImage()) {
      shown ||= !message.hidden;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return shown;
  });
  expect(seen).toBe(false);
});

test('a poster waits for its button', async ({ page }) => {
  await open(page, { start: 'poster' });
  const start = button(page, 'Start viewer');
  await expect(start).toBeVisible();
  for (const name of ['More', 'HD photos']) await expect(button(page, name)).toBeHidden();
  await expect(part(page, 'attribution')).toBeVisible();
  await page.waitForTimeout(600);
  await expect(page.locator(load)).toBeHidden();
  await start.focus();
  await page.keyboard.press('Enter');
  await expect(start).toBeHidden();
  expect(await calls(page, 'start')).toHaveLength(1);
  expect(await focused(page)).toBe('stage');
  await expect(button(page, 'Next photo')).toBeVisible();
});

test('a host that starts a poster gets the line of a slow photo', async ({ page }) => {
  await open(page, { start: 'poster' });
  await expect(button(page, 'Start viewer')).toBeVisible();
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const { viewer } = window.uiBench;
    viewer.mock.hold('base');
    viewer.start();
  });
  await expect(button(page, 'Start viewer')).toBeHidden({ timeout: 200 });
  await expect(page.locator(load)).toBeVisible();
  await page.evaluate(() => window.uiBench.viewer.mock.release('base'));
  await expect(page.locator(load)).toBeHidden();
});

test('without WebGL there is a quiet line and no control of the view', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, {}, { capabilities: { webgl2: false, motion: 'unavailable' } });
  await expect(page.locator('.line')).toHaveText('Only a still photo can be shown here');
  for (const name of ['Zoom in', 'Turn to north', 'HD photos']) await expect(button(page, name)).toBeHidden();
  await button(page, 'More').click();
  for (const name of ['turn-left', 'quality']) await expect(page.locator(`button.${name}`).first()).toBeHidden();
  expect(await clashes(page)).toEqual([]);
});

for (const [width, height] of [[600, 700], [390, 844], [330, 250], [317, 272]] as const) {
  test(`the line about a still photo leaves the buttons alone at ${width} x ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    for (const turkish of [false, true]) {
      await open(page, { controls: { scrubber: true } }, { turkish, credited: true, capabilities: { webgl2: false, motion: 'unavailable' } });
      await expect(page.locator('button.dates')).toBeVisible();
      await expect(page.locator('.line')).toHaveText(turkish ? 'Burada yalnızca sabit fotoğraf gösterilebiliyor' : 'Only a still photo can be shown here');
      expect(await clashes(page)).toEqual([]);
      await page.locator('button.next').click({ trial: true });
    }
  });
}

test('hints are named after the way to do it, and go away', async ({ page }) => {
  await open(page);
  const hint = part(page, 'hint');
  const say = (kind: 'touch' | 'wheel'): Promise<void> => page.evaluate((name) => window.uiBench.viewer.mock.emit('gesturehint', { kind: name }), kind);
  await say('touch');
  await expect(hint).toHaveText('Use two fingers to look around');
  await say('wheel');
  await expect(hint).toHaveText(/^Use (Ctrl|⌘) \+ scroll to zoom$/);
  expect(await clashes(page)).toEqual([]);
  await expect(hint).toBeHidden({ timeout: 5000 });
});

test('a press on the ground that leads nowhere is answered, unless it begins something else', async ({ page }) => {
  await open(page);
  await expect(button(page, 'Next photo')).toBeVisible();
  const hint = part(page, 'hint');
  const press = (more = false, pitch = -10): Promise<void> =>
    page.evaluate(
      ([isDouble, down]) => {
        const { mock } = window.uiBench.viewer;
        mock.emit('sceneclick', { point: { x: 1, y: 1 }, bearing: 0, pitch: down, ground: null, targetImageId: null } as never);
        if (isDouble) mock.look({ fov: 60 });
      },
      [more, pitch] as const,
    );
  await press(true);
  await page.waitForTimeout(500);
  await expect(hint).toBeHidden();
  await press();
  await expect(hint).toHaveText('No photo here');
  await expect(hint).toBeHidden({ timeout: 5000 });
  await set(page, { clickToGo: 'ground' });
  await press(false, 5);
  await page.waitForTimeout(500);
  await expect(hint).toBeHidden();
  await press(false, -2);
  await expect(hint).toHaveText('No photo here');
  await expect(hint).toBeHidden({ timeout: 5000 });
  await set(page, { clickToGo: false });
  await press();
  await page.waitForTimeout(500);
  await expect(hint).toBeHidden();
});

test('the end of the photos is said when playback gets there', async ({ page }) => {
  await open(page, { image: '900000012' });
  await expect(button(page, 'Next photo')).toBeVisible();
  await page.evaluate(async () => {
    const { viewer } = window.uiBench;
    const { frames } = (await viewer.getSequence())!;
    await viewer.moveTo(frames[frames.length - 2]!.id);
    viewer.play({ speed: 4 } as object);
  });
  await expect(part(page, 'hint')).toHaveText('End of coverage');
  await expect(button(page, 'Play')).toBeVisible();
});

test.describe('with less motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('nothing moves by itself', async ({ page }) => {
    await open(page);
    await button(page, 'More').click();
    const running = (): Promise<number> => page.evaluate(() => window.uiBench.viewer.element.shadowRoot!.getAnimations?.().length ?? 0);
    expect(await running()).toBe(0);
    await set(page, { reducedMotion: false });
    await expect(page.locator('[part~="root"]')).not.toHaveAttribute('data-calm');
  });
});

test.describe('on a phone', () => {
  test.skip(({ browserName }) => browserName === 'firefox', 'It has no touch emulation');
  test.use({ ...TOUCH, viewport: { width: 390, height: 844 } });

  test('messages have room', async ({ page }) => {
    await open(page, { image: '1' }, { long: true });
    await expect(page.locator('.msg')).toBeVisible();
    expect(await clashes(page)).toEqual([]);
  });
});
