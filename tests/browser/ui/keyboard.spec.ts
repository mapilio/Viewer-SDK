import type { Page } from '@playwright/test';
import { expect, test as sealed } from '../../fixtures/network.ts';
import { watched } from '../viewer/bench.ts';
import { button, calls, focused, menu, open, set } from './bench.ts';

const test = watched(sealed);

const tab = (browserName: string): string => (browserName === 'webkit' ? 'Alt+Tab' : 'Tab');

async function walk(page: Page, key: string, most = 30): Promise<string[]> {
  const names: string[] = [];
  for (let i = 0; i < most; i++) {
    await page.keyboard.press(key);
    const name = await focused(page);
    if (names.includes(name) || name.startsWith('Host')) break;
    names.push(name);
  }
  return names;
}

test('Tab passes the picture and every control in the order they are read', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, { controls: { scrubber: true } });
  await expect(button(page, 'Next photo')).toBeVisible();
  await page.evaluate(() => window.uiBench.viewer.focus());
  const names = await walk(page, tab(browserName));
  expect(names.slice(0, 8)).toEqual(['More dates', 'HD photos', 'More', 'Full screen', 'Previous photo', 'Place in sequence', 'Turn to north', 'Zoom in']);
});

test('a group is one stop, and the arrow keys move on from there', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, { view: { bearing: 40, fov: 60 } });
  await expect(button(page, 'More dates')).toBeVisible();
  const press = async (...keys: string[]): Promise<string[]> => {
    const names: string[] = [];
    for (const key of keys) {
      await page.keyboard.press(key);
      names.push(await focused(page));
    }
    return names;
  };
  await button(page, 'Previous photo').focus();
  expect(await press('ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'Home', 'End')).toEqual(['Play', 'Next photo', 'Previous photo', 'Next photo', 'Previous photo', 'Next photo']);
  expect(await press(tab(browserName), tab(browserName))).toEqual(['Turn to north', 'Zoom in']);
  expect(await press('ArrowDown', 'ArrowUp', 'ArrowRight')).toEqual(['Zoom out', 'Zoom in', 'Zoom out']);
  expect(await press(...Array<string>(2).fill(browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab'))).toEqual(['Turn to north', 'Next photo']);
  await set(page, { controls: { step: false } });
  await page.evaluate(() => window.uiBench.viewer.focus());
  expect(await press(...Array<string>(5).fill(tab(browserName)))).toEqual(['More dates', 'HD photos', 'More', 'Full screen', 'Play']);
  expect(await calls(page, 'setView')).toEqual([]);
});

test('the arrow keys follow the order on the screen where one writes from right to left', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, {}, { dir: 'rtl' });
  await button(page, 'Play').focus();
  await page.keyboard.press('ArrowLeft');
  expect(await focused(page)).toBe('Next photo');
  await button(page, 'Zoom in').focus();
  await page.keyboard.press('ArrowDown');
  expect(await focused(page)).toBe('Zoom out');
});

test('inside "more" a row of buttons is one stop too', async ({ page, browserName }) => {
  await open(page, {}, { detections: true });
  await button(page, 'More').click();
  await page.keyboard.press('ArrowRight');
  expect(await focused(page)).toBe('Turn right');
  await page.keyboard.press(tab(browserName));
  expect(await focused(page)).toBe('Detected objects');
  await page.keyboard.press(tab(browserName));
  expect(await focused(page)).toBe('1×');
});

test('every row of "more" can be reached and used without a mouse', async ({ page }) => {
  await open(page, {}, { detections: true, capabilities: { report: true } });
  await button(page, 'More').focus();
  await page.keyboard.press('Enter');
  await expect(menu(page)).toBeVisible();
  const names = [await focused(page), ...(await walk(page, 'ArrowDown'))];
  expect(names).toEqual(['Turn left', 'Detected objects', '1×', 'Auto', 'Follow device movement', 'Share', 'Report photo', 'Keyboard shortcuts', 'Turn left']);
  await page.keyboard.press('Home');
  expect(await walk(page, 'ArrowRight')).toEqual(['Turn right', 'Look up', 'Look down', 'Turn left']);
  expect(await focused(page)).toBe('Turn right');
  await page.keyboard.press('ArrowDown');
  expect(await focused(page)).toBe('Detected objects');
  await page.keyboard.press('ArrowUp');
  expect(await focused(page)).toBe('Turn right');
  await page.keyboard.press('End');
  expect(await focused(page)).toBe('Keyboard shortcuts');
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  expect(await calls(page, 'setView')).toHaveLength(1);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
  expect(await focused(page)).toBe('More');
});

test('the days work without a mouse', async ({ page }) => {
  await open(page);
  await button(page, 'More dates').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  expect(await focused(page)).toBe('More dates');
  expect(await calls(page, 'uiHost.moveTo')).toEqual([]);
});

async function listen(page: Page, ...used: string[]): Promise<() => Promise<string[]>> {
  await page.evaluate((keys) => {
    const heard: string[] = Object.assign(window, { heard: [] as string[] }).heard;
    window.uiBench.viewer.element.shadowRoot!.querySelector('[part="stage"] [role="region"]')!.addEventListener('keydown', (event) => {
      const { key, shiftKey, repeat } = event as KeyboardEvent;
      heard.push(`${shiftKey ? 'Shift+' : ''}${key}${repeat ? ' again' : ''}`);
      if (keys.includes(key)) event.preventDefault();
    });
    document.addEventListener('keydown', ({ key }) => heard.push(`page: ${key}`));
  }, used);
  return () => page.evaluate(() => (window as unknown as { heard: string[] }).heard.splice(0));
}

test('a key that a button has no use for is for the picture', async ({ page }) => {
  await open(page);
  await expect(button(page, 'Next photo')).toBeVisible();
  const heard = await listen(page, 'PageDown', 'ArrowUp');
  await button(page, 'Next photo').focus();
  for (const key of ['PageDown', '+']) await page.keyboard.press(key);
  expect(await heard()).toEqual(['PageDown', '+', 'page: +']);
  for (const key of ['Enter', ' ', 'ArrowLeft']) await page.keyboard.press(key);
  expect(await heard()).toEqual(['page: Enter', 'page:  ', 'page: ArrowLeft']);
  expect(await focused(page)).toBe('Play');
  await page.keyboard.press('Shift+ArrowUp');
  expect(await heard()).toEqual(['Shift+Shift', 'page: Shift', 'Shift+ArrowUp']);
  expect(await focused(page)).toBe('Play');
  await page.keyboard.down('PageDown');
  await page.keyboard.down('PageDown');
  expect(await heard()).toEqual(['PageDown', 'PageDown again']);
});

test('after a press the arrow keys are for the picture too', async ({ page, browserName }) => {
  await open(page);
  await expect(button(page, 'Next photo')).toBeVisible();
  const heard = await listen(page, 'ArrowLeft', 'ArrowDown');
  await button(page, 'Zoom in').click();
  for (const key of ['ArrowLeft', 'ArrowDown', 'Escape', 'x']) await page.keyboard.press(key);
  expect(await heard()).toEqual(['ArrowLeft', 'ArrowDown', 'Escape', 'page: Escape', 'x', 'page: x']);
  expect(await focused(page)).toBe('Zoom in');
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press(tab(browserName));
  await heard();
  await page.keyboard.press('ArrowDown');
  expect(await heard()).toEqual(['page: ArrowDown']);
  expect(await focused(page)).toBe('Zoom out');
});

test('a list keeps its keys, however it was opened', async ({ page }) => {
  await open(page);
  await expect(button(page, 'Next photo')).toBeVisible();
  const heard = await listen(page, 'ArrowDown', 'PageDown');
  await button(page, 'More').click();
  await button(page, 'Turn left').click();
  for (const key of ['ArrowDown', 'PageDown']) await page.keyboard.press(key);
  expect(await heard()).toEqual(['page: ArrowDown', 'page: PageDown']);
  expect(await focused(page)).toBe('1×');
});

test('where a press leaves the focus nowhere, the picture gets it', async ({ page }) => {
  await open(page);
  await expect(button(page, 'Next photo')).toBeVisible();
  await page.evaluate(() => window.uiBench.viewer.element.shadowRoot!.addEventListener('mousedown', (event) => event.preventDefault()));
  const picture = page.locator('[part="stage"] [role="region"]');
  await button(page, 'Next photo').click();
  await expect(picture).toBeFocused();
  const ring = (): Promise<string> => picture.evaluate((element) => getComputedStyle(element).outlineStyle);
  expect(await ring()).toBe('none');
  await picture.evaluate((element) => element.blur());
  await page.keyboard.press('x');
  await page.evaluate(() => window.uiBench.viewer.focus());
  expect(await ring()).not.toBe('none');
  await picture.evaluate((element) => element.blur());
  await button(page, 'More').click();
  expect(await focused(page)).toBe('Turn left');
  await page.evaluate(() => {
    const own = Object.assign(document.createElement('button'), { textContent: 'Host', slot: 'top-end' });
    window.uiBench.viewer.element.append(own);
  });
  await button(page, 'More').click();
  await picture.evaluate((element) => element.blur());
  await button(page, 'Host').click();
  await expect(picture).not.toBeFocused();
});

test('a finger leaves the focus where it is', async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true });
  const page = await context.newPage();
  await open(page);
  await page.evaluate(() => window.uiBench.viewer.element.shadowRoot!.addEventListener('mousedown', (event) => event.preventDefault()));
  await button(page, 'Next photo').tap();
  expect(await calls(page, 'uiHost.step')).toHaveLength(1);
  await expect(page.locator('[part="stage"] [role="region"]')).not.toBeFocused();
  await context.close();
});

