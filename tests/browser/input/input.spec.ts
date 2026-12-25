import type { CDPSession, Frame, Page } from '@playwright/test';
import { mapilioSource } from '../../../src/shared/mapilio-source.ts';
import type { CoreOptions, ImageDescriptor, ScreenPoint } from '../../../src/types/index.ts';
import { expect, test } from '../../fixtures/network.ts';
import { positionTolerance, readPixel } from '../../fixtures/pictures.ts';
import { sequence } from '../../fixtures/town.ts';

const HOST = 'https://cdn.example.invalid';
const PAGE = '/tests/browser/input/pages/input.html';
const POINT = sequence('main-east').points[0]!;
const CENTRE: ScreenPoint = { x: 320, y: 180 };
const PICTURE: ImageDescriptor = {
  id: String(POINT.id),
  bearing: 68,
  source: {
    ...mapilioSource({ hash: POINT.properties.uploaded_hash, filename: POINT.properties.filename, width: POINT.width, height: POINT.height, imageHost: HOST }),
    throttled: false,
  },
};

test.use({ worldOptions: { images: HOST, fileWidth: 2048 }, hasTouch: true });

type Options = Omit<Partial<CoreOptions>, 'container' | 'transformRequest'>;

async function open(page: Page | Frame, options: Options = {}, below = 0): Promise<void> {
  if ('context' in page) await page.goto(PAGE);
  await page.waitForFunction(() => 'hands' in window);
  await page.evaluate(([image, set, rest]) => window.hands.open(image, set, rest), [PICTURE, options, below] as const);
}

const view = (page: Page | Frame) => page.evaluate(() => window.hands.view());
const rest = (page: Page | Frame) => page.evaluate(() => window.hands.rest());
const under = (page: Page, point: ScreenPoint) => page.evaluate((at) => window.hands.under(at), point);
const told = (page: Page | Frame) => page.evaluate(() => window.hands.log.splice(0));
const scrolled = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

const apart = (a: number[], b: number[]): number => Math.max(Math.abs(((a[0]! - b[0]! + 540) % 360) - 180), Math.abs(a[1]! - b[1]!));

async function drag(page: Page, from: ScreenPoint, to: ScreenPoint, steps = 10): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
}

async function devtools(page: Page): Promise<CDPSession> {
  test.skip(page.context().browser()!.browserType().name() !== 'chromium', 'Only Chromium gives tests fingers, and events with exact times');
  return page.context().newCDPSession(page);
}

