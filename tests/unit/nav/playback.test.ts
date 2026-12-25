import assert from 'node:assert/strict';
import { test } from 'node:test';
import { angleDiff } from '../../../src/shared/angles.ts';
import { viewerError } from '../../../src/shared/errors.ts';
import type { ImageryProvider, ImageStub, NavLink, PlaybackSpeed, ProviderNode, ViewerOptions } from '../../../src/types/index.ts';
import { sequence } from '../../fixtures/town.ts';
import { mockProvider, townWorld } from '../../helpers/mock-world.ts';
import { createNavigator } from '../../../src/nav/controller.ts';
import { bindGraph } from '../../../src/nav/graph.ts';
import { FakeHost, last, settle } from './host.ts';
import { at, capabilities, east, nodeOf, setup, toward, type Setup } from './line.ts';
import { addCell, byCell, graphFrom, secondsAfter, stub } from './world.ts';

interface Trace {
  images: [ms: number, id: string][];
  states: string[];
}

function trace({ host }: Pick<Setup, 'host'>): Trace {
  const found: Trace = { images: [], states: [] };
  const from = host.clock.now;
  host.listener = (type) => {
    if (type === 'image') found.images.push([Math.round(host.clock.now - from), last(host.of('image')).image.id]);
    if (type === 'playback') {
      const { state, buffering } = last(host.of('playback'));
      found.states.push(buffering ? `${state} buffering` : state);
    }
  };
  return found;
}

const road = (step: number, count = 30): ImageStub[] =>
  Array.from({ length: count }, (_, i) => stub(`e${i}`, i * step, 0, { sequenceId: 'e', capturedAt: secondsAfter(i) }));

const gaps = ({ images }: Trace): number[] => images.slice(1).map(([ms], i) => ms - images[i]![0]);

const throttled = (stubs: ImageStub[]): Partial<ImageryProvider> => ({
  getImage: async (id) => {
    const node = nodeOf(stubs.find((item) => item.id === id)!);
    return { ...node, source: { ...node.source, throttled: true } };
  },
});

const served = (links: Record<string, NavLink[]>, travelBearing: number | null = 90): Partial<ImageryProvider> => ({
  capabilities: { ...capabilities, links: 'server' },
  getLinks: async (id) => ({ links: links[id] ?? [], alternates: [] }),
  getImage: async (id) => nodeOf(east.find((item) => item.id === id)!, { travelBearing }),
});

const slowly = (id: string): Partial<ImageryProvider> => ({
  getImage: async (asked, options) => {
    if (asked === id && options?.priority === 'low') throw viewerError('network');
    return nodeOf(east.find((item) => item.id === asked)!);
  },
});

const failing = ({ host }: Setup, load: (id: string) => Promise<void>): void => {
  const { preload, show } = host;
  host.preload = async (node, options) => {
    await load(node.id);
    return preload.call(host, node, options);
  };
  host.show = async (node, options) => {
    await load(node.id);
    return show.call(host, node, options);
  };
};

const cancels = ({ host }: Setup): string[] => host.of('navigate').filter(({ phase }) => phase === 'cancel').map(({ to, error }) => `${to} ${error!.code}`);

const names = (from: number, to: number): string[] => Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => `e${from + (to > from ? i : -i)}`);

const playing = (nav: Setup['nav']): boolean => nav.getPlayback().state === 'playing';

test('images follow each other at the pace of a car, faster at a higher speed', async () => {
  for (const [speed, pace] of [
    [1, 1250],
    [2, 625],
    [4, 313],
  ] as const) {
    const line = await at('e5', east);
    const seen = trace(line);
    line.nav.play({ speed });
    await line.host.clock.run(6000);
    assert.deepEqual(seen.images.map(([, id]) => id), names(6, 5 + seen.images.length));
    assert.ok(gaps(seen).every((gap) => Math.abs(gap - pace) <= 1), `${gaps(seen)}`);
    assert.equal(seen.images[0]![0], Math.ceil(pace));
    assert.deepEqual(seen.states, ['playing']);
    const moves = line.host.of('navigate').slice(2);
    assert.ok(moves.every(({ cause }) => cause === 'playback'));
    assert.ok(line.host.shows.slice(1).every(({ options }) => options.transition === 'cut' && options.keepView));
    assert.deepEqual([line.host.busy[2], last(line.host.busy)], [true, true]);
    assert.ok(line.host.busy.slice(2).every(Boolean));
    line.nav.pause();
    assert.equal(last(line.host.busy), false);
    const { length } = seen.images;
    await line.host.clock.run(5000);
    assert.equal(seen.images.length, length);
    assert.deepEqual(line.host.clock.pending, { timeouts: 0, intervals: 0, frames: 0 });
  }
});

test('no image is shown longer than one waits', async () => {
  const far = await at('e2', road(30));
  const seen = trace(far);
  far.nav.play();
  await far.host.clock.run(7501);
  assert.deepEqual(gaps(seen), [1500, 1500, 1500, 1500]);
  const wide = await at('e0', east, served(Object.fromEntries(names(0, 28).map((id, i) => [id, [{ ...toward(`e${i + 1}`, 90, 'next'), distance: 100 }]]))));
  const slow = trace(wide);
  wide.nav.play({ speed: 4 });
  await wide.host.clock.run(6001);
  assert.deepEqual(slow.images, [[1500, 'e1'], [3000, 'e2'], [4500, 'e3'], [6000, 'e4']]);
});

test('the speed over the ground is kept however close the images lie', async () => {
  for (const metres of [1, 3, 10]) {
    for (const [host, usual] of [
      [{}, 160],
      [throttled(road(metres, 400)), 250],
    ] as const) {
      for (const speed of [1, 2, 4] as const) {
        const line = await at('e5', road(metres, 400), host);
        const seen = trace(line);
        line.nav.play({ speed });
        await line.host.clock.run(6000);
        const places = seen.images.map(([ms, id]) => [ms, (Number(id.slice(1)) - 5) * metres] as const);
        const [ms, place] = last(places);
        assert.ok(Math.abs(place / ms - (8 * speed) / 1000) < 0.0002 * speed, `${metres} m, ${speed}x: ${place} m in ${ms} ms`);
        const needed = (usual * 8 * speed) / 1000;
        const steps = places.slice(1).map(([, to], i) => to - places[i]![1]);
        assert.ok(steps.slice(2).every((step) => step >= needed && step <= needed + 2 * metres), `${metres} m, ${speed}x: ${steps}`);
        line.nav.destroy();
      }
    }
  }
});

test('images that are loaded already are shown before any are left out', async () => {
  const line = await at('e5', road(3));
  await settle();
  const seen = trace(line);
  line.nav.play({ speed: 4 });
  await line.host.clock.run(500);
  assert.deepEqual(seen.images, [[120, 'e6'], [307, 'e8'], [495, 'e10']]);
});

