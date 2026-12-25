import type { Page } from '@playwright/test';
import { expect, test as sealed } from '../../fixtures/network.ts';
import { sequence } from '../../fixtures/town.ts';
import { id, lines, load, mark, open, shown, spoken, until, watched } from './bench.ts';

const test = watched(sealed);

const GREY = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAC0lEQVR4AWNoAAMACocDAfCTHD8AAAAASUVORK5CYII=';

test('fullscreen of the browser, and back', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Needs a browser that goes fullscreen without a screen');
  await open(page, { image: id(5) });
  await page.evaluate(() => {
    document.addEventListener('click', () => void window.viewerBench.viewer.setFullscreen(true), { once: true });
  });
  await page.mouse.click(5, 5);
  await until(page, 'fullscreen on native');
  expect(await page.evaluate(() => [document.fullscreenElement === window.viewerBench.viewer.element, window.viewerBench.viewer.getState().fullscreen])).toEqual([true, true]);
  await page.evaluate(() => window.viewerBench.viewer.setFullscreen(false));
  await until(page, 'fullscreen off native');
  expect(await page.evaluate(() => [document.fullscreenElement, window.viewerBench.viewer.getState().fullscreen])).toEqual([null, false]);
});

test('a dialog covers the page where the browser has no fullscreen, also inside a transformed box', async ({ page }) => {
  await load(page);
  await page.evaluate((image) => {
    Object.defineProperty(document, 'fullscreenEnabled', { value: false });
    const box = document.createElement('div');
    box.className = 'moved';
    const photo = document.getElementById('photo')!;
    photo.replaceWith(box);
    box.append(photo);
    window.viewerBench.open({ image });
  }, id(5));
  await until(page, `load sharp ${id(5)}`);
  const box = (): Promise<number[]> =>
    page.evaluate(() => {
      const { x, y, width, height } = window.viewerBench.viewer.element.shadowRoot!.querySelector('[part=stage]')!.getBoundingClientRect();
      return [x, y, width, height];
    });
  expect(await box()).toEqual([260, 135, 480, 270]);
  await page.evaluate(() => {
    window.viewerBench.viewer.focus();
    return window.viewerBench.viewer.setFullscreen(true);
  });
  expect(await lines(page)).toContain('fullscreen on pseudo');
  expect(await page.evaluate(() => window.viewerBench.viewer.getCapabilities().fullscreen)).toBe('pseudo');
  expect(await box()).toEqual([0, 0, 960, 540]);
  const from = await mark(page);
  await page.keyboard.press('PageDown');
  await until(page, `navigate end ${id(6)} keyboard`, from);
  await page.keyboard.press('Escape');
  await until(page, 'fullscreen off pseudo', from);
  expect(await box()).toEqual([260, 135, 480, 270]);
  expect(await page.evaluate(() => window.viewerBench.viewer.element.shadowRoot!.querySelectorAll('dialog').length)).toBe(0);
  await page.keyboard.press('PageDown');
  await until(page, `navigate end ${id(7)} keyboard`, from);
  await page.evaluate(() => window.viewerBench.viewer.setFullscreen(true));
  await page.evaluate(() => window.viewerBench.viewer.element.shadowRoot!.querySelector('dialog')!.close());
  await until(page, 'fullscreen off pseudo', from + 1);
  await page.evaluate(() => window.viewerBench.viewer.setFullscreen(true));
  await page.evaluate(() => window.viewerBench.viewer.destroy());
  expect(await page.evaluate(() => document.getElementById('photo')!.childElementCount)).toBe(0);
});

test('a host that shows the viewer in fullscreen itself says so, and nothing is asked of the browser', async ({ page }) => {
  await open(page, { image: id(5), ui: 'full' });
  const seen = await page.evaluate(async () => {
    const { viewer, wait } = window.viewerBench;
    let asked = 0;
    Element.prototype.requestFullscreen = async () => void asked++;
    const requests: boolean[] = [];
    const tell = (options: object): unknown[] => {
      viewer.setOptions(options);
      const root = viewer.element.shadowRoot!;
      return [viewer.getState().fullscreen, root.querySelectorAll('[data-full]').length, root.querySelectorAll('dialog').length];
    };
    const told = [tell({ isFullscreen: true }), tell({ isFullscreen: true }), tell({ theme: 'dark' }), tell({ isFullscreen: false })];
    tell({ onFullscreen: (active: boolean) => requests.push(active) });
    const again = tell({ isFullscreen: true });
    await viewer.setFullscreen(false);
    tell({ onFullscreen: undefined });
    await wait(50);
    return { told, again, requests, asked, after: viewer.getState().fullscreen };
  });
  expect(seen).toEqual({ told: [[true, 2, 0], [true, 2, 0], [true, 2, 0], [false, 0, 0]], again: [true, 2, 0], requests: [false], asked: 0, after: false });
  expect((await lines(page)).filter((line) => line.startsWith('fullscreen'))).toEqual(['fullscreen on native', 'fullscreen off native', 'fullscreen on native', 'fullscreen off native']);
});

