import type { Page } from '@playwright/test';
import type { LngLat, MoveTarget } from '../../../src/types/index.ts';
import { expect, test as sealed } from '../../fixtures/network.ts';
import { closest, sequence } from '../../fixtures/town.ts';
import { DRIVE, id, lines, load, mark, open, place, shown, spoken, until, watched } from './bench.ts';

const test = watched(sealed);

const { id: street } = sequence('main-east');

test('an image is opened by its id, by a place, by its position and by an old link', async ({ page, network }) => {
  await load(page);
  const near = closest('lane');
  const targets: [string, { image?: string | number; target?: MoveTarget }][] = [
    [id(5), { image: DRIVE[5]!.id }],
    [String(near.id), { target: { lngLat: [...near.lngLat] as LngLat, radius: 3, prefer: 'nearest' } }],
    [id(4), { target: { sequenceId: street, position: 4 } }],
  ];
  for (const [expected, options] of targets) {
    const log = await page.evaluate(async ([to, set]) => {
      const { viewerBench: bench } = window;
      const viewer = bench.open(set);
      await bench.until(`navigate end ${to} init`);
      const { lng, lat } = { lng: viewer.getImage()!.lngLat[0], lat: viewer.getImage()!.lngLat[1] };
      viewer.destroy();
      return { log: bench.lines(0, 'links', 'alternates', 'sequence', 'renderer'), known: Number.isFinite(lng + lat) };
    }, [expected, options] as const);
    expect(log.known).toBe(true);
    const start = 'image' in options ? `navigate start ${expected} init` : 'navigate start init';
    expect(log.log.slice(0, 3)).toEqual(['ready', start, `image ${expected}`]);
  }
  expect(network.requests.some(({ route }) => route === 'legacy')).toBe(false);
  const legacy = await page.evaluate(async (sequenceId) => {
    const { viewerBench: bench } = window;
    const viewer = bench.open({ target: { sequenceId, legacyIndex: 3 } });
    while (!viewer.getImage()) await bench.wait(10);
    return viewer.getImage()!.id;
  }, street);
  expect(legacy).toBe(id(2));
  expect(network.requests.filter(({ route }) => route === 'legacy')).toHaveLength(1);
});

const FOR_LAST = ['links', 'alternates', 'sequence', 'sceneclick'];

const story = (from: string, to: string, cause: string): string[] => [`navigate start ${to} ${cause}`, `image ${to}`, `load base ${to}`, `navigate end ${to} ${cause}`, `load sharp ${to}`];

test('every kind of move tells the same story', async ({ page }) => {
  await open(page, { image: id(5), prefetch: false });
  expect((await lines(page, 0, ...FOR_LAST)).slice(0, 2)).toEqual(['ready', `navigate start ${id(5)} init`]);

  const check = async (from: number, to: number, cause: string, act: () => Promise<unknown>): Promise<void> => {
    const start = await mark(page);
    await act();
    await until(page, `load sharp ${id(to)}`, start);
    await until(page, `links ${id(to)}`, start);
    expect(await lines(page, start, ...FOR_LAST), cause).toEqual(story(id(from), id(to), cause));
    const all = await lines(page, start);
    for (const late of ['links', 'alternates']) expect(all.indexOf(`${late} ${id(to)}`)).toBeGreaterThan(all.indexOf(`image ${id(to)}`));
    expect(all).not.toContain('sequence');
  };

  await check(5, 6, 'api', () => page.evaluate((to) => window.viewerBench.viewer.moveTo(to), id(6)));
  await check(6, 7, 'api', () => page.evaluate(() => window.viewerBench.viewer.step('next')));
  await check(7, 8, 'keyboard', async () => {
    await page.evaluate(() => window.viewerBench.viewer.focus());
    await page.keyboard.press('PageDown');
  });
  await check(8, 10, 'click', async () => {
    await page.evaluate(() => window.viewerBench.viewer.setOptions({ linkMarkers: 'none' }));
    await page.waitForTimeout(300);
    const spot = (await place(page, { space: 'geo', lngLat: [...DRIVE[10]!.lngLat] as LngLat }))!;
    await page.mouse.click(spot.x + 3, spot.y + 2);
  });
  await page.evaluate(() => window.viewerBench.viewer.setOptions({ linkMarkers: 'pad' }));
  await check(10, 11, 'marker', () => page.evaluate((to) => window.viewerBench.press(to), id(11)));
});