test('images that come late put the next ones further apart, and closer again after a while', async () => {
  const long = road(3, 900);
  const line = await at('e0', long, throttled(long));
  line.host.loadTime = 2400;
  const seen = trace(line);
  line.nav.play({ speed: 4 });
  await line.host.clock.run(20_000);
  const steps = (): number[] => seen.images.slice(1).map(([, id], i) => (Number(id.slice(1)) - Number(seen.images[i]![1].slice(1))) * 3);
  const widest = Math.max(...steps());
  assert.ok(widest >= 21 && widest <= 40, `${steps()}`);
  line.host.loadTime = 100;
  await line.host.clock.run(5000);
  const { length } = seen.states;
  await line.host.clock.run(40_000);
  assert.equal(last(steps()), 9);
  assert.equal(seen.states.length, length);
});

test('an image that was loaded before the start says nothing about the pace of the line', async () => {
  const long = road(3, 900);
  const line = await at('e0', long, throttled(long));
  await settle();
  assert.ok(line.host.loaded.has('e1'));
  line.host.loadTime = 1500;
  const seen = trace(line);
  line.nav.play({ speed: 4 });
  await line.host.clock.run(12_000);
  assert.ok(seen.states.filter((state) => state.endsWith('buffering')).length <= 2, `${seen.states}`);
});

test('no more is loaded ahead than the host has room for', async () => {
  const line = await at('e5', east);
  line.host.space = [2, 1];
  line.host.preloads.length = 0;
  line.nav.play({ speed: 4 });
  await settle();
  assert.deepEqual(line.host.preloads.map(({ id }) => id), ['e7']);
  await line.host.clock.run(320);
  assert.deepEqual(line.host.preloads.map(({ id }) => id), ['e7', 'e7', 'e8']);
});

test('playback asks for an image only in passing, a step does not', async () => {
  const line = await at('e5', east);
  line.nav.play();
  await line.host.clock.run(1300);
  line.nav.pause();
  await line.nav.step('next');
  assert.deepEqual(line.host.shows.slice(1).map(({ options }) => options.isPassing), [true, false]);
});

test('a pause and a hidden page do not count as images that come late', async () => {
  const line = await at('e0', road(3, 300), throttled(road(3, 300)));
  const seen = trace(line);
  line.nav.play({ speed: 4 });
  await line.host.clock.run(3000);
  line.nav.pause();
  await line.host.clock.run(10_000);
  line.nav.play();
  await line.host.clock.run(3000);
  line.host.hide(true);
  await line.host.clock.run(10_000);
  line.host.hide(false);
  await line.host.clock.run(3000);
  const places = seen.images.map(([, id]) => Number(id.slice(1)));
  assert.ok(places.slice(1).every((place, i) => place - places[i]! <= 3), `${places}`);
});

test('a corner is not hidden by leaving images out, nor is a gap jumped over', async () => {
  const spots = [...Array.from({ length: 21 }, (_, i) => [i * 2, 0] as const), ...Array.from({ length: 20 }, (_, i) => [40, (i + 1) * 2] as const)];
  const corner = spots.map(([x, y], i) => stub(`e${i}`, x, y, { sequenceId: 'e', capturedAt: secondsAfter(i) }));
  const line = await at('e0', corner, throttled(corner));
  line.host.loadTime = 5000;
  const seen = trace(line);
  line.nav.play({ speed: 4 });
  await line.host.clock.run(60_000);
  const shown = [[0, 0] as const, ...seen.images.map(([, id]) => spots[Number(id.slice(1))]!)];
  assert.deepEqual(last(shown), [40, 40]);
  const cut = shown.slice(1).map(([x, y], i) => Math.min(40 - shown[i]![0], y));
  assert.ok(Math.max(...cut) <= 6, `${shown.join(' ')}`);
  const long = shown.slice(1).map(([x, y], i) => Math.hypot(x - shown[i]![0], y - shown[i]![1]));
  assert.ok(Math.max(...long) <= 40);
});

test('the list of a sequence shows the way where the provider keeps the links', async () => {
  const stubs = road(3, 60).filter((_, i) => i < 30 || i > 45);
  const asked: string[] = [];
  const line = await at('e0', stubs, {
    ...throttled(stubs),
    capabilities: { ...capabilities, links: 'server' },
    getSequence: async () => ({ sequenceId: 'e', frames: stubs }),
    getLinks: async (id) => {
      asked.push(id);
      const next = stubs[stubs.findIndex((item) => item.id === id) + 1];
      return { links: next ? [{ ...toward(next.id, 90, 'next'), distance: (Number(next.id.slice(1)) - Number(id.slice(1))) * 3 }] : [], alternates: [] };
    },
  }, { bound: false });
  const seen = trace(line);
  line.nav.play({ speed: 4 });
  await line.host.clock.run(2000);
  assert.deepEqual(seen.images.slice(1, 5).map(([, id]) => id), ['e4', 'e7', 'e10', 'e13']);
  assert.ok(asked.every((id) => ['e0', 'e1', 'e29'].includes(id) || seen.images.some(([, shown]) => shown === id)), `${asked}`);
  await line.host.clock.run(4000);
  assert.deepEqual(seen.images.slice(9, 13).map(([, id]) => id), ['e28', 'e29', 'e46', 'e49']);
});

test('another speed shows what is loaded at the new pace, and goes on behind it with other distances', async () => {
  const line = await at('e0', road(3, 200), throttled(road(3, 200)));
  const seen = trace(line);
  line.nav.play();
  await line.host.clock.run(1200);
  const loaded = [...line.host.loads];
  line.nav.play({ speed: 4 });
  await line.host.clock.run(3000);
  const ids = seen.images.map(([, id]) => id);
  const nearest = loaded.length - 1;
  assert.deepEqual(ids.slice(0, nearest), names(1, nearest));
  assert.deepEqual(line.host.loads.slice(loaded.length, loaded.length + 2), [`e${nearest + 3}`, `e${nearest + 6}`]);
  assert.equal(new Set(line.host.loads).size, line.host.loads.length);
});

test('a step by hand to an image that would be left out does not stop playback', async () => {
  const line = await at('e0', road(3, 100), throttled(road(3, 100)));
  const seen = trace(line);
  line.nav.play({ speed: 4 });
  await line.host.clock.run(900);
  const from = Number(line.nav.getImage()!.id.slice(1));
  await line.nav.step('next');
  assert.equal(line.nav.getImage()!.id, `e${from + 1}`);
  assert.equal(playing(line.nav), true);
  await line.host.clock.run(1000);
  const steps = seen.images.slice(1).map(([, id], i) => Number(id.slice(1)) - Number(seen.images[i]![1].slice(1)));
  assert.ok(steps.every((step) => step > 0 && step <= 3), `${steps}`);
});

