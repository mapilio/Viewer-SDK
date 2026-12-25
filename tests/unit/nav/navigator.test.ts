import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNavigator } from '../../../src/nav/controller.ts';
import { cellKey } from '../../../src/nav/cells.ts';
import { bindGraph, createClientGraph } from '../../../src/nav/graph.ts';
import type { ClientGraph, Navigator } from '../../../src/nav/internal.ts';
import { angleDiff } from '../../../src/shared/angles.ts';
import { viewerError } from '../../../src/shared/errors.ts';
import type {
  ErrorCode,
  ImageryProvider,
  LngLat,
  NavLink,
  RequestOptions,
  StepDirection,
  Unprojected,
} from '../../../src/types/index.ts';
import { FakeHost, last, settle } from './host.ts';
import { at, capabilities, east, nodeOf, setup, toward } from './line.ts';
import { addCell, byCell, cellOf, graphFrom, place, secondsAfter, stub } from './world.ts';

const homeOf = (id: string): string => cellKey(...cellOf(east.find((item) => item.id === id)!.lngLat));

const code = (wanted: ErrorCode) => (error: { code: string }): boolean => {
  assert.equal(error.code, wanted);
  return true;
};

const outcome = (promise: Promise<unknown>): Promise<unknown> =>
  Promise.race([promise.then((value) => value ?? 'null', (error: { code: string }) => error.code), settle().then(() => 'pending')]);

const never = <T>(): Promise<T> => new Promise(() => {});

const look = (bearing: number, distance: number): Unprojected => ({ bearing, pitch: (-Math.atan(2 / distance) * 180) / Math.PI }) as Unprojected;

const linkAt = (bearing: number): NavLink => ({ imageId: 'e16', kind: 'branch', bearing, distance: 9, projection: 'equirectangular', capturedAt: null });

const linksAt = (bearing: number): Partial<ImageryProvider> => ({
  capabilities: { ...capabilities, links: 'server' },
  getLinks: async () => ({ links: [linkAt(bearing)], alternates: [] }),
});

test('a step takes a link within its window', async () => {
  const goes = async (bearing: number, direction: StepDirection): Promise<boolean> => {
    const { nav } = await at('e15', east, linksAt(bearing));
    return (await nav.step(direction)) !== null;
  };
  for (const [bearing, direction, wanted] of [
    [149, 'forward', true],
    [151, 'forward', false],
    [151, 'right', true],
    [149, 'right', false],
    [209, 'right', true],
    [211, 'right', false],
    [211, 'back', true],
    [331, 'left', true],
    [329, 'left', false],
  ] as const) {
    assert.equal(await goes(bearing, direction), wanted, `${direction} at ${bearing}`);
  }
});

test('the loader goes on after a failure, and an image without pixels leaves the graph', async () => {
  const { host, nav, graph } = await at('e15', east);
  host.log.length = 0;
  host.show = async () => {
    throw viewerError('image_unavailable');
  };
  await assert.rejects(nav.moveTo('e16'), code('image_unavailable'));
  assert.equal(last(host.busy), false);
  assert.equal(graph.track('e16'), null);
  assert.equal(nav.getLinks()!.find(({ kind }) => kind === 'next')!.imageId, 'e17');
  assert.deepEqual(host.log, ['navigate start', 'navigate cancel image_unavailable', 'links']);
});

test('late answers about the former image are dropped and its requests called off', async () => {
  const signals: AbortSignal[] = [];
  const answers: (() => void)[] = [];
  const graph = graphFrom(east);
  const { host, nav } = setup(east, {
    getLinks: (id: string, options?: RequestOptions) => {
      signals.push(options!.signal!);
      return new Promise((resolve) => answers.push(() => resolve(graph.links(id)!)));
    },
  }, { bound: false });
  await nav.moveTo('e15');
  await nav.moveTo('e20');
  assert.deepEqual(signals.map(({ aborted }) => aborted), [true, false]);
  answers[1]!();
  await settle();
  answers[0]!();
  await settle();
  assert.deepEqual(host.of('links').map(({ imageId }) => imageId), ['e20']);
  nav.destroy();
  assert.equal(signals[1]!.aborted, true);
});

test('the list of a sequence that was left is called off', async () => {
  const signals: AbortSignal[] = [];
  const other = stub('f', 0, 90, { sequenceId: 'f' });
  const { nav, host } = setup([...east, other], {
    getSequence: (_, options) => {
      signals.push(options!.signal!);
      return never();
    },
  });
  await nav.moveTo('e15');
  await nav.moveTo('e16');
  assert.equal(signals.length, 1);
  await nav.moveTo('f');
  assert.deepEqual(signals.map(({ aborted }) => aborted), [true, false]);
  assert.deepEqual(host.of('sequence'), []);
});