test('a viewer can be mounted into a frame from its parent page', async ({ page }) => {
  await load(page);
  const seen = await page.evaluate(async (image) => {
    const { viewerBench: bench } = window;
    const frame = document.createElement('iframe');
    frame.className = 'photo';
    document.body.prepend(frame);
    const inner = frame.contentWindow!;
    const inside = inner.document.createElement('div');
    inside.className = 'photo';
    inside.setAttribute('lang', 'en');
    Object.assign(inside.style, { width: '640px', height: '360px' });
    inner.document.body.append(inside);
    const timers: string[] = [];
    for (const name of ['requestAnimationFrame', 'fetch'] as const) {
      const own = inner[name] as (...args: unknown[]) => unknown;
      Object.assign(inner, { [name]: (...args: unknown[]) => (timers.push(name), own.apply(inner, args)) });
    }
    const viewer = bench.open({ container: inside, image });
    await bench.until(`load sharp ${image}`);
    await viewer.step('next');
    const { width, height } = viewer.getView();
    const { element } = viewer;
    const result = {
      size: [width, height],
      home: element.ownerDocument === inner.document,
      sheets: element.shadowRoot!.adoptedStyleSheets.every((sheet) => sheet instanceof (inner as typeof globalThis & Window).CSSStyleSheet),
      own: [...new Set(timers)].sort(),
      fullscreen: viewer.getCapabilities().fullscreen,
      link: viewer.getPermalink(),
    };
    viewer.destroy();
    return { ...result, left: inside.childElementCount };
  }, id(5));
  expect(seen).toMatchObject({ size: [640, 360], home: true, sheets: true, left: 0, own: ['fetch', 'requestAnimationFrame'], fullscreen: 'native' });
  expect(seen.link).toMatch(new RegExp(`/tests/browser/viewer/pages/viewer\\.html\\?image=${id(6)}`));
});

test('two viewers share a provider, and the end of one is not the end of the other', async ({ page, network }) => {
  await load(page);
  const seen = await page.evaluate(async ([first, second]) => {
    const { viewerBench: bench } = window;
    const provider = bench.mapilio();
    let destroyed = 0;
    const { destroy } = provider;
    provider.destroy = () => (destroyed++, destroy?.());
    const host = document.createElement('div');
    host.className = 'photo';
    document.body.append(host);
    const other = bench.open({ host, provider, image: second });
    const log = bench.log;
    const viewer = bench.open({ provider, image: first });
    await bench.until(`load sharp ${first}`);
    while (!log.some(({ text }) => text === `load base ${second}`)) await bench.wait(10);
    const both = [viewer.getImage()!.id, other.getImage()!.id];
    viewer.destroy();
    const next = await other.step('next');
    other.destroy();
    return { both, next: next!.id, destroyed, host: [host.isConnected, host.shadowRoot!.childNodes.length, host.shadowRoot!.adoptedStyleSheets.length] };
  }, [id(5), id(10)] as const);
  expect(seen).toEqual({ both: [id(5), id(10)], next: id(11), destroyed: 0, host: [true, 0, 0] });
  await network.quiet();
  const tiles = network.requests.filter(({ route }) => route === 'tiles').map(({ url }) => url);
  expect(new Set(tiles).size).toBe(tiles.length);
});

test('a page can place the host while a viewer lives in it, and viewers share a style sheet', async ({ page }) => {
  await load(page);
  const seen = await page.evaluate(() => {
    const { viewerBench: bench } = window;
    const host = document.createElement('div');
    document.body.append(host);
    const viewer = bench.open({ host });
    const other = bench.open();
    const [own, same] = [viewer, other].map(({ element }) => element.shadowRoot!.adoptedStyleSheets);
    const shared = own!.length === 1 && own![0] === same![0];
    host.style.position = 'absolute';
    viewer.destroy();
    const before = host.outerHTML;
    host.removeAttribute('style');
    bench.open({ host }).destroy();
    return { shared, before, after: host.outerHTML, left: other.element.shadowRoot!.adoptedStyleSheets.length };
  });
  expect(seen).toEqual({ shared: true, before: '<div style="position: absolute;"></div>', after: '<div></div>', left: 1 });
});