test('the nearest images are decoded, of the others only the file is loaded', async () => {
  const line = await at('e5', east);
  line.host.space = [Infinity, 1];
  line.host.preloads.length = 0;
  line.nav.play({ speed: 4 });
  await settle();
  const ahead = line.host.preloads.map(({ id, isFile }) => `${id}${isFile ? ' file' : ''}`);
  assert.deepEqual(ahead, ['e7 file', 'e8 file', 'e9 file', 'e10 file', 'e11 file', 'e12 file', 'e13 file']);
  line.host.preloads.length = 0;
  await line.host.clock.run(320);
  assert.deepEqual(line.host.preloads.map(({ id, isFile }) => [id, isFile]), [['e7', false], ['e14', true]]);
});

test('slow loads slow playback down where nothing is loaded ahead', async () => {
  const line = await at('e5', east, {}, { options: { prefetch: false } });
  line.host.loadTime = 4000;
  const seen = trace(line);
  line.nav.play();
  await line.host.clock.run(1300);
  assert.deepEqual(line.nav.getPlayback(), { state: 'playing', speed: 1, direction: 'forward', buffering: false });
  await line.host.clock.run(200);
  assert.equal(line.nav.getPlayback().buffering, true);
  assert.deepEqual(line.host.of('navigate').length, 2);
  await line.host.clock.run(2500);
  assert.equal(line.nav.getPlayback().buffering, false);
  await line.host.clock.run(8000);
  assert.deepEqual(seen.images.map(([, id]) => id), ['e6', 'e7', 'e8']);
  assert.deepEqual(gaps(seen), [4000, 4000]);
  assert.deepEqual(seen.states.slice(0, 5), ['playing', 'playing buffering', 'playing', 'playing buffering', 'playing']);
});

test('images ahead, three pictures at a time, make up for loads that take longer than an image stays', async () => {
  const line = await at('e5', east);
  line.host.loadTime = 1500;
  const seen = trace(line);
  line.nav.play();
  await line.host.clock.run(20_010);
  assert.ok(Math.max(...gaps(seen)) <= 1251, `${gaps(seen)}`);
  assert.deepEqual(seen.images.map(([, id]) => id), names(6, 5 + seen.images.length));
  assert.equal(seen.images.length, 16);
  assert.equal(new Set(line.host.loads).size, line.host.loads.length);
  assert.equal(last(line.host.loads), 'e24');
});

test('without loading ahead one image is asked for at a time', async () => {
  const line = await at('e5', east, throttled(east), { options: { prefetch: false } });
  const seen = trace(line);
  line.host.loads.length = 0;
  line.nav.play({ speed: 4 });
  await line.host.clock.run(300);
  assert.deepEqual(line.host.loads, ['e6']);
  await line.host.clock.run(5000);
  assert.ok(gaps(seen).every((gap) => gap === 312 || gap === 313));
  assert.deepEqual(line.host.loads, names(6, 6 + seen.images.length));
});

test('a speed that does not exist changes nothing', async () => {
  for (const speed of [NaN, 'fast', undefined, null, 0, 3, 100] as PlaybackSpeed[]) {
    const line = await at('e5', east, throttled(east), { options: { speed } });
    const seen = trace(line);
    line.nav.play({ speed });
    line.nav.refresh({ speed });
    assert.equal(line.nav.getPlayback().speed, 1);
    line.nav.play({ speed: 2 });
    line.nav.play({ speed });
    assert.equal(line.nav.getPlayback().speed, 2);
    await line.host.clock.run(4000);
    assert.deepEqual(seen.images.map(([, id]) => id), names(6, 11));
    assert.ok(gaps(seen).every((gap) => gap === 625));
    assert.ok(line.host.of('playback').every((state) => state.speed === 1 || state.speed === 2));
  }
});

test('links without a length are followed no faster than any others', async () => {
  for (const [source, pace] of [
    [throttled(east), 250],
    [{}, 160],
  ] as const) {
    for (const distance of [undefined, NaN, null, 0] as number[]) {
      const line = await at('e0', east, {
        ...served(Object.fromEntries(names(0, 28).map((id, i) => [id, [{ ...toward(`e${i + 1}`, 90, 'next'), distance }]]))),
        ...source,
      });
      const seen = trace(line);
      line.nav.play({ speed: 4 });
      await line.host.clock.run(pace * 5 + 1);
      assert.deepEqual(gaps(seen), [pace, pace, pace, pace]);
    }
  }
});

test('the direction can change, also on the way', async () => {
  const line = await at('e10', east);
  const seen = trace(line);
  line.nav.play({ direction: 'back' });
  await line.host.clock.run(2600);
  assert.deepEqual(seen.images.map(([, id]) => id), ['e9', 'e8']);
  assert.equal(line.nav.getPlayback().direction, 'back');
  line.nav.play({ direction: 'forward', speed: 2 });
  await line.host.clock.run(1300);
  assert.deepEqual(seen.images.map(([, id]) => id), ['e9', 'e8', 'e9', 'e10']);
  assert.deepEqual(seen.states, ['playing', 'playing']);
  line.nav.pause();
  line.nav.play();
  assert.deepEqual(line.nav.getPlayback(), { state: 'playing', speed: 2, direction: 'forward', buffering: false });
});

test('a turn while an image still loads calls that image off', async () => {
  const line = await at('e10', east, { getImage: async (id, options) => {
    if (id === 'e11' && options?.priority === 'low') throw viewerError('network');
    return nodeOf(east.find((item) => item.id === id)!);
  } });
  const seen = trace(line);
  line.host.loadTime = 9000;
  line.host.loaded.add('e9');
  line.nav.play();
  await line.host.clock.run(1400);
  assert.equal(last(line.host.of('navigate')).to, 'e11');
  line.nav.play({ direction: 'back' });
  await line.host.clock.run(100);
  assert.equal(last(line.host.of('navigate').filter(({ phase }) => phase === 'cancel')).error!.code, 'aborted');
  assert.deepEqual(seen.images.map(([, id]) => id), ['e9']);
});

test('a step the other way after a turn leaves the image out that was on its way', async () => {
  const line = await at('e15', east);
  const seen = trace(line);
  line.host.loadTime = 1000;
  line.nav.play({ direction: 'back' });
  await settle();
  const back = line.nav.step('prev');
  await settle();
  line.nav.play({ direction: 'forward' });
  await assert.rejects(Promise.all([back, line.nav.step('next')]), { code: 'superseded' });
  await line.host.clock.run(5000);
  assert.deepEqual(seen.images.slice(0, 3).map(([, id]) => id), ['e16', 'e17', 'e18']);
});

test('pause calls an image off that is still loading', async () => {
  const line = await at('e5', east, slowly('e6'));
  line.host.loadTime = 3000;
  line.nav.play();
  await line.host.clock.run(1500);
  assert.equal(last(line.host.of('navigate')).to, 'e6');
  line.nav.pause();
  assert.deepEqual(cancels(line), ['e6 aborted']);
  assert.equal(last(line.host.busy), false);
  await line.host.clock.run(5000);
  assert.equal(line.nav.getImage()!.id, 'e5');
  assert.equal(line.nav.getPlayback().state, 'paused');
});