test('the promise of a move settles together with its end, before the sharp image', async ({ page }) => {
  await open(page, { image: id(5) });
  const seen = await page.evaluate(async (to) => {
    const { viewerBench: bench } = window;
    const seen: string[] = [];
    bench.viewer.on('navigate', ({ phase }) => {
      seen.push(phase);
      if (phase === 'end') setTimeout(() => seen.push('later'), 0);
    });
    bench.viewer.on('load', ({ stage }) => seen.push(stage));
    const image = await bench.viewer.moveTo(to).then((reached) => (seen.push('resolved'), reached));
    await bench.until(`load sharp ${to}`);
    await bench.wait(20);
    return { seen, same: image === bench.viewer.getImage() || image.id === to };
  }, id(6));
  expect(seen.seen.filter((word) => word !== 'sharp')).toEqual(['start', 'base', 'end', 'resolved', 'later']);
  expect(seen.seen.indexOf('sharp')).toBeGreaterThan(seen.seen.indexOf('end'));
  expect(seen.same).toBe(true);
});

test('tiles that are faster than the end of a move do not overtake it', async ({ page }) => {
  await open(page, { image: id(5), prefetch: false });
  const from = await mark(page);
  await page.evaluate(async (to) => {
    const { viewer } = window.viewerBench;
    const core = viewer.core as unknown as { _emit(type: 'load', event: object): void };
    viewer.once('image', () => core._emit('load', { imageId: to, stage: 'sharp', complete: false, limited: false }));
    await viewer.moveTo(to);
  }, id(6));
  expect(await lines(page, from, 'links', 'alternates', 'sequence')).toEqual(story(id(5), id(6), 'api'));
});

test('a failed move leaves the image, ends before its error and is told to everybody', async ({ page, network }) => {
  await open(page, { image: id(5), prefetch: false });
  const start = await mark(page);
  network.world.behave('crop', { fail: 404 });
  network.world.behave('file', { fail: 404 });
  const code = await page.evaluate((to) => window.viewerBench.viewer.moveTo(to).then(() => '', ({ code }) => code), id(20));
  expect(code).toBe('image_unavailable');
  expect(await lines(page, start, ...FOR_LAST)).toEqual([`navigate start ${id(20)} api`, `navigate cancel ${id(20)} api image_unavailable`, 'error image_unavailable']);
  expect(await shown(page)).toBe(id(5));
  expect(await spoken(page)).toBe('This photo is not available');
  const nowhere = await page.evaluate(() => window.viewerBench.viewer.moveTo({ lngLat: [10, 10] }).then(() => '', ({ code }) => code));
  expect(nowhere).toBe('no_image_near');
  expect(await spoken(page)).toBe('No photo near longitude 10, latitude 10');
});

test('an outage of the data service is told, and the ways out come when it is over', async ({ page, network }) => {
  await load(page);
  network.world.behave('tiles', { fail: 503 });
  network.world.behave('wfs', { fail: 503, when: ({ url }) => !url.includes('CQL_FILTER=id') });
  await page.evaluate((image) => window.viewerBench.open({ image, ui: 'full' }), id(5));
  const words = page.getByText('No connection to the photo service');
  await expect(words.first()).toBeVisible();
  await until(page, `load sharp ${id(5)}`);
  const errors = (): Promise<number> => page.evaluate(() => window.viewerBench.log.filter(({ type }) => type === 'error').length);
  expect(await errors()).toBe(2);
  const forward = await mark(page);
  await page.evaluate(() => window.viewerBench.viewer.focus());
  await page.keyboard.press('PageDown');
  await expect.poll(() => spoken(page)).toBe('No connection to the photo service\u00a0');
  await page.waitForTimeout(500);
  expect(await lines(page, forward)).toEqual([]);
  network.world.behave('tiles', null);
  network.world.behave('wfs', null);
  await page.keyboard.press('PageDown');
  await until(page, `navigate end ${id(6)} keyboard`);
  expect(await errors()).toBe(2);
});

test('another capture date is a move that keeps the bearing', async ({ page }) => {
  await open(page, { image: id(20) });
  const result = await page.evaluate(async () => {
    const { viewerBench: bench } = window;
    const { viewer } = bench;
    while (!viewer.getAlternates()?.days.length) await bench.wait(10);
    await viewer.setView({ bearing: 123, pitch: -5 });
    const { days, current } = viewer.getAlternates()!;
    const day = days.find(({ date }) => date !== current)!;
    const image = await viewer.moveTo(day.imageId, { keepView: true });
    const { bearing, pitch } = viewer.getView();
    return { asked: day.imageId, reached: image.id, date: day.date, taken: image.capturedAt, bearing, pitch };
  });
  expect(result.reached).toBe(result.asked);
  expect(result.taken!.slice(0, 10)).toBe(result.date);
  expect(result.bearing).toBeCloseTo(123, 6);
  expect(result.pitch).toBeCloseTo(-5, 6);
});