test('a place is looked for within 50 m, or as far as the provider reaches', async () => {
  const radii: number[] = [];
  const near = (maxRadius: number, search?: number): Promise<unknown> => {
    const { nav } = setup(east, {
      capabilities: { ...capabilities, maxRadius },
      getNear: async (_, radius) => {
        radii.push(radius);
        return [];
      },
    });
    return assert.rejects(nav.moveTo({ lngLat: place(0, 0), radius: search }), code('no_image_near'));
  };
  await near(200);
  await near(25);
  await near(200, 80);
  assert.deepEqual(radii, [50, 25, 80]);
});

test('an image that was left at its preview is drawn in full when the next move fails', async () => {
  const { host, nav } = setup(east);
  host.manual = true;
  const first = nav.moveTo('e15');
  await settle();
  host.shows[0]!.enter();
  await assert.rejects(nav.moveTo('nowhere'), code('image_not_found'));
  await assert.rejects(first, code('superseded'));
  assert.equal(nav.getImage()!.id, 'e15');
  assert.equal(host.shows.length, 2);
  const { node, options } = host.shows[1]!;
  assert.deepEqual([node.id, options.keepView, options.transition, options.signal], ['e15', true, 'cut', undefined]);
  const again = nav.moveTo('e15');
  assert.equal(await outcome(again), 'pending');
  host.shows[1]!.resolve();
  assert.equal((await again).id, 'e15');
  await nav.moveTo('e15');
  assert.equal(host.shows.length, 2);
});

test('going back to an image that was left at its preview waits until it is shown', async () => {
  const { host, nav } = setup(east);
  host.manual = true;
  void nav.moveTo('e15');
  await settle();
  host.shows[0]!.enter();
  const away = nav.moveTo('e20');
  const back = nav.moveTo('e15');
  await assert.rejects(away, code('superseded'));
  assert.equal(host.shows.length, 2);
  assert.equal(await outcome(back), 'pending');
  host.shows[1]!.reject(viewerError('image_timeout'));
  await assert.rejects(back, code('image_timeout'));
  const retry = nav.moveTo({ imageId: 'e15' });
  assert.equal(host.shows.length, 3);
  host.shows[2]!.resolve();
  assert.equal((await retry).id, 'e15');
  assert.deepEqual(host.of('error'), []);
});

test('an image whose move was called off after its preview is still drawn in full', async () => {
  const { host, nav } = setup(east);
  host.manual = true;
  const control = new AbortController();
  const move = nav.moveTo('e15', { signal: control.signal });
  await settle();
  host.shows[0]!.enter();
  control.abort();
  await assert.rejects(move, code('aborted'));
  assert.deepEqual(host.shows.map(({ node }) => node.id), ['e15', 'e15']);
});

test('an image that cannot be drawn in full is not asked for over and over', async () => {
  const { host, nav } = setup(east);
  host.manual = true;
  const move = nav.moveTo('e15');
  await settle();
  host.shows[0]!.enter();
  host.shows[0]!.reject(viewerError('image_decode_failed'));
  await assert.rejects(move, code('image_decode_failed'));
  await settle();
  assert.equal(nav.getImage()!.id, 'e15');
  assert.equal(host.shows.length, 1);
  assert.deepEqual(host.of('error'), []);
});

test('destroy ends every promise, also where the provider does not listen', async () => {
  const { host, nav } = await at('e15', east, { getLinks: never, getSequence: never, getNear: never }, { bound: false });
  const pending = [
    nav.step('next'),
    nav.getSequence(),
    nav.moveTo({ lngLat: place(0, 0) }),
  ];
  assert.deepEqual(await Promise.all(pending.map(outcome)), ['pending', 'pending', 'pending']);
  nav.destroy();
  assert.deepEqual(await Promise.all(pending.map(outcome)), ['destroyed', 'destroyed', 'destroyed']);
  assert.equal(host.log.includes('navigate cancel destroyed'), false);
});

test('destroy ends a step that waits for the links, and so does the next image', async () => {
  const { nav } = await at('e15', east, { getLinks: never }, { bound: false });
  const step = nav.step('next');
  assert.equal(await outcome(step), 'pending');
  nav.destroy();
  assert.equal(await outcome(step), 'destroyed');
  const { nav: other, host } = await at('e15', east, { getLinks: never }, { bound: false });
  host.manual = true;
  const move = other.moveTo('e20');
  await settle();
  const late = other.step('next');
  host.shows[1]!.resolve();
  assert.equal((await move).id, 'e20');
  assert.equal(await outcome(late), 'pending');
  other.destroy();
  assert.equal(await outcome(late), 'destroyed');
});