test('pause leaves an image alone that is on screen already', async () => {
  const line = await at('e5', east);
  line.host.manual = true;
  line.nav.play();
  await line.host.clock.run(1500);
  const shown = last(line.host.shows);
  shown.enter();
  line.nav.pause();
  shown.resolve();
  await settle();
  assert.deepEqual(cancels(line), []);
  assert.equal(line.nav.getImage()!.id, 'e6');
  assert.equal(last(line.host.of('navigate')).phase, 'end');
  assert.equal(line.host.shows.length, 2);
});

test('pause and a turn leave a move alone that somebody else waits for', async () => {
  for (const act of [(nav: Setup['nav']) => nav.pause(), (nav: Setup['nav']) => nav.play({ direction: 'back' })]) {
    for (const ask of [(nav: Setup['nav']) => nav.moveTo('e6'), (nav: Setup['nav']) => nav.step('next')]) {
      const line = await at('e5', east, slowly('e6'));
      line.host.loadTime = 3000;
      line.nav.play();
      await line.host.clock.run(1500);
      const asked = ask(line.nav);
      await settle();
      act(line.nav);
      await line.host.clock.run(3000);
      assert.equal((await asked)!.id, 'e6');
      assert.deepEqual(cancels(line), []);
    }
  }
});

test('after a pause the last one who waits can still call the move off', async () => {
  const line = await at('e5', east, slowly('e6'));
  line.host.loadTime = 3000;
  line.nav.play();
  await line.host.clock.run(1500);
  const control = new AbortController();
  const asked = line.nav.moveTo('e6', { signal: control.signal });
  line.nav.pause();
  control.abort();
  await assert.rejects(asked);
  assert.deepEqual(cancels(line), ['e6 aborted']);
  await line.host.clock.run(5000);
  assert.equal(line.nav.getImage()!.id, 'e5');
});

test('nothing moves on a hidden page, and nothing jumps when it is seen again', async () => {
  const line = await at('e5', east);
  const seen = trace(line);
  line.nav.play({ speed: 2 });
  await line.host.clock.run(700);
  line.host.hide(true);
  await line.host.clock.run(60_000);
  assert.deepEqual(seen.images.map(([, id]) => id), ['e6']);
  assert.equal(playing(line.nav), true);
  const back = line.host.clock.now;
  line.host.hide(false);
  await line.host.clock.run(1300);
  assert.deepEqual(seen.images.map(([, id]) => id), ['e6', 'e7', 'e8']);
  assert.equal(seen.images[1]![0] - Math.round(back - (line.host.clock.now - 62_000)), 625);
  assert.deepEqual(gaps(seen).slice(1), [625]);
  assert.deepEqual(seen.states, ['playing']);
});

test('an image that arrives behind a hidden page is not left at once', async () => {
  const line = await at('e5', east, {}, { options: { prefetch: false } });
  const seen = trace(line);
  line.host.loadTime = 2000;
  line.nav.play();
  await line.host.clock.run(1900);
  line.host.hide(true);
  await line.host.clock.run(30_000);
  assert.equal(seen.images.length, 0);
  line.host.hide(false);
  await line.host.clock.run(1200);
  assert.equal(seen.images.length, 0);
  await line.host.clock.run(100);
  assert.deepEqual(seen.images.map(([, id]) => id), ['e6']);
});

test('a move of somebody else pauses playback', async () => {
  for (const [go, code] of [
    [(nav: Setup['nav']) => nav.moveTo('e20'), 'e20'],
    [(nav: Setup['nav']) => nav.moveTo({ lngLat: east[15]!.lngLat, radius: 4 }, {}, 'control'), 'e15'],
    [(nav: Setup['nav']) => nav.step('prev', {}, 'keyboard'), 'e4'],
    [(nav: Setup['nav']) => nav.moveTo('e9', {}, 'timetravel'), 'e9'],
  ] as const) {
    const line = await at('e5', east);
    const seen = trace(line);
    line.nav.play();
    await line.host.clock.run(500);
    line.host.log.length = 0;
    await go(line.nav);
    assert.equal(line.nav.getPlayback().state, 'paused');
    assert.deepEqual(line.host.log.slice(0, 2), ['playback', 'navigate start']);
    await line.host.clock.run(5000);
    assert.deepEqual(seen.images.map(([, id]) => id), [code]);
    assert.equal(last(line.host.busy), false);
  }
});

test('a move in place of one of playback supersedes it, and no tiles are let through in between', async () => {
  const line = await at('e5', east, {
    getImage: async (id, options) => {
      if (id === 'e6' && options?.priority === 'low') throw viewerError('network');
      return nodeOf(east.find((item) => item.id === id)!);
    },
  });
  line.host.loadTime = 3000;
  line.nav.play();
  await line.host.clock.run(1400);
  assert.equal(last(line.host.of('navigate')).to, 'e6');
  line.host.busy.length = 0;
  const move = line.nav.moveTo('e20');
  assert.deepEqual(line.host.busy, [true, true]);
  const [cancel, start] = line.host.of('navigate').slice(-2);
  assert.deepEqual([cancel!.phase, cancel!.error!.code, start!.phase, start!.to], ['cancel', 'superseded', 'start', 'e20']);
  assert.equal(line.nav.getPlayback().state, 'paused');
  await line.host.clock.run(3000);
  assert.equal((await move).id, 'e20');
});

test('asking for the image that is shown, or the one that comes next, does not pause', async () => {
  const line = await at('e5', east);
  const seen = trace(line);
  line.nav.play();
  await line.host.clock.run(200);
  assert.equal((await line.nav.moveTo('e5')).id, 'e5');
  await line.nav.moveTo('e5', { view: { pitch: 10 } });
  assert.equal(playing(line.nav), true);
  assert.equal((await line.nav.step('next'))!.id, 'e6');
  assert.equal(playing(line.nav), true);
  await line.host.clock.run(1251);
  assert.deepEqual(seen.images, [
    [200, 'e6'],
    [1450, 'e7'],
  ]);
  assert.deepEqual(seen.states, ['playing']);
});

test('a host that sets the image it was told about does not hold playback up', async () => {
  const line = await at('e5', east, {}, { options: { prefetch: false } });
  const seen = trace(line);
  line.host.loadTime = 500;
  line.nav.play();
  for (let i = 0; i < 101; i++) {
    void line.nav.moveTo(line.nav.getImage()!.id);
    await line.host.clock.run(50);
  }
  assert.deepEqual(gaps(seen), [1250, 1250, 1250]);
  assert.deepEqual(line.host.of('navigate').filter(({ phase }) => phase === 'cancel'), []);
});