test('a viewer ends the provider that it made, and no other', async ({ page }) => {
  await load(page);
  const seen = await page.evaluate(() => {
    const { viewerBench: bench } = window;
    const ends: string[] = [];
    const watch = (name: string): void => {
      const { provider } = bench.viewer;
      const { destroy } = provider;
      provider.destroy = () => (ends.push(name), destroy?.());
    };
    const viewer = bench.open({ provider: undefined });
    watch('first');
    viewer.setOptions({ provider: bench.mapilio() });
    watch('given');
    viewer.setOptions({ provider: undefined });
    watch('second');
    const before = [...ends];
    viewer.destroy();
    return [before, ends];
  });
  expect(seen).toEqual([['first'], ['first', 'second']]);
});

test('a host that had a viewer can have another one', async ({ page }) => {
  await load(page);
  const roots = await page.evaluate(async (image) => {
    const { viewerBench: bench } = window;
    const host = document.getElementById('photo')!;
    bench.open({ host }).destroy();
    const root = host.shadowRoot;
    bench.open({ host, image });
    await bench.until(`load base ${image}`);
    return [root === host.shadowRoot, host.shadowRoot!.childElementCount];
  }, id(5));
  expect(roots).toEqual([true, 1]);
});

const MOMENTS: Record<string, (page: Page) => Promise<unknown>> = {
  'right after its birth': (page) => page.evaluate(() => window.viewerBench.open({ image: 900000005 }).destroy()),
  'inside `ready`': (page) =>
    page.evaluate(async () => {
      const viewer = window.viewerBench.open({ image: 900000005 });
      viewer.on('ready', () => viewer.destroy());
      await viewer.ready;
    }),
  'inside the start of its first move': (page) => page.evaluate(() => window.viewerBench.dieAt('navigate start 900000005')),
  'while the image is looked up': (page) =>
    page.evaluate(async () => {
      window.viewerBench.open({ image: 900000005 });
      await window.viewerBench.wait(60);
      window.viewerBench.viewer.destroy();
    }),
  'inside `image`': (page) => page.evaluate(() => window.viewerBench.dieAt('image 900000005')),
  'inside `links`': (page) => page.evaluate(() => window.viewerBench.dieAt('links 900000005')),
  'inside the base of its image': (page) => page.evaluate(() => window.viewerBench.dieAt('load base 900000005')),
  'inside the end of a move': (page) => page.evaluate(() => window.viewerBench.dieAt('navigate end 900000005')),
  'while two pictures fade': (page) =>
    page.evaluate(async () => {
      const { viewerBench: bench } = window;
      bench.open({ image: 900000005 });
      await bench.until('load base 900000005');
      void bench.viewer.moveTo(900000006);
      await bench.until('image 900000006');
      bench.viewer.destroy();
    }),
  'during playback, with a move and an animation under way': (page) =>
    page.evaluate(async () => {
      const { viewerBench: bench } = window;
      bench.open({ image: 900000005, autoplay: true });
      await bench.until('navigate start 900000006 playback');
      void bench.viewer.setView({ bearing: 10 }, { duration: 1000 });
      bench.viewer.destroy();
    }),
  'as a poster': (page) =>
    page.evaluate(async () => {
      const { viewerBench: bench } = window;
      bench.open({ image: 900000005, start: 'poster' });
      await bench.until('image 900000005');
      bench.viewer.destroy();
    }),
  'in fullscreen, inside its event': (page) =>
    page.evaluate(async () => {
      const { viewerBench: bench } = window;
      Object.defineProperty(document, 'fullscreenEnabled', { value: false });
      const viewer = bench.open({ image: 900000005 });
      viewer.on('fullscreen', () => viewer.destroy());
      await bench.until('image 900000005');
      await viewer.setFullscreen(true).catch(() => {});
    }),
};