async function flick(page: Page, every: number): Promise<void> {
  const session = await devtools(page);
  const start = Date.now() / 1000;
  const send = (type: 'mouseMoved' | 'mousePressed' | 'mouseReleased', time: number, x: number): Promise<unknown> =>
    session.send('Input.dispatchMouseEvent', { type, x, y: 180, timestamp: start + time / 1000, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const sent = [send('mousePressed', 0, 450)];
  for (let time = every; time <= 192; time += every) sent.push(send('mouseMoved', time, 450 - time));
  await Promise.all([...sent, send('mouseReleased', 192, 258)]);
}

async function fingers(page: Page): Promise<(type: 'Start' | 'Move' | 'End', ...points: [x: number, y: number][]) => Promise<void>> {
  const session = await devtools(page);
  return async (type, ...points) => {
    await session.send('Input.dispatchTouchEvent', { type: `touch${type}`, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  };
}

test('the picture follows the pointer at the centre of the view', async ({ page }) => {
  await open(page, { view: { fov: 60 }, inertia: false });
  const before = await view(page);
  const picture = readPixel(await page.evaluate(() => window.hands.pixel()))!;
  const degrees = 180 / Math.PI / before.density;

  await drag(page, { x: 270, y: 150 }, { x: 290, y: 165 });
  const start = await view(page);
  const grabbed = await under(page, { x: 290, y: 165 });
  await page.mouse.move(350, 195, { steps: 12 });
  expect(apart(await under(page, { x: 350, y: 195 }), grabbed)).toBeLessThan(degrees / 2);
  await page.mouse.up();
  await rest(page);
  const after = await view(page);
  expect((after.pitch - start.pitch) / degrees).toBeCloseTo(30, 6);

  const turned = readPixel(await page.evaluate(() => window.hands.pixel()))!;
  expect(before.bearing - after.bearing).toBeGreaterThan(60 * degrees);
  expect(Math.abs((picture.u - turned.u) * 360 - (before.bearing - after.bearing))).toBeLessThan(720 * positionTolerance(4));
  expect(Math.abs((picture.v - turned.v) * 180 - (after.pitch - before.pitch))).toBeLessThan(360 * positionTolerance(4));
  expect(await told(page)).not.toContainEqual(expect.stringContaining('click'));
});

test('a click is one, a drag is none, and a double click zooms in on its place', async ({ page }) => {
  await open(page, { view: { fov: 80 }, inertia: false });
  await page.mouse.move(420, 120);
  await page.mouse.down();
  await page.mouse.move(425, 122);
  await page.mouse.up();
  expect((await told(page)).filter((line) => line.startsWith('click'))).toEqual(['click 425 122 mouse']);
  expect(await view(page)).toMatchObject({ bearing: 68, pitch: 0, fov: 80 });

  await drag(page, { x: 200, y: 100 }, { x: 260, y: 100 });
  await page.mouse.move(200, 100, { steps: 5 });
  await page.mouse.up();
  await rest(page);
  expect((await told(page)).filter((line) => line.startsWith('click'))).toEqual([]);

  const before = await under(page, { x: 420, y: 120 });
  await page.mouse.dblclick(420, 120);
  await rest(page);
  expect((await told(page)).filter((line) => line.startsWith('click'))).toEqual(['click 420 120 mouse', 'click 420 120 mouse']);
  expect((await view(page)).fov).toBeCloseTo(56, 4);
  expect(apart(await under(page, { x: 420, y: 120 }), before)).toBeLessThan(0.01);
});

test('the wheel keeps what is under the pointer', async ({ page }) => {
  await open(page, { view: { fov: 90 } });
  const spot = { x: 500, y: 90 };
  await page.mouse.move(spot.x, spot.y);
  const before = await under(page, spot);
  await page.mouse.wheel(0, -100);
  await rest(page);
  expect((await view(page)).fov).toBeCloseTo(90 * Math.exp(-0.15), 4);
  expect(apart(await under(page, spot), before)).toBeLessThan(0.01);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 100);
  await rest(page);
  const { fov, maxFov } = await view(page);
  expect([fov, maxFov]).toEqual([120, 120]);
});

for (const every of [8, 32]) {
  test(`the view turns on after a release and comes to rest, with a report every ${every} ms`, async ({ page }) => {
    await open(page);
    const before = await view(page);
    await page.evaluate(() => {
      window.hands.core.on('view', ({ moving }) => window.hands.log.push(moving ? 'moving' : 'still'));
    });
    await flick(page, every);
    await expect.poll(async () => (await told(page)).pop()).toBe('still');
    const rested = await view(page);
    const pixels = ((rested.bearing - before.bearing) * Math.PI * before.density) / 180;
    expect(pixels / (192 - 6 + 325)).toBeGreaterThan(0.97);
    expect(pixels / (192 - 6 + 325)).toBeLessThan(1.02);
    await page.waitForTimeout(200);
    expect([await view(page), await told(page)]).toEqual([rested, []]);
  });
}

test('a press stops a view that turns on', async ({ page }) => {
  await open(page);
  await page.mouse.move(300, 200);
  await page.evaluate(() => window.hands.toss());
  const released = (await view(page)).bearing;
  await expect.poll(async () => (await view(page)).bearing).not.toBe(released);
  await page.mouse.down();
  const { bearing } = await view(page);
  await page.waitForTimeout(200);
  expect((await view(page)).bearing).toBe(bearing);
});

for (const how of ['the media feature', 'the option', 'inertia: false', 'a rest before it', 'a rest and a nudge']) {
  test(`nothing turns on after a release with ${how}`, async ({ page }) => {
    if (how === 'the media feature') await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, how === 'the option' ? { reducedMotion: true } : how === 'inertia: false' ? { inertia: false } : {});
    const before = await view(page);
    const nudge = how === 'a rest and a nudge' ? 1 : 0;
    await page.evaluate(([wait, way]) => window.hands.toss(wait, way), [how.startsWith('a rest') ? 70 : 0, nudge] as const);
    await rest(page);
    const pixels = (((await view(page)).bearing - before.bearing) * Math.PI * before.density) / 180;
    expect(pixels).toBeCloseTo(192 + nudge - 6, 6);
  });
}

test('a pinch keeps what is between the fingers and stretches the picture with them', async ({ page }) => {
  await open(page, { view: { fov: 90 }, gesture: 'greedy' });
  const touch = await fingers(page);
  const middle = { x: 340, y: 170 };
  const between = await under(page, middle);
  const before = await view(page);
  await touch('Start', [300, 170]);
  await touch('Start', [300, 170], [380, 170]);
  for (let i = 1; i <= 10; i++) await touch('Move', [300 - 4 * i, 170], [380 + 4 * i, 170]);
  await rest(page);
  const after = await view(page);
  expect(after.density / before.density).toBeCloseTo(2, 2);
  expect(apart(await under(page, middle), between)).toBeLessThan((0.5 * 180) / Math.PI / after.density);
  await touch('End');
  await rest(page);
  expect((await view(page)).fov).toBeCloseTo(after.fov, 6);
  expect(await told(page)).toEqual([]);
});

test('a finger drags and taps', async ({ page }) => {
  await open(page, { gesture: 'greedy', inertia: false });
  const touch = await fingers(page);
  await touch('Start', [300, 200]);
  await touch('End');
  expect(await told(page)).toEqual(['click 300 200 touch']);
  await touch('Start', [300, 200]);
  for (let i = 1; i <= 6; i++) await touch('Move', [300 + 10 * i, 200 - 10 * i]);
  await touch('End');
  await rest(page);
  const { bearing, pitch } = await view(page);
  expect(bearing).toBeLessThan(65);
  expect(pitch).toBeLessThan(-3);
  expect(await told(page)).toEqual([]);
});

test('a finger that was down when the viewer left the page is forgotten', async ({ page }) => {
  await open(page, { gesture: 'greedy', inertia: false });
  const touch = await fingers(page);
  await touch('Start', [300, 200]);
  const photo = await page.evaluateHandle(() => document.getElementById('photo')!);
  await photo.evaluate((element) => element.remove());
  await rest(page);
  await touch('End');
  await rest(page);
  await photo.evaluate((element) => document.body.prepend(element));
  await rest(page);
  await touch('Start', [300, 200]);
  await touch('End');
  expect(await told(page)).toEqual(['click 300 200 touch']);
  const before = await view(page);
  await touch('Start', [300, 200]);
  for (let i = 1; i <= 10; i++) await touch('Move', [300 - 10 * i, 200]);
  await touch('End');
  await rest(page);
  const after = await view(page);
  expect(((after.bearing - before.bearing) * Math.PI * before.density) / 180).toBeCloseTo(90, 6);
  expect(after.fov).toBe(before.fov);
});

test('events from a script drag and tap as well', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', ({ message }) => errors.push(message));
  await open(page, { inertia: false });
  await page.evaluate(() => {
    const { mouse } = window.hands;
    mouse('down', 300);
    for (let x = 290; x >= 200; x -= 10) mouse('move', x);
    mouse('up', 200);
    mouse('down', 300);
    mouse('up', 300);
  });
  await rest(page);
  const { bearing, density } = await view(page);
  expect(((bearing - 68) * Math.PI * density) / 180).toBeCloseTo(94, 6);
  expect([errors, await told(page)]).toEqual([[], ['click 300 180 mouse']]);
});

test('keys act on the stage and nowhere else', async ({ page }) => {
  await open(page, {}, 3000);
  await page.keyboard.press('PageDown');
  await expect.poll(() => scrolled(page)).toBeGreaterThan(100);
  await page.evaluate(() => scrollTo(0, 0));
  expect([await told(page), (await view(page)).bearing]).toEqual([[], 68]);

  await page.evaluate(() => {
    const { stage, log } = window.hands;
    addEventListener('keydown', ({ key }) => log.push(`page ${key}`));
    const button = document.createElement('button');
    button.textContent = 'x';
    button.onclick = () => log.push('button');
    stage.append(button);
    button.focus();
  });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  expect([await told(page), (await view(page)).bearing]).toEqual([['page ArrowRight', 'page  ', 'button'], 68]);

  await page.evaluate(() => window.hands.stage.focus());
  await page.keyboard.press('ArrowRight');
  await rest(page);
  expect((await view(page)).bearing).toBeCloseTo(83, 6);
  await page.keyboard.press('Shift+ArrowUp');
  await rest(page);
  expect((await view(page)).pitch).toBeCloseTo(15, 6);
  await page.keyboard.press('+');
  await rest(page);
  expect((await view(page)).fov).toBeCloseTo(70, 6);
  await page.keyboard.press('Home');
  await rest(page);
  expect(await view(page)).toMatchObject({ bearing: 68, pitch: 0, fov: 100 });
  for (const key of ['PageDown', 'ArrowUp', 'Space', '?']) await page.keyboard.press(key);
  expect((await told(page)).filter((line) => line !== 'page Shift')).toEqual(['key next', 'key stepForward', 'key togglePlay', 'key help']);
  await page.keyboard.press('q');
  await page.keyboard.press('End');
  expect(await told(page)).toEqual(['page q', 'page End']);
  await expect.poll(() => scrolled(page)).toBeGreaterThan(1000);
});

test('the key map in force can be read and changed', async ({ page }) => {
  await open(page);
  const maps = await page.evaluate(() => {
    const { core, stage } = window.hands;
    stage.focus();
    const before = core.getKeyMap();
    core.setOptions({ keyboard: { next: ['n'], help: false } });
    return [before, core.getKeyMap()].map(({ next, help, prev }) => ({ next, help, prev }));
  });
  expect(maps).toEqual([
    { next: ['PageDown'], help: ['?'], prev: ['PageUp'] },
    { next: ['n'], help: false, prev: ['PageUp'] },
  ]);
  for (const key of ['n', '?', 'PageDown', 'PageUp']) await page.keyboard.press(key);
  expect(await told(page)).toEqual(['key next', 'key prev']);
});

test('on a page that scrolls the wheel scrolls it, and zooms with Ctrl', async ({ page }) => {
  await open(page, {}, 3000);
  await page.mouse.move(CENTRE.x, CENTRE.y);
  await told(page);
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, 30);
  await expect.poll(() => scrolled(page)).toBe(90);
  expect((await told(page)).filter((line) => line.startsWith('hint'))).toEqual(['hint wheel']);
  expect((await view(page)).fov).toBe(100);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await rest(page);
  expect((await view(page)).fov).toBeCloseTo(100 * Math.exp(-0.18), 4);
  expect(await scrolled(page)).toBe(90);
});

