import { expect, test as sealed } from '../../fixtures/network.ts';
import { watched } from '../viewer/bench.ts';
import { button, calls, clashes, focused, menu, open, part, set, style } from './bench.ts';
import type { Room } from '../../../src/shared/room.ts';

const test = watched(sealed);

const rooms = async (page: Parameters<typeof open>[0]): Promise<(Room | null)[]> => page.evaluate(() => window.uiBench.viewer.mock.callsTo('uiHost.setRoom').map(([room]) => room as Room | null));

test('options change while a list is open and the focus is in it', async ({ page }) => {
  await open(page, {}, { detections: true });
  await button(page, 'More').click();
  await page.locator('button.detections').focus();
  await set(page, { theme: 'dark', locale: 'fr', units: 'imperial', controls: { share: false }, strings: { 'Control.Detections': 'Signs' } });
  expect(await focused(page)).toBe('Signs');
  await expect(menu(page)).toBeVisible();
  await expect(page.locator('button.share')).toBeHidden();
  await expect(page.locator('[part~="root"]')).toHaveAttribute('data-theme', 'dark');
  await set(page, { controls: { detections: false } });
  await expect(menu(page)).toBeVisible();
  expect(await focused(page)).toBe('Turn left');
});

test('a language that arrives late changes every text', async ({ page }) => {
  await open(page);
  await button(page, 'More dates').click();
  await page.evaluate(async () => {
    const path = '/src/locales/tr.ts';
    const { tr } = await import(path);
    window.uiBench.set({ locale: 'tr', strings: tr });
  });
  await expect(page.locator('[part~="root"]')).toHaveAttribute('lang', 'tr');
  await expect(button(page, 'Sonraki fotoğraf')).toBeVisible();
  await expect(page.locator('.dates')).toHaveText('Diğer tarihler');
  await expect(page.locator('[aria-current="date"]')).toHaveText(/^\d+ \S+ \d{4}$/);
  const english = await page.evaluate(() => {
    const root = window.uiBench.viewer.element.shadowRoot!.querySelector('[part~="root"]')!;
    return [...root.querySelectorAll('[aria-label]')].map((element) => element.getAttribute('aria-label')!).filter((text) => /photo|More|Zoom|Turn|Look|Full|Play/.test(text));
  });
  expect(english).toEqual([]);
});

test('the theme follows the system unless it is given', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await open(page);
  const root = page.locator('[part~="root"]');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(root).toHaveAttribute('data-theme', 'light');
  await set(page, { theme: 'dark' });
  await expect(root).toHaveAttribute('data-theme', 'dark');
});

test('nothing moves by itself while the system asks for that, or the page', async ({ page }) => {
  await open(page);
  const root = page.locator('[part~="root"]');
  await expect(root).not.toHaveAttribute('data-calm');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(root).toHaveAttribute('data-calm');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(root).not.toHaveAttribute('data-calm');
  await set(page, { reducedMotion: true });
  await expect(root).toHaveAttribute('data-calm');
});