test('a move is spoken as one sentence', async ({ page }) => {
  await open(page, { image: id(5) });
  expect(await spoken(page)).toBe('');
  await page.evaluate(() => window.viewerBench.viewer.step('next'));
  await expect.poll(() => spoken(page)).toMatch(/^Moved \d+ m [a-z-]+, photo 7 of \d+, \w+ \d{4}$/);
  await page.evaluate(() => window.viewerBench.viewer.setOptions({ units: 'imperial' }));
  await page.evaluate(() => window.viewerBench.viewer.step('next'));
  await expect.poll(() => spoken(page)).toMatch(/^Moved \d+ ft /);
});

test('playback goes on, keeps the screen on and stops for a move', async ({ page }) => {
  await load(page);
  await page.evaluate(() => {
    const held = { count: 0 };
    Object.assign(window, { held });
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => (held.count++, { release: async () => void held.count-- }) } });
  });
  const locks = (): Promise<number> => page.evaluate(() => (window as unknown as { held: { count: number } }).held.count);
  await page.evaluate((image) => window.viewerBench.open({ image, autoplay: true, speed: 4 }), id(5));
  await until(page, `navigate end ${id(7)} playback`);
  expect(await page.evaluate(() => window.viewerBench.viewer.getState().playing)).toBe(true);
  expect(await locks()).toBe(1);
  expect(await spoken(page)).toBe('Playback started');
  await page.evaluate((to) => window.viewerBench.viewer.moveTo(to), id(30));
  expect(await page.evaluate(() => window.viewerBench.viewer.getPlayback().state)).toBe('paused');
  expect(await locks()).toBe(0);
  await page.evaluate(() => window.viewerBench.viewer.focus());
  await page.keyboard.press('Space');
  const playback = (): Promise<string> => page.evaluate(() => window.viewerBench.viewer.getPlayback().state);
  await expect.poll(playback).toBe('playing');
  await page.keyboard.press('Space');
  await expect.poll(playback).toBe('paused');
  expect(await spoken(page)).toBe('Playback stopped');
});

test('playback leaves out a photo that hangs and goes on behind it', async ({ page, network }) => {
  await open(page, { image: id(5), prefetch: false });
  await until(page, `links ${id(5)}`);
  const asked = network.requests.length;
  network.world.behave('crop', { hang: true, first: 1 });
  const from = await mark(page);
  await page.evaluate(() => {
    const { viewer } = window.viewerBench;
    viewer.setOptions({ prefetch: true });
    viewer.play({ speed: 4 });
  });
  await expect.poll(async () => (await lines(page, from)).filter((line) => line.startsWith('navigate end')).length).toBeGreaterThan(2);
  const [hanging] = network.requests.slice(asked).filter(({ route }) => route === 'crop');
  const left = DRIVE.find(({ properties }) => hanging!.url.includes(properties.filename.split('.')[0]!))!;
  expect(hanging!.outcome).toBe('aborted');
  expect(await lines(page, from)).not.toContain(`image ${left.id}`);
  expect((await lines(page, from)).filter((line) => line.startsWith('error'))).toEqual([]);
  expect(await page.evaluate(() => window.viewerBench.viewer.getPlayback().state)).toBe('playing');
});

const arrows = (page: Page): Promise<{ distance: number; ink: number; right: number; under: string[] }> =>
  page.evaluate(() => {
    const { viewer, internals } = window.viewerBench;
    const { stage } = internals();
    const canvas = stage.element.querySelector('canvas')!;
    const { width, height } = viewer.getView();
    const scale = canvas.width / width;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const isInked = (x: number, y: number): boolean => data[(Math.floor(y * scale) * canvas.width + Math.floor(x * scale)) * 4 + 3]! > 100;
    const frame = stage.element.getBoundingClientRect();
    const boxes = [...viewer.element.shadowRoot!.querySelectorAll('.s'), ...viewer.element.children].flatMap((element) => (element.getClientRects().length ? [{ name: element.className, box: element.getBoundingClientRect() }] : []));
    const under = new Set<string>();
    let [distance, ink, right] = [0, 0, 0];
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        if (!isInked(x, y)) continue;
        ink++;
        right = Math.max(right, x);
        const item = stage.hitTest(x, y)?.item;
        if (item && 'bearing' in item) distance = item.distance ?? 0;
        for (const { name, box } of boxes) {
          if (x + frame.left >= box.left && x + frame.left <= box.right && y + frame.top >= box.top && y + frame.top <= box.bottom) under.add(name);
        }
      }
    }
    return { distance, ink, right, under: [...under] };
  });

const resize = async (page: Page, width: number, height: number): Promise<void> => {
  await page.evaluate(([wide, high]) => Object.assign(document.querySelector<HTMLElement>('#photo')!.style, { width: `${wide}px`, height: `${high}px` }), [width, height]);
  await expect.poll(() => page.evaluate(() => window.viewerBench.viewer.getView().width)).toBe(width);
  await page.waitForTimeout(400);
};