for (const [moment, act] of Object.entries(MOMENTS)) {
  test(`a viewer can be destroyed ${moment}`, async ({ page, network }) => {
    network.world.behave('wfs', { delay: 100 });
    network.world.behave('crop', { delay: 100 });
    await load(page);
    await page.evaluate(() => {
      const { viewerBench: bench } = window;
      const { open: create } = bench;
      Object.assign(window, { pending: [] });
      bench.open = (options) => {
        const viewer = create(options);
        const pending = [viewer.ready, viewer.getSequence(), Promise.resolve().then(() => viewer.moveTo(900000005)), viewer.setView({ pitch: 1 }, { duration: 9000 })];
        Object.assign(window, { pending: pending.map((one) => one.then(() => 'done', ({ code }) => code)) });
        return viewer;
      };
    });
    await act(page);
    await expect.poll(() => page.evaluate(() => window.viewerBench.log.filter(({ type }) => type === 'destroy').length)).toBe(1);
    const count = network.requests.length;
    await page.waitForTimeout(500);
    const after = await page.evaluate(async () => {
      const { viewer, log } = window.viewerBench;
      const late = await viewer.moveTo(900000009).then(() => '', ({ code }) => code);
      const settled = await Promise.all((window as unknown as { pending: Promise<string>[] }).pending);
      viewer.destroy();
      return { late, settled, last: log[log.length - 1]!.type, left: document.getElementById('photo')!.childElementCount, state: typeof viewer.getState().bearing };
    });
    expect(after).toMatchObject({ late: 'destroyed', last: 'destroy', left: 0, state: 'number' });
    expect(after.settled.every((outcome) => ['done', 'destroyed', 'superseded'].includes(outcome))).toBe(true);
    expect(network.requests.length).toBe(count);
  });
}

test('the image is described and credited', async ({ page }) => {
  await load(page);
  const seen = await page.evaluate(async (image) => {
    const { viewerBench: bench } = window;
    const viewer = bench.open({ image, contributorName: async ({ id }) => `Ada ${id.slice(-1)}` });
    const told: string[] = [];
    const host = bench.uiHost();
    host.onChange(() => told.push(host.attribution().text));
    await bench.until(`load sharp ${image}`);
    const description = bench.description();
    await viewer.setView({ bearing: 180 });
    while (!bench.description().includes('south')) await bench.wait(10);
    const turned = bench.description();
    viewer.setOptions({ describe: ({ id }) => `Number ${id}` });
    const own = bench.description();
    await viewer.step('next');
    await bench.wait(50);
    viewer.setOptions({ contributorName: undefined });
    return { description, turned, own, told, parts: host.attribution().parts, label: bench.label() };
  }, id(5));
  expect(seen.label).toBe('Street-level photo');
  expect(seen.description).toMatch(/^Street-level photo, taken .* \d{4}, facing north-east, longitude -29\.99963, latitude 44\.99729$/);
  expect(seen.turned).toContain('facing south,');
  expect(seen.own).toBe(`Number ${id(5)}`);
  expect(seen.told[0]).toMatch(/^Mapilio · \w+ \d+, \d{4}$/);
  expect(seen.told.some((text) => text.endsWith(' · Ada 5'))).toBe(true);
  expect(seen.told.some((text) => text.endsWith(' · Ada 6'))).toBe(true);
  expect(seen.parts.map(({ kind }) => kind)).toEqual(['provider', 'date']);
  expect(seen.parts[0]!.url).toBe(`https://mapilio.com/app?pId=${id(6)}`);
});

test('requests to blur go to the application, else to the provider', async ({ page }) => {
  await open(page, { image: id(5) });
  const found = await page.evaluate(async () => {
    const { viewerBench: bench } = window;
    const { viewer } = bench;
    const host = bench.uiHost();
    const areas = [{ kind: 'face' as const, box: [0.1, 0.2, 0.3, 0.4] as [number, number, number, number] }];
    const before = viewer.getCapabilities().blur;
    const taken: unknown[] = [];
    viewer.setOptions({ onBlurRequest: (request) => void taken.push([request.image.id, request.areas, request.view.bearing === viewer.getView().bearing, typeof request.permalink]) });
    await host.requestBlur(areas);
    viewer.setOptions({ onBlurRequest: () => Promise.reject(new Error('Not now')) });
    const refused = await host.requestBlur(areas).then(() => '', String);
    viewer.setOptions({ onBlurRequest: undefined, provider: bench.staticProvider({ items: [] }) });
    return { before, taken, refused, after: viewer.getCapabilities().blur };
  });
  expect(found).toEqual({ before: true, taken: [[id(5), [{ kind: 'face', box: [0.1, 0.2, 0.3, 0.4] }], true, 'string']], refused: 'Error: Not now', after: false });
  expect(await lines(page)).toContain('error provider_error');
});

