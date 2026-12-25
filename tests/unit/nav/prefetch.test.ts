import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPrefetch, type Want } from '../../../src/nav/prefetch.ts';
import { viewerError } from '../../../src/shared/errors.ts';
import type { ImageryProvider, NavLink, ProviderNode, ViewerOptions } from '../../../src/types/index.ts';
import { last, settle } from './host.ts';
import { at, capabilities, east, nodeOf } from './line.ts';
import { secondsAfter, stub } from './world.ts';

interface Waiting {
  name: string;
  signal: AbortSignal;
  resolve(value?: unknown): void;
  reject(error?: unknown): void;
}

function bench(wants: Want[] | null) {
  const requests: Waiting[] = [];
  const failures: string[] = [];
  const state = { wants };
  const wait = (name: string, signal: AbortSignal): Promise<never> =>
    new Promise((resolve, reject) => {
      requests.push({ name, signal, resolve: resolve as (value?: unknown) => void, reject });
    });
  const prefetch = createPrefetch({
    rank: () => state.wants,
    node: (id, signal) => wait(`node ${id}`, signal),
    links: ({ id }, signal) => wait(`links ${id}`, signal),
    draw: ({ id }, signal, isFile) => wait(`${isFile ? 'file' : 'draw'} ${id}`, signal),
    failed: (id) => void failures.push(id),
  });
  const answer = async (name: string, value: unknown = {}): Promise<void> => {
    requests.find((request) => request.name === name)!.resolve(value);
    await settle();
  };
  return { requests, failures, state, prefetch, answer, names: () => requests.map(({ name }) => name) };
}

const node = (id: string): Partial<ProviderNode> => ({ id });
const isDecided = (ready: Promise<void>): Promise<boolean> => Promise.race([ready.then(() => true), settle().then(() => false)]);

const both = (id: string): Want => ({ id, base: true, onward: true });

test('three requests for data and three for pictures at a time, the most likely first', async () => {
  const { prefetch, answer, names } = bench(['a', 'b', 'c', 'd'].map(both));
  prefetch.update();
  assert.deepEqual(names(), ['node a', 'node b', 'node c']);
  await answer('node a', node('a'));
  assert.deepEqual(names().slice(3), ['links a', 'draw a']);
  await answer('links a', []);
  assert.deepEqual(names().slice(5), ['node d']);
  await answer('node b', node('b'));
  await answer('node c', node('c'));
  assert.deepEqual(names().slice(6), ['links b', 'draw b', 'links c', 'draw c']);
  await answer('links b', []);
  await answer('node d', node('d'));
  assert.equal(last(names()), 'links d');
  assert.equal(await isDecided(prefetch.ready('a')), false);
  await answer('draw a');
  assert.equal(last(names()), 'draw d');
  assert.equal(await isDecided(prefetch.ready('a')), true);
  assert.equal(new Set(names()).size, names().length);
});

test('a picture waits for those that are needed before it', async () => {
  const { prefetch, answer, names } = bench([{ id: 'a', base: true }, { id: 'b', file: true }]);
  prefetch.update();
  await answer('node b', node('b'));
  assert.deepEqual(names(), ['node a', 'node b']);
  await answer('node a', node('a'));
  assert.deepEqual(names().slice(2), ['draw a', 'file b']);
});

test('a file that has come is decoded once its picture is wanted', async () => {
  const { prefetch, answer, names, state } = bench([{ id: 'a', file: true }]);
  prefetch.update();
  await answer('node a', node('a'));
  await answer('file a');
  prefetch.update();
  assert.deepEqual(names(), ['node a', 'file a']);
  assert.equal(await isDecided(prefetch.ready('a')), false);
  state.wants = [{ id: 'a', base: true }];
  prefetch.update();
  await answer('draw a');
  prefetch.update();
  assert.deepEqual(names(), ['node a', 'file a', 'draw a']);
  assert.equal(await isDecided(prefetch.ready('a')), true);
});

test('what somebody waits for does not queue', async () => {
  const { prefetch, answer, names, state } = bench(['a', 'b', 'c'].map(both));
  prefetch.update();
  for (const id of ['a', 'b', 'c']) await answer(`node ${id}`, node(id));
  state.wants = [{ id: 'x', base: true, now: true }, ...state.wants!];
  prefetch.update();
  assert.equal(last(names()), 'node x');
  await answer('node x', node('x'));
  assert.equal(last(names()), 'draw x');
});

