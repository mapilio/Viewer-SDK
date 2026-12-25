import { readFileSync } from 'node:fs';
import type { Frame, Page } from '@playwright/test';
import type { EmbedConnectOptions, EmbedCreateOptions, EmbedMethod, EmbedReady, ImageSummary, ViewerState } from '../../../src/types/index.ts';
import { legacyFrames } from '../../fixtures/legacy.ts';
import { expect, test } from '../../fixtures/network.ts';
import { sequence } from '../../fixtures/town.ts';
import { PRODUCTION_HOSTS } from '../../fixtures/world.ts';
import type { host } from './pages/host.ts';
import type {} from './pages/frame.ts';

const SOURCE = new URL('../../../src/embed/page/', import.meta.url);
const HTML = readFileSync(new URL('index.html', SOURCE), 'utf8');
const HEADERS: Record<string, string> = JSON.parse(readFileSync(new URL('index.html.headers', SOURCE), 'utf8'));
const HOST_PAGE = '/tests/browser/embed/pages/host.html';
const STRICT_PAGE = '/tests/browser/embed/pages/strict.html';

const STREET = sequence('main-east');
const [first, second] = STREET.points.map(({ id }) => String(id)) as [string, string];
const PLACE = STREET.points[0]!.lngLat.map((value) => +value.toFixed(6)) as [number, number];

const there = (page: Page): string => `http://localhost:${new URL(page.url()).port}`;

const create = (page: Page, options: EmbedCreateOptions = {}): Promise<number> =>
  page.evaluate((all) => window.host.create(all), { src: `${there(page)}/embed/v1/`, ...options });
const connect = (page: Page, src: string, attributes: Record<string, string> = {}, options: EmbedConnectOptions = {}): Promise<number> =>
  page.evaluate(([a, b, c]) => window.host.connect(a, b, c), [src, attributes, options] as const);
const call = <T>(page: Page, index: number, name: EmbedMethod, params?: unknown): Promise<T> =>
  page.evaluate(([a, b, c]) => window.host.call(a, b, c), [index, name, params] as const) as Promise<T>;
const heard = <T>(page: Page, index: number, name: string): Promise<T[]> =>
  page.evaluate(([a, b]) => window.host.heard(a, b), [index, name] as const) as Promise<T[]>;