test('destroy leaves nothing behind', async ({ page }) => {
  await page.goto('/tests/browser/ui/pages/ui.html');
  await page.waitForFunction(() => 'uiBench' in window);
  const left = await page.evaluate(async () => {
    const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
    const held = new Map<string, number>();
    const count = (name: string, by: number): void => void held.set(name, (held.get(name) ?? 0) + by);
    const { addEventListener, removeEventListener } = EventTarget.prototype;
    const outer = (target: unknown): boolean => target === document || target === window || target instanceof MediaQueryList || target instanceof ShadowRoot || (target instanceof Element && target.matches('[part="stage"], .mapilio-viewer'));
    EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, ...rest) {
      if (outer(this)) count(`listener ${type}`, 1);
      return Reflect.apply(addEventListener, this, [type, ...rest]);
    };
    EventTarget.prototype.removeEventListener = function (this: EventTarget, type: string, ...rest) {
      if (outer(this)) count(`listener ${type}`, -1);
      return Reflect.apply(removeEventListener, this, [type, ...rest]);
    };
    const { observe, disconnect } = ResizeObserver.prototype;
    const watching = new Set<ResizeObserver>();
    ResizeObserver.prototype.observe = function (target, options) {
      if (!(target instanceof HTMLElement && target.matches('.mapilio-viewer'))) watching.add(this);
      observe.call(this, target, options);
    };
    ResizeObserver.prototype.disconnect = function () {
      watching.delete(this);
      disconnect.call(this);
    };
    const bench = window.uiBench;
    bench.open({ controls: { scrubber: true } }, { detections: true });
    const { viewer } = bench;
    const root = viewer.element.shadowRoot!;
    const press = (selector: string): void => root.querySelector<HTMLElement>(selector)!.click();
    while (!viewer.getAlternates()) await wait(10);
    await wait(50);
    press('button.more');
    press('button.detections');
    viewer.mock.emit('gesturehint', { kind: 'touch' });
    viewer.mock.hold('base');
    viewer.moveTo('900000014').catch(() => {});
    const used = held.get('listener pointerdown')! > 0 && watching.size > 0;
    bench.ui.destroy();
    const { activeElement } = root;
    const stage = root.querySelector('[part="stage"]')!;
    const after = {
      used,
      nodes: [...root.children].map((element) => element.getAttribute('part')),
      sheets: root.adoptedStyleSheets.length,
      overlays: viewer.mock.overlays.length,
      attributes: stage.getAttributeNames().filter((name) => name.startsWith('data-')),
      observers: watching.size,
      room: viewer.mock.callsTo('uiHost.setRoom').pop(),
      focus: activeElement?.closest('[part]')?.getAttribute('part'),
    };
    const calls = viewer.mock.calls.length;
    viewer.mock.release('base');
    viewer.mock.look({ bearing: 10 });
    viewer.mock.emit('gesturehint', { kind: 'touch' });
    await wait(600);
    return { ...after, quiet: viewer.mock.calls.length - calls, listeners: [...held].filter(([, n]) => n !== 0) };
  });
  expect(left).toEqual({ used: true, nodes: ['stage'], sheets: 0, overlays: 0, attributes: [], observers: 0, room: [null], focus: 'stage', quiet: 0, listeners: [] });
});

test('two viewers share one style sheet', async ({ page }) => {
  await open(page);
  const same = await page.evaluate(() => {
    const first = window.uiBench.viewer.element.shadowRoot!;
    window.uiBench.open();
    return first.adoptedStyleSheets[0] === window.uiBench.viewer.element.shadowRoot!.adoptedStyleSheets[0];
  });
  expect(same).toBe(true);
});

test('content of the host stands beside the controls, and the arrows keep clear of it', async ({ page }) => {
  for (const [width, height] of [[1280, 720], [500, 700], [360, 300]] as const) {
    await page.setViewportSize({ width, height });
    await open(page, {}, { slots: true });
    await expect(button(page, 'Next photo')).toBeVisible();
    await expect(button(page, 'More dates')).toBeVisible();
    for (const slot of ['top-start', 'top-end', 'close', 'bottom-start', 'bottom-end']) await page.getByRole('button', { name: `Host ${slot}` }).click();
    expect(await clashes(page)).toEqual([]);
  }
});

test('the button of the page that closes the viewer is in the corner, and the last one there for the Tab key', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, {}, { slots: true });
  const close = page.getByRole('button', { name: 'Host close' });
  const box = (await close.boundingBox())!;
  expect(box.x + box.width).toBeCloseTo(1280 - 12, 0);
  const size = (): Promise<string> => close.evaluate((element) => getComputedStyle(element).getPropertyValue('--mv-control-size').trim());
  expect(await size()).toMatch(/40px/);
  await button(page, 'Full screen').focus();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
});