test('a listener of the image event may step on', async () => {
  const { nav, host } = setup(east);
  let step: Promise<unknown> | undefined;
  host.listener = (type) => {
    if (type === 'image') step ??= nav.step('next');
  };
  await assert.rejects(nav.moveTo('e15'), code('superseded'));
  assert.equal(((await step) as { id: string }).id, 'e16');
});

test('nothing happens after destroy', async () => {
  let requests = 0;
  let calls = 0;
  const { host, nav, graph } = await at('e15', east, {
    getSequence: async () => {
      requests++;
      throw viewerError('network');
    },
  });
  nav.destroy();
  nav.destroy();
  const before = requests;
  host.setGroundMarkers = () => void calls++;
  host.setGroundCursor = () => void calls++;
  host.show = async () => void calls++;
  await assert.rejects(nav.getSequence(), code('destroyed'));
  nav.press({ ...look(90, 20), point: { x: 1, y: 1 }, pointerType: 'mouse' });
  nav.viewChanged();
  nav.play();
  await host.clock.run(2000);
  nav.setPoseCorrections([{ imageId: 'e15', cameraHeight: 3 }]);
  nav.refresh({ speed: 2 });
  nav.groundHover(look(90, 20));
  graph.remove('e16');
  await settle();
  assert.equal(requests, before);
  assert.equal(calls, 0);
  assert.equal(nav.getImage()!.id, 'e15');
});

test('a signal ends a step that waits for the links', async () => {
  const { nav } = await at('e15', east, { getLinks: never }, { bound: false });
  const control = new AbortController();
  const step = nav.step('next', { signal: control.signal });
  control.abort();
  await assert.rejects(step, code('aborted'));
  await assert.rejects(nav.step('next', { signal: control.signal }), code('aborted'));
});

test('a provider that throws at once does no harm', async () => {
  const broken = (): never => {
    throw new TypeError('broken');
  };
  const { nav, host } = setup(east, { getSequence: broken, getLinks: broken }, { bound: false });
  assert.equal((await nav.moveTo('e15')).id, 'e15');
  assert.equal(await nav.getSequence(), null);
  await settle();
  assert.equal(host.log.includes('navigate end'), true);
  assert.deepEqual(host.of('error').map((error) => error.code), ['provider_error', 'provider_error', 'provider_error']);
});

test('an answer that is not what was promised is an error, and nobody waits for more', async () => {
  const odd = { ...toward('e1', 90), capturedAt: 5, sameDirection: true };
  for (const answer of [{ links: [] }, { links: [], alternates: [odd] }, undefined]) {
    const { nav, host } = await at('e15', east, {
      capabilities: { ...capabilities, links: 'server' },
      getLinks: async () => answer as never,
    }, { bound: false });
    assert.equal(await nav.step('left'), null);
    nav.press({ ...look(90, 20), pitch: 10, point: { x: 1, y: 1 }, pointerType: 'mouse' });
    nav.play();
    await settle();
    assert.equal(last(host.of('sceneclick')).targetImageId, null);
    assert.notEqual(nav.getPlayback().state, 'playing');
    assert.deepEqual(host.of('error').map((error) => error.code), ['provider_error']);
  }
});

test('destroy lets go of the page', async () => {
  const { nav, host } = await at('e15', east);
  const page = host.clock.window.document;
  const gone: string[] = [];
  const { removeEventListener } = page;
  page.removeEventListener = (type, ...rest) => {
    gone.push(type);
    removeEventListener.call(page, type, ...rest);
  };
  nav.play();
  nav.destroy();
  assert.deepEqual(gone, ['visibilitychange']);
  const { length } = host.events;
  host.hide(true);
  host.hide(false);
  await host.clock.run(5000);
  assert.equal(host.events.length, length);
});

test('a step that finds no way does not call a move off', async () => {
  const { nav, host } = await at('e15', east, {
    getLinks: async () => {
      throw viewerError('network');
    },
  }, { bound: false });
  let step: Promise<unknown> | undefined;
  host.listener = (type) => {
    if (type !== 'navigate' || step) return;
    step = nav.step('next');
  };
  const [first, second] = [nav.moveTo('e20'), nav.moveTo('e21')];
  await assert.rejects(first, code('superseded'));
  assert.equal((await second).id, 'e21');
  assert.equal(await step, null);
  assert.equal(last(host.busy), false);
});

