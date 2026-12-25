import { build } from 'esbuild';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { signedDiff } from '../../src/shared/angles.ts';
import type { NavLink, PlayOptions, StepDirection, ViewerState } from '../../src/types/index.ts';
import { readPng } from '../browser/core/png.ts';
import { expect, test } from '../fixtures/network.ts';
import { pictureCode, readPixel } from '../fixtures/pictures.ts';
import { sequence } from '../fixtures/town.ts';
import { PRODUCTION_HOSTS } from '../fixtures/world.ts';

declare global {
  interface Window {
    tour: {
      moves: [to: string, cause: string][];
      state(): ViewerState | Promise<ViewerState>;
      links(): NavLink[] | null | Promise<NavLink[] | null>;
      step(direction: StepDirection): Promise<unknown>;
      play(options?: PlayOptions): unknown;
      pause(): unknown;
      destroy(): void;
    };
    violations: string[];
  }
}

const ROOT = new URL('../../', import.meta.url);
const file = (path: string): string => readFileSync(new URL(path, ROOT), 'utf8');
const DRIVE = sequence('main-east').points;
const START = 12;
const id = (i: number): string => String(DRIVE[i]!.id);

const { geo, images, legacy } = PRODUCTION_HOSTS;
const PROVIDER = `img-src 'self' ${images}; connect-src ${images} ${geo} ${legacy}`;
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; require-trusted-types-for 'script'";
const CSS = 'html, body { height: 100%; margin: 0 } #street, .viewer { height: 100% }';

const FORMS: Record<string, { body?: string; script?: string; policy?: string }> = {
  module: {},
  commonjs: {},
  element: { body: `<mapilio-viewer class="viewer" image="${id(START)}"><a href="/photo">Open the photo</a></mapilio-viewer>` },
  react: {},
  script: { script: 'mapilio-viewer.min.js' },
  frame: { policy: "img-src 'self'; frame-src http:" },
};

const NOISE = /GL Driver Message|WebGL (warning|context was lost)|React DevTools|Unrecognized feature: 'web-share'|Skipping unsupported feature name/;

test.use({ worldOptions: { ...PRODUCTION_HOSTS, fileWidth: 1024 } });
test.skip(!process.env.CI && !existsSync(new URL('dist/embed/index.html', ROOT)), 'The package is not built: npm run build');

const bundles = new Map<string, Promise<string>>();

const bundle = async (form: string): Promise<string> => {
  const result = await build({
    absWorkingDir: ROOT.pathname,
    entryPoints: [`tests/e2e/package/${form}.js`],
    bundle: true,
    write: false,
    logLevel: 'error',
    define: { START: JSON.stringify(id(START)), 'process.env.NODE_ENV': '"development"' },
  });
  return result.outputFiles[0]!.text;
};

