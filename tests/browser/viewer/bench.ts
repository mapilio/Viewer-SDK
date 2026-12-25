import type { Page } from '@playwright/test';
import type { test as Sealed, TestNetwork } from '../../fixtures/network.ts';
import { sequence } from '../../fixtures/town.ts';
import type { ImageId, OverlayPosition, ScreenPoint } from '../../../src/types/index.ts';

export const DRIVE = sequence('main-east').points;
export const id = (i: number): string => String(DRIVE[i]!.id);

/** A test that fails when something goes wrong in its page, whether anybody looked at it or not. */
export const watched = (test: typeof Sealed) =>
  test.extend<{ failures: string[] }>({
    failures: [
      async ({ page, browserName }, use) => {
        const failures: string[] = [];
        page.on('pageerror', (error) => {
          // Playwright hears of a rejection here that is taken care of a moment later. The page gets no such event.
          if (browserName !== 'firefox' || error.message !== 'aborted') failures.push(String(error.stack));
        });
        page.on('console', (message) => {
          if (message.type() === 'error' && !/favicon|Failed to load resource/.test(message.text())) failures.push(message.text());
        });
        await use(failures);
        if (failures.length) throw new Error(`The page has failed:\n${failures.join('\n')}`);
      },
      { auto: true },
    ],
  });

export async function load(page: Page): Promise<void> {
  await page.goto('/tests/browser/viewer/pages/viewer.html');
  await page.waitForFunction(() => 'viewerBench' in window);
}

export async function open(page: Page, options: object = {}): Promise<void> {
  await load(page);
  await page.evaluate(async (set) => {
    const { viewerBench: bench } = window;
    bench.open(set);
    if (!('image' in set)) return;
    await bench.until(`load sharp ${set.image}`);
    await bench.links();
    await bench.until('sequence');
  }, options);
}

export const lines = (page: Page, from = 0, ...leave: string[]): Promise<string[]> =>
  page.evaluate(([start, names]) => window.viewerBench.lines(start, ...names), [from, leave] as const);

export const mark = (page: Page): Promise<number> => page.evaluate(() => window.viewerBench.log.length);

export const until = (page: Page, text: string, from = 0): Promise<void> => page.evaluate(([line, start]) => window.viewerBench.until(line, start), [text, from] as const);

export const place = (page: Page, position: OverlayPosition): Promise<ScreenPoint | null> => page.evaluate((at) => window.viewerBench.viewer.project(at), position);

export const shown = (page: Page): Promise<ImageId | undefined> => page.evaluate(() => window.viewerBench.viewer.getImage()?.id);

export const spoken = (page: Page): Promise<string> => page.evaluate(() => window.viewerBench.spoken());

export const routes = ({ requests }: TestNetwork): (string | null)[] => requests.map(({ route }) => route);