test('playback ends where the coverage ends', async () => {
  const line = await at('e27', east);
  const seen = trace(line);
  line.nav.play();
  await line.host.clock.run(2600);
  assert.deepEqual(seen.images.map(([, id]) => id), ['e28', 'e29']);
  assert.deepEqual(seen.states, ['playing', 'ended']);
  assert.equal(last(line.host.busy), false);
  line.nav.pause();
  assert.equal(line.nav.getPlayback().state, 'ended');
  line.nav.play();
  await settle();
  assert.deepEqual(seen.states, ['playing', 'ended', 'playing', 'ended']);
  await line.nav.step('prev');
  assert.equal(line.nav.getPlayback().state, 'paused');
  line.nav.play({ direction: 'back' });
  await line.host.clock.run(1300);
  assert.equal(line.nav.getImage()!.id, 'e27');
});

test('playback goes on into the sequence that continues, and against it where it runs the other way', async () => {
  const first = east.slice(0, 15);
  const later = secondsAfter(300);
  const onward = Array.from({ length: 10 }, (_, i) => stub(`f${i}`, 90 - i * 10, 1, { sequenceId: 'f', capturedAt: `${later.slice(0, 17)}${10 + i}.000Z` }));
  const all = [...first, ...onward];
  const line = await at('e13', all, {
    getImage: async (id) => {
      const found = all.find((item) => item.id === id)!;
      const travelBearing = id.startsWith('f') ? 270 : 90;
      return nodeOf(found, { travelBearing, bearing: travelBearing });
    },
  });
  const seen = trace(line);
  line.host.yaw = 20;
  line.nav.play();
  await line.host.clock.run(20_000);
  const ids = seen.images.map(([, id]) => id);
  assert.deepEqual(ids.slice(0, 2), ['e14', 'f9']);
  assert.deepEqual(ids.slice(1), Array.from({ length: 10 }, (_, i) => `f${9 - i}`));
  assert.deepEqual(seen.states, ['playing', 'ended']);
  assert.equal(line.nav.getPlayback().direction, 'forward');
  assert.equal(line.host.shows.some(({ options }) => options.view), false);
  line.nav.play({ direction: 'back' });
  await line.host.clock.run(5100);
  assert.deepEqual(seen.images.slice(-2).map(([, id]) => id), ['f4', 'f5']);
});

test('a turn on the way into the sequence that continues holds there too', async () => {
  const line = await at('e5', east, served({ e5: [toward('e6', 90, 'continue')], e6: [toward('e7', 90, 'next'), toward('e4', 270, 'prev')] }));
  line.host.manual = true;
  line.nav.play();
  await line.host.clock.run(1500);
  const shown = last(line.host.shows);
  shown.enter();
  line.nav.play({ direction: 'back' });
  line.host.manual = false;
  shown.resolve();
  await line.host.clock.run(1600);
  assert.equal(line.nav.getImage()!.id, 'e4');
});

test('so does a turn before its links are known', async () => {
  const links: Record<string, NavLink[]> = { e5: [toward('e6', 90, 'continue')], e6: [toward('e7', 90, 'next'), toward('e4', 270, 'prev')] };
  const line = await at('e5', east, {
    ...served(links),
    getLinks: async (id) => {
      if (id === 'e6') await new Promise<void>((resolve) => line.host.clock.window.setTimeout(resolve, 2000));
      return { links: links[id] ?? [], alternates: [] };
    },
  }, { options: { prefetch: false } }) as Setup;
  line.nav.play();
  await line.host.clock.run(1200);
  assert.equal(line.nav.getImage()!.id, 'e6');
  line.nav.play({ direction: 'back' });
  await line.host.clock.run(2100);
  assert.equal(line.nav.getImage()!.id, 'e4');
});

test('a sequence goes on ahead, not behind the camera', async () => {
  for (const [bearing, travel, direction, moves] of [
    [179, 90, 'forward', true],
    [181, 90, 'forward', false],
    [270, 90, 'forward', false],
    [270, 90, 'back', true],
    [90, 90, 'back', false],
  ] as const) {
    const line = await at('e5', east, served({ e5: [toward('e6', bearing, 'continue')] }, travel));
    line.nav.play({ direction });
    assert.equal(line.nav.canPlay(), moves, `${bearing} ${direction}`);
    await line.host.clock.run(1300);
    assert.deepEqual([line.nav.getImage()!.id, line.nav.getPlayback().state], [moves ? 'e6' : 'e5', 'ended'], `${bearing} ${direction}`);
    assert.equal(line.nav.canPlay(), false);
  }
});

test('where the direction of travel is unknown the sequence itself tells it', async () => {
  const run = async (links: Record<string, NavLink[]>, direction: 'forward' | 'back'): Promise<string[]> => {
    const line = await at('e5', east, served(links, null));
    const seen = trace(line);
    line.nav.play({ direction });
    await line.host.clock.run(8000);
    assert.equal(line.nav.getPlayback().state, 'ended');
    return seen.images.map(([, id]) => id);
  };
  const on = toward('e6', 90, 'continue');
  const back = toward('e5', 270, 'continue');
  assert.deepEqual(await run({ e5: [toward('e4', 270, 'prev'), on] }, 'forward'), ['e6']);
  assert.deepEqual(await run({ e5: [toward('e4', 270, 'next'), on] }, 'back'), ['e6']);
  assert.deepEqual(await run({ e5: [toward('e4', 90, 'prev'), on] }, 'forward'), []);
  assert.deepEqual(await run({ e5: [on] }, 'forward'), []);
  const against = { e5: [toward('e4', 270, 'prev'), on], e6: [toward('e7', 90, 'prev'), back], e7: [toward('e6', 270, 'next'), toward('e8', 90, 'prev')] };
  assert.deepEqual(await run(against, 'forward'), ['e6', 'e7', 'e8']);
});

test('the view turns with the road', async () => {
  const bend = east.slice(0, 8);
  const travel = [90, 90, 90, 80, 60, 60, 350, 60];
  const line = await at('e1', bend, {
    getImage: async (id) => nodeOf(bend.find((item) => item.id === id)!, { bearing: 0, travelBearing: travel[Number(id.slice(1))]! }),
  });
  line.host.yaw = 100;
  line.nav.play({ speed: 4 });
  await line.host.clock.run(950);
  assert.equal(line.nav.getImage()!.id, 'e4');
  assert.deepEqual(line.host.shows.slice(1).map(({ options }) => options.view?.bearing), [undefined, 90, 70]);
});