test('steps without a link resolve one by one', async () => {
  const { nav } = await at('e15', east);
  assert.deepEqual(await Promise.all([nav.step('left'), nav.step('right')]), [null, null]);
});

test('the pose is asked for again when more is known around the image', async () => {
  let known = false;
  const asked: (string | undefined)[] = [];
  const graph = graphFrom(east);
  const { provider, host } = (() => {
    const own: ImageryProvider = {
      name: 'line',
      attribution: '',
      capabilities,
      async getImage(id, options) {
        asked.push(options?.priority);
        const found = east.find((item) => item.id === id)!;
        return known ? nodeOf(found) : nodeOf(found, { bearing: null, bearingSource: 'none', travelBearing: null });
      },
      getNear: async (center, radius) => graph.near(center, radius),
      async getLinks(id) {
        await settle();
        known = true;
        return graph.links(id)!;
      },
    };
    return { provider: own, host: new FakeHost() };
  })();
  bindGraph(provider, { ...graph, links: (id) => (known ? graph.links(id) : null) });
  const nav = createNavigator(host, provider, { prefetch: false });
  await nav.moveTo('e15', { view: { bearing: 30 } });
  assert.equal(nav.getImage()!.pose.tier, 'none');
  assert.deepEqual(host.markers, []);
  for (let i = 0; i < 20 && nav.getImage()!.pose.tier === 'none'; i++) await settle();
  assert.deepEqual(asked, ['high', 'low']);
  assert.equal(nav.getImage()!.pose.travelBearing, 90);
  assert.equal(host.markers.length, 2);
  assert.equal(host.shows.length, 2);
  assert.deepEqual(host.shows[1]!.options, { keepView: true, transition: 'cut' });
  assert.equal(host.shows[1]!.node.pose.bearing, 90);
  assert.equal(host.of('image').length, 1);
  host.yaw = 0;
  assert.equal((await nav.step('forward'))!.id, 'e16');
  await settle();
  assert.deepEqual(asked, ['high', 'low', 'high']);
});

test('a cell that comes late brings other targets and another look at the pose', async () => {
  const graph = createClientGraph();
  const cells = byCell(east);
  const [home, ...others] = [...cells.keys()].sort((a, b) => Number(b === homeOf('e15')) - Number(a === homeOf('e15')));
  assert.equal(home, homeOf('e15'));
  addCell(graph, home!, cells.get(home!)!);
  for (const { x, y } of graph.missing('e15')) addCell(graph, cellKey(x, y), null);
  const asked: string[] = [];
  const { nav, host } = await at('e15', east, {
    getImage: async (id) => {
      asked.push(id);
      return nodeOf(east.find((item) => item.id === id)!);
    },
    getLinks: async (id) => graph.links(id)!,
  }, { graph, options: { prefetch: false } });
  host.place = 90;
  nav.refresh({});
  assert.deepEqual([host.of('links').length, asked.length], [1, 1]);
  assert.equal(host.markers[0]!.id, 'e16');
  for (const key of others) addCell(graph, key, cells.get(key)!);
  await settle();
  assert.equal(host.of('links').length, 1);
  assert.equal(host.markers[0]!.id, 'e24');
  assert.ok(asked.length > 1);
  nav.destroy();
});

test('the list of the sequence may change the pose', async () => {
  let listed = false;
  const { nav, host } = await at('e15', east, {
    getImage: async (id) => nodeOf(east.find((item) => item.id === id)!, listed ? { bearing: 200, bearingSource: 'direct', grade: 'C' } : {}),
    getSequence: async (sequenceId) => {
      await settle();
      listed = true;
      return { sequenceId, frames: east };
    },
  });
  await nav.getSequence();
  await settle();
  const { pose, sequence } = nav.getImage()!;
  assert.deepEqual([pose.bearing, pose.tier, sequence!.position, sequence!.count], [200, 'approximate', 15, 30]);
  assert.equal(last(host.shows).node.pose.bearing, 200);
});

test('the provider has the last word on the links', async () => {
  const { graph, host, nav } = await at('e15', east, {
    getLinks: async (id) => {
      await settle();
      const answer = graphFrom(east).links(id)!;
      return id === 'e15' ? { ...answer, links: answer.links.slice(0, 1) } : answer;
    },
  });
  await settle();
  assert.deepEqual(host.of('links').map(({ links }) => links.length), [2, 1]);
  assert.equal(nav.getLinks()!.length, 1);
  assert.equal(graph.links('e15')!.links.length, 2);
  await nav.moveTo('e20');
  await settle();
  await settle();
  assert.deepEqual(host.of('links').filter(({ imageId }) => imageId === 'e20').length, 1);
});