test('links, reports and shares go where the host wants them', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only here can a test allow the clipboard');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, { image: id(5) });
  const seen = await page.evaluate(async () => {
    const { viewerBench: bench } = window;
    const { viewer } = bench;
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    const host = bench.uiHost();
    const copied = await viewer.share();
    const text = await navigator.clipboard.readText();
    const said = bench.spoken();
    const given: unknown[] = [];
    viewer.setOptions({ onLink: (link) => given.push(link), onReport: ({ image, permalink }) => given.push([image.id, permalink]) });
    const { report } = viewer.getCapabilities();
    host.open({ url: 'https://example.org/', kind: 'license' });
    host.open({ url: 'javascript:alert(1)', kind: 'license' });
    host.report();
    return { copied, text, said, given, report };
  });
  const link = `https://mapilio.com/app?pId=${id(5)}`;
  expect(seen).toEqual({ copied: 'copied', text: link, said: 'Link copied', report: true, given: [{ url: 'https://example.org/', kind: 'license' }, [id(5), link]] });
  const [popup] = await Promise.all([
    context.waitForEvent('page'),
    page.evaluate(() => {
      window.viewerBench.viewer.setOptions({ onLink: undefined });
      window.viewerBench.uiHost().open({ url: `https://${location.host}/`, kind: 'attribution' });
    }),
  ]);
  expect(await popup.evaluate(() => window.opener)).toBe(null);
  await popup.close();
});

test('the link of the host comes before that of the provider', async ({ page }) => {
  await open(page, { image: id(5) });
  const seen = await page.evaluate(async () => {
    const { viewer, uiHost } = window.viewerBench;
    const links: string[] = [];
    viewer.setOptions({ onShare: ({ url }) => links.push(url), onReport: ({ permalink }) => links.push(permalink), shareUrl: ({ imageId }) => `https://host.example.invalid/${imageId}` });
    await viewer.share();
    uiHost().report();
    viewer.setOptions({ shareUrl: undefined });
    await viewer.share();
    return links;
  });
  expect(seen).toEqual([`https://host.example.invalid/${id(5)}`, `https://host.example.invalid/${id(5)}`, `https://mapilio.com/app?pId=${id(5)}`]);
});

test('a provider that cannot make its link spoils neither a snapshot nor the attribution', async ({ page, failures }) => {
  await open(page, { image: id(5) });
  const seen = await page.evaluate(async () => {
    const { viewer, uiHost } = window.viewerBench;
    viewer.provider.permalink = () => {
      throw new Error('out of order');
    };
    const { type } = await viewer.snapshot({ width: 64 });
    return { type, part: uiHost().attribution().parts[0] };
  });
  expect(seen).toEqual({ type: 'image/jpeg', part: { kind: 'provider', text: 'Mapilio' } });
  expect(failures.length).toBeGreaterThan(0);
  failures.length = 0;
});

test('a snapshot carries the attribution line, whatever the caller says', async ({ page }) => {
  await open(page, { image: id(5) });
  const seen = await page.evaluate(async () => {
    const { viewer } = window.viewerBench;
    const { core } = viewer;
    const snapshot = core.snapshot.bind(core);
    const asked: unknown[] = [];
    core.snapshot = (options) => (asked.push(options), snapshot(options));
    const kind = await viewer.snapshot({ width: 320, type: 'image/png', attribution: '' } as never).then(({ type }) => type, ({ code }) => code);
    return { asked, kind };
  });
  expect(seen.asked).toEqual([{ width: 320, type: 'image/png', attribution: expect.stringMatching(/^Mapilio · /) }]);
  expect(['image/png', 'unsupported']).toContain(seen.kind);
});

test('detections come from the provider, and their failure is an event', async ({ page }) => {
  await load(page);
  const seen = await page.evaluate(async (image) => {
    const { viewerBench: bench } = window;
    const provider = bench.mapilio();
    const asked: string[] = [];
    provider.getDetections = async (id) => {
      asked.push(id);
      if (asked.length > 1) throw new Error('out of order');
      return [{ key: 'a', class: 'sign', box: [0.45, 0.45, 0.55, 0.55] }];
    };
    const viewer = bench.open({ provider, image });
    const layer = viewer.addOverlay(new bench.DetectionsLayer({ labels: { sign: 'Stop sign' } }));
    await bench.until(`load sharp ${image}`);
    await bench.wait(200);
    const { stage } = bench.internals();
    const named = [...stage.element.querySelectorAll('button')].some((button) => button.textContent === 'Stop sign' || button.getAttribute('aria-label') === 'Stop sign');
    await viewer.step('next');
    await bench.until('error provider_error');
    layer.remove();
    await viewer.step('next');
    await bench.wait(100);
    return { asked, named };
  }, id(5));
  expect(seen).toEqual({ asked: [id(5), id(6)], named: true });
});