test('on a page that scrolls one finger scrolls it or turns, and two tilt', async ({ page }) => {
  await open(page, { inertia: false }, 3000);
  const touch = await fingers(page);
  await touch('Start', [300, 300]);
  for (let i = 1; i <= 8; i++) await touch('Move', [300, 300 - 12 * i]);
  await touch('End');
  await rest(page);
  expect(await scrolled(page)).toBeGreaterThan(40);
  expect(await told(page)).toEqual(['hint touch']);
  expect(await view(page)).toMatchObject({ bearing: 68, pitch: 0 });

  await page.evaluate(() => scrollTo(0, 0));
  await touch('Start', [300, 300]);
  for (let i = 1; i <= 8; i++) await touch('Move', [300 - 12 * i, 300 - 4 * i]);
  await touch('End');
  await rest(page);
  const turned = await view(page);
  expect(turned.bearing).toBeGreaterThan(75);
  expect(turned.pitch).toBe(0);

  expect([await scrolled(page), await told(page)]).toEqual([0, []]);

  await touch('Start', [250, 300]);
  await touch('Start', [250, 300], [350, 300]);
  for (let i = 1; i <= 8; i++) await touch('Move', [250, 300 - 12 * i], [350, 300 - 12 * i]);
  await touch('End');
  await rest(page);
  expect((await view(page)).pitch).toBeLessThan(-10);
  expect([await scrolled(page), await told(page)]).toEqual([0, []]);
});

