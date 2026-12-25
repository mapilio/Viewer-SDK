import type { Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '../../fixtures/network.ts';
import { MOCK_IMAGE_HOST } from '../../helpers/mock-world.ts';
import { serve } from '../element/bundle.ts';
import type { BundleOptions } from '../element/bundle.ts';
import type {} from './pages/react.ts';

const installed = (project: string): string => fileURLToPath(new URL(`../../consumers/${project}/node_modules`, import.meta.url));
const VERSIONS: [major: string, project?: string][] = [['19'], ['18', 'react18'], ['17', 'next12']];

const problems: string[] = [];

test.use({ worldOptions: { images: MOCK_IMAGE_HOST } });

async function open(page: Page, options: BundleOptions): Promise<void> {
  problems.length = 0;
  page.on('pageerror', (error) => problems.push(String(error)));
  page.on('console', (message) => {
    if (/^(error|warning)$/.test(message.type()) && !/ReactDOM.render is no longer|GL Driver Message|WebGL (warning|context was lost)/.test(message.text())) problems.push(message.text());
  });
  await serve(page, 'tests/browser/react/pages/react.ts', options);
  await page.goto('/tests/browser/react/pages/react.html');
  await page.waitForFunction(() => 'reactBench' in window);
}

for (const real of [false, true]) {
  test.describe(real ? 'the default viewer' : 'the mock', () => {
    for (const [major, project] of VERSIONS) {
      test.describe(`React ${major}`, () => {
        const folder = project && installed(project);
        test.skip(Boolean(folder) && !existsSync(`${folder}/react-dom`), `React ${major} is not installed: npm ci --prefix tests/consumers/${project}`);

        test.beforeEach(async ({ page }) => {
          await open(page, { real, react: folder });
          expect(await page.evaluate(() => window.reactBench.version)).toMatch(new RegExp(`^${major}\\.`));
        });

        test.afterEach(() => expect(problems).toEqual([]));

        test('playback with the image in the state of the host makes no extra move', async ({ page, network }) => {
          const seen = await page.evaluate(async () => {
            const { host, ids, ref, settled, task, viewers } = window.reactBench;
            host(ids[2], (id, set) => ({ image: id, speed: 4, onImage: (event) => set(event.image.id) }));
            await settled();
            const { mock } = viewers[0]!;
            const shown: string[] = [];
            ref.current!.on('image', ({ image }) => shown.push(image.id));
            ref.current!.play();
            while (shown.length < 6) await task();
            const { state } = ref.current!.getPlayback();
            ref.current!.pause();
            const inOrder = shown[0] === ids[3] && shown.join() === ids.filter((id) => shown.includes(id)).join();
            return { state, moves: mock.callsTo('moveTo').length, inOrder, viewers: viewers.length };
          });
          expect(seen).toEqual({ state: 'playing', moves: 0, inOrder: true, viewers: 1 });
          expect(network.requests.length > 0).toBe(real);
        });

        test('an inline target with the view in the state of the host makes one move', async ({ page }) => {
          const seen = await page.evaluate(async () => {
            const { host, places, ids, task, until, viewers } = window.reactBench;
            let place = 4;
            host(null, (_view, set) => ({ target: { lngLat: [...places[place]!], radius: 30, prefer: 'nearest' }, onView: set }));
            await task(100);
            const { mock } = viewers[0]!;
            const before = window.reactBench.renders;
            for (const bearing of [20, 50, 90]) {
              const drawn = window.reactBench.renders;
              mock.look({ bearing });
              await until(() => window.reactBench.renders > drawn);
              await task();
            }
            const starts = (): number => mock.events.filter(({ type, event }) => type === 'navigate' && 'phase' in event && event.phase === 'start').length;
            const seen = { renders: window.reactBench.renders - before >= 3, moves: starts(), calls: mock.callsTo('moveTo').length, first: '' };
            seen.first = viewers[0]!.getImage()!.id;
            place = 10;
            mock.look({ bearing: 10 });
            await task(100);
            return { ...seen, first: seen.first === ids[4], later: starts(), id: viewers[0]!.getImage()!.id === ids[10] };
          });
          expect(seen).toEqual({ renders: true, moves: 1, calls: 0, first: true, later: 2, id: true });
        });

        test('StrictMode leaves one viewer that works and a slotted child in sight', async ({ page }) => {
          const seen = await page.evaluate(async () => {
            const { strict, ids, ref, task, viewers } = window.reactBench;
            const ready: unknown[] = [];
            strict({ image: ids[1], className: 'street', onReady: (viewer) => ready.push(viewer) });
            await task(100);
            const alive = viewers.filter(({ mock }) => !mock.destroyed);
            const street = document.querySelector('.street')!;
            const image = await ref.current!.moveTo(ids[5]!);
            return {
              alive: alive.length,
              current: alive[0] === ref.current && ready.length === 1 && ready[0] === ref.current,
              element: ref.current!.element === street,
              stages: street.shadowRoot!.querySelectorAll('[part=stage]').length,
              moved: image.id === ids[5],
            };
          });
          expect(seen).toEqual({ alive: 1, current: true, element: true, stages: 1, moved: true });
          await expect(page.getByRole('button', { name: 'Close street' })).toBeVisible();
          const after = await page.evaluate(async () => {
            const { unmount, ref, task, viewers } = window.reactBench;
            unmount();
            await task();
            return [viewers.filter(({ mock }) => !mock.destroyed).length, ref.current, document.querySelector('.street')];
          });
          expect(after).toEqual([0, null, null]);
        });

        test('the ref may be an arrow function that returns what it assigns', async ({ page }) => {
          const seen = await page.evaluate(async () => {
            const { render, task, unmount, viewers } = window.reactBench;
            let held: unknown;
            const state = (): unknown[] => [held === viewers[0], viewers.length, viewers[0]!.mock.destroyed, Boolean(document.querySelector('.street'))];
            for (const ui of ['full', 'none'] as const) {
              render({ ref: (viewer: unknown) => (held = viewer), className: 'street', ui });
              await task();
            }
            const inline = state();
            const stable = (viewer: unknown): unknown => (held = viewer);
            for (const ui of ['full', 'none'] as const) {
              render({ ref: stable, className: 'street', ui });
              await task();
            }
            const kept = state();
            unmount();
            await task();
            return { inline, kept, released: held === null };
          });
          expect(seen).toEqual({ inline: [true, 1, false, true], kept: [true, 1, false, true], released: true });
        });

        test('an image that comes back while the move to its place goes on is no request', async ({ page }) => {
          const seen = await page.evaluate(async () => {
            const { host, ids, places, ref, settled, task, viewers } = window.reactBench;
            host(ids[2], (id, set) => ({ image: id, onImage: (event) => set(event.image.id) }));
            await settled();
            const { mock } = viewers[0]!;
            mock.hold('base');
            const move = ref.current!.moveTo({ lngLat: [...places[9]!] });
            await task(100);
            mock.release('base');
            const image = await move;
            await task();
            return [image.id !== ids[2], mock.callsTo('moveTo').length];
          });
          expect(seen).toEqual([true, 1]);
        });
      });
    }

    test.describe('the component', () => {
      test.beforeEach(({ page }) => open(page, { real }));

      test('every prop of the list reaches the viewer, at the start and later', async ({ page }) => {
        const rows = await page.evaluate(async () => {
          const { render, options, viewers, until, provider } = window.reactBench;
          const sample = (kind: string, option: string): unknown =>
            kind === 'object'
              ? ({ provider: provider(), strings: { 'Viewer.Label': 'x' }, poseCorrections: [{ imageId: 'a', bearing: 1 }] }[option] ?? (() => 'answer'))
              : ({ boolean: false, enum: 'auto', controls: { zoom: false }, lang: 'tr', text: 'Street' }[kind] ?? 3);
          const rows = [];
          for (const option of new Set(options.map(({ option }) => option))) {
            const { kind, fixed } = options.find((row) => row.option === option)!;
            const value = option === 'view' ? { bearing: 4 } : option === 'target' ? { imageId: '900000003' } : sample(kind, option);
            const equal = (seen: unknown): boolean => (typeof value === 'function' ? (seen as () => unknown)() === 'answer' : JSON.stringify(seen) === JSON.stringify(value));
            const count = viewers.length;
            render({ key: option, [option]: value } as object);
            await until(() => viewers.length > count);
            const start = equal(viewers[viewers.length - 1]!.given[option]);
            render({ key: option + ' later' } as object);
            await until(() => viewers.length > count + 1);
            const viewer = viewers[viewers.length - 1]!;
            render({ key: option + ' later', [option]: value } as object);
            const calls = (): typeof viewer.mock.calls => viewer.mock.calls.filter(({ method }) => method === 'setOptions' || method === 'moveTo');
            await until(() => calls().length > 0, fixed ? 50 : 2000);
            const [call] = calls();
            const given = call?.args[0] as Record<string, unknown> | undefined;
            rows.push({
              option,
              start,
              calls: calls().map(({ method }) => method).join(),
              expected: option === 'image' || option === 'target' ? 'moveTo' : fixed ? '' : 'setOptions',
              later: !given || call!.method === 'moveTo' || (equal(given[option]) && Object.keys(given).join() === option),
            });
          }
          return rows;
        });
        expect(rows.length).toBeGreaterThan(38);
        for (const row of rows) expect(row, row.option).toMatchObject({ start: true, later: true, calls: row.expected });
        expect(problems).toEqual([]);
      });

      test('lang stands in for locale', async ({ page }) => {
        const seen = await page.evaluate(async () => {
          const { render, viewers, task } = window.reactBench;
          render({ lang: 'tr' });
          await task();
          render({ lang: 'tr', locale: 'en' });
          await task();
          return [viewers[0]!.given.locale, viewers[0]!.mock.callsTo('setOptions')];
        });
        expect(seen).toEqual(['tr', [[{ locale: 'en' }]]]);
      });

      test('objects are compared by content, and a prop that is gone goes back to its default', async ({ page }) => {
        const seen = await page.evaluate(async () => {
          const { render, viewers, task } = window.reactBench;
          const make = (zoom: boolean): object => ({ controls: { zoom }, strings: { 'Viewer.Label': 'Street' }, poseCorrections: [{ sequenceId: 's', bearing: 3 }], describe: () => 'x' });
          for (const props of [make(false), make(false), make(true), {}]) {
            render(props);
            await task();
          }
          const calls = viewers[0]!.mock.callsTo('setOptions').map(([options]) => options as object);
          return [calls[0], Object.entries(calls[1]!), calls.length];
        });
        expect(seen).toEqual([
          { controls: { zoom: true } },
          [['controls', undefined], ['strings', undefined], ['poseCorrections', undefined], ['describe', undefined]],
          2,
        ]);
      });

      test('handlers and functions change with each render and are handed on once', async ({ page }) => {
        const seen = await page.evaluate(async () => {
          const { render, viewers, ref, task, ids } = window.reactBench;
          const heard: string[] = [];
          let added = 0;
          for (const name of ['a', 'b', 'c']) {
            render({
              onSceneClick: () => heard.push(name),
              onQuality: ({ hd }) => void heard.push(`quality ${name} ${hd}`),
              onShare: () => void heard.push(`share ${name}`),
              ...(name !== 'a' && { onImage: () => void heard.push(`image ${name}`) }),
            });
            await task();
            if (name === 'a') {
              const on = viewers[0]!.on.bind(viewers[0]!);
              Object.assign(viewers[0]!, { on: (...args: Parameters<typeof on>) => (added++, on(...args)) });
            }
          }
          viewers[0]!.mock.emit('sceneclick', {} as never);
          viewers[0]!.mock.emit('quality', { quality: 'auto', hd: false });
          viewers[0]!.mock.options.onShare!({} as never);
          await ref.current!.moveTo(ids[0]!);
          return { heard, added, options: viewers[0]!.mock.callsTo('setOptions').length };
        });
        expect(seen).toEqual({ heard: ['c', 'quality c false', 'share c', 'image c'], added: 1, options: 0 });
      });

      test('a new image is a move, an id of the same digits is not', async ({ page }) => {
        const seen = await page.evaluate(async () => {
          const { render, viewers, ids, ref, task } = window.reactBench;
          const moves = (): unknown[] => viewers[0]!.mock.callsTo('moveTo').map(([target]) => target);
          render({ image: ids[0] });
          await task();
          render({ image: Number(ids[0]) });
          await task();
          render({ target: { imageId: ids[0]! } });
          await task();
          const same = moves().length;
          render({ image: ids[4] });
          await task();
          render({ image: ids[4] });
          await task();
          await ref.current!.moveTo(ids[8]!);
          render({ image: ids[4], ui: 'none' });
          await task();
          render({});
          await task();
          return { same, moves: moves(), ids: [ids[4], ids[8]] };
        });
        expect(seen.same).toBe(0);
        expect(seen.moves).toEqual(seen.ids);
      });

      test('a host may go back to the image it is leaving', async ({ page }) => {
        const seen = await page.evaluate(async () => {
          const { render, viewers, ids, task } = window.reactBench;
          render({ image: ids[0] });
          await task();
          const { mock } = viewers[0]!;
          mock.hold('preview');
          render({ image: ids[4] });
          await task();
          render({ image: ids[0] });
          await task();
          mock.release('preview');
          await task();
          return [viewers[0]!.getImage()!.id === ids[0], mock.callsTo('moveTo').length];
        });
        expect(seen).toEqual([true, 2]);
      });

      test('a host may go back to the image on screen after another one has failed', async ({ page }) => {
        const seen = await page.evaluate(async () => {
          const { render, viewers, ids, settled, task } = window.reactBench;
          render({ image: ids[0] });
          await settled();
          const { mock } = viewers[0]!;
          const moves = (): number => mock.callsTo('moveTo').length;
          render({ image: '123456789' });
          while (!mock.events.some(({ type, event }) => type === 'navigate' && 'phase' in event && event.phase === 'cancel')) await task();
          const asked = moves();
          render({ image: ids[0] });
          await task();
          render({ image: ids[0], ui: 'none' });
          await task();
          return [asked, moves(), viewers[0]!.getImage()!.id === ids[0]];
        });
        expect(seen).toEqual([1, 2, true]);
      });

      test('a reported image that comes back late does not hold playback up', async ({ page }) => {
        const seen = await page.evaluate(async () => {
          const { render, viewers, ids, task } = window.reactBench;
          render({ image: ids[0] });
          await task();
          const { mock } = viewers[0]!;
          const moves = [viewers[0]!.mock.move(ids[1]!, 'playback')];
          await moves[0];
          mock.hold('preview');
          void mock.move(ids[2]!, 'playback');
          await task();
          render({ image: ids[1] });
          await task();
          render({ image: ids[2] });
          await task();
          mock.release('preview');
          await task();
          return [mock.callsTo('moveTo').length, viewers[0]!.getImage()!.id === ids[2]];
        });
        expect(seen).toEqual([0, true]);
      });

      test('a reported image counts as known when the next one comes before the props arrive', async ({ page }) => {
        const seen = await page.evaluate(async () => {
          const { render, committed, settled, viewers, ids, task } = window.reactBench;
          render({ image: ids[0] });
          await settled();
          const { mock } = viewers[0]!;
          await mock.move(ids[1]!, 'playback');
          const image = viewers[0]!.getImage()!;
          let late = 0;
          render({ image: ids[1] }, committed(() => {
            late++;
            mock.emit('image', { image: { ...image, id: ids[2]! }, previous: image });
          }));
          await task();
          return [late, mock.callsTo('moveTo').length];
        });
        expect(seen).toEqual([1, 0]);
      });

      test('the view counts at the start alone', async ({ page }) => {
        const seen = await page.evaluate(async () => {
          const { render, viewers, ids, task } = window.reactBench;
          render({ image: ids[0], view: { bearing: 10 } });
          await task();
          render({ image: ids[0], view: { bearing: 90 }, start: 'eager' });
          await task();
          const { mock, given } = viewers[0]!;
          return [given.view, mock.calls.filter(({ method }) => /^set/.test(method)).length];
        });
        expect(seen).toEqual([{ bearing: 10 }, 0]);
      });

      test('a provider made on each render is warned about once, a new one is not', async ({ page }) => {
        const swap = (times: number, wait: boolean) =>
          page.evaluate(
            async ([times, wait]) => {
              const { render, viewers, provider, task } = window.reactBench;
              const own = provider();
              for (let i = 0; i < times; i++) {
                render({ provider: wait ? own : provider() });
                await task();
              }
              return viewers[0]!.mock.callsTo('setOptions').length;
            },
            [times, wait] as const,
          );
        expect(await swap(1, true)).toBe(0);
        expect(await swap(2, true)).toBe(1);
        expect(problems).toEqual([]);
        expect(await swap(4, false)).toBe(5);
        expect(problems).toHaveLength(1);
        expect(problems[0]).toContain('useMemo');
      });

      test('a published page is not warned', async ({ page }) => {
        await open(page, { real, mode: 'production' });
        const calls = await page.evaluate(async () => {
          const { render, viewers, provider, task } = window.reactBench;
          for (let i = 0; i < 4; i++) {
            render({ provider: provider() });
            await task();
          }
          return viewers[0]!.mock.callsTo('setOptions').length;
        });
        expect(calls).toBe(3);
        expect(problems).toEqual([]);
      });

      test('the ref may be a function, and may change', async ({ page }) => {
        const seen = await page.evaluate(async () => {
          const { render, viewers, task, unmount } = window.reactBench;
          const log: string[] = [];
          const name = (value: unknown): string => (value === viewers[0] ? 'viewer' : String(value));
          const first = (value: unknown): void => void log.push(`first ${name(value)}`);
          const second = (value: unknown) => {
            log.push(`second ${name(value)}`);
            return () => void log.push('undone');
          };
          render({ ref: first });
          await task();
          render({ ref: first, ui: 'none' });
          await task();
          render({ ref: second });
          await task();
          unmount();
          await task();
          return log;
        });
        expect(seen).toEqual(['first viewer', 'first null', 'second viewer', 'undone']);
      });
    });
  });
}