test('what is no longer wanted is called off and forgotten', async () => {
  const { prefetch, answer, names, state, requests, failures } = bench(['a', 'b'].map(both));
  prefetch.update();
  await answer('node a', node('a'));
  const ready = prefetch.ready('a');
  state.wants = null;
  prefetch.update();
  assert.deepEqual(requests.map(({ signal }) => signal.aborted), [false, false, false, false]);
  state.wants = [both('b')];
  prefetch.update();
  assert.deepEqual(requests.map(({ name, signal }) => [name, signal.aborted]), [
    ['node a', true],
    ['node b', false],
    ['links a', true],
    ['draw a', true],
  ]);
  assert.equal(await isDecided(ready), true);
  requests[3]!.reject(new Error('aborted'));
  await settle();
  assert.deepEqual([failures, prefetch.known('a')], [[], undefined]);
  assert.equal(await isDecided(prefetch.ready('a')), true);
  state.wants = [both('a')];
  prefetch.update();
  assert.equal(last(names()), 'node a');
});

test('a failure is told and not repeated', async () => {
  const { prefetch, requests, failures, answer, names } = bench(['a', 'b'].map(both));
  prefetch.update();
  requests[0]!.reject();
  await settle();
  assert.equal(await isDecided(prefetch.ready('a')), true);
  await answer('node b', node('b'));
  requests.find(({ name }) => name === 'links b')!.reject(new Error('no links'));
  await answer('draw b');
  assert.equal(await isDecided(prefetch.ready('b')), true);
  prefetch.update();
  assert.deepEqual(names(), ['node a', 'node b', 'links b', 'draw b']);
  assert.deepEqual(failures, ['a']);
});

test('the links of an image are of use without its picture', async () => {
  const { prefetch, requests, answer, names, state } = bench([{ id: 'a', base: true }]);
  prefetch.update();
  await answer('node a', node('a'));
  requests[1]!.reject();
  await settle();
  state.wants = [both('a')];
  prefetch.update();
  await answer('links a', []);
  assert.deepEqual(names(), ['node a', 'draw a', 'links a']);
  assert.deepEqual(prefetch.known('a')!.links, []);
});

function watched(stubs = east, links?: NavLink[]) {
  const asked: string[] = [];
  const provider: Partial<ImageryProvider> = {
    getImage: async (id, options) => {
      if (options?.priority === 'low') asked.push(id);
      const found = stubs.find((item) => item.id === id);
      if (!found) throw viewerError('image_not_found');
      return nodeOf(found);
    },
    ...(links && { capabilities: { ...capabilities, links: 'server' as const }, getLinks: async () => ({ links, alternates: [] }) }),
  };
  return { asked, provider };
}

test('next, the image ahead of the view, and what is known about the one after next', async () => {
  const cross = Array.from({ length: 11 }, (_, i) => stub(`c${i}`, 4, i * 6 - 31, { sequenceId: 'c', capturedAt: secondsAfter(900 + i) }));
  const { asked, provider } = watched([...east, ...cross]);
  const { nav, host } = await at('e15', [...east, ...cross], provider);
  const branches = nav.getLinks()!.filter(({ kind }) => kind === 'branch');
  assert.ok(branches.length > 0);
  await settle();
  const faced = host.markers.find(({ bearing }) => bearing === branches[0]!.bearing)!.id;
  assert.deepEqual(asked, ['e16', 'e17']);
  assert.deepEqual(host.preloads.map(({ id }) => id), ['e16']);
  host.yaw = branches[0]!.bearing - 90;
  nav.viewChanged();
  await host.clock.run(249);
  assert.equal(host.preloads.length, 1);
  await host.clock.run(1);
  assert.deepEqual(host.preloads.map(({ id }) => id), ['e16', faced]);
  assert.deepEqual(asked, ['e16', 'e17', faced]);
  assert.ok(host.preloads.every(({ signal }) => !signal.aborted));
  host.yaw = 180;
  for (let i = 0; i < 5; i++) {
    nav.viewChanged();
    await host.clock.run(200);
  }
  assert.equal(host.preloads.length, 2);
  await host.clock.run(50);
  assert.deepEqual(host.preloads.slice(2).map(({ id }) => id), ['e14']);
  assert.deepEqual(host.preloads.map(({ signal }) => signal.aborted), [false, true, false]);
  assert.ok(host.markers.find(({ id }) => id === 'e14')!.label!.startsWith('Go.Forward'));
  await nav.step('next');
  await settle();
  assert.deepEqual(host.preloads.slice(3).map(({ id }) => id), ['e17', 'e15']);
  nav.destroy();
  assert.ok(host.preloads.slice(3).every(({ signal }) => signal.aborted));
});

