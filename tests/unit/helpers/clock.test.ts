import assert from 'node:assert/strict';
import { test } from 'node:test';
import { World } from '../../fixtures/world.ts';
import { closest } from '../../fixtures/town.ts';
import { Clock } from '../../helpers/clock.ts';
import type { ClockWindow } from '../../helpers/clock.ts';

const point = closest('main-east');
const frame = { x0: 0, y0: 0, x1: point.width, y1: point.height };

test('timers run in the order they are due, and in the order they were set', () => {
  const clock = new Clock();
  const seen: string[] = [];
  clock.window.setTimeout(() => seen.push('late'), 20);
  clock.window.setTimeout(() => seen.push('first'), 10);
  clock.window.setTimeout((name: string) => seen.push(name), 10, 'second');
  clock.advance(9);
  assert.deepEqual(seen, []);
  clock.advance(11);
  assert.deepEqual(seen, ['first', 'second', 'late']);
  assert.deepEqual(clock.pending, { timeouts: 0, intervals: 0, frames: 0 });
});

test('a callback sees the time it was due at, and what it sets runs in the same call', () => {
  const clock = new Clock({ start: 500, date: 7000 });
  const seen: number[][] = [];
  const note = (): number => seen.push([clock.window.performance.now(), clock.window.Date.now()]);
  clock.window.setTimeout(() => {
    note();
    clock.window.setTimeout(note, 0);
    clock.window.setTimeout(note, 5);
  }, 30);
  clock.advance(40);
  assert.deepEqual(seen, [[530, 7030], [530, 7030], [535, 7035]]);
  assert.equal(clock.now, 540);
});

test('cleared timers and frames do not run', () => {
  const clock = new Clock();
  const fail = (): never => assert.fail('was cleared');
  const { window } = clock;
  window.clearTimeout(window.setTimeout(fail, 1));
  window.clearInterval(window.setInterval(fail, 1));
  window.cancelAnimationFrame(window.requestAnimationFrame(fail));
  window.clearTimeout(undefined);
  const second = window.setTimeout(fail, 5);
  window.setTimeout(() => window.clearTimeout(second), 5 - 1);
  clock.advance(100);
});

test('an interval runs until it is cleared', () => {
  const clock = new Clock();
  let count = 0;
  const id = clock.window.setInterval(() => {
    if (++count === 4) clock.window.clearInterval(id);
  }, 10);
  clock.advance(35);
  assert.equal(count, 3);
  clock.advance(100);
  assert.equal(count, 4);
});

test('frames fall on a grid and come after the timers of the same moment', () => {
  const clock = new Clock({ start: 160 });
  const seen: string[] = [];
  const draw = (at: number): void => {
    seen.push(`frame ${at}`);
    clock.window.requestAnimationFrame(draw);
  };
  clock.window.requestAnimationFrame(draw);
  clock.window.setTimeout(() => seen.push('timer'), 16);
  clock.frame();
  assert.equal(clock.now, 176);
  assert.deepEqual(seen, ['timer', 'frame 176']);
  clock.advance(10);
  clock.frame();
  assert.deepEqual(seen.slice(2), ['frame 192']);
  clock.frame(3);
  assert.equal(clock.now, 240);
  assert.equal(seen.length, 6);
});

test('a frame asked for by a timer at the moment of a frame is still drawn then', () => {
  const clock = new Clock({ start: 160 });
  let drawn = 0;
  clock.window.setTimeout(() => clock.window.requestAnimationFrame((at) => (drawn = at)), 16);
  clock.frame();
  assert.equal(drawn, 176);
  clock.window.requestAnimationFrame((at) => (drawn = at));
  clock.advance(15);
  assert.equal(drawn, 176);
  clock.advance(1);
  assert.equal(drawn, 192);
});

test('a page in the background draws no frame', () => {
  const clock = new Clock();
  let drawn = 0;
  clock.drawing = false;
  clock.window.requestAnimationFrame(() => drawn++);
  clock.frame(5);
  assert.equal(drawn, 0);
  clock.drawing = true;
  clock.frame();
  assert.equal(drawn, 1);
});

test('a timer that sets itself without end is stopped', () => {
  const clock = new Clock();
  const again = (): void => void clock.window.setTimeout(again, 0);
  again();
  assert.throws(() => clock.advance(1), /again and again/);
});