const ready = (page: Page, index = 0): Promise<EmbedReady> => page.evaluate((at) => window.host.ready(at), index);
const embeds = (page: Page): Frame[] => page.frames().filter((frame) => /\/embed\/(v1|page)\//.test(frame.url()));

declare global {
  interface Window {
    host: typeof host;
  }
}

test.use({ worldOptions: { ...PRODUCTION_HOSTS, fileWidth: 1024 } });

for (const real of [false, true]) {
  test.describe(real ? 'the default viewer' : 'the mock', () => {
    const attribution = real ? 'Mapilio' : 'Example Imagery';

    test.beforeEach(async ({ page, request }) => {
      let script: Promise<string> | undefined;
      await page.route(/\/embed\/v1\/(\?.*)?$/, (route) =>
        route.fulfill({ body: HTML, headers: { ...HEADERS, 'content-type': 'text/html; charset=utf-8' } }),
      );
      await page.route('**/embed.js', async (route) => {
        script ??= request.get('/tests/browser/embed/pages/frame.ts?min=1').then((answer) => answer.text());
        const body = `((REAL_VIEWER) => {${await script}})(${real})`;
        await route.fulfill({ body, headers: { 'content-type': 'text/javascript', 'Cross-Origin-Resource-Policy': 'cross-origin' } });
      });
    });

    test('a frame without a target is driven from the host', async ({ page }) => {
      await page.goto(HOST_PAGE);
      const embed = await create(page);
      expect((await ready(page)).state.imageId).toBe(null);
      const [frame] = embeds(page) as [Frame];
      expect(new URL(frame.url()).origin).not.toBe(new URL(page.url()).origin);
      await expect(frame.locator('p[role=status]')).toHaveText(`No photo selected · ${attribution}`);
      if (real) await expect(frame.locator('[part~="status"]').filter({ visible: true })).toHaveCount(0);

      expect(await call(page, embed, 'getImage')).toBe(null);
      expect((await call<ImageSummary>(page, embed, 'moveTo', { target: first })).id).toBe(first);
      await expect(frame.locator('p[role=status]')).toBeHidden();
      expect((await call<ImageSummary>(page, embed, 'step', { direction: 'next' })).id).toBe(second);
      await call(page, embed, 'setView', { view: { bearing: 270 }, duration: 100 });
      expect((await call<ViewerState>(page, embed, 'getState')).bearing).toBeCloseTo(270, 0);
      await expect.poll(async () => (await heard<{ bearing: number }>(page, embed, 'view')).slice(-1)[0]?.bearing).toBeCloseTo(270, 0);
      const images = await heard<{ image: ImageSummary; previousImageId: string | null }>(page, embed, 'image');
      expect(images.map(({ image, previousImageId }) => [image.id, previousImageId])).toEqual([[first, null], [second, first]]);
      await expect(call(page, embed, 'moveTo', { target: '1' })).rejects.toThrow('ViewerError image_not_found');
    });

    test('the iframe fills its container, and goes with the client', async ({ page }) => {
      await page.goto(HOST_PAGE);
      await page.evaluate(() => (document.getElementById('street')!.style.cssText = 'width: 500px; height: 300px'));
      const embed = await create(page, { state: { target: first, view: { bearing: 45 } }, title: 'A street' });
      expect(await page.getByTitle('A street').boundingBox()).toMatchObject({ width: 500, height: 300 });
      await expect.poll(async () => (await call<ViewerState>(page, embed, 'getState')).imageId).toBe(first);
      expect((await call<ViewerState>(page, embed, 'getState')).bearing).toBe(45);
      await page.evaluate((at) => window.host.destroy(at), embed);
      await expect(page.locator('iframe')).toHaveCount(0);
    });

    test('a sandboxed frame has an opaque origin and works', async ({ page }) => {
      await page.goto(HOST_PAGE);
      const origin = new URL(page.url()).origin;
      const embed = await connect(page, `${there(page)}/embed/v1/?api=1&origin=${origin}`, { sandbox: 'allow-scripts' });
      const [frame] = embeds(page) as [Frame];
      expect(await frame.evaluate(() => window.origin)).toBe('null');
      expect((await call<ImageSummary>(page, embed, 'moveTo', { target: first })).id).toBe(first);
      expect(await heard(page, embed, 'image')).toHaveLength(1);
      expect(await frame.evaluate(() => window.violations)).toEqual([]);
    });

    test('a host with an opaque origin works', async ({ page }) => {
      await page.goto(HOST_PAGE);
      await page.evaluate((src) => {
        const iframe = document.createElement('iframe');
        iframe.setAttribute('sandbox', 'allow-scripts');
        iframe.src = src;
        document.body.append(iframe);
      }, HOST_PAGE);
      await expect.poll(() => page.frames().length).toBe(2);
      const inner = page.frames()[1]!;
      await inner.waitForFunction(() => 'host' in window);
      expect(await inner.evaluate(() => window.origin)).toBe('null');
      const embed = await inner.evaluate(([src, id]) => window.host.create({ src }, id), [`${there(page)}/embed/v1/`, first] as const);
      expect(new URL(embeds(page)[0]!.url()).searchParams.get('origin')).toBe('null');
      await inner.evaluate((at) => window.host.call(at, 'setView', { view: { bearing: 33 } }), embed);
      const view = () => inner.evaluate((at) => window.host.heard(at, 'view').slice(-1)[0] as { bearing: number } | undefined, embed);
      await expect.poll(async () => (await view())?.bearing).toBeCloseTo(33, 0);
    });

    test('a frame whose URL has a channel and no origin loses nothing, also when it is loaded again', async ({ page }) => {
      await page.goto(HOST_PAGE);
      const src = `${there(page)}/embed/v1/?api=1&cid=abc`;
      const embed = await page.evaluate(([url, id]) => window.host.connect(url, {}, {}, id), [src, first] as const);
      const bearing = async () => (await heard<{ bearing: number }>(page, embed, 'view')).slice(-1)[0]?.bearing;
      await call(page, embed, 'setView', { view: { bearing: 33 } });
      await expect.poll(bearing).toBeCloseTo(33, 0);
      await embeds(page)[0]!.evaluate(() => location.reload()).catch(() => undefined);
      await expect.poll(async () => (await heard(page, embed, 'reconnect')).length).toBe(1);
      await call(page, embed, 'setView', { view: { bearing: 44 } });
      await expect.poll(bearing).toBeCloseTo(44, 0);
    });

    test('a frame behind a redirect to another host name works', async ({ page, network, browserName }) => {
      test.skip(browserName === 'webkit', 'Playwright cannot answer with a redirect in WebKit');
      await page.goto(HOST_PAGE);
      const here = new URL(page.url()).origin;
      const target = `${there(page)}/src/embed/page/index.html`;
      await page.route(/\/embed\?/, (route) =>
        route.fulfill({ status: 302, headers: { location: route.request().url().replace(`${here}/embed`, target) } }),
      );
      const embed = await connect(page, `${here}/embed?api=1&origin=${here}&image=${first}`);
      expect(new URL(embeds(page)[0]!.url()).origin).toBe(there(page));
      await expect.poll(async () => (await call<ViewerState>(page, embed, 'getState')).imageId).toBe(first);
      expect((await call<ImageSummary>(page, embed, 'step', { direction: 'next' })).id).toBe(second);
      expect(network.requests.length > 0).toBe(real);
    });

    test('a host that is not the named one gets no answer', async ({ page }) => {
      await page.goto(HOST_PAGE);
      await page.evaluate(() => {
        const log: string[] = [];
        Object.assign(window, { log });
        addEventListener('message', ({ data }) => log.push(String(data)));
      });
      const attempt = connect(page, `${there(page)}/embed/v1/?api=1&origin=https://other.example.invalid`, {}, { timeout: 600 });
      await expect(attempt).rejects.toThrow('ViewerError timeout');
      expect(await embeds(page)[0]!.evaluate(() => 'viewer' in window)).toBe(true);
      expect(await page.evaluate(() => (window as unknown as { log: string[] }).log)).toEqual([]);
    });

    test('a frame that was not opened for messages is refused at once and stays silent', async ({ page }) => {
      await page.goto(HOST_PAGE);
      await expect(connect(page, `${there(page)}/embed/v1/?image=${first}`)).rejects.toThrow('ViewerError invalid_options');
      await expect.poll(() => embeds(page).length).toBe(1);
      const [frame] = embeds(page) as [Frame];
      await frame.waitForFunction((id) => window.viewer?.getImage()?.id === id, first);
      const answers = await page.evaluate(async () => {
        let count = 0;
        addEventListener('message', () => count++);
        const hello = JSON.stringify({ mapilio: 'viewer', v: 1, cid: 'x', type: 'hello' });
        document.querySelector('iframe')!.contentWindow!.postMessage(hello, '*');
        await new Promise((done) => setTimeout(done, 300));
        return count;
      });
      expect(answers).toBe(0);
    });

    test('two frames on one page keep apart', async ({ page }) => {
      await page.goto(HOST_PAGE);
      const [a, b] = [await create(page), await create(page)];
      await Promise.all([call(page, a, 'moveTo', { target: first }), call(page, b, 'moveTo', { target: second })]);
      await call(page, a, 'setView', { view: { bearing: 10 } });
      const states = [await call<ViewerState>(page, a, 'getState'), await call<ViewerState>(page, b, 'getState')];
      expect(states.map(({ imageId }) => imageId)).toEqual([first, second]);
      expect(states[1]!.bearing).not.toBe(10);
      for (const [embed, id] of [[a, first], [b, second]] as const) {
        expect((await heard<{ image: ImageSummary }>(page, embed, 'image')).map(({ image }) => image.id)).toEqual([id]);
      }
    });

    test('a frame that is loaded again is connected again', async ({ page }) => {
      await page.goto(HOST_PAGE);
      const embed = await create(page, { state: { target: first } });
      const { session } = await ready(page);
      await embeds(page)[0]!.evaluate(() => location.reload()).catch(() => undefined);
      await expect.poll(async () => (await heard(page, embed, 'reconnect')).length).toBe(1);
      expect((await ready(page)).session).not.toBe(session);
      await call(page, embed, 'setView', { view: { bearing: 33 } });
      await expect.poll(async () => (await heard<{ bearing: number }>(page, embed, 'view')).slice(-1)[0]?.bearing).toBeCloseTo(33, 0);
    });

    const LEGACY = legacyFrames(STREET.id);
    for (const [query, id] of [
      [`image=${first}`, first],
      [`pId=${second}&mapStyle=split&zoom=17`, second],
      [`sequenceId=${STREET.id}&photoId=2`, String(LEGACY[1]!.id)],
      [`sequence=${STREET.id}&position=1`, second],
      [`lng=${PLACE[0]}&lat=${PLACE[1]}`, null],
      [`lnglat=${PLACE}&radius=20&lookat-lnglat=${PLACE[0]},${PLACE[1] + 0.001}`, null],
    ] as const) {
      test(`the page opens ?${query.replace(/[-\d.,]{6,}|=[-\da-f]{36}/g, '…')}`, async ({ page }) => {
        await page.goto(`/embed/v1/?${query}`);
        await page.waitForFunction(() => window.viewer.getImage());
        const image = await page.evaluate(() => window.viewer.getImage()!);
        if (id) expect(image.id).toBe(id);
        else expect(Math.abs(image.lngLat[1] - PLACE[1])).toBeLessThan(0.0002);
        if (query.includes('lookat')) await expect.poll(() => page.evaluate(() => Math.min(window.viewer.getView().bearing, 360 - window.viewer.getView().bearing))).toBeLessThan(10);
        await expect(page.locator('p[role=status]')).toBeHidden();
      });
    }

    test('a host under COEP and a strict policy can frame the page', async ({ page, browserName }) => {
      test.skip(browserName === 'firefox', 'Playwright does not see into the frames of an isolated page in Firefox');
      await page.goto(STRICT_PAGE);
      expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
      const embed = await create(page, { state: { target: first, options: { controls: { zoom: false } }, accent: '0a84ff' } });
      await expect.poll(async () => (await call<ViewerState>(page, embed, 'getState')).imageId).toBe(first);
      await embeds(page)[0]!.getByRole('button', { name: 'Full screen' }).first().click();
      await page.waitForFunction(() => document.fullscreenElement || getComputedStyle(document.querySelector('iframe')!).position === 'fixed');
      expect(await page.evaluate(() => window.host.violations)).toEqual([]);
      expect(await embeds(page)[0]!.evaluate(() => window.violations)).toEqual([]);
    });

    test('the page speaks Turkish as well', async ({ page }) => {
      test.skip(!real, 'The mock has no interface');
      await page.goto(`/embed/v1/?image=${first}&lang=tr`);
      await expect(page.getByRole('button', { name: 'Sonraki fotoğraf' })).toBeVisible();
      await expect(page.locator('[part~="root"]')).toHaveAttribute('lang', 'tr');
    });

    test('the page stays within its own policy and says when a place has no photo', async ({ page }) => {
      const complaints: string[] = [];
      page.on('console', (message) => {
        if (/content.security.policy/i.test(message.text()) && !message.text().includes('favicon')) complaints.push(message.text());
      });
      page.on('pageerror', (error) => complaints.push(error.message));
      const response = await page.goto('/embed/v1/?lnglat=28.9784,41.0082&accent=0a84ff&theme=dark');
      for (const [name, value] of Object.entries(HEADERS)) expect(response!.headers()[name.toLowerCase()]).toBe(value);
      await expect(page.locator('p[role=status]')).toHaveText('No photo near longitude 28.9784, latitude 41.0082');
      const viewer = await page.evaluate(() => {
        const { element, mock } = window.viewer;
        const { width, height } = element.parentElement!.getBoundingClientRect();
        return { accent: element.style.getPropertyValue('--mv-color-accent'), theme: mock.options.theme, themed: mock.callsTo('refreshTheme').length, width, height };
      });
      expect(viewer).toEqual({ accent: '#0a84ff', theme: 'dark', themed: 1, width: 960, height: 540 });
      expect(await page.evaluate(() => window.violations)).toEqual([]);
      expect(complaints).toEqual([]);

      await page.evaluate((id) => window.viewer.moveTo(id), first);
      await expect(page.locator('p[role=status]')).toBeHidden();
      expect(await page.evaluate(() => window.viewer.mock.options.strings)).toEqual({});
    });

    for (const lookAt of ['', '&lookat-lnglat=1,2']) {
      test(`the page does not blame the place in its URL for a move that took over ${lookAt}`, async ({ page }) => {
        await page.addInitScript((late) => {
          let own: typeof window.viewer;
          Object.defineProperty(window, 'viewer', {
            get: () => own,
            set(viewer: typeof own) {
              own = viewer;
              void (late ? viewer.ready : Promise.resolve()).then(() => viewer.moveTo({ lngLat: [10, 10] })).catch(() => undefined);
            },
          });
        }, real);
        await page.goto(`/embed/v1/?lnglat=${PLACE}${lookAt}`);
        await expect(page.locator('p[role=status]')).toHaveText(`No photo selected · ${attribution}`);
      });
    }

    test('the page names the place in its URL also when it has a place to face', async ({ page }) => {
      await page.goto('/embed/v1/?lnglat=28.9784,41.0082&lookat-lnglat=28.9,41');
      await expect(page.locator('p[role=status]')).toHaveText('No photo near longitude 28.9784, latitude 41.0082');
      if (real) await expect(page.locator('[part~="status"]').filter({ visible: true })).toHaveCount(0);
    });

    test('without a target the page has a link, which the host can take over', async ({ page }) => {
      await page.goto(HOST_PAGE);
      const embed = await create(page);
      const link = embeds(page)[0]!.getByRole('link', { name: attribution });
      await expect(link).toHaveAttribute('rel', 'noopener');
      await expect(link).toHaveAttribute('target', '_blank');
      await link.click();
      await expect.poll(() => heard(page, embed, 'link')).toEqual([{ url: 'https://mapilio.com/', kind: 'attribution' }]);
      expect(page.context().pages()).toHaveLength(1);
    });

    test('the button in the frame puts the iframe into fullscreen and out again', async ({ page, browserName }) => {
      test.skip(browserName === 'firefox', 'Firefox without a window never comes to the end of a fullscreen request');
      await page.goto(HOST_PAGE);
      await create(page);
      const button = embeds(page)[0]!.getByRole('button', { name: 'Full screen' });
      const state = () => embeds(page)[0]!.evaluate(() => window.viewer.getState().fullscreen);
      const full = () => page.evaluate(() => document.fullscreenElement?.tagName ?? null);
      await button.click();
      await expect.poll(full).toBe('IFRAME');
      expect(await state()).toBe(true);
      await button.click();
      await expect.poll(full).toBe(null);
      expect(await state()).toBe(false);
      if (browserName !== 'chromium') return;

      await button.click();
      await expect.poll(full).toBe('IFRAME');
      await page.evaluate(() => document.exitFullscreen());
      await expect.poll(full).toBe(null);
      await expect.poll(state).toBe(false);
    });

    test('a face is marked in the frame under the policy of the page', async ({ page }) => {
      test.skip(!real, 'It takes a photo to mark');
      await page.goto(HOST_PAGE);
      const embed = await create(page);
      await call(page, embed, 'moveTo', { target: first });
      const [frame] = embeds(page) as [Frame];
      await frame.getByRole('button', { name: 'More', exact: true }).click();
      await frame.getByRole('button', { name: 'Blur a face or plate' }).click();
      await frame.getByRole('button', { name: 'Add a box' }).click();
      await expect(frame.getByRole('application', { name: 'Face 1' })).toBeFocused();
      await expect(frame.getByRole('button', { name: 'Send' })).toHaveAttribute('aria-disabled', 'false');
      expect(await frame.evaluate(() => window.violations)).toEqual([]);
    });

    test('where fullscreen is refused the iframe covers the page', async ({ page }) => {
      await page.goto(HOST_PAGE);
      await page.evaluate(() => (HTMLElement.prototype.requestFullscreen = () => Promise.reject(new TypeError('refused'))));
      await page.evaluate(() => {
        const style = 'position:relative;width:300px;height:200px;margin:100px;transform:translateZ(0);overflow:hidden';
        document.getElementById('street')!.style.cssText = style;
      });
      await create(page);
      const before = await page.locator('iframe').getAttribute('style');
      const { session } = await ready(page);
      const button = embeds(page)[0]!.getByRole('button', { name: 'Full screen' });
      await button.click();
      await expect.poll(() => page.locator('iframe').boundingBox()).toEqual({ x: 0, y: 0, width: 960, height: 540 });
      expect(await page.evaluate(() => document.elementFromPoint(950, 530)?.tagName)).toBe('IFRAME');
      await button.click();
      await expect(page.locator('iframe')).toHaveAttribute('style', before!);
      expect(await page.locator('iframe').getAttribute('popover')).toBe(null);
      expect(await page.locator('iframe').boundingBox()).toMatchObject({ width: 300, height: 200 });
      expect((await ready(page)).session).toBe(session);
      expect(await heard(page, 0, 'reconnect')).toEqual([]);
    });

    test('an app that shows the page at the top speaks through its bridge', async ({ page }) => {
      await page.addInitScript(() => {
        const sent: unknown[] = [];
        Object.assign(window, { sent, ReactNativeWebView: { postMessage: (text: string) => sent.push(JSON.parse(text)) } });
      });
      await page.goto('/embed/v1/?api=1&bridge=rn&cid=app');
      type App = { sent: { type: string }[]; MapilioBridge: { receive(text: string): void } };
      await page.evaluate((target) => {
        const message = { mapilio: 'viewer', v: 1, cid: 'app', type: 'call', seq: 1, name: 'moveTo', data: { target } };
        (window as unknown as App).MapilioBridge.receive(JSON.stringify(message));
      }, first);
      await expect.poll(() => page.evaluate(() => (window as unknown as App).sent.map(({ type }) => type))).toEqual(['ready', 'event', 'result']);
    });
  });
}