test('the arrows keep clear of the controls while the view turns, in any size', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 700 });
  await open(page, { ui: 'full', image: id(12), poseCorrections: [{ sequenceId: street, hiddenBelow: 80 }] });
  for (const [width, height] of [[640, 360], [390, 700]] as const) {
    await resize(page, width, height);
    let farthest = 0;
    for (const turn of [0, 30, 60, 72, 180, 288, 300, 330]) {
      await page.evaluate((by) => window.viewerBench.viewer.setView({ bearing: 70 + by }), turn);
      await page.waitForTimeout(350);
      const { ink, right, under } = await arrows(page);
      expect(ink, `${width} at ${turn}`).toBeGreaterThan(20);
      expect(under, `${width} at ${turn}`).toEqual([]);
      farthest = Math.max(farthest, right);
    }
    expect(farthest).toBeGreaterThan(width - 80);
  }
});

test('no arrow gets under a control, a range or what a page adds, whichever way one looks', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 700 });
  await open(page, { ui: 'full', controls: { scrubber: true }, image: id(12), poseCorrections: [{ sequenceId: street, hiddenBelow: 80 }] });
  await page.evaluate(() => {
    const badge = document.createElement('div');
    badge.slot = 'bottom-start';
    badge.className = 'badge';
    badge.textContent = 'Main Street, first floor';
    window.viewerBench.viewer.element.append(badge);
  });
  for (const [width, height] of [[960, 400], [640, 360], [390, 700], [330, 250]] as const) {
    await resize(page, width, height);
    for (const turn of [0, 72, 150, 180, 210, 288]) {
      await page.evaluate((by) => window.viewerBench.viewer.setView({ bearing: 70 + by }), turn);
      await page.waitForTimeout(350);
      const { ink, under } = await arrows(page);
      expect(ink, `${width} at ${turn}`).toBeGreaterThan(20);
      expect(under, `${width} at ${turn}`).toEqual([]);
    }
  }
});

test('the controls have a say in how far away the arrows lie', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 700 });
  await open(page, { ui: 'full', image: id(12), poseCorrections: [{ sequenceId: street, hiddenBelow: 80 }] });
  await resize(page, 390, 700);
  const distance = async (): Promise<number> => (await arrows(page)).distance;
  let beside = 0;
  await expect(async () => {
    beside = await distance();
    await page.waitForTimeout(600);
    expect(beside).toBeGreaterThan(0);
    expect(await distance()).toBe(beside);
  }).toPass();
  await page.evaluate(() => window.viewerBench.viewer.setOptions({ ui: 'none' }));
  await expect.poll(distance).toBeLessThan(beside - 0.1);
  await page.evaluate(() => window.viewerBench.viewer.setOptions({ ui: 'full' }));
  await expect.poll(distance).toBeCloseTo(beside, 3);
});

test('a walk takes longer the farther it goes, up to 650 ms, and the arrows turn as long', async ({ page }) => {
  await open(page, { image: id(12), reducedMotion: false, prefetch: false });
  const paces = await page.evaluate(async (targets) => {
    const { viewer, internals } = window.viewerBench;
    const { stage, renderer } = internals();
    Object.defineProperty(renderer, 'strained', { value: false });
    const paces: number[] = [];
    const { setPace } = stage;
    stage.setPace = (time) => (paces.push(time), setPace(time));
    const out: number[] = [];
    for (const to of targets) {
      await viewer.moveTo(to);
      out.push(paces[paces.length - 1]!);
      viewer.setOptions({ reducedMotion: true });
      await viewer.moveTo(targets[1]!);
      out.push(paces[paces.length - 1]!);
      viewer.setOptions({ reducedMotion: false });
    }
    return out;
  }, [id(13), id(12), id(17)]);
  expect([paces[0]! > 435 && paces[0]! < 445, paces[1], paces[4], paces[5]]).toEqual([true, 1, 650, 1]);
});

test('only ground that somebody has measured to be hidden is no ground', async ({ page }) => {
  await open(page, { image: id(12), view: { pitch: -45 } });
  const look = (): Promise<{ source: string; hidden: number; ground: boolean }> =>
    page.evaluate(() => {
      const { viewer } = window.viewerBench;
      const { width, height } = viewer.getView();
      const { hiddenBelow, hiddenBelowSource } = viewer.getImage()!.pose;
      return { source: hiddenBelowSource, hidden: Math.round(hiddenBelow), ground: !!viewer.unproject({ x: width / 2, y: height / 2 })!.ground };
    });
  expect(await look()).toEqual({ source: 'assumed', hidden: 13, ground: true });
  await page.evaluate((sequenceId) => window.viewerBench.viewer.setOptions({ poseCorrections: [{ sequenceId, hiddenBelow: 13 }] }), street);
  await expect.poll(look).toEqual({ source: 'measured', hidden: 13, ground: false });
});