test('between two panels of the page the card keeps a width that can be read', async ({ page }) => {
  await page.setViewportSize({ width: 962, height: 600 });
  await open(page, {}, { credited: true });
  await page.evaluate(() => {
    const group = Object.assign(document.createElement('div'), { slot: 'top-end' });
    Object.assign(group.style, { width: '160px', height: '40px' });
    window.uiBench.viewer.element.append(group);
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('.mapilio-viewer::part(top-start) { padding-left: 316px; } .mapilio-viewer::part(top-end) { padding-right: 337px; }');
    document.adoptedStyleSheets = [sheet];
  });
  const card = async (): Promise<number> => (await page.locator('.info').boundingBox())!.width;
  await expect.poll(card).toBeGreaterThan(90);
  expect(await clashes(page)).toEqual([]);
  const rows = await page.locator('.credits span').evaluateAll((all) =>
    all.map((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return [range.getBoundingClientRect(), element.getBoundingClientRect()].map(({ top, bottom }) => [top, bottom]);
    }),
  );
  expect(rows.length).toBeGreaterThan(3);
  for (const [text, row] of rows) expect(Math.max(row![0]! - text![0]!, text![1]! - row![1]!)).toBeLessThan(7);
});

test('in a narrow viewer the buttons of the corner stay in it, whatever the page puts beside them', async ({ page }) => {
  for (const [width, height, group] of [[280, 600, 200], [280, 280, 200], [330, 600, 90], [500, 600, 330], [700, 500, 560]] as const) {
    await page.setViewportSize({ width, height });
    await open(page, {}, { credited: true });
    await expect(button(page, 'More')).toBeVisible();
    await page.evaluate((size) => {
      for (const [slot, wide] of [['top-end', size], ['close', 40]] as const) {
        const element = Object.assign(document.createElement('div'), { slot });
        Object.assign(element.style, { width: `${wide}px`, height: '40px' });
        element.className = slot;
        window.uiBench.viewer.element.append(element);
      }
    }, group);
    const box = async (selector: string): Promise<{ x: number; y: number; width: number; height: number }> => (await page.locator(selector).boundingBox())!;
    const inset = width === 280 && height === 280 ? 8 : 12;
    const [close, card] = [await box('.close[slot]'), await box('.info')];
    expect(close.x + close.width).toBeCloseTo(width - inset, 0);
    expect(close.y).toBe(inset);
    expect(card.width).toBeGreaterThan(90);
    expect(await clashes(page), `${width}x${height}`).toEqual([]);
  }
});

test('a card with nothing in it takes no width from the buttons beside it', async ({ page }) => {
  await page.setViewportSize({ width: 500, height: 600 });
  const tops = async (nameless: boolean): Promise<number[]> => {
    await open(page, { timeTravel: false }, { nameless });
    await expect(button(page, 'More')).toBeVisible();
    await page.evaluate(() => {
      const group = Object.assign(document.createElement('div'), { slot: 'top-end', className: 'group' });
      Object.assign(group.style, { width: '340px', height: '40px' });
      window.uiBench.viewer.element.append(group);
    });
    return Promise.all(['.group', 'button.more'].map(async (name) => (await page.locator(name).boundingBox())!.y));
  };
  const [apart, together] = [await tops(false), await tops(true)];
  await expect(page.locator('.info')).toBeHidden();
  expect(apart[0]).toBeGreaterThan(apart[1]!);
  expect(together[0]).toBe(together[1]);
});

test('names that the page has given its own custom properties mean nothing to the viewer', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await open(page);
  await expect(button(page, 'More dates')).toBeVisible();
  const places = (): Promise<unknown> =>
    page.evaluate(() => {
      const root = document.querySelector('.mapilio-viewer')!.shadowRoot!;
      const stage = root.querySelector('[part="stage"]')!;
      const boxes = [...root.querySelectorAll('[part~="root"], .info, .corner, .s')].map((element) => JSON.stringify(element.getBoundingClientRect()));
      return [...boxes, getComputedStyle(stage).getPropertyValue('--mv-pad-offset')];
    });
  const before = await places();
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(':root { --top: 64px; --left: 40px; --right: auto; --bottom: 0; --out: 9px; --pad: 1px; --size: 99px; --gap: 50px; --inset: 70px; --icon: 60px; --row: 90px; }');
    document.adoptedStyleSheets = [sheet];
  });
  expect(await places()).toEqual(before);
});

