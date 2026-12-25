import type { Page } from '@playwright/test';
import { expect, test as sealed } from '../../fixtures/network.ts';
import { PRODUCTION_HOSTS } from '../../fixtures/world.ts';
import { id, lines, load, routes, until, watched } from './bench.ts';

const test = watched(sealed);

const contexts = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as { contexts: number }).contexts);

async function count(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.assign(window, { contexts: 0 });
    const { getContext } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      if (type === 'webgl2') (window as unknown as { contexts: number }).contexts++;
      return (getContext as (...args: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof getContext;
  });
}

async function openFar(page: Page, options: object): Promise<void> {
  await load(page);
  await page.evaluate((set) => {
    const far = document.createElement('div');
    far.className = 'far';
    document.body.prepend(far);
    window.viewerBench.open(set);
  }, options);
  await until(page, 'ready');
}

test('a viewer below the fold asks for nothing and has no context until it comes near', async ({ page, network }) => {
  await count(page);
  await openFar(page, { image: id(5) });
  const probes = await contexts(page);
  await page.waitForTimeout(500);
  expect(network.requests).toEqual([]);
  expect(probes).toBeLessThanOrEqual(1);
  expect(await contexts(page)).toBe(probes);
  expect(await lines(page)).toEqual(['ready', `navigate start ${id(5)} init`]);
  expect(await page.locator('#photo canvas').count()).toBeGreaterThan(0);
  await page.evaluate(() => window.scrollTo(0, 3000));
  await until(page, `load sharp ${id(5)}`);
  expect(await lines(page)).toContain('renderer ready');
});

test('a move waits as well, and start() does not wait to be seen', async ({ page, network }) => {
  await openFar(page, {});
  const first = page.evaluate((to) => window.viewerBench.viewer.moveTo(to).then(() => '', ({ code }) => code), id(5));
  const second = page.evaluate((to) => window.viewerBench.viewer.moveTo(to).then(({ id }) => id), id(6));
  expect(await first).toBe('superseded');
  await page.waitForTimeout(300);
  expect(network.requests).toEqual([]);
  await page.evaluate(() => window.viewerBench.viewer.start());
  expect(await second).toBe(id(6));
});

for (const way of ['start()', 'the sight of it']) {
  test(`${way} lets a move go on that waits for a viewer which has been near before`, async ({ page }) => {
    await load(page);
    const reached = await page.evaluate(async ([name, first, to]) => {
      const { viewerBench: bench } = window;
      const viewer = bench.open({});
      await bench.until('ready');
      await bench.wait(200);
      const far = document.createElement('div');
      far.className = 'far';
      document.body.prepend(far);
      await bench.wait(200);
      const former = viewer.moveTo(first).then(() => '', ({ code }) => code);
      await bench.wait(200);
      const move = viewer.moveTo(to);
      await bench.wait(300);
      const before = viewer.getImage();
      if (name === 'start()') viewer.start();
      else far.remove();
      return [await former, before, (await move).id];
    }, [way, id(6), id(5)] as const);
    expect(reached).toEqual(['superseded', null, id(5)]);
  });
}

test('an eager viewer starts wherever it is', async ({ page }) => {
  await openFar(page, { image: id(5), start: 'eager' });
  await until(page, `image ${id(5)}`);
});