test('a layer of detections that was taken away stays away with another provider', async ({ page }) => {
  await open(page, { image: id(5) });
  const seen = await page.evaluate(async () => {
    const { viewerBench: bench } = window;
    const { viewer } = bench;
    const layers = Array.from({ length: 3 }, () => viewer.addOverlay(new bench.DetectionsLayer()));
    viewer.core.removeOverlay(layers[0]!.id);
    viewer.removeOverlay(layers[1]!);
    const { stage } = bench.internals();
    const added: string[] = [];
    const { add } = stage;
    stage.add = (item) => (added.push(item.id), add(item));
    viewer.setOptions({ provider: bench.mapilio() });
    return { added, left: layers[2]!.id };
  });
  expect(seen.added).toEqual([seen.left]);
});

test('a viewer that ends inside setOptions() leaves the interface alone', async ({ page }) => {
  await open(page, { image: id(5) });
  const calls = await page.evaluate(() => {
    const { viewer } = window.viewerBench;
    const calls: string[] = [];
    Object.assign(viewer, { _ui: { update: () => calls.push('update'), destroy: () => calls.push('destroy') } });
    const describe = (): string => (viewer.destroy(), 'The end');
    viewer.setOptions({ ui: 'full', describe, contributorName: () => (calls.push('name'), 'Ada') });
    return calls;
  });
  expect(calls).toEqual(['name', 'destroy']);
});

test('options can change while the viewer runs', async ({ page, network }) => {
  await open(page, { image: id(5), quality: 'low', prefetch: false });
  const crops = (): string[] => network.requests.filter(({ route }) => route === 'crop').map(({ url }) => url.split('/').pop()!);
  await network.quiet();
  expect(crops()).toEqual(['1024']);
  const seen = await page.evaluate(async (to) => {
    const { viewerBench: bench } = window;
    const { viewer } = bench;
    let styled = 0;
    const { stage } = bench.internals();
    const { restyle } = stage;
    stage.restyle = () => (styled++, restyle());
    Object.assign(window, { styled: () => styled });
    viewer.setOptions({ label: 'Hafen', theme: 'dark', quality: 'auto', transformRequest: (url) => `${url}?signed` });
    const label = bench.label();
    viewer.setOptions({ label: undefined, strings: { 'Viewer.Label': 'Foto' }, image: 1 } as never);
    await viewer.moveTo(to);
    return { label, styled, again: bench.label(), keys: viewer.getKeyMap().next };
  }, id(8));
  expect(seen).toEqual({ label: 'Hafen', styled: 1, again: 'Foto', keys: ['PageDown'] });
  await page.waitForTimeout(800);
  await network.quiet();
  expect(network.requests.filter(({ url }) => url.endsWith('?signed')).length).toBeGreaterThan(1);
  const styled = (): Promise<number> => page.evaluate(() => (window as unknown as { styled: () => number }).styled());
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(styled).toBe(2);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(styled).toBe(3);
  expect(await shown(page)).toBe(id(8));
});

test('the quality follows the choice at once, and the connection while there is none', async ({ page, network }) => {
  const connect = (isSlow: boolean): Promise<void> =>
    page.evaluate((slow) => {
      const { line } = (window as unknown as Record<symbol, { line: { isSlow: boolean; listeners: Set<() => void> } }>)[Symbol.for('mapilio.viewer.page.v1')]!;
      line.isSlow = slow;
      for (const tell of [...line.listeners]) tell();
    }, isSlow);
  const tiles = (): number => network.requests.filter(({ route, url }) => route === 'crop' && !url.endsWith('/1024')).length;
  const state = (): Promise<unknown> => page.evaluate(() => window.viewerBench.viewer.getQuality());
  const told = async (): Promise<string[]> => (await lines(page)).filter((line) => line.startsWith('quality'));
  await open(page, { image: id(5), quality: 'low', prefetch: false });
  await network.quiet();
  expect(tiles()).toBe(0);
  const from = await mark(page);
  await page.evaluate(() => window.viewerBench.viewer.setOptions({ quality: 'high' }));
  await until(page, `load sharp ${id(5)}`, from);
  const count = tiles();
  expect(count).toBeGreaterThan(0);
  await page.evaluate(() => {
    const { viewer } = window.viewerBench;
    viewer.setOptions({ quality: 'low' });
    viewer.setOptions({ quality: 'high' });
  });
  await connect(true);
  expect(await state()).toEqual({ quality: 'high', hd: true });
  expect(await spoken(page)).toBe('');
  await page.evaluate(() => window.viewerBench.viewer.setOptions({ quality: undefined }));
  expect(await state()).toEqual({ quality: 'auto', hd: false });
  expect(await spoken(page)).toBe('');
  await connect(false);
  expect(await spoken(page)).toBe('');
  await connect(true);
  await expect.poll(() => spoken(page)).toBe('Slow connection, HD is off');
  await connect(false);
  await expect.poll(() => spoken(page)).toBe('HD is on again');
  await connect(true);
  await page.waitForTimeout(300);
  expect(await spoken(page)).toBe('HD is on again');
  await connect(false);
  await network.quiet();
  expect(tiles()).toBe(count);
  expect(await told()).toEqual(['high hd', 'low sd', 'high hd', 'auto sd', 'auto hd', 'auto sd', 'auto hd', 'auto sd', 'auto hd'].map((line) => `quality ${line}`));
});