test('a viewer in a frame leaves the wheel to the page around it', async ({ page }) => {
  await page.goto(PAGE);
  await page.evaluate((src) => {
    const frame = document.createElement('iframe');
    Object.assign(frame, { src, width: 640, height: 360 });
    frame.style.border = '0';
    document.body.replaceChildren(frame);
    document.body.style.height = '3000px';
  }, PAGE);
  await expect.poll(() => page.frames().length).toBe(2);
  const frame = page.frames()[1]!;
  await open(frame);
  await page.mouse.move(CENTRE.x, CENTRE.y);
  await page.mouse.wheel(0, 60);
  await expect.poll(() => scrolled(page)).toBe(60);
  expect((await told(frame)).filter((line) => line.startsWith('hint'))).toEqual(['hint wheel']);
  await frame.evaluate(() => window.hands.core.setOptions({ gesture: 'greedy' }));
  await page.mouse.wheel(0, 100);
  await rest(frame);
  expect((await view(frame)).fov).toBeCloseTo(100 * Math.exp(0.15), 4);
  expect(await scrolled(page)).toBe(60);
});

const pages: [name: string, css: string, taken: boolean, around?: 'box' | 'slot'][] = [
  ['nothing said', '', false],
  ['a body that is locked', 'body { overflow: hidden }', true],
  ['a root that is locked', 'html { overflow: hidden }', true],
  ['a root that scrolls around a locked body', 'html { overflow-y: scroll } body { overflow: hidden }', false],
  ['a root that scrolls around a clipped body', 'html { overflow-y: auto } body { overflow: clip }', false],
  ['a body that scrolls in a locked root', 'html { height: 100%; overflow: hidden } body { height: 100%; overflow: auto }', false],
  ['a body that scrolls in a root that could', 'html, body { height: 100%; overflow: auto }', false],
  ['a box that scrolls', '#around { height: 500px; overflow: auto }', false, 'box'],
  ['a component that scrolls what it is given', '', false, 'slot'],
];