test('nothing cuts the ring of a link in the credits', async ({ page }) => {
  await open(page, {}, { credited: true });
  await page.locator('.credits a').first().waitFor();
  await page.keyboard.press('Tab');
  const cut = await page.locator('.credits a').evaluateAll((links) =>
    links.flatMap((link) => {
      (link as HTMLElement).focus();
      const { outlineWidth, outlineOffset, outlineStyle } = getComputedStyle(link);
      const out = parseFloat(outlineWidth) + parseFloat(outlineOffset);
      const { left, right } = link.getBoundingClientRect();
      const names = outlineStyle === 'none' ? ['no ring'] : [];
      for (let box = link.parentElement; box; box = box.parentElement) {
        const edge = box.getBoundingClientRect();
        if (getComputedStyle(box).overflowX !== 'visible' && (left - out < edge.left || right + out > edge.right)) names.push(box.className);
      }
      return names;
    }),
  );
  expect(cut).toEqual([]);
});

test('links on two lines are far enough apart for a finger or a shaky hand', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 600 });
  await open(page, {}, { credited: true });
  const tops = (): Promise<number[]> =>
    page.locator('.credits a').evaluateAll((links) => [...new Set(links.map((link) => Math.round(link.getBoundingClientRect().top)))].sort((a, b) => a - b));
  await expect.poll(async () => (await tops()).length).toBeGreaterThan(1);
  const lines = await tops();
  for (const [i, top] of lines.slice(1).entries()) expect(top - lines[i]!).toBeGreaterThanOrEqual(24);
});

test('the room for the arrows follows the controls', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page);
  await expect(button(page, 'More dates')).toBeVisible();
  const box = (name: string): Promise<{ x: number; y: number; width: number; height: number } | null> => page.locator(name).boundingBox();
  const last = async (): Promise<Room> => (await rooms(page)).pop()!;
  const card = (await box('.info'))!;
  const buttons = (await box('.bl > .g'))!;
  await expect.poll(async () => (await last()).top).toBeCloseTo(card.y + card.height + 12, 0);
  const wide = await last();
  expect(wide.between!.left).toBeCloseTo(buttons.x + buttons.width + 12, 0);
  expect(wide.right).toBe(wide.left);
  expect(wide.bottom).toBeGreaterThanOrEqual(720 - buttons.y);
  await set(page, { controls: { compass: false, zoom: false } });
  await expect.poll(async () => (await last()).right).toBeLessThan(wide.right);
  await set(page, { controls: { scrubber: true } });
  await expect.poll(async () => (await last()).between!.left).toBeGreaterThan(wide.between!.left + 100);
  const before = (await last()).top;
  await page.evaluate(() => {
    const block = document.createElement('div');
    block.slot = 'top-start';
    block.id = 'block';
    block.append(...Array.from({ length: 8 }, () => Object.assign(document.createElement('p'), { textContent: 'Host' })));
    window.uiBench.viewer.element.append(block);
  });
  await expect.poll(async () => (await last()).top).toBeGreaterThan(before + 100);
  await page.evaluate(() => document.querySelector('#block')!.remove());
  await expect.poll(async () => (await last()).top).toBe(before);
});

test('buttons of a page stand on one line with those of the viewer', async ({ page }) => {
  for (const [width, height] of [[1280, 720], [390, 500], [330, 250]] as const) {
    await page.setViewportSize({ width, height });
    await open(page);
    await page.evaluate(() => {
      for (const slot of ['bottom-start', 'bottom-end']) {
        const extra = Object.assign(document.createElement('button'), { slot, className: 'extra' });
        extra.style.cssText = 'width: 24px; height: 24px; padding: 0; border: 0';
        window.uiBench.viewer.element.append(extra);
      }
    });
    const ends = await page.locator('.extra').evaluateAll((all) => all.map((one) => one.getBoundingClientRect().bottom));
    const own = (await page.locator('.bl > .g').boundingBox())!;
    expect(ends).toEqual([own.y + own.height, own.y + own.height]);
  }
});