test('Escape closes one thing at a time and is kept from the page', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    document.title = 'none';
    document.addEventListener('keydown', ({ key }) => (document.title = key));
  });
  await button(page, 'More').click();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
  expect(await page.title()).toBe('none');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  expect(await page.title()).toBe('Escape');
});

test('Escape in the picture closes a list first', async ({ page }) => {
  await open(page);
  await button(page, 'More').click();
  const kept = await page.evaluate(() => {
    const { viewer } = window.uiBench;
    const results: boolean[] = [];
    for (let i = 0; i < 2; i++) {
      const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
      viewer.mock.emitCore('keyaction', { action: 'escape', originalEvent: event });
      results.push(event.defaultPrevented);
    }
    return results;
  });
  expect(kept).toEqual([true, false]);
  await expect(menu(page)).toBeHidden();
});

test('a press outside closes a list and does nothing else', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    document.title = '';
    window.uiBench.viewer.element.shadowRoot!.querySelector('[part="stage"]')!.addEventListener('pointerdown', () => (document.title += 'x'));
  });
  await button(page, 'More').click();
  await page.mouse.click(400, 300);
  await expect(menu(page)).toBeHidden();
  expect(await page.title()).toBe('');
  await page.mouse.click(400, 300);
  expect(await page.title()).toBe('x');
  await button(page, 'More').click();
  await button(page, 'More').click();
  await expect(menu(page)).toBeHidden();
});