for (const [name, css, taken, around] of pages) {
  test(`auto ${taken ? 'takes' : 'leaves'} the wheel on a page with ${name}`, async ({ page }) => {
    await open(page, {}, 3000);
    const mode = await page.evaluate(
      async ([css, around]) => {
        const style = document.createElement('style');
        style.textContent = css;
        document.head.append(style);
        if (around) {
          const box = document.createElement('div');
          box.id = 'around';
          box.append(...document.body.children);
          document.body.append(box);
          if (around === 'slot') {
            const scroller = document.createElement('div');
            Object.assign(scroller.style, { height: '500px', overflow: 'auto' });
            scroller.append(document.createElement('slot'));
            box.attachShadow({ mode: 'open' }).append(scroller);
          }
        }
        await window.hands.rest();
        window.hands.core.setOptions({});
        return window.hands.stage.style.touchAction;
      },
      [css, around] as const,
    );
    expect(mode).toBe(taken ? 'none' : 'pan-y');
    const top = () => page.evaluate(() => Math.round(window.hands.stage.getBoundingClientRect().top));
    await page.mouse.move(CENTRE.x, CENTRE.y);
    await page.mouse.wheel(0, 60);
    if (!taken) await expect.poll(top).toBe(-60);
    await rest(page);
    expect([await top(), (await view(page)).fov]).toEqual(taken ? [0, 100 * Math.exp(0.09)] : [-60, 100]);
  });
}