test('a page moves a corner by the padding of its part', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page);
  await expect(button(page, 'More dates')).toBeVisible();
  const place = async (): Promise<{ x: number; y: number }> => (await button(page, 'More').boundingBox())!;
  const wear = (name: string): Promise<void> => page.evaluate((next) => void (window.uiBench.viewer.element.className = `mapilio-viewer ${next}`), name);
  const top = async (): Promise<number> => (await rooms(page)).pop()!.top;
  const [first, card] = [await place(), (await page.locator('.info').boundingBox())!];
  await expect.poll(top).toBeCloseTo(card.y + card.height + 12, 0);
  const room = await top();
  await wear('beside');
  expect(await place()).toMatchObject({ x: first.x - 300, y: first.y });
  await button(page, 'More').click();
  await expect(menu(page)).toBeVisible();
  expect(await clashes(page)).toEqual([]);
  await page.mouse.click(1240, 30);
  await expect(menu(page)).toBeHidden();
  await wear('below');
  expect(await place()).toMatchObject({ x: first.x, y: first.y + 150 });
  await expect.poll(top).toBeGreaterThan(room + 80);
  await wear('');
  await expect.poll(top).toBe(room);
});

test('controls and arrows keep clear of a notch, also when it changes sides', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await open(page);
  await expect(button(page, 'More dates')).toBeVisible();
  const last = async (): Promise<Room> => (await rooms(page)).pop()!;
  const places = async (): Promise<number[]> => {
    const [card, more, row] = (await Promise.all([page.locator('.info'), button(page, 'Full screen'), page.locator('.bl > .g')].map((one) => one.boundingBox()))) as { x: number; y: number; width: number; height: number }[];
    return [card!.x, card!.y, 844 - more!.x - more!.width, 390 - row!.y - row!.height];
  };
  const at = await places();
  const card = (await page.locator('.info').boundingBox())!;
  await expect.poll(async () => (await last()).top).toBeCloseTo(card.y + card.height + 12, 0);
  const before = await last();
  await page.evaluate(() => {
    for (const [side, size] of Object.entries({ top: 5, right: 40, bottom: 21, left: 47 })) window.uiBench.viewer.element.style.setProperty(`--mv-safe-${side}`, `${size}px`);
  });
  expect(await places()).toEqual([at[0]! + 47, at[1]! + 5, at[2]! + 40, at[3]! + 21]);
  await expect.poll(async () => (await last()).bottom).toBeCloseTo(before.bottom + 21, 0);
  const after = await last();
  expect(after.top).toBeCloseTo(before.top + 5, 0);
  expect(after.between!.left).toBeCloseTo(before.between!.left + 47, 0);
  await button(page, 'More').click();
  expect(await clashes(page)).toEqual([]);

  await page.evaluate(() => {
    for (const [side, size] of Object.entries({ right: 47, left: 40 })) window.uiBench.viewer.element.style.setProperty(`--mv-safe-${side}`, `${size}px`);
  });
  await expect.poll(async () => (await last()).between!.left).toBeCloseTo(before.between!.left + 40, 0);
});