test('one list at a time, and Tab out of a list closes it', async ({ page, browserName }) => {
  await open(page);
  await button(page, 'More').click();
  await button(page, 'More dates').click();
  await expect(menu(page)).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Capture dates' })).toBeVisible();
  await page.keyboard.press('End');
  await page.keyboard.press(tab(browserName));
  await expect(page.getByRole('dialog', { name: 'Capture dates' })).toBeHidden();
  expect(await focused(page)).toBe('HD photos');
});

test('the list of keys shows those in force and gives the focus back', async ({ page, browserName }) => {
  await open(page, { keyboard: { next: ['n', 'Shift+N'], prev: false } });
  await expect(button(page, 'Next photo')).toBeVisible();
  await button(page, 'Next photo').focus();
  await page.evaluate(() => window.uiBench.viewer.mock.emitCore('keyaction', { action: 'help', originalEvent: new KeyboardEvent('keydown', { key: '?' }) }));
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog).toBeVisible();
  const table = await dialog.locator('dl > div').evaluateAll((lines) => Object.fromEntries(lines.map((line) => [line.children[0]!.textContent, line.children[1]!.textContent])));
  expect(table).toMatchObject({ 'Next photo': 'n, Shift + N', 'Zoom out': '−', 'Play or pause': 'Space', 'Look up': 'Shift + Up arrow' });
  expect(table).not.toHaveProperty('Previous photo');
  expect(await focused(page)).toBe('Close');
  await page.keyboard.press(tab(browserName));
  expect(await focused(page)).toBe('Close');
  await set(page, { keyboard: { next: ['m'] } });
  await expect(dialog).toContainText('Previous photo');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await focused(page)).toBe('Next photo');
});

test('no keys, no list of keys', async ({ page }) => {
  await open(page, { keyboard: false });
  await button(page, 'More').click();
  await expect(page.locator('button.help')).toBeHidden();
});

test('a tooltip waits under a mouse, comes at once with the keyboard and names the key', async ({ page }) => {
  await open(page);
  const tip = page.locator('.tip');
  await button(page, 'Next photo').hover();
  await page.waitForTimeout(150);
  await expect(tip).toBeHidden();
  await expect(tip).toHaveText('Next photoPage down');
  await button(page, 'Previous photo').hover();
  await expect(tip).toHaveText('Previous photoPage up', { timeout: 300 });
  await page.mouse.move(400, 300);
  await expect(tip).toBeHidden();
  await button(page, 'Next photo').focus();
  await expect(tip).toBeHidden();
  await page.keyboard.press('ArrowLeft');
  await expect(tip).toHaveText('PlaySpace');
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  expect(await focused(page)).toBe('Play');
});

test('a control that goes takes the focus to the picture, not to nowhere', async ({ page }) => {
  await open(page);
  await button(page, 'Next photo').focus();
  await set(page, { controls: { step: false } });
  expect(await focused(page)).toBe('stage');
});