test('the guard follows the size of the viewer', async ({ page }) => {
  await open(page, {}, 3000);
  const modes = await page.evaluate(async () => {
    const { stage } = window.hands;
    const photo = document.getElementById('photo')!;
    const seen = [stage.style.touchAction];
    for (const height of ['100vh', '50vh']) {
      photo.style.height = height;
      await window.hands.rest();
      seen.push(stage.style.touchAction);
    }
    return seen;
  });
  expect(modes).toEqual(['pan-y', 'none', 'pan-y']);
});

test('what scrolls on the stage gets the wheel', async ({ page }) => {
  await open(page, { gesture: 'greedy' });
  await page.evaluate(() => {
    const list = document.createElement('div');
    list.id = 'list';
    Object.assign(list.style, { position: 'absolute', left: '100px', top: '100px', width: '80px', height: '80px', overflow: 'auto' });
    const words = document.createElement('p');
    words.style.height = '900px';
    list.append(words);
    window.hands.stage.append(list);
  });
  await page.mouse.move(130, 130);
  await page.mouse.wheel(0, 100);
  await expect.poll(() => page.evaluate(() => Math.round(document.getElementById('list')!.scrollTop))).toBe(100);
  await rest(page);
  expect((await view(page)).fov).toBe(100);
  await page.mouse.move(300, 130);
  await page.mouse.wheel(0, 100);
  await rest(page);
  expect((await view(page)).fov).toBeCloseTo(100 * Math.exp(0.15), 4);
});

for (const tag of ['div', 'canvas']) {
  test(`a <${tag}> on the stage keeps its press, and the pointer over it is not over the picture`, async ({ page }) => {
    await open(page);
    await page.evaluate((tag) => {
      const { stage, log } = window.hands;
      const pin = document.createElement(tag);
      Object.assign(pin.style, { position: 'absolute', left: '100px', top: '100px', width: '40px', height: '40px' });
      pin.onclick = () => log.push('pin');
      stage.append(pin);
    }, tag);
    await page.mouse.move(60, 120);
    await expect.poll(() => told(page)).toEqual(['hover 60 120']);
    await page.mouse.move(120, 120);
    await expect.poll(() => told(page)).toEqual(['leave']);
    await page.mouse.down();
    await page.mouse.move(125, 120);
    await page.mouse.up();
    expect(await told(page)).toEqual(['pin']);
    await page.mouse.move(120, 120);
    await page.mouse.down();
    await page.mouse.move(300, 120, { steps: 5 });
    await page.mouse.up();
    expect((await view(page)).bearing).toBe(68);
    await page.mouse.move(310, 120);
    await expect.poll(async () => (await told(page)).pop()).toBe('hover 310 120');
    await page.mouse.move(310, 500);
    await expect.poll(() => told(page)).toEqual(['leave']);
  });
}

test('a drag goes on outside of the viewer and selects nothing', async ({ page }) => {
  await open(page, { inertia: false }, 100);
  await page.evaluate(() => document.body.append('Some words below the picture'));
  await drag(page, { x: 320, y: 300 }, { x: 420, y: 480 }, 8);
  const { bearing, pitch } = await view(page);
  expect(bearing).toBeLessThan(60);
  expect(pitch).toBeGreaterThan(10);
  await page.mouse.up();
  expect(await page.evaluate(() => String(getSelection()))).toBe('');
  await page.mouse.move(330, 300);
  await rest(page);
  expect((await view(page)).bearing).toBe(bearing);
});

test('a destroyed viewer leaves the page alone', async ({ page }) => {
  await open(page, { gesture: 'greedy' }, 3000);
  await drag(page, { x: 320, y: 180 }, { x: 360, y: 180 }, 4);
  await page.evaluate(() => window.hands.core.destroy());
  await page.mouse.move(400, 180);
  await page.mouse.up();
  await page.mouse.wheel(0, 50);
  await expect.poll(() => scrolled(page)).toBe(50);
});