test('what covers the picture does so under a notch as well', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await open(page, { image: undefined });
  await page.evaluate(() => {
    for (const [side, size] of Object.entries({ top: 5, right: 40, bottom: 21, left: 47 })) window.uiBench.viewer.element.style.setProperty(`--mv-safe-${side}`, `${size}px`);
  });
  const reach = async (selector: string): Promise<string[]> => Promise.all(['top', 'right', 'bottom', 'left'].map((side) => style(page, selector, side, '::before')));
  await expect(page.locator('[data-empty]')).toBeVisible();
  expect(await reach('[data-empty]')).toEqual(['-5px', '-40px', '-21px', '-47px']);
  expect(await style(page, '[data-empty]', 'background-color', '::before')).toBe('rgb(231, 233, 236)');
  await open(page);
  await page.evaluate(() => {
    for (const [side, size] of Object.entries({ top: 5, right: 40, bottom: 21, left: 47 })) window.uiBench.viewer.element.style.setProperty(`--mv-safe-${side}`, `${size}px`);
    window.uiBench.viewer.mock.emitCore('keyaction', { action: 'help', originalEvent: new KeyboardEvent('keydown', { key: '?' }) });
  });
  await expect(page.locator('.scrim')).toBeVisible();
  expect(await reach('.scrim')).toEqual(['-5px', '-40px', '-21px', '-47px']);
  expect(await style(page, '.scrim', 'background-color', '::before')).toBe('rgba(0, 0, 0, 0.5)');
  await page.mouse.click(20, 200);
  await expect(page.locator('.scrim')).toBeHidden();
  const load = await page.evaluate(() => {
    const { viewer } = window.uiBench;
    const line = viewer.element.shadowRoot!.querySelector<HTMLElement>('.load')!;
    line.hidden = false;
    const { left, top, right, height } = line.getBoundingClientRect();
    return [left, top, right, height];
  });
  expect(load).toEqual([0, 0, 844, 3]);
});

test('in full screen the notch of the screen counts, elsewhere it does not', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium can be told of a notch');
  await page.setViewportSize({ width: 844, height: 390 });
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, right: 40, bottom: 21, left: 47 } });
  await open(page);
  const root = (): Promise<number[]> =>
    page.locator('[part~="root"]').evaluate((element) => {
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return [left, top, innerWidth - right, innerHeight - bottom];
    });
  const offset = (): Promise<string> => style(page, '[part="stage"]', '--mv-pad-offset');
  const before = await offset();
  expect(await root()).toEqual([0, 0, 0, 0]);
  await button(page, 'Full screen').click();
  await expect(button(page, 'Exit full screen')).toBeVisible();
  await expect.poll(root).toEqual([47, 0, 40, 21]);
  expect(await offset()).not.toBe(before);
  const asked = (): Promise<number> => calls(page, 'refreshTheme').then(({ length }) => length);
  const times = await asked();
  await button(page, 'Exit full screen').click();
  await expect.poll(asked).toBeGreaterThan(times);
  await expect.poll(root).toEqual([0, 0, 0, 0]);
  expect(await offset()).toBe(before);
});

test('turning the view causes no layout and touches two buttons and the needle', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium counts layouts');
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, { view: { fov: 80 } });
  await expect(button(page, 'More dates')).toBeVisible();
  await page.waitForTimeout(500);
  const session = await page.context().newCDPSession(page);
  await session.send('Performance.enable');
  const count = async (): Promise<number> => (await session.send('Performance.getMetrics')).metrics.find(({ name }) => name === 'LayoutCount')!.value;
  const before = await count();
  const changed = await page.evaluate(async () => {
    const { viewer } = window.uiBench;
    const changes: string[] = [];
    const watch = new MutationObserver((records) => changes.push(...records.map(({ target, attributeName }) => `${(target as Element).getAttribute('class')} ${attributeName}`)));
    watch.observe(viewer.element.shadowRoot!, { subtree: true, childList: true, attributes: true, characterData: true });
    for (let i = 0; i < 60; i++) {
      viewer.mock.look({ bearing: i * 3, pitch: i / 4 }, true);
      await new Promise(requestAnimationFrame);
    }
    watch.disconnect();
    return [...new Set(changes)];
  });
  expect(changed).toEqual(['ic needle style']);
  expect((await count()) - before).toBe(0);
});