const bent = async (grade: 'A' | 'C' | 'D' | null, travel: (number | null)[], late: readonly string[] = [], blind = false): Promise<Setup & { play(images: number): Promise<number> }> => {
  const line = await at('e0', east, {
    getImage: async (id, options) => {
      if (late.includes(id) && options?.priority === 'low') throw viewerError('network');
      const i = Number(id.slice(1));
      const isBlind = blind && i === 2;
      return nodeOf(east.find((item) => item.id === id)!, { bearing: isBlind ? null : 0, bearingSource: isBlind ? 'none' : 'direct', grade, travelBearing: i < travel.length ? travel[i]! : last(travel) });
    },
  });
  line.host.yaw = 100;
  return {
    ...line,
    async play(images) {
      line.nav.play({ speed: 4 });
      await line.host.clock.run(313 * images);
      line.nav.pause();
      return Math.round(line.host.getView().bearing);
    },
  };
};

test('the view turns with the road wherever the direction of the image is known', async () => {
  const travel = [90, 80, 60, 60];
  for (const grade of ['A', 'C', 'D'] as const) assert.equal(await (await bent(grade, travel)).play(3), 70, grade);
  assert.equal(await (await bent('C', [90, null, null, null])).play(3), 100);
  assert.equal(await (await bent('C', [90, null, 60, 60])).play(3), 70);
});

test('an image without a direction is shown as the view was, and the road is taken up again behind it', async () => {
  const line = await bent(null, [90, 80, 60, 50, 40], [], true);
  await line.play(5);
  assert.deepEqual(line.host.shows.map(({ node, options }) => [node.id, node.pose.tier, options.view?.bearing]).slice(1, 5), [
    ['e1', 'approximate', 90],
    ['e2', 'none', undefined],
    ['e3', 'approximate', undefined],
    ['e4', 'approximate', 80],
  ]);
});

test('flat photos keep their place in the picture where the road turns', async () => {
  const camera = { projection: 'perspective', width: 4000, height: 3000, hfov: 70, hfovSource: 'table' } as const;
  const travel = [90, 80, 60, 60];
  for (const known of [true, false]) {
    const line = await at('e0', east, {
      getImage: async (id) => {
        const { camera: panorama, ...node } = nodeOf(east.find((item) => item.id === id)!, { travelBearing: travel[Number(id.slice(1))] ?? 60 });
        if (id === 'e3') return { ...node, camera: panorama };
        return { ...node, ...(known ? { camera } : { projection: 'perspective' as const }) };
      },
    });
    line.nav.play({ speed: 4 });
    await line.host.clock.run(1300);
    assert.equal(line.nav.getImage()!.id, 'e4');
    assert.deepEqual(line.host.shows.filter(({ options }) => options.view), []);
  }
});

test('a road that is known better later on is not a turn', async () => {
  const travel = [90, 90, 70, 70];
  const pose = (i: number): Partial<ProviderNode['pose']> => ({ bearing: travel[i] ?? 70, travelBearing: travel[i] ?? 70 });
  const line = await at('e0', east, { getImage: async (id) => nodeOf(east.find((item) => item.id === id)!, pose(Number(id.slice(1)))) });
  line.host.yaw = 30;
  line.nav.play({ speed: 4 });
  await line.host.clock.run(400);
  assert.deepEqual([line.nav.getImage()!.id, line.host.getView().bearing], ['e1', 120]);
  travel[1] = 70;
  for (const [key, stubs] of byCell(east)) addCell(line.graph, key, stubs);
  await settle();
  assert.deepEqual([line.nav.getImage()!.id, line.host.getView().bearing], ['e1', 100]);
  line.host.shows.length = 0;
  await line.host.clock.run(600);
  assert.deepEqual(line.host.shows.map(({ node, options }) => [node.id, options.view]), [['e2', undefined], ['e3', undefined]]);
});

test('playback turns the view on from where a correction has left it', async () => {
  const line = await bent('D', [90, 80, 80, 80]);
  line.nav.play({ speed: 4 });
  await line.host.clock.run(400);
  assert.deepEqual([line.nav.getImage()!.id, line.host.getView().bearing], ['e1', 90]);
  line.nav.setPoseCorrections([{ sequenceId: 'e', bearing: 20 }]);
  await line.host.clock.run(500);
  assert.deepEqual([line.nav.getImage()!.id, line.host.getView().bearing], ['e2', 110]);
});

test('a picture that playback has turned to keeps its place when more is known of its pose', async () => {
  const line = await bent('D', [90, 80, 80, 80]);
  await line.play(1);
  const correct = async (bearing: number): Promise<number | undefined> => {
    line.nav.setPoseCorrections([{ sequenceId: 'e', bearing }]);
    await settle();
    return last(line.host.shows).options.view?.bearing;
  };
  assert.equal(line.host.getView().bearing, 90);
  assert.deepEqual([await correct(20), await correct(350)], [110, 80]);
  line.host.yaw += 5;
  assert.equal(await correct(0), undefined);
});

test('playback goes by what is known of the road when it gets there', async () => {
  const line = await at('e0', east, {
    getImage: async (id, options) => nodeOf(east.find((item) => item.id === id)!, { bearing: 0, travelBearing: id === 'e0' ? 90 : options?.priority === 'high' ? 60 : 85 }),
  });
  line.host.yaw = 100;
  line.nav.play({ speed: 4 });
  await line.host.clock.run(700);
  line.nav.pause();
  assert.deepEqual([line.nav.getImage()!.id, line.host.getView().bearing], ['e2', 70]);
});

test('a turn is kept for the next image when the move to one fails', async () => {
  const line = await bent('D', [90, 80, 60, 60]);
  const { show } = line.host;
  line.host.show = async function (this: FakeHost, node, options) {
    if (node.id === 'e1') throw viewerError('image_unavailable');
    return show.call(line.host, node, options);
  };
  line.nav.play({ speed: 4 });
  await line.host.clock.run(1000);
  assert.deepEqual([line.nav.getImage()!.id, line.host.getView().bearing], ['e3', 70]);
});

test('the view turns with the road also where the pictures do not come ahead of the move', async () => {
  const travel = [90, 80, 60, 50, 230, 40];
  for (const late of [['e1'], ['e2'], ['e1', 'e2'], ['e1', 'e2', 'e3'], ['e3', 'e4']]) {
    const line = await bent('D', travel, late);
    assert.equal(await line.play(5), 50, `${late}`);
    assert.deepEqual(line.host.shows.slice(1, 6).map(({ options }) => options.view?.bearing), [90, 70, 60, undefined, 50], `${late}`);
  }
});

test('a host that loads nothing ahead turns the view all the same', async () => {
  const line = await bent('D', [90, 80, 60, 50, 40]);
  line.host.preload = async () => {
    throw viewerError('aborted');
  };
  assert.equal(await line.play(4), 50);
});

test('several bends add up, however far the road turns in all', async () => {
  for (const late of [[], ['e2', 'e3']]) assert.equal(await (await bent('D', [0, 0, 50, 100, 100], late)).play(5), 200, `${late}`);
  const line = await bent('D', [0, 50, 100, 100]);
  const { show } = line.host;
  line.host.show = async (node, options) => {
    if (node.id === 'e1') throw viewerError('image_unavailable');
    return show.call(line.host, node, options);
  };
  line.nav.play({ speed: 4 });
  await line.host.clock.run(1000);
  assert.deepEqual([line.nav.getImage()!.id, line.host.getView().bearing], ['e3', 200]);
});