async function serve(page: Page, form: string): Promise<void> {
  const { body = '<div id="street"></div>', script, policy = PROVIDER } = FORMS[form]!;
  const integrity = script && (JSON.parse(file('dist/integrity.json')) as Record<string, string>)[script];
  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Street</title>
<link rel="icon" href="/icon.png">
<link rel="stylesheet" href="/page.css">
<body>${body}</body>
${script ? `<script src="/dist/${script}" integrity="${integrity}" crossorigin="anonymous"></script>` : ''}
<script src="/page.js"></script>
</html>`;
  if (!bundles.has(form)) bundles.set(form, bundle(form));
  const code = await bundles.get(form)!;
  const answer = (path: string | RegExp, contentType: string, body: string, headers: Record<string, string> = {}): Promise<unknown> =>
    page.route(path, (route) => route.fulfill({ body, headers: { 'content-type': contentType, ...headers } }));
  await answer('**/street', 'text/html; charset=utf-8', html, { 'content-security-policy': `${POLICY}; ${policy}` });
  await answer('**/page.js', 'text/javascript', code);
  await answer('**/page.css', 'text/css', CSS);
  await answer('**/icon.png', 'image/png', '');
  const embed = JSON.parse(file('dist/embed/index.html.headers')) as Record<string, string>;
  await answer(/\/embed\/v1\/(\?.*)?$/, 'text/html; charset=utf-8', file('dist/embed/index.html'), embed);
  const name = readdirSync(new URL('dist/embed/', ROOT)).find((path) => path.endsWith('.js'))!;
  await answer(`**/embed/v1/${name}`, 'text/javascript', file(`dist/embed/${name}`), { 'Cross-Origin-Resource-Policy': 'cross-origin' });
}

const state = (page: Page): Promise<ViewerState> => page.evaluate(() => window.tour.state());
const moves = (page: Page): Promise<[string, string][]> => page.evaluate(() => window.tour.moves);

async function expectPicture(page: Page, i: number, browser: string): Promise<void> {
  await expect
    .poll(async () => {
      const { width, height, at } = readPng(await page.screenshot());
      return readPixel(at(Math.round(width * 0.2), Math.round(height * 0.3)))?.code;
    })
    .toBe(pictureCode(DRIVE[i]!));
  if (browser === 'webkit') await Promise.all(page.frames().map((frame) => frame.evaluate(() => (window.violations = window.violations.filter((one) => one !== 'style-src-elem inline')))));
}

for (const form of Object.keys(FORMS)) {
  test(`the built package shows a street: ${form}`, async ({ page, network, browserName }) => {
    const failures: string[] = [];
    page.on('pageerror', (error) => failures.push(String(error)));
    page.on('console', (message) => ['log', 'info', 'warning', 'error'].includes(message.type()) && !NOISE.test(message.text()) && !(browserName === 'webkit' && message.text().startsWith('Refused to apply a stylesheet')) && failures.push(message.text()));
    await page.addInitScript(() => {
      window.violations = [];
      addEventListener('securitypolicyviolation', ({ violatedDirective, blockedURI }) => window.violations.push(`${violatedDirective} ${blockedURI}`));
    });
    await serve(page, form);
    await page.goto('/street');
    await page.waitForFunction(() => 'tour' in window);
    await expect.poll(async () => (await state(page)).imageId).toBe(id(START));
    await expect.poll(async () => (await page.evaluate(() => window.tour.links()))?.length).toBeGreaterThan(0);
    await expectPicture(page, START, browserName);

    const inside = form === 'frame' ? page.frameLocator('iframe') : page;
    await expect(inside.locator('[part~="attribution"]')).toContainText('Mapilio');
    await expect(inside.getByRole('button', { name: 'Previous photo' })).toBeEnabled();
    await inside.getByRole('button', { name: 'More', exact: true }).click();
    await inside.getByRole('button', { name: 'Keyboard shortcuts' }).click();
    await expect(inside.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(inside.locator('[role="dialog"]:visible')).toHaveCount(0);

    await page.evaluate(() => window.tour.step('next'));
    expect((await state(page)).imageId).toBe(id(START + 1));
    await expectPicture(page, START + 1, browserName);
    await expect.poll(async () => (await page.evaluate(() => window.tour.links()))?.length).toBeGreaterThan(0);

    await page.mouse.click(560, 380);
    await expect.poll(async () => (await moves(page)).slice(-1)[0]?.[1]).toBe('click');
    const pressed = (await state(page)).imageId!;
    const at = DRIVE.findIndex((point) => String(point.id) === pressed);
    expect(at).toBeGreaterThan(START + 1);
    await expectPicture(page, at, browserName);

    const { bearing } = await state(page);
    await page.mouse.move(600, 200);
    await page.mouse.down();
    await page.mouse.move(400, 210, { steps: 8 });
    await page.mouse.move(400, 210);
    await page.waitForTimeout(150);
    await page.mouse.up();
    const turned = signedDiff(bearing, (await state(page)).bearing);
    expect(turned).toBeGreaterThan(10);
    expect(turned).toBeLessThan(30);
    expect((await state(page)).imageId).toBe(pressed);

    const before = (await moves(page)).length;
    await page.evaluate(() => window.tour.play({ speed: 4 }));
    await expect.poll(async () => (await moves(page)).length).toBeGreaterThanOrEqual(before + 3);
    expect((await state(page)).playing).toBe(true);
    await page.evaluate(() => window.tour.pause());
    expect((await state(page)).playing).toBe(false);
    const played = (await moves(page)).slice(before, before + 3);
    const ahead = Array.from({ length: 12 }, (_, i) => id(at + 1 + i));
    expect(played).toEqual(ahead.filter((image) => played.some(([to]) => to === image)).map((image) => [image, 'playback']));

    await network.quiet();
    expect(await Promise.all(page.frames().map((frame) => frame.evaluate(() => window.violations)))).toEqual(page.frames().map(() => []));
    const peak = network.peak(network.world.hosts.images);
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThanOrEqual(3);
    expect(network.strays).toEqual([]);

    await page.evaluate(() => window.tour.destroy());
    await expect(page.locator('#street > *, mapilio-viewer, iframe, canvas')).toHaveCount(0);
    const { length } = network.requests;
    await page.waitForTimeout(500);
    expect(network.requests.length).toBe(length);
    expect(failures).toEqual([]);
  });
}

test('a language whose script comes after that of the viewer reaches the viewers that are there', async ({ page }) => {
  const answer = (path: string, contentType: string, body: string): Promise<unknown> => page.route(path, (route) => route.fulfill({ body, headers: { 'content-type': contentType } }));
  const viewer = `<mapilio-viewer class="viewer" lang="tr" image="${id(START)}"></mapilio-viewer>`;
  await answer('**/page.css', 'text/css', CSS);
  await answer('**/street', 'text/html; charset=utf-8', `<!doctype html><html lang="en"><link rel="stylesheet" href="/page.css"><body>${viewer}<script src="/dist/mapilio-viewer.min.js"></script></body></html>`);
  await page.goto('/street');
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeVisible();
  await page.addScriptTag({ url: '/dist/locales/tr.min.js' });
  await expect(page.getByRole('button', { name: 'Yakınlaştır' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zoom in' })).toHaveCount(0);
  await expect(page.locator('[part~=stage]')).toHaveAttribute('lang', 'tr');
});