test('a host that sets three properties gets a whole result', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page);
  await expect(button(page, 'More dates')).toBeVisible();
  await page.evaluate(() => {
    for (const [name, value] of [['accent', 'rgb(200, 0, 90)'], ['radius', '0px']]) window.uiBench.viewer.element.style.setProperty(`--mv-${name === 'accent' ? 'color-accent' : name}`, value!);
    window.uiBench.viewer.element.style.setProperty('--mv-control-size', '56px');
  });
  const next = await button(page, 'Next photo').boundingBox();
  expect([next!.width, next!.height]).toEqual([56, 56]);
  await expect(page.locator('.info')).toHaveCSS('border-radius', '0px');
  await button(page, 'More').click();
  await expect(page.locator('.speed[aria-pressed="true"]')).toHaveText('1×');
  expect(await page.locator('.speed[aria-pressed="true"]').evaluate((element) => getComputedStyle(element, '::before').borderTopColor)).toBe('rgb(200, 0, 90)');
  expect(await clashes(page)).toEqual([]);
});

test('the parts can be styled from outside', async ({ page }) => {
  await open(page, { start: 'poster' });
  const names = await page.evaluate(() => [...window.uiBench.viewer.element.shadowRoot!.querySelectorAll('[part]')].flatMap((element) => element.getAttribute('part')!.split(' ')));
  for (const name of ['stage', 'root', 'attribution', 'controls', 'button', 'rail', 'rail-button', 'scrubber', 'status', 'hint', 'dialog', 'prev', 'next', 'play', 'fullscreen', 'share', 'compass', 'zoom-in', 'zoom-out', 'more', 'start']) expect(names).toContain(name);
});

test('right to left everything changes sides but the arrows of time', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, { controls: { scrubber: true } }, { dir: 'rtl' });
  await expect(button(page, 'More dates')).toBeVisible();
  const x = async (name: string): Promise<number> => (await page.locator(name).boundingBox())!.x;
  expect(await x('.info')).toBeGreaterThan(640);
  expect(await x('button.more')).toBeLessThan(640);
  expect(await x('button.next')).toBeLessThan(await x('button.prev'));
  await button(page, 'More').click();
  expect(await x('button.turn-left')).toBeLessThan(await x('button.turn-right'));
  expect(await clashes(page)).toEqual([]);
});

for (const [width, height] of [[1280, 720], [390, 844], [330, 250]] as const) {
  test(`text of twice the size fits at ${width} x ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, {}, { credited: true });
    await expect(button(page, 'More dates')).toBeVisible();
    await page.evaluate(() => window.uiBench.viewer.element.style.setProperty('--mv-font-size', '24px'));
    await expect(part(page, 'attribution')).toHaveCSS('font-size', '24px');
    expect(await clashes(page)).toEqual([]);
    await button(page, 'More').click();
    expect(await clashes(page)).toEqual([]);
    const cut = await page.locator('.of .t').evaluateAll((texts: HTMLElement[]) => texts.filter((text) => text.offsetHeight > text.parentElement!.clientHeight).map((text) => text.textContent));
    expect(cut).toEqual([]);
  });
}

test('the keys fit into the smallest frame', async ({ page }) => {
  await page.setViewportSize({ width: 330, height: 250 });
  await open(page);
  await button(page, 'More').click();
  await menu(page).getByText('Keyboard shortcuts').click();
  await expect(page.locator('.dialog')).toBeVisible();
  expect(await clashes(page)).toEqual([]);
});

test('the stage reads its properties again in a frame of another class', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page);
  const asked = (): Promise<number> => page.evaluate(() => window.uiBench.viewer.mock.callsTo('refreshTheme').length);
  const offset = (): Promise<string> => style(page, '[part="stage"]', '--mv-pad-offset');
  for (const [width, height, wanted] of [[390, 844, 'calc(60px + 0px)'], [330, 250, 'calc(42px + 0px)'], [1280, 720, 'calc(60px + 0px)']] as const) {
    const before = await asked();
    await page.setViewportSize({ width, height });
    await expect.poll(asked).toBeGreaterThan(before);
    expect((await offset()).trim()).toBe(wanted);
  }
});