test('the graph is told where the viewer stands', async () => {
  const places: (LngLat | null)[] = [];
  const graph: ClientGraph = { ...graphFrom(east), retain: (_, where) => void places.push(where) };
  const provider: ImageryProvider = {
    name: 'line',
    attribution: '',
    capabilities,
    getImage: async (id) => nodeOf(east.find((item) => item.id === id)!),
    getNear: async () => [],
  };
  bindGraph(provider, graph);
  const nav = createNavigator(new FakeHost(), provider, {});
  await nav.moveTo('e15');
  await nav.moveTo('e16');
  nav.destroy();
  assert.deepEqual(places, [east[15]!.lngLat, east[16]!.lngLat, null]);
});

test('a listener of the links or the alternates may destroy the navigator', async () => {
  const street = [...east, stub('old', -50, 1, { sequenceId: 'o', capturedAt: secondsAfter(-9e6) }), ...[-1, 1, 2].map((i) => stub(`old${i}`, -50 + 10 * i, 1, { sequenceId: 'o', capturedAt: secondsAfter(-9e6 + i) }))];
  for (const wanted of ['links', 'alternates'] as const) {
    const asked: string[] = [];
    const { nav, host } = setup(street, {
      async getSequence(sequenceId) {
        asked.push(sequenceId);
        return { sequenceId, frames: [] };
      },
    });
    host.listener = (type) => {
      if (type === wanted) nav.destroy();
    };
    await assert.rejects(nav.moveTo('e10'), { code: 'destroyed' });
    await settle();
    assert.equal(host.of(wanted).length, 1, wanted);
    assert.deepEqual([asked, host.of('sequence').length], [[], 0], wanted);
  }
});

test('a move that is replaced before anybody was told of it leaves no trace', async () => {
  const line = await at('e10', east);
  line.nav.play();
  await settle();
  line.host.events.length = 0;
  line.host.listener = (type) => {
    if (type === 'playback' && line.nav.getPlayback().state === 'paused') void line.nav.moveTo('e3');
  };
  await assert.rejects(line.nav.moveTo('e5'), { code: 'superseded' });
  await settle();
  assert.deepEqual(line.host.of('navigate').map(({ phase, to }) => `${phase} ${to}`), ['start e3', 'end e3']);
});

test('options that are null count as none', async () => {
  const { nav } = await at('e10', east);
  assert.equal((await nav.moveTo('e11', null as never)).id, 'e11');
  assert.equal((await nav.step('next', null as never))!.id, 'e12');
  await assert.rejects(nav.moveTo('', null as never), { name: 'ViewerError' });
});

test('a move asks for nothing as long as nobody can see the viewer', async () => {
  const asked: string[] = [];
  const { nav, host } = setup(east, {
    async getImage(id) {
      asked.push(id);
      return nodeOf(east.find((item) => item.id === id)!);
    },
  });
  let wake = (): void => {};
  const asleep = new Promise<void>((resolve) => (wake = resolve));
  host.asleep = () => asleep;
  const caller = new AbortController();
  const dropped = nav.moveTo('e4', { signal: caller.signal });
  await settle();
  caller.abort();
  await assert.rejects(dropped, { code: 'aborted' });
  const kept = nav.moveTo('e5');
  await settle();
  assert.deepEqual([asked, host.shows.length], [[], 0]);
  assert.deepEqual(host.of('navigate').map(({ phase, to }) => `${phase} ${to}`), ['start e4', 'cancel e4', 'start e5']);
  wake();
  assert.equal((await kept).id, 'e5');
  assert.equal(asked[0], 'e5');
  assert.ok(!asked.includes('e4'));
});

test('destroy stops listening to a graph that others go on using', async () => {
  const graph = graphFrom(east);
  let listeners = 0;
  const { onChange } = graph;
  graph.onChange = (cb) => {
    const end = onChange(cb);
    listeners++;
    return () => {
      listeners--;
      end();
    };
  };
  const [first, second] = [await at('e10', east, {}, { graph }), await at('e12', east, {}, { graph })];
  assert.equal(listeners, 2);
  first.nav.destroy();
  assert.equal(listeners, 1);
  second.nav.destroy();
  assert.equal(listeners, 0);
});