test('a poster is one picture until somebody starts the viewer', async ({ page, network }) => {
  await count(page);
  await load(page);
  await page.evaluate((image) => window.viewerBench.open({ image, start: 'poster' }), id(5));
  await until(page, `image ${id(5)}`);
  await until(page, `links ${id(5)}`);
  const contextsBefore = await contexts(page);
  const poster = page.locator('#photo img[part=poster]');
  await expect(poster).toBeVisible();
  await expect.poll(() => poster.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  expect(await poster.getAttribute('alt')).toMatch(/^Street-level photo, taken .*, facing /);
  await network.quiet();
  const crops = network.requests.filter(({ route }) => route === 'crop').map(({ url }) => url.split('/').pop());
  expect(crops).toEqual(['512']);
  expect(await lines(page)).not.toContain('renderer ready');
  expect(contextsBefore).toBeLessThanOrEqual(1);
  await page.evaluate(() => window.viewerBench.viewer.zoomIn());
  await page.evaluate(() => window.viewerBench.viewer.start());
  await until(page, `navigate end ${id(5)} init`);
  await expect(poster).toHaveCount(0);
  expect(await lines(page)).toContain('renderer ready');
  expect(await page.evaluate(() => window.viewerBench.viewer.getView().fov)).toBeCloseTo(70, 6);
  expect((await lines(page, 0, 'links', 'alternates', 'sequence', 'renderer')).slice(0, 5)).toEqual([
    'ready', `navigate start ${id(5)} init`, `image ${id(5)}`, `load base ${id(5)}`, `navigate end ${id(5)} init`,
  ]);
});

test('the posters of a page take turns at the image host, and one that nobody needs any more is not asked for', async ({ page, network, failures }) => {
  const { world, requests } = network;
  const crops = (): number => requests.filter(({ route }) => route === 'crop').length;
  world.behave('crop', { hang: true, first: 2 });
  await load(page);
  await page.evaluate(async (images) => {
    const { viewerBench: bench } = window;
    const photo = document.querySelector('#photo')!;
    const viewers = images.map((image) => {
      const container = photo.appendChild(document.createElement('div'));
      Object.assign(container.style, { float: 'left', width: '80px', height: '60px' });
      return bench.open({ container, image, start: 'poster' });
    });
    await Promise.all(viewers.map((viewer) => new Promise((resolve) => viewer.once('image', resolve))));
    await bench.wait(100);
    const waiting = viewers.filter(({ element }) => !element.shadowRoot!.querySelector('[part=poster]'));
    for (const viewer of waiting.slice(0, 2)) viewer.destroy();
  }, Array.from({ length: 8 }, (_, i) => id(i + 3)));
  expect(crops()).toBe(2);
  world.release('crop');
  const widths = (): Promise<number[]> => page.locator('#photo img[part=poster]').evaluateAll((all) => all.map((img) => (img as HTMLImageElement).naturalWidth));
  await expect.poll(async () => (await widths()).filter(Boolean).length).toBe(4);
  await network.quiet();
  expect([(await widths()).length, crops()]).toEqual([4, 6]);
  expect(world.peak(world.hosts.images)).toBeLessThanOrEqual(3);
  failures.length = 0;
});

test('another image can be asked for while the poster shows', async ({ page }) => {
  await load(page);
  await page.evaluate((image) => window.viewerBench.open({ image, start: 'poster' }), id(5));
  await until(page, `image ${id(5)}`);
  const moved = page.evaluate((to) => window.viewerBench.viewer.moveTo(to).then(({ id }) => id), id(9));
  await until(page, `image ${id(9)}`);
  await page.evaluate(() => window.viewerBench.viewer.start());
  expect(await moved).toBe(id(9));
  await until(page, `navigate cancel ${id(5)} init superseded`);
});

test('a move that is called off leaves a poster a poster', async ({ page, network }) => {
  await count(page);
  await load(page);
  await page.evaluate((image) => window.viewerBench.open({ image, start: 'poster' }), id(5));
  await until(page, `links ${id(5)}`);
  const before = await contexts(page);
  await page.evaluate(async (to) => {
    const { viewerBench: bench } = window;
    const control = new AbortController();
    const move = bench.viewer.moveTo(to, { signal: control.signal }).catch(() => {});
    await bench.until(`links ${to}`);
    control.abort();
    await move;
  }, id(9));
  await page.waitForTimeout(800);
  await network.quiet();
  expect(network.requests.filter(({ route }) => route === 'crop').map(({ url }) => url.split('/').pop())).toEqual(['512', '512']);
  expect(await contexts(page)).toBe(before);
  expect(await lines(page)).not.toContain('renderer ready');
  expect(await page.evaluate(() => window.viewerBench.uiHost().waiting())).toBe(true);
  await page.evaluate(() => window.viewerBench.viewer.start());
  await until(page, `load sharp ${id(9)}`);
  await expect(page.locator('#photo img[part=poster]')).toHaveCount(0);
});

test('a poster that does not load is told and taken away', async ({ page, network }) => {
  network.world.behave('crop', { fail: 404, first: 1 });
  await load(page);
  await page.evaluate((image) => window.viewerBench.open({ image, start: 'poster' }), id(5));
  await until(page, 'error image_unavailable');
  const seen = await page.evaluate(() => {
    const { log, spoken, viewer } = window.viewerBench;
    return { about: (log.find(({ type }) => type === 'error')!.event as { imageId: string }).imageId, said: spoken(), image: viewer.getImage()!.id };
  });
  expect(seen).toEqual({ about: id(5), said: 'This photo is not available', image: id(5) });
  await expect(page.locator('#photo img[part=poster]')).toHaveCount(0);
  await page.evaluate(() => window.viewerBench.viewer.start());
  await until(page, `load sharp ${id(5)}`);
});

test('the poster of a former provider goes when the new one does not know its image', async ({ page }) => {
  await load(page);
  const seen = await page.evaluate(async (image) => {
    const { viewerBench: bench } = window;
    const viewer = bench.open({ start: 'poster' });
    const control = new AbortController();
    void viewer.moveTo(image, { signal: control.signal });
    await bench.until(`links ${image}`);
    control.abort();
    await bench.wait(50);
    viewer.setOptions({ provider: bench.staticProvider({ items: [{ id: 'a', lngLat: [0, 0], url: 'https://cdn.example.invalid/x.jpg' }] }) });
    while (viewer.getImage()) await bench.wait(10);
    const left = viewer.element.shadowRoot!.querySelectorAll('[part=poster]').length;
    viewer.start();
    await bench.wait(500);
    return { left, image: viewer.getImage(), drawn: viewer.core.getImage() };
  }, id(5));
  expect(seen).toEqual({ left: 0, image: null, drawn: null });
});

test('pictures behind a login take the credentials of their source along', async ({ page, failures }) => {
  await load(page);
  const seen = await page.evaluate(async (image) => {
    const { viewerBench: bench } = window;
    const provider = bench.mapilio();
    const { getImage } = provider;
    const asked: string[] = [];
    provider.getImage = async (...request) => {
      const node = await getImage(...request);
      return { ...node, source: { ...node.source!, credentials: 'include' } };
    };
    provider.transformRequest = (url) => `${url}?own`;
    const viewer = bench.open({ image, provider, start: 'poster', transformRequest: (url, kind) => (asked.push(`${kind} ${url.slice(-7)}`), { url: `${url}&host` }) });
    const poster = await new Promise<HTMLImageElement>((resolve) => viewer.on('image', () => resolve(viewer.element.shadowRoot!.querySelector<HTMLImageElement>('[part=poster]')!)));
    return { rule: poster.crossOrigin, end: poster.src.slice(-13), asked };
  }, id(5));
  expect(seen).toEqual({ rule: 'use-credentials', end: '/512?own&host', asked: ['image 512?own'] });
  await page.waitForTimeout(100);
  failures.length = 0;
});

test('without WebGL 2 there is a plain picture, and everything else goes on', async ({ page }) => {
  await page.addInitScript(() => {
    const { getContext } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return type === 'webgl2' ? null : (getContext as (...args: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof getContext;
  });
  await load(page);
  await page.evaluate((image) => window.viewerBench.open({ image }), id(5));
  await until(page, `navigate end ${id(5)} init`);
  const log = await lines(page, 0, 'links', 'alternates', 'sequence');
  expect(log.slice(0, 4)).toEqual(['ready', 'renderer static', 'error webgl2_unavailable', `navigate start ${id(5)} init`]);
  const state = await page.evaluate(async () => {
    const { viewer, log } = window.viewerBench;
    const next = await viewer.step('next');
    await viewer.setView({ bearing: 10 });
    const snapshot = await viewer.snapshot().then(() => '', ({ code }) => code);
    return { webgl2: viewer.getCapabilities().webgl2, renderer: (log.find(({ type }) => type === 'ready')!.event as { renderer: string }).renderer, next: next!.id, snapshot, quality: viewer.getQuality() };
  });
  expect(state).toEqual({ webgl2: false, renderer: 'static', next: id(6), snapshot: 'unsupported', quality: { quality: 'auto', hd: false } });
  await expect(page.locator('#photo img')).toHaveCount(1);
  expect(await page.evaluate(() => window.viewerBench.description())).toMatch(/^Street-level photo, taken /);
});

test('a browser without observers and media queries shows the image all the same', async ({ page }) => {
  await page.addInitScript(() => {
    for (const name of ['IntersectionObserver', 'ResizeObserver', 'matchMedia']) Object.defineProperty(window, name, { value: undefined });
  });
  await load(page);
  const seen = await page.evaluate(async (image) => {
    const { viewerBench: bench } = window;
    const host = document.getElementById('photo')!;
    const viewer = bench.open({ host, image });
    await bench.until(`load base ${image}`);
    const { width, height } = viewer.getView();
    viewer.destroy();
    return [width, height];
  }, id(5));
  expect(seen).toEqual([960, 540]);
});

test('options that the engine refuses leave nothing behind', async ({ page }) => {
  await load(page);
  const seen = await page.evaluate(() => {
    const host = document.createElement('div');
    const refused = [{ view: { bearing: NaN } }, { host, view: { fov: 'wide' } }, { provider: {} }, { poseCorrections: {} }, { host, locale: 5 }];
    const codes = refused.map((options) => {
      try {
        window.viewerBench.open(options as never);
        return '';
      } catch (error) {
        return (error as { code: string }).code;
      }
    });
    return { codes, left: [document.getElementById('photo')!.childElementCount, host.shadowRoot!.childNodes.length, host.shadowRoot!.adoptedStyleSheets.length] };
  });
  expect(seen).toEqual({ codes: Array(5).fill('invalid_options'), left: [0, 0, 0] });
});

test('a container without a size is an error that passes', async ({ page }) => {
  await load(page);
  await page.evaluate((image) => {
    document.getElementById('photo')!.className = '';
    window.viewerBench.open({ image, start: 'eager' });
  }, id(5));
  await until(page, 'error zero_size');
  expect((await lines(page)).slice(0, 2)).toEqual(['ready', 'error zero_size']);
  await page.evaluate(() => (document.getElementById('photo')!.className = 'photo'));
  await until(page, `load base ${id(5)}`);
});

test.describe('the public service', () => {
  test.use({ worldOptions: PRODUCTION_HOSTS });

  test('is what a viewer shows by default', async ({ page, network }) => {
    await load(page);
    const seen = await page.evaluate(async (image) => {
      const { Viewer } = window.viewerBench;
      const viewer = new Viewer({ container: 'photo', image });
      await new Promise((resolve) => viewer.once('sequence', resolve));
      const { name } = viewer.provider;
      const url = viewer.getPermalink();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      viewer.destroy();
      return { name, url };
    }, id(5));
    expect(seen.name).toBe('mapilio');
    expect(seen.url).toContain(`image=${id(5)}`);
    expect(network.requests.every(({ host }) => /^(geo|cdn)\.mapilio\.com$/.test(host))).toBe(true);
    expect(network.peak(network.world.hosts.images)).toBeLessThanOrEqual(3);
    expect(new Set(routes(network))).toEqual(new Set(['wfs', 'tiles', 'crop']));
  });
});