test('what the first photo comes with needs no words', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true, effectiveType: '4g' } }));
  await open(page, { image: id(5), prefetch: false });
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => window.viewerBench.viewer.getQuality())).toEqual({ quality: 'auto', hd: false });
  expect(await spoken(page)).toBe('');
});

test('HD ends without a word where the context is gone for good', async ({ page }) => {
  await open(page, { image: id(5), deviceClass: 'low', prefetch: false });
  const seen = await page.evaluate(async () => {
    const { viewerBench: bench } = window;
    const { renderer } = bench.internals();
    const lose = (): void => renderer.canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
    lose();
    await bench.until('renderer restored');
    lose();
    await bench.until('renderer static');
    await bench.wait(300);
    return { state: bench.viewer.getQuality(), told: bench.lines().filter((line) => line.startsWith('quality')), said: bench.spoken() };
  });
  expect(seen).toEqual({ state: { quality: 'auto', hd: false }, told: ['quality auto sd'], said: expect.not.stringContaining('HD') });
});

test('an image is asked for again after a failure', async ({ page, network }) => {
  const other = String(sequence('lane').points[5]!.id);
  await open(page, { image: id(5), prefetch: false });
  network.world.behave('wfs', { fail: 500, first: 6 });
  const from = await mark(page);
  const code = await page.evaluate((to) => window.viewerBench.viewer.moveTo(to).then(() => '', ({ code }) => code), other);
  expect(['provider_error', 'network']).toContain(code);
  expect(await spoken(page)).toBe('No connection to the photo service');
  network.world.behave('wfs', {});
  await page.evaluate(() => window.viewerBench.uiHost().retry());
  await until(page, `navigate end ${other} control`, from);
});

test('the image of a former provider is decided about once a slow move has failed', async ({ page, network }) => {
  await open(page, { image: id(5), prefetch: false });
  network.world.behave('crop', { fail: 404, delay: 600, when: ({ url }) => !url.includes('000006') });
  network.world.behave('file', { fail: 404, delay: 100 });
  const from = await mark(page);
  const code = await page.evaluate((to) => {
    const { viewer, mapilio } = window.viewerBench;
    viewer.setOptions({ provider: mapilio() });
    return viewer.moveTo(to).then(() => '', ({ code }) => code);
  }, id(40));
  expect(code).toBe('image_unavailable');
  await until(page, `navigate end ${id(5)} api`, from);
  expect((await lines(page, from, 'links', 'alternates', 'sequence')).slice(0, 6)).toEqual([
    `navigate start ${id(40)} api`, `navigate cancel ${id(40)} api image_unavailable`, 'error image_unavailable',
    `navigate start ${id(5)} api`, `image ${id(5)}`, `navigate end ${id(5)} api`,
  ]);
  network.world.behave('crop', {});
  await page.evaluate(() => window.viewerBench.uiHost().retry());
  await until(page, `navigate end ${id(40)} control`, from);
});

test('a slow move that is called off leaves nothing of a provider that is gone', async ({ page, network }) => {
  await open(page, { image: id(5), prefetch: false });
  network.world.behave('crop', { delay: 2000 });
  const seen = await page.evaluate(async (to) => {
    const { viewerBench: bench } = window;
    const { viewer } = bench;
    const provider = bench.staticProvider({ items: [{ id: to, lngLat: [0, 0], url: 'https://cdn.example.invalid/v2/im/extract/x/y.jpg/1/1/1/0/512' }] });
    viewer.setOptions({ provider });
    const control = new AbortController();
    const move = viewer.moveTo(to, { signal: control.signal }).then(() => '', ({ code }) => code);
    await bench.wait(200);
    const during = viewer.getImage()!.id;
    control.abort();
    const code = await move;
    while (viewer.getImage()) await bench.wait(10);
    const told = (): unknown => (bench.log.filter(({ type }) => type === 'view').pop()!.event as { imageId: string | null }).imageId;
    while (told() !== null) await bench.wait(10);
    return { during, code, drawn: viewer.core.getImage() };
  }, 'a');
  expect(seen).toEqual({ during: id(5), code: 'aborted', drawn: null });
});