test('a turn whose move a pause has called off is not made twice', async () => {
  const line = await bent('D', [90, 80, 80], ['e1']);
  line.host.loadTime = 1000;
  line.nav.play({ speed: 4 });
  await line.host.clock.run(800);
  line.nav.pause();
  await settle();
  assert.deepEqual([line.nav.getImage()!.id, line.host.getView().bearing], ['e0', 100]);
  line.nav.play({ speed: 4 });
  await line.host.clock.run(1100);
  assert.deepEqual([line.nav.getImage()!.id, line.host.getView().bearing], ['e1', 90]);
});

test('whoever looks around while a picture loads goes on looking there, and the turn comes on top', async () => {
  const line = await bent('D', [90, 80, 80], ['e1']);
  line.host.loadTime = 1000;
  line.nav.play({ speed: 4 });
  await line.host.clock.run(800);
  assert.deepEqual([line.nav.getImage()!.id, last(line.host.shows).node.id], ['e0', 'e1']);
  line.host.yaw = 160;
  line.nav.viewChanged();
  await line.host.clock.run(700);
  assert.deepEqual([line.nav.getImage()!.id, line.host.getView().bearing], ['e1', 150]);
  line.host.yaw = 20;
  line.nav.viewChanged();
  line.nav.pause();
  assert.equal(line.host.getView().bearing, 20);
});

test('without an image playback waits for the first one', async () => {
  const line = setup(east);
  const seen = trace(line);
  line.nav.play();
  assert.deepEqual(line.host.busy, [true]);
  await line.host.clock.run(500);
  assert.equal(line.nav.getPlayback().buffering, true);
  await line.nav.moveTo('e5', {}, 'init');
  await line.host.clock.run(1300);
  assert.deepEqual(seen.images.map(([, id]) => id), ['e5', 'e6']);
  assert.deepEqual(seen.states, ['playing', 'playing buffering', 'playing']);
  const failed = setup(east);
  failed.nav.play();
  await assert.rejects(failed.nav.moveTo('nowhere'));
  await failed.nav.moveTo('e5');
  await failed.host.clock.run(1300);
  assert.equal(failed.nav.getImage()!.id, 'e6');
});

test('autoplay starts with the first image, unless motion is not wanted or somebody was faster', async () => {
  const starts = async (options: ViewerOptions, before?: (nav: Setup['nav']) => void, calm = false): Promise<boolean> => {
    const line = setup(east, {}, { options: { autoplay: true, speed: 2, ...options } });
    Object.assign(line.host.window, { matchMedia: () => ({ matches: calm }) });
    before?.(line.nav);
    await line.nav.moveTo('e5');
    await line.host.clock.run(700);
    assert.equal(line.nav.getImage()!.id, playing(line.nav) ? 'e6' : 'e5');
    await line.nav.moveTo('e15');
    assert.equal(playing(line.nav), false);
    await line.nav.moveTo('e10');
    assert.equal(playing(line.nav), false);
    return line.host.of('playback').length > 0;
  };
  assert.equal(await starts({}), true);
  assert.equal(await starts({ autoplay: false }), false);
  assert.equal(await starts({ reducedMotion: true }), false);
  assert.equal(await starts({}, undefined, true), false);
  assert.equal(await starts({ reducedMotion: false }, undefined, true), true);
  assert.equal(await starts({}, (nav) => nav.pause()), false);
});

test('an image that is gone is passed over', async () => {
  const line = await at('e5', east, {}, { options: { prefetch: false } });
  const seen = trace(line);
  const { show } = line.host;
  const load = async (id: string): Promise<void> => {
    if (id === 'e7') throw viewerError('image_unavailable');
  };
  line.host.preload = async ({ id }) => load(id);
  line.host.show = async function (this: FakeHost, node, options) {
    await load(node.id);
    return show.call(line.host, node, options);
  };
  line.nav.play();
  await line.host.clock.run(5000);
  assert.deepEqual(seen.images.map(([, id]) => id), ['e6', 'e8', 'e9']);
  assert.deepEqual(gaps(seen), [1500, 1250]);
  assert.equal(playing(line.nav), true);
});

test('playback goes on behind an image that cannot be loaded', async () => {
  const asked: string[] = [];
  const line = await at('e5', east, {
    getImage: async (id) => {
      asked.push(id);
      if (id === 'e7') throw viewerError('network');
      return nodeOf(east.find((item) => item.id === id)!);
    },
  });
  const seen = trace(line);
  line.nav.play();
  await line.host.clock.run(5000);
  assert.deepEqual(seen.images.map(([, id]) => id), ['e6', 'e8', 'e9']);
  assert.ok(asked.filter((id) => id === 'e7').length <= 2);
  assert.ok(seen.states.every((state) => state.startsWith('playing')));
});

test('playback stops where one image after the other cannot be loaded', async () => {
  const asked: string[] = [];
  const line = await at('e5', east, {
    getImage: async (id) => {
      asked.push(id);
      if (Number(id.slice(1)) > 6) throw viewerError('network');
      return nodeOf(east.find((item) => item.id === id)!);
    },
  });
  const seen = trace(line);
  line.nav.play();
  await line.host.clock.run(10_000);
  assert.deepEqual(seen.images.map(([, id]) => id), ['e6']);
  assert.deepEqual(seen.states, ['playing', 'paused']);
  assert.ok(asked.filter((id) => id === 'e7').length <= 3);
  assert.deepEqual(line.host.of('error').map(({ code }) => code), ['network', 'network', 'network']);
  assert.equal(last(line.host.busy), false);
});

test('after such a stop playback can go on behind them', async () => {
  const line = await at('e5', east);
  failing(line, async (id) => {
    if (['e7', 'e8', 'e9'].includes(id)) throw viewerError('image_unavailable');
  });
  const seen = trace(line);
  line.nav.play();
  await line.host.clock.run(5000);
  assert.deepEqual([seen.images.map(([, id]) => id), playing(line.nav)], [['e6'], false]);
  line.nav.play();
  await line.host.clock.run(5000);
  assert.deepEqual(seen.images.slice(0, 3).map(([, id]) => id), ['e6', 'e10', 'e11']);
});

test('images that are missing here and there do not stop playback', async () => {
  for (const missing of [
    ['e6', 'e9', 'e12', 'e15'],
    ['e8', 'e11', 'e12'],
    ['e7', 'e8', 'e10', 'e11'],
  ]) {
    const line = await at('e5', east);
    failing(line, async (id) => {
      if (missing.includes(id)) throw viewerError(id === 'e8' ? 'network' : 'image_unavailable');
    });
    const seen = trace(line);
    line.nav.play({ speed: 4 });
    await line.host.clock.run(5000);
    assert.deepEqual(seen.images.map(([, id]) => id), names(6, 5 + seen.images.length + missing.length).filter((id) => !missing.includes(id)));
    assert.deepEqual(seen.states, ['playing']);
  }
});