test('time does not run backwards or inside itself', () => {
  const clock = new Clock();
  assert.throws(() => clock.advance(-1), RangeError);
  assert.throws(() => clock.advance(Infinity), RangeError);
  clock.window.setTimeout(() => clock.advance(1), 1);
  assert.throws(() => clock.advance(5), /already running/);
  clock.advance(5);
});

test('run follows promises from timer to timer', async () => {
  const clock = new Clock();
  const seen: number[] = [];
  const wait = (ms: number): Promise<void> => new Promise((resolve) => clock.window.setTimeout(resolve, ms));
  const work = (async () => {
    for (let i = 0; i < 3; i++) {
      await wait(10);
      seen.push(clock.now);
    }
  })();
  await clock.run(25);
  assert.deepEqual(seen, [1010, 1020]);
  await clock.run(5);
  await work;
  assert.deepEqual(seen, [1010, 1020, 1030]);
});

test('runUntilIdle stops when nothing is left but intervals', async () => {
  const clock = new Clock();
  let beats = 0;
  clock.window.setInterval(() => beats++, 10);
  clock.window.setTimeout(() => clock.window.requestAnimationFrame(() => undefined), 50);
  assert.equal(await clock.runUntilIdle(), 56);
  assert.equal(beats, 5);
  clock.window.setTimeout(() => undefined, 2000);
  await assert.rejects(clock.runUntilIdle(1000), /Not idle after 1000 ms: 1 timeouts/);
});

test('requests of the network fixture are answered while time stands still', async () => {
  const world = new World({ fileWidth: 512 });
  const clock = new Clock({ fetch: world.fetch });
  const bodies: number[] = [];
  const load = async (url: string): Promise<void> => {
    const response = await clock.window.fetch(url);
    bodies.push((await (await response.blob()).arrayBuffer()).byteLength);
  };
  void load(world.cropUrl(point, frame, 1024));
  void load(world.fileUrl(point));
  await clock.settle();
  assert.equal(bodies.length, 2);
  assert.ok(bodies.every((size) => size > 100));
  assert.equal(clock.now, 1000);
  world.assertNoStrays();
});

test('a delay of the network fixture passes on the clock', async () => {
  const world = new World();
  world.behave('crop', { delay: 300 });
  const clock = new Clock({ fetch: world.fetch });
  let answered = 0;
  void clock.window.fetch(world.cropUrl(point, frame, 1024)).then(() => (answered = clock.now));
  await clock.run(299);
  assert.equal(answered, 0);
  assert.equal(world.inFlight(), 1);
  await clock.run(1);
  assert.equal(answered, 1300);
  assert.equal(world.inFlight(), 0);
});

test('an aborted request leaves no timer behind', async () => {
  const world = new World();
  world.behave('crop', { delay: 300 });
  const clock = new Clock({ fetch: world.fetch });
  const controller = new AbortController();
  const response = clock.window.fetch(world.cropUrl(point, frame, 1024), { signal: controller.signal });
  assert.equal(clock.pending.timeouts, 1);
  controller.abort();
  await assert.rejects(response, { name: 'AbortError' });
  assert.equal(clock.pending.timeouts, 0);
  assert.equal(world.requests[0]!.outcome, 'aborted');
});

test('the global timer is untouched after a request', async () => {
  const before = globalThis.setTimeout;
  const clock = new Clock({
    fetch: () => {
      throw new Error('broken');
    },
  });
  assert.throws(() => clock.window.fetch('https://host.example.invalid/'), /broken/);
  assert.equal(globalThis.setTimeout, before);
  clock.serve(null);
  await assert.rejects(clock.window.fetch('https://host.example.invalid/'), TypeError);
});

test('the window takes further members and stands in for a whole one', () => {
  const clock = new Clock({ window: { devicePixelRatio: 2 } });
  const part: ClockWindow = clock.window;
  const whole: Window = clock.asWindow();
  assert.equal(clock.window.devicePixelRatio, 2);
  assert.equal(whole.devicePixelRatio, 2);
  assert.equal(whole.performance.now(), part.performance.now());
});

test('a real window fits the same type', () => {
  const take = (window: ClockWindow): ClockWindow => window;
  const fits = (window: Window & typeof globalThis): ClockWindow => take(window);
  assert.equal(typeof fits, 'function');
});