test('a picture that comes after the change of the provider is not shown', async ({ page, network, browserName }) => {
  network.world.behave('crop', { delay: 1000 });
  await load(page);
  const seen = await page.evaluate(async ([image, data]) => {
    const { viewerBench: bench } = window;
    const control = new AbortController();
    const provider = bench.mapilio();
    const { getImage } = provider;
    provider.getImage = async (...request) => {
      const node = await getImage(...request);
      return { ...node, source: { ...node.source!, placeholder: { type: 'image/png', data, width: 2, height: 1 } } };
    };
    const viewer = bench.open({ provider });
    void viewer.moveTo(image, { signal: control.signal });
    await bench.until(`image ${image}`);
    control.abort();
    await bench.wait(20);
    viewer.setOptions({ provider: bench.staticProvider({ items: [{ id: 'a', lngLat: [0, 0], url: 'https://cdn.example.invalid/x.jpg' }] }) });
    while (viewer.getImage()) await bench.wait(10);
    const before = bench.lines().includes(`load base ${image}`);
    await bench.wait(1500);
    return { before, drawn: viewer.core.getImage() };
  }, [id(5), GREY] as const);
  expect(seen.drawn).toBe(null);
  if (browserName === 'chromium') expect(seen.before).toBe(false);
});

test('a new provider that cannot be reached is an error, and another try brings the image back', async ({ page, network }) => {
  await open(page, { image: id(5), prefetch: false });
  network.world.behave('wfs', { fail: 500 });
  network.world.behave('tiles', { fail: 500 });
  const from = await mark(page);
  await page.evaluate(() => window.viewerBench.viewer.setOptions({ provider: window.viewerBench.mapilio() }));
  await expect.poll(() => shown(page)).toBe(undefined);
  expect((await lines(page, from)).map((line) => line.split(' ')[0])).toEqual(['error']);
  expect(await spoken(page)).toBe('No connection to the photo service');
  const view = () => page.evaluate((start) => window.viewerBench.log.slice(start).filter(({ type }) => type === 'view').pop()?.event, from);
  await expect.poll(view).toMatchObject({ imageId: null, lngLat: null });
  network.world.behave('wfs', {});
  network.world.behave('tiles', {});
  await page.evaluate(() => window.viewerBench.uiHost().retry());
  await until(page, `navigate end ${id(5)} control`, from);
});

test('the view follows the device, and rests when it does', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 });
    Object.defineProperty(window, 'DeviceOrientationEvent', { value: class extends Event {} });
  });
  await open(page, { image: id(5) });
  const seen = await page.evaluate(async () => {
    const { viewerBench: bench } = window;
    const { viewer } = bench;
    let described = 0;
    viewer.setOptions({ describe: () => `Look ${described++}` });
    const read = (alpha: number): boolean => window.dispatchEvent(Object.assign(new Event('deviceorientation'), { alpha, beta: 90, gamma: 0 }));
    const frame = (): Promise<number> => new Promise(requestAnimationFrame);
    const views = (from: number) => bench.log.slice(from).flatMap(({ type, event }) => (type === 'view' ? [event as { reason: string; moving: boolean; imageId: string }] : []));
    const on = [await viewer.setMotion(true), viewer.getState().motion];
    read(0);
    await frame();
    const { bearing } = viewer.getView();
    const from = bench.log.length;
    const before = described;
    let turn = 0;
    const sensor = setInterval(() => read(-(turn += 0.5)), 16);
    while (views(from).length < 6) await frame();
    clearInterval(sensor);
    const during = [...new Set(views(from).map(({ reason, moving }) => `${reason} ${moving}`))];
    const still = described - before;
    while (views(from).pop()!.moving) await bench.wait(10);
    await bench.wait(400);
    const end = views(from).filter(({ moving }) => !moving);
    const turned = viewer.getView().bearing - bearing - turn;
    viewer.destroy();
    const last = viewer.getView().bearing;
    read(90);
    await frame();
    return { on, turned: Math.sin((turned * Math.PI) / 180), during, described: still, end, last: described - before, still: viewer.getView().bearing === last, state: viewer.getState().motion, log: bench.lines().filter((line) => line.startsWith('motion')) };
  });
  expect(seen).toMatchObject({ on: [true, true], during: ['motion true'], described: 0, last: 1, still: true, state: false, log: ['motion on'] });
  expect(seen.turned).toBeCloseTo(0, 6);
  expect(seen.end).toEqual([expect.objectContaining({ reason: 'motion', moving: false, imageId: id(5) })]);
});