test('an image that a provider gives up on is passed over', async () => {
  const asked: string[] = [];
  const line = await at('e5', east, {
    getImage: async (id) => {
      asked.push(id);
      if (id === 'e7' && asked.length < 100) throw new DOMException('too slow', 'AbortError');
      return nodeOf(east.find((item) => item.id === id)!);
    },
  });
  const seen = trace(line);
  line.nav.play();
  await line.host.clock.run(5000);
  assert.deepEqual(seen.images.map(([, id]) => id), ['e6', 'e8', 'e9']);
  assert.ok(asked.filter((id) => id === 'e7').length <= 2);
});

test('an image that hangs is left out once others are there, one that is only late is not', async () => {
  for (const [time, longest, missing] of [
    [60_000, 1813, ['e12']],
    [3000, 1125, []],
  ] as const) {
    const line = await at('e5', east);
    const come = new Promise<void>((resolve) => line.host.clock.window.setTimeout(resolve, time));
    failing(line, async (id) => {
      if (id === 'e12') await come;
    });
    const seen = trace(line);
    line.nav.play({ speed: 4 });
    await line.host.clock.run(5000);
    assert.deepEqual(names(6, 15).filter((id) => !seen.images.some((image) => image[1] === id)), missing);
    assert.equal(Math.max(...gaps(seen)), longest);
  }
});

test('an image that could not be loaded ahead is tried again only as long as playback has patience', async () => {
  for (const [time, next, cancelled] of [
    [500, [4250, 'e8'], []],
    [5000, [5250, 'e9'], ['e8 aborted']],
  ] as const) {
    const line = await at('e5', east);
    let tries = 0;
    failing(line, async (id) => {
      if (id !== 'e8') return;
      if (!tries++) throw viewerError('image_timeout');
      await new Promise<void>((resolve) => line.host.clock.window.setTimeout(resolve, time));
    });
    const seen = trace(line);
    line.nav.play();
    await line.host.clock.run(7000);
    assert.deepEqual(seen.images.slice(0, 3), [[1250, 'e6'], [2500, 'e7'], next]);
    assert.deepEqual([cancels(line), tries, playing(line.nav)], [cancelled, 2, true]);
  }
});

test('the way goes on through an image without a picture where only the provider knows the links', async () => {
  const way = Object.fromEntries(names(5, 20).map((id, i) => [id, [toward(`e${i + 6}`, 90, 'next')]]));
  const line = await at('e5', east, served(way), { bound: false });
  failing(line, async (id) => {
    if (['e7', 'e10'].includes(id)) throw viewerError('image_unavailable');
  });
  const seen = trace(line);
  line.nav.play();
  await line.host.clock.run(6000);
  assert.deepEqual(seen.images.slice(0, 4).map(([, id]) => id), ['e6', 'e8', 'e9', 'e11']);
});

test('unknown links pause playback, they do not end it', async () => {
  const line = await at('e5', east, {
    getLinks: async () => {
      throw viewerError('network');
    },
  }, { bound: false });
  line.nav.play();
  await settle();
  assert.equal(line.nav.getPlayback().state, 'paused');
  const none = await at('e5', east, { capabilities: { ...capabilities, links: 'none' } }, { bound: false });
  none.nav.play();
  await settle();
  assert.equal(none.nav.getPlayback().state, 'ended');
});

test('the speed of the options counts until another one is asked for', async () => {
  const options: ViewerOptions = { speed: 2 };
  const line = await at('e5', east, {}, { options });
  assert.equal(line.nav.getPlayback().speed, 2);
  line.nav.play({ speed: 4 });
  line.nav.refresh({ prefetch: true });
  assert.equal(line.nav.getPlayback().speed, 4);
  line.nav.refresh({ speed: 2 });
  assert.equal(line.nav.getPlayback().speed, 2);
  options.speed = 1;
  const seen = trace(line);
  line.nav.refresh({ speed: 1 });
  assert.deepEqual(seen.states, ['playing']);
  await line.host.clock.run(1249);
  assert.equal(seen.images.length, 0);
  await line.host.clock.run(2);
  assert.equal(seen.images.length, 1);
});

test('a listener may pause, move or destroy at any time', async () => {
  for (const act of ['pause', 'moveTo', 'destroy'] as const) {
    for (const type of ['image', 'navigate', 'playback', 'links'] as const) {
      const line = await at('e5', east);
      let count = 0;
      line.host.listener = (event) => {
        if (event !== type || ++count !== 2) return;
        void line.nav[act]('e20');
      };
      line.nav.play();
      await line.host.clock.run(1300);
      if (type === 'playback') line.nav.play({ speed: 4 });
      await line.host.clock.run(6000);
      assert.equal(playing(line.nav), false, `${act} ${type}`);
      if (act === 'moveTo') assert.equal(line.nav.getImage()!.id, 'e20');
      assert.deepEqual(line.host.clock.pending, { timeouts: 0, intervals: 0, frames: 0 });
    }
  }
});

test('playback through the town keeps to the drive and goes on where the next one begins', async () => {
  const world = townWorld();
  const stubs = world.ids.map((id): ImageStub => world.near(world.node(id)!.lngLat, 0.5).find((item) => item.id === id)!);
  const graph = graphFrom(stubs);
  const amend = (node: ProviderNode): ProviderNode => ({ ...node, source: { ...node.source!, throttled: false } });
  const provider = mockProvider(townWorld({ amend }), { getLinks: async (id) => graph.links(id)! });
  bindGraph(provider, graph);
  const host = new FakeHost();
  host.loadTime = 80;
  const nav = createNavigator(host, provider, {});
  const drive = sequence('main-east').points.map(({ id }) => String(id));
  void nav.moveTo(drive[drive.length - 12]!);
  await host.clock.run(200);
  const seen = trace({ host });
  nav.play({ speed: 4 });
  await host.clock.run(12_000);
  const ids = seen.images.map(([, id]) => id);
  const onward = new Set(sequence('main-onward').points.map(({ id }) => String(id)));
  const places = ids.map((id) => (drive.includes(id) ? 0 : onward.has(id) ? 1 : 2));
  assert.deepEqual(places, [...places].sort());
  assert.ok(places.includes(0) && places.includes(1) && !places.includes(2));
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(gaps(seen).filter((gap) => gap < 120 || gap > 1500), []);
  assert.deepEqual(seen.states.filter((state) => state !== 'ended'), ['playing']);
  assert.ok(angleDiff(host.getView().bearing, nav.getImage()!.pose.travelBearing!) < 5);
  nav.destroy();
});
