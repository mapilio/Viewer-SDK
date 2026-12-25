import type { Locator, Page } from '@playwright/test';
import type { ViewerUpdatableOptions } from '../../../src/types/index.ts';
import type { bench, Scene } from './pages/ui.ts';

declare global {
  interface Window {
    uiBench: typeof bench;
  }
}

export const TOUCH = { hasTouch: true, isMobile: true };

export const loosen = (page: Page): Promise<unknown> =>
  page.route(/\/(ui|viewer)\.html$/, async (route) => {
    const response = await route.fetch();
    const { 'content-security-policy': _, ...headers } = response.headers();
    await route.fulfill({ response, headers });
  });

export async function open(page: Page, options: object = {}, scene: Scene = {}): Promise<void> {
  await page.goto('/tests/browser/ui/pages/ui.html');
  await page.waitForFunction(() => 'uiBench' in window);
  await page.evaluate(([set, setup]) => window.uiBench.open(set, setup), [options, scene] as const);
}

export const set = (page: Page, options: ViewerUpdatableOptions): Promise<void> => page.evaluate((changed) => window.uiBench.set(changed as object), options as object);

export const button = (page: Page, name: string): Locator => page.getByRole('button', { name, exact: true });

export const menu = (page: Page): Locator => page.getByRole('dialog', { name: 'More' });

export const part = (page: Page, name: string): Locator => page.locator(`[part~="${name}"]`);

export const calls = (page: Page, method: string): Promise<(readonly unknown[])[]> => page.evaluate((name) => window.uiBench.viewer.mock.callsTo(name), method);

export const rows = (page: Page): Promise<string[]> =>
  menu(page).evaluate((list) => [...list.children].filter((row) => !(row as HTMLElement).hidden).map((row) => row.getAttribute('aria-label')!));

export const focused = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const element = document.activeElement?.shadowRoot?.activeElement ?? document.activeElement!;
    return element.closest('[part="stage"]') ? 'stage' : (element.getAttribute('aria-label') ?? element.textContent!.trim());
  });

export const clashes = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const root = document.querySelector('.mapilio-viewer')!.shadowRoot!;
    const frame = root.host.getBoundingClientRect();
    const seen = [...root.querySelectorAll('.s, .pop, .msg, .note, .tip, .dialog, slot')]
      .flatMap((element) => (element instanceof HTMLSlotElement ? element.assignedElements() : [element]))
      .filter((element) => element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden')
      .map((element) => ({ name: element.className || element.textContent!, box: element.getBoundingClientRect(), over: element.matches('.pop, .msg, .tip, .dialog') }));
    const out = seen.filter(({ box }) => box.left < frame.left - 0.5 || box.top < frame.top - 0.5 || box.right > frame.right + 0.5 || box.bottom > frame.bottom + 0.5).map(({ name }) => `${name} sticks out`);
    const flat = seen.filter(({ over }) => !over);
    for (const [i, a] of flat.entries()) {
      for (const b of flat.slice(i + 1)) {
        if (a.box.left < b.box.right - 0.5 && b.box.left < a.box.right - 0.5 && a.box.top < b.box.bottom - 0.5 && b.box.top < a.box.bottom - 0.5) out.push(`${a.name} on ${b.name}`);
      }
    }
    for (const element of root.querySelectorAll<HTMLElement>('.t, .credits, .note, .line, .count, p')) {
      if (element.getClientRects().length && element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).display !== 'inline') out.push(`${element.textContent} is cut off`);
    }
    return out;
  });

export const reach = (page: Page, selector: string): Promise<{ name: string; width: number; height: number }[]> =>
  page.evaluate((wanted) => {
    const root = document.querySelector('.mapilio-viewer')!.shadowRoot!;
    return [...root.querySelectorAll<HTMLElement>(wanted)]
      .filter((element) => element.getClientRects().length)
      .map((element) => {
        const { left, top, width, height } = element.getBoundingClientRect();
        const far = (dx: number, dy: number): number => {
          let n = 0;
          while (n < 100 && element.contains(root.elementFromPoint(left + width / 2 + dx * n, top + height / 2 + dy * n))) n++;
          return n;
        };
        return { name: element.getAttribute('aria-label')!, width: far(1, 0) + far(-1, 0) - 1, height: far(0, 1) + far(0, -1) - 1 };
      });
  }, selector);

export const style = (page: Page, selector: string, name: string, pseudo?: string): Promise<string> =>
  page.locator(selector).first().evaluate((element, [property, part]) => getComputedStyle(element, part).getPropertyValue(property!), [name, pseudo] as const);

export function ratio(...colours: [string, string]): number {
  const [a, b] = colours.map((colour) =>
    colour
      .match(/[\d.]+/g)!
      .slice(0, 3)
      .map((c) => (+c / 255 <= 0.04045 ? +c / 255 / 12.92 : ((+c / 255 + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0.05),
  ) as [number, number];
  return Math.max(a, b) / Math.min(a, b);
}