test('nothing is loaded ahead when it is switched off, on a hidden page or while a move runs', async () => {
  const options: ViewerOptions = { prefetch: false };
  const { nav, host } = await at('e15', east, {}, { options });
  assert.equal(host.preloads.length, 0);
  options.prefetch = true;
  host.hide(true);
  nav.refresh({ prefetch: options.prefetch });
  await settle();
  assert.equal(host.preloads.length, 0);
  host.hide(false);
  await settle();
  assert.deepEqual(host.preloads.map(({ id }) => id), ['e16']);
  host.loadTime = 1000;
  const move = nav.moveTo('e20');
  await host.clock.run(900);
  assert.equal(host.preloads.length, 1);
  await host.clock.run(100);
  await move;
  await settle();
  assert.deepEqual(host.preloads.slice(1).map(({ id }) => id), ['e21']);
  host.loadTime = 1000;
  const next = nav.moveTo('e10');
  host.yaw = 180;
  nav.viewChanged();
  await host.clock.run(900);
  nav.refresh({});
  await settle();
  assert.equal(host.preloads.length, 2);
  await host.clock.run(100);
  await next;
  options.prefetch = false;
  nav.refresh({ prefetch: options.prefetch });
  assert.ok(host.preloads.every(({ signal }) => signal.aborted));
});

test('playback loads ahead in its direction what it shows in two and a half seconds, and one image when it has to be careful', async () => {
  const ahead = async (options: ViewerOptions, throttled = false): Promise<string[]> => {
    const { nav, host } = await at('e15', east, {
      getImage: async (id) => {
        const found = nodeOf(east.find((item) => item.id === id)!);
        return { ...found, source: { ...found.source, throttled } };
      },
    }, { options });
    host.preloads.length = 0;
    nav.play({ direction: 'back' });
    await settle();
    await host.clock.run(300);
    const list = host.preloads.map(({ id }) => id);
    nav.destroy();
    return list;
  };
  assert.deepEqual(await ahead({}), ['e14', 'e13', 'e12']);
  assert.deepEqual(await ahead({}, true), ['e14', 'e13', 'e12']);
  assert.deepEqual(await ahead({ speed: 4 }), ['e14', 'e13', 'e12', 'e11', 'e10', 'e9', 'e8', 'e7']);
  assert.deepEqual(await ahead({ prefetch: false }), ['e14']);
});

test('an image that turns out to be gone leaves the graph before anybody goes there', async () => {
  const { provider } = watched(east.filter(({ id }) => id !== 'e16'));
  const { nav, host, graph } = await at('e15', east, provider);
  await settle();
  assert.equal(graph.track('e16'), null);
  assert.equal(nav.getLinks()!.find(({ kind }) => kind === 'next')!.imageId, 'e17');
  assert.deepEqual(host.preloads.map(({ id }) => id), ['e17']);
  assert.deepEqual(host.of('error'), []);
  assert.equal((await nav.step('next'))!.id, 'e17');
});

test('links of a server are followed too', async () => {
  const link = (imageId: string, kind: NavLink['kind'], bearing: number): NavLink => ({ imageId, kind, bearing, distance: 10, projection: 'equirectangular', capturedAt: null });
  const { asked, provider } = watched(east, [link('e16', 'next', 90), link('e3', 'branch', 0)]);
  const { host } = await at('e15', east, provider, { bound: false });
  await settle();
  assert.deepEqual(asked, ['e16']);
  assert.deepEqual(host.preloads.map(({ id }) => id), ['e16']);
});
