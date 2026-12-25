import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withClientGraph } from '../../../src/data/provider.ts';
import { createNavigator } from '../../../src/nav/controller.ts';
import { bindGraph } from '../../../src/nav/graph.ts';
import type { ClientGraph, Navigator } from '../../../src/nav/internal.ts';
import { angleDiff } from '../../../src/shared/angles.ts';
import { viewerError } from '../../../src/shared/errors.ts';
import { bearingBetween, metresBetween } from '../../../src/shared/local.ts';
import type { ErrorCode, ImageryProvider, ImageStub, LngLat, ViewerOptions, ViewTarget } from '../../../src/types/index.ts';
import { closest, sequence } from '../../fixtures/town.ts';
import { mockProvider, townWorld } from '../../helpers/mock-world.ts';
import { FakeHost, last, settle } from './host.ts';
import { setup as line } from './line.ts';
import { graphFrom, secondsAfter, stub } from './world.ts';

const world = townWorld();
const stubs = world.ids.map((id): ImageStub => {
  const { lngLat } = world.node(id)!;
  return world.near(lngLat, 0.5).find((item) => item.id === id)!;
});
const street = sequence('main-east').points.map(({ id }) => String(id));
const start = street[20]!;
const mainId = sequence('main-east').id;

interface Setup {
  host: FakeHost;
  nav: Navigator;
  graph: ClientGraph;
}

function setup(overrides: Partial<ImageryProvider> = {}, options: ViewerOptions = {}, bound = true): Setup {
  const graph = graphFrom(stubs);
  const provider = mockProvider(world, { getLinks: async (id) => graph.links(id) ?? { links: [], alternates: [] }, ...overrides });
  if (bound) bindGraph(provider, graph);
  const host = new FakeHost();
  return { host, graph, nav: createNavigator(host, provider, options) };
}

async function at(id: string, overrides?: Partial<ImageryProvider>, options?: ViewerOptions, bound?: boolean): Promise<Setup> {
  const made = setup(overrides, options, bound);
  await made.nav.moveTo(id);
  await settle();
  made.host.log.length = 0;
  made.host.events.length = 0;
  made.host.shows.length = 0;
  made.host.busy.length = 0;
  return made;
}

const code = (wanted: ErrorCode) => (error: { name: string; code: string }): boolean => {
  assert.equal(error.name, 'ViewerError');
  assert.equal(error.code, wanted);
  return true;
};

test('a move tells what happens in the order of the contract', async () => {
  const { host, nav } = setup();
  const image = await nav.moveTo(start);
  assert.equal(image, nav.getImage());
  assert.equal(image.id, start);
  assert.equal(image.pose.tier, 'assumed');
  await settle();
  assert.ok(host.log.indexOf('sequence') > host.log.indexOf('image'));
  assert.deepEqual(
    host.log.filter((entry) => entry !== 'sequence'),
    ['navigate start', 'load preview', 'image', 'links', 'alternates', 'load base', 'navigate end'],
  );
  assert.deepEqual(host.of('navigate'), [
    { phase: 'start', cause: 'api', from: null, to: start },
    { phase: 'end', cause: 'api', from: null, to: start },
  ]);
  assert.equal(host.of('image')[0]!.previous, null);
  assert.deepEqual(host.busy, [true, false]);
  assert.equal(host.of('links')[0]!.links, nav.getLinks());
  const [list] = host.of('sequence');
  assert.equal(list!.sequenceId, mainId);
  assert.equal(list!.frames[list!.position]!.id, start);
  assert.equal(nav.getImage()!.sequence!.position, list!.position);
  assert.equal(nav.getImage()!.sequence!.count, list!.frames.length);
});

test('the image is entered when the host says so, or at the latest when it is shown', async () => {
  const { host, nav } = setup();
  host.manual = true;
  const move = nav.moveTo(start);
  await settle();
  assert.equal(nav.getImage(), null);
  host.shows[0]!.enter();
  assert.equal(nav.getImage()!.id, start);
  host.shows[0]!.enter();
  host.shows[0]!.resolve();
  await move;
  assert.equal(host.of('image').length, 1);
  const other = setup();
  other.host.enters = false;
  await other.nav.moveTo(start);
  assert.deepEqual(other.host.log.slice(0, 5), ['navigate start', 'load preview', 'load base', 'image', 'links']);
});

test('the current image resolves at once and emits nothing', async () => {
  const { host, nav } = await at(start);
  assert.equal(await nav.moveTo(start), nav.getImage());
  assert.equal(await nav.moveTo({ imageId: Number(start) }), nav.getImage());
  assert.deepEqual(host.log, []);
  assert.equal(host.shows.length, 0);
  assert.equal(host.stays, 2);
  await nav.moveTo(start, { view: { pitch: 5 } });
  assert.deepEqual(host.shows[0]!.options, { keepView: true, view: { pitch: 5 }, transition: 'cut' });
});

test('the latest move wins', async () => {
  const { host, nav } = await at(start);
  const [first, second] = [nav.moveTo(street[30]!), nav.moveTo(street[31]!)];
  await assert.rejects(first, code('superseded'));
  assert.equal((await second).id, street[31]);
  assert.deepEqual(host.log.slice(0, 3), ['navigate start', 'navigate cancel superseded', 'navigate start']);
  assert.deepEqual(host.of('error'), []);
  assert.deepEqual(host.of('image').map(({ image }) => image.id), [street[31]]);
  assert.deepEqual(host.busy, [true, true, false]);
});

test('asking for the current image calls a running move off', async () => {
  const { host, nav } = await at(start);
  const away = nav.moveTo(street[30]!);
  assert.equal((await nav.moveTo(start)).id, start);
  await assert.rejects(away, code('superseded'));
  await settle();
  assert.equal(nav.getImage()!.id, start);
  assert.deepEqual(host.log, ['navigate start', 'navigate cancel superseded']);
  assert.equal(last(host.busy), false);
});

test('a move to the image that is on its way joins it', async () => {
  const { host, nav } = await at(start);
  const control = new AbortController();
  const first = nav.moveTo(street[30]!, { signal: control.signal });
  const second = nav.moveTo(street[30]!);
  control.abort();
  await assert.rejects(first, code('aborted'));
  assert.equal((await second).id, street[30]);
  assert.deepEqual(host.log.filter((entry) => entry.startsWith('navigate')), ['navigate start', 'navigate end']);
});

test('a signal stops the only caller', async () => {
  const { host, nav } = await at(start);
  host.manual = true;
  const control = new AbortController();
  const move = nav.moveTo(street[30]!, { signal: control.signal });
  await settle();
  control.abort();
  await assert.rejects(move, code('aborted'));
  assert.equal(host.shows[0]!.options.signal!.aborted, true);
  assert.deepEqual(host.log, ['navigate start', 'navigate cancel aborted']);
  assert.equal(nav.getImage()!.id, start);
  await assert.rejects(nav.moveTo(street[31]!, { signal: control.signal }), code('aborted'));
  assert.equal(host.log.length, 2);
});

test('a failed move leaves the image alone and is reported once', async () => {
  const { host, nav, graph } = await at(start, {
    getImage: async (id) => {
      if (id === street[21]) throw viewerError('image_not_found', 'gone', { imageId: id });
      if (id === street[22]) throw new TypeError('broken');
      return world.node(id)!;
    },
  }, { prefetch: false });
  assert.ok(nav.getLinks()!.some(({ imageId }) => imageId === street[21]));
  await assert.rejects(nav.moveTo(street[21]!), code('image_not_found'));
  assert.equal(nav.getImage()!.id, start);
  assert.deepEqual(host.log, ['navigate start', 'navigate cancel image_not_found', 'error', 'links']);
  assert.ok(!nav.getLinks()!.some(({ imageId }) => imageId === street[21]));
  assert.equal(graph.track(street[21]!), null);
  await assert.rejects(nav.moveTo(street[22]!), (error: { code: string; imageId: string; cause: unknown }) => {
    assert.deepEqual([error.code, error.imageId], ['provider_error', street[22]]);
    return error.cause instanceof TypeError;
  });
  assert.equal(host.of('error').length, 2);
  assert.equal((await nav.moveTo(street[23]!)).id, street[23]);
});

test('a picture that the provider describes wrongly is told, and nothing leads there any more', async () => {
  const { host, nav } = await at(start, {}, { prefetch: false });
  host.manual = true;
  const move = nav.moveTo(street[21]!);
  await settle();
  host.shows[0]!.reject(viewerError('invalid_options', 'Invalid source'));
  await assert.rejects(move, (error: { code: string; message: string; imageId: string; fatal: boolean }) => {
    assert.deepEqual([error.code, error.message, error.imageId, error.fatal], ['image_unavailable', 'Invalid source', street[21], true]);
    return true;
  });
  assert.deepEqual(host.of('error').map(({ code }) => code), ['image_unavailable']);
  assert.ok(!nav.getLinks()!.some(({ imageId }) => imageId === street[21]));
  assert.equal(nav.getImage()!.id, start);
});

test('a provider that fails before there is an image says nothing about one', async () => {
  const { host, nav } = await at(start, {
    findNearest: async () => {
      throw viewerError('invalid_options', 'No such layer');
    },
  });
  await assert.rejects(nav.moveTo({ lngLat: [29, 41] }), (error: { code: string; message: string; imageId?: unknown }) => {
    assert.deepEqual([error.code, error.message, error.imageId], ['provider_error', 'No such layer', undefined]);
    return true;
  });
  assert.deepEqual(host.of('error').map(({ code }) => code), ['provider_error']);
});

test('a view may be one that a viewer has told, or have members that are not set', async () => {
  const { host, nav } = await at(start);
  const views = [{ ...host.getView(), flat: false, bearingAccuracy: 'exact' }, null, { bearing: null, pitch: 3 }, { hfov: undefined }];
  for (const [i, view] of views.entries()) assert.equal((await nav.moveTo(street[21 + i]!, { view: view as ViewTarget })).id, street[21 + i]);
  assert.equal(last(await Promise.all([nav.step('prev', { view: host.getView() })]))!.id, street[23]);
});

test('bad arguments reject and leave a running move alone', async () => {
  const { host, nav } = setup();
  const move = nav.moveTo(start);
  for (const [target, wanted] of [
    ['', 'invalid_id'],
    [1.5, 'invalid_id'],
    [undefined, 'invalid_id'],
    [null, 'invalid_target'],
    [{}, 'invalid_target'],
    [{ lngLat: [1] }, 'invalid_target'],
    [{ lngLat: [1, 95] }, 'invalid_target'],
    [{ lngLat: [1, 2], radius: -1 }, 'invalid_target'],
    [{ sequenceId: '' }, 'invalid_target'],
    [{ sequenceId: mainId, position: -1 }, 'invalid_target'],
    [{ sequenceId: mainId, legacyIndex: 0 }, 'invalid_target'],
  ] as const) {
    await assert.rejects(nav.moveTo(target as unknown as string), code(wanted));
  }
  await assert.rejects(nav.moveTo(street[21]!, { view: { fov: NaN } }), code('invalid_options'));
  await assert.rejects(nav.moveTo(street[21]!, { view: { bearing: '90' as unknown as number } }), code('invalid_options'));
  assert.equal((await move).id, start);
  assert.deepEqual(host.of('error'), []);
});

test('a place leads to the best image near it', async () => {
  const spot = closest('main-east', 0, 0).lngLat;
  const lngLat: [number, number] = [spot[0], spot[1]];
  for (const findNearest of [true, false]) {
    const { nav, host } = setup(findNearest ? {} : { findNearest: undefined });
    for (const prefer of ['best', 'nearest'] as const) {
      const image = await nav.moveTo({ lngLat, radius: 20, prefer });
      assert.equal(image.id, world.nearest(lngLat, 20, prefer));
    }
    assert.equal(host.of('navigate')[0]!.to, null);
    assert.ok(host.of('navigate')[1]!.to);
    await assert.rejects(nav.moveTo({ lngLat: [0, 0] }), code('no_image_near'));
    assert.equal(last(host.of('error')).code, 'no_image_near');
  }
});

test('positions and old indices of a sequence', async () => {
  const { nav, host } = setup();
  const { frames } = world.sequence(mainId)!;
  assert.equal((await nav.moveTo({ sequenceId: mainId })).id, frames[0]!.id);
  assert.equal((await nav.moveTo({ sequenceId: mainId, position: 7 })).id, frames[7]!.id);
  assert.equal((await nav.moveTo({ sequenceId: mainId, legacyIndex: 9 })).id, world.legacy(mainId, 9));
  await assert.rejects(nav.moveTo({ sequenceId: mainId, position: 9999 }), code('image_not_found'));
  await assert.rejects(nav.moveTo({ sequenceId: 'nowhere' }), code('image_not_found'));
  assert.equal(host.of('error').length, 2);
  const bare = setup({ getSequence: undefined, resolve: undefined });
  await assert.rejects(bare.nav.moveTo({ sequenceId: mainId }), code('unsupported'));
  await assert.rejects(bare.nav.moveTo({ sequenceId: mainId, legacyIndex: 3 }), code('unsupported'));
  assert.deepEqual(bare.host.of('error'), []);
  await bare.nav.moveTo(start);
  assert.equal(await bare.nav.getSequence(), null);
});

test('steps follow the view and the sequence', async () => {
  const { host, nav } = await at(start);
  const links = nav.getLinks()!;
  const next = links.find(({ kind }) => kind === 'next')!;
  const prev = links.find(({ kind }) => kind === 'prev')!;
  host.yaw = 20;
  assert.equal((await nav.step('forward'))!.id, next.imageId);
  assert.equal((await nav.step('back'))!.id, start);
  assert.equal((await nav.step('prev'))!.id, prev.imageId);
  assert.equal((await nav.step('next'))!.id, start);
  assert.equal(await nav.step('left'), null);
  host.yaw = 90;
  assert.equal(await nav.step('forward'), null);
  assert.equal((await nav.step('left', {}, 'keyboard'))!.id, next.imageId);
  assert.equal(last(host.of('navigate')).cause, 'keyboard');
  assert.equal(await setup().nav.step('next'), null);
});

test('a step waits for the links and gives way to a later call', async () => {
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const graph = graphFrom(stubs);
  const { nav } = await at(start, {
    getLinks: async (id) => {
      await gate;
      return graph.links(id)!;
    },
  }, {}, false);
  assert.equal(nav.getLinks(), null);
  const [first, second] = [nav.step('next'), nav.step('next')];
  release();
  await assert.rejects(first, code('superseded'));
  assert.equal((await second)!.id, street[21]);
});

test('without a direction only the sequence can be followed', async () => {
  const blind = townWorld({ amend: (node) => ({ ...node, pose: { ...node.pose, bearing: null, bearingSource: 'none' } }) });
  const { nav, host } = await at(start, { getImage: async (id) => blind.node(id)! });
  assert.equal(nav.getImage()!.pose.tier, 'none');
  assert.equal(await nav.step('forward'), null);
  assert.deepEqual(host.markers, []);
  assert.equal(nav.groundClick({ bearing: 0, pitch: -10 } as never), null);
  assert.equal((await nav.step('next', { lookAt: [10, 50] }))!.id, street[21]);
  assert.equal(host.shows[0]!.options.transition, 'fade');
  assert.equal(host.shows[0]!.options.view, undefined);
});

test('the camera walks along the sequence and fades elsewhere', async () => {
  const { host, nav } = await at(start);
  const next = nav.getLinks()!.find(({ kind }) => kind === 'next')!;
  await nav.moveTo(next.imageId);
  assert.deepEqual(last(host.shows).options.transition, { walk: { bearing: next.bearing, distance: next.distance } });
  assert.equal(last(host.shows).options.keepView, true);
  await nav.moveTo(street[24]!);
  const [from, to] = [21, 24].map((i) => world.node(street[i]!)!.lngLat) as [LngLat, LngLat];
  assert.deepEqual(last(host.shows).options.transition, { walk: { bearing: bearingBetween(from, to), distance: metresBetween(from, to) } });
  await nav.moveTo(street[40]!);
  assert.equal(last(host.shows).options.transition, 'fade');
  await nav.moveTo(street[41]!, { transition: 'cut', keepView: false });
  assert.deepEqual([last(host.shows).options.transition, last(host.shows).options.keepView], ['cut', false]);
  const still = await at(start, {}, { transition: 'fade' });
  await still.nav.step('next');
  assert.equal(last(still.host.shows).options.transition, 'fade');
});

test('an image is opened, unless somebody steps to it from the one beside it', async () => {
  const { host, nav } = setup({}, { doubleClickZoom: false, transition: 'fade' });
  const opens = async (move: Promise<unknown>): Promise<boolean | undefined> => {
    await move;
    await settle();
    return last(host.shows).options.isOpened;
  };
  assert.equal(await opens(nav.moveTo(start, { transition: 'cut' }, 'init')), true);
  assert.equal(await opens(nav.step('next', {}, 'keyboard')), false);
  assert.equal(await opens(nav.moveTo(street[22]!, {}, 'control')), false);
  assert.equal(await opens(nav.moveTo(street[23]!)), false);
  assert.equal(await opens(nav.moveTo(street[40]!)), true);
  assert.equal(await opens(nav.moveTo(street[60]!, {}, 'control')), true);
  assert.equal(await opens(nav.moveTo(street[63]!, {}, 'click')), false);
  assert.equal(await opens(nav.moveTo(String(closest('lane').id), { transition: 'cut' }, 'timetravel')), true);
});

test('lookAt turns to a place', async () => {
  const { host, nav } = await at(start);
  const place = world.node(street[50]!)!.lngLat;
  const image = await nav.moveTo(street[30]!, { lookAt: place, view: { fov: 40 } });
  assert.deepEqual(last(host.shows).options.view, { fov: 40, bearing: bearingBetween(image.lngLat, place) });
});

test('links change with the graph', async () => {
  const { host, nav, graph } = await at(start);
  const before = nav.getLinks();
  graph.remove(street[21]!);
  assert.deepEqual(host.log, ['links']);
  assert.notEqual(nav.getLinks(), before);
  assert.equal(nav.getLinks()!.find(({ kind }) => kind === 'next')!.imageId, street[22]);
  graph.remove(street[60]!);
  nav.destroy();
  graph.remove(street[22]!);
  assert.deepEqual(host.log, ['links']);
});

test('an image that opens after all is back on the way', async () => {
  const { host, nav } = await at(start);
  const { show } = host;
  host.show = async () => {
    throw viewerError('image_unavailable');
  };
  await assert.rejects(nav.moveTo(street[21]!), code('image_unavailable'));
  const next = (): string | undefined => nav.getLinks()?.find(({ kind }) => kind === 'next')?.imageId;
  assert.equal(next(), street[22]);
  host.show = show;
  await nav.moveTo(street[21]!);
  await settle();
  assert.equal(next(), street[22]);
  assert.equal((await nav.step('prev'))!.id, start);
  assert.equal(next(), street[21]);
});

test('links of the provider come first', async () => {
  const own = world.links(start)!.slice(0, 1);
  const { nav } = await at(start, {
    capabilities: { ...mockProvider(world).capabilities, links: 'server' },
    getImage: async (id) => ({ ...world.node(id)!, links: own }),
    getLinks: undefined,
  });
  assert.deepEqual(nav.getLinks(), own);
});

test('links that cannot be loaded are an error, not the end', async () => {
  const { host, nav } = setup({
    getLinks: async () => {
      throw viewerError('network');
    },
  }, {}, false);
  assert.equal((await nav.moveTo(start)).id, start);
  await settle();
  assert.equal(nav.getLinks(), null);
  assert.deepEqual(host.of('error').map((error) => error.code), ['network']);
  assert.equal(await nav.step('next'), null);
});

async function stranded(code: ErrorCode = 'provider_error') {
  const server = { down: true, asked: [] as string[] };
  const answer = <T>(what: string, value: T): T => {
    server.asked.push(what);
    if (server.down) throw viewerError(code);
    return value;
  };
  const made = setup({
    getLinks: async (id) => answer('links', { links: world.links(id)!, alternates: [] }),
    getSequence: async (id) => answer('sequence', world.sequence(id)!),
  }, { prefetch: false }, false);
  await made.nav.moveTo(start);
  await settle();
  const { host, nav } = made;
  assert.deepEqual([nav.getLinks(), host.of('error').length, host.losses], [null, 2, 1]);
  server.asked.length = 0;
  return { ...made, server };
}

test('what could not be had around an image is asked for again, less and less often', async () => {
  const { host, nav, server } = await stranded();
  for (const [time, rounds] of [[4999, 0], [1, 1], [9999, 1], [1, 2], [19_999, 2]] as const) {
    await host.clock.run(time);
    assert.equal(server.asked.length, 2 * rounds);
  }
  server.down = false;
  await host.clock.run(1);
  assert.deepEqual(nav.getLinks(), world.links(start));
  assert.equal(host.of('links').length, 1);
  assert.equal(nav.getImage()!.sequence!.count, world.sequence(mainId)!.frames.length);
  assert.ok(host.markers.length > 0);
  assert.deepEqual([host.of('error').length, host.losses, server.asked.length], [2, 1, 6]);
  await host.clock.run(200_000);
  assert.equal(server.asked.length, 6);
});

test('ways that are known already are not called lost', async () => {
  const { host, nav } = setup({
    getLinks: async () => {
      throw viewerError('provider_error');
    },
  });
  await nav.moveTo(start);
  await settle();
  assert.ok(nav.getLinks()!.length > 0);
  assert.deepEqual([host.of('error').length, host.losses], [1, 0]);
});

test('a page in the background asks for nothing again, and nobody waits longer than a minute', async () => {
  const { host, server } = await stranded();
  host.hide(true);
  await host.clock.run(400_000);
  assert.equal(server.asked.length, 0);
  host.hide(false);
  await host.clock.run(60_000);
  assert.equal(server.asked.length, 2);
  await host.clock.run(180_000);
  assert.equal(server.asked.length, 8);
});

test('whoever wants to go on, or is back on the line, does not wait for that', async () => {
  const ways: Record<string, (made: Setup) => unknown> = {
    online: ({ host }) => host.back(),
    'the same image': ({ nav }) => nav.moveTo(start),
    step: ({ nav }) => nav.step('next'),
    play: ({ nav }) => nav.play(),
  };
  for (const [name, act] of Object.entries(ways)) {
    const made = await stranded('network');
    made.server.down = false;
    await act(made);
    await settle();
    assert.ok(made.nav.getLinks(), name);
    assert.deepEqual(made.server.asked.slice(0, 2), ['links', 'sequence'], name);
    made.nav.destroy();
  }
});

test('what the provider does not have is not asked for again, nor anything after the end or for the image before', async () => {
  const gone = await stranded('image_not_found');
  await gone.host.clock.run(60_000);
  assert.deepEqual(gone.server.asked, []);
  const over = await stranded();
  over.nav.destroy();
  over.host.back();
  await over.host.clock.run(60_000);
  assert.deepEqual(over.server.asked, []);
  const { host, nav, server } = await stranded();
  server.down = false;
  await host.clock.run(3000);
  await nav.moveTo(street[21]!);
  await settle();
  server.asked.length = 0;
  await host.clock.run(60_000);
  assert.deepEqual(server.asked, []);
});

test('the sequence list is asked for once', async () => {
  let calls = 0;
  const { nav, host } = await at(start, {
    getSequence: async (id) => {
      calls++;
      if (calls === 1) throw viewerError('network');
      return world.sequence(id)!;
    },
  });
  assert.equal((await nav.getSequence())!.sequenceId, mainId);
  await nav.step('next');
  await nav.getSequence();
  assert.equal(calls, 2);
  assert.equal(host.of('sequence').length, 1);
  assert.equal(nav.getImage()!.sequence!.position, world.sequence(mainId)!.frames.findIndex(({ id }) => id === street[21]));
  await nav.moveTo(String(closest('lane').id));
  assert.equal((await nav.getSequence())!.sequenceId, sequence('lane').id);
});

test('corrections change the shown image in its place', async () => {
  const { host, nav } = await at(start, {}, { poseCorrections: [{ sequenceId: mainId, mountOffset: 10 }] });
  const travel = nav.getImage()!.pose.travelBearing!;
  assert.ok(angleDiff(nav.getImage()!.pose.bearing!, travel - 10) < 1e-9);
  assert.equal(nav.getImage()!.pose.tier, 'approximate');
  host.yaw = 30;
  nav.setPoseCorrections([{ sequenceId: mainId, mountOffset: 90 }]);
  assert.ok(angleDiff(nav.getImage()!.pose.bearing!, travel - 90) < 1e-9);
  assert.equal(host.shows.length, 1);
  assert.deepEqual(host.shows[0]!.options, { keepView: true, transition: 'cut' });
  assert.ok(angleDiff(host.shows[0]!.node.pose.bearing!, travel - 90) < 1e-9);
  nav.setPoseCorrections([{ sequenceId: mainId, mountOffset: 90 }]);
  assert.equal(host.shows.length, 1);
  assert.deepEqual(host.log.filter((entry) => !entry.startsWith('load')), []);
});

test('corrections during a move are drawn when it is over', async () => {
  const { host, nav } = await at(start);
  host.manual = true;
  const move = nav.moveTo(street[21]!);
  await settle();
  nav.setPoseCorrections([{ sequenceId: mainId, cameraHeight: 3 }]);
  assert.equal(host.shows.length, 1);
  host.shows[0]!.resolve();
  const image = await move;
  assert.equal(image.pose.cameraHeight, 3);
  assert.equal(host.shows.length, 2);
  assert.equal(host.shows[1]!.node.pose.cameraHeight, 3);
});

test('there is an arrow for every link, on the road or on the pad', async () => {
  const { host, nav } = await at(start);
  const links = nav.getLinks()!;
  const origin = nav.getImage()!.lngLat;
  assert.deepEqual(host.markers.map(({ bearing, kind, distance }) => [bearing, kind, distance]), links.map(({ bearing, kind }) => [bearing, kind, host.place]));
  const next = links.find(({ kind }) => kind === 'next')!;
  const arrow = host.markers.find(({ kind }) => kind === 'next')!;
  const reach = metresBetween(origin, world.node(arrow.id)!.lngLat);
  assert.notEqual(arrow.id, next.imageId);
  assert.ok(Math.abs(reach - host.place) < next.distance);
  assert.deepEqual([arrow.label, arrow.hint], [`Go.Forward ${Math.round(reach)}`, `${Math.round(reach)} m`]);
  host.yaw = 180;
  nav.refresh({});
  assert.ok(host.markers.find(({ id }) => id === arrow.id)!.label.startsWith('Go.Back'));

  const pad = await at(start, {}, { linkMarkers: 'pad' });
  assert.deepEqual(pad.host.markers.map(({ id, distance }) => [id, distance]), links.map(({ imageId }) => [imageId, undefined]));
  assert.deepEqual((await at(start, {}, { linkMarkers: 'none' })).host.markers, []);
});

test('the arrows of the former image stay until the ways out of the new one are known', async () => {
  const answers: (() => void)[] = [];
  const { host, nav } = await at(start, {
    getLinks: async (id) => {
      if (id !== start) await new Promise<void>((resolve) => answers.push(resolve));
      return { links: world.links(id)!, alternates: [] };
    },
  }, { prefetch: false }, false);
  const former = host.markers;
  const forward = former.find(({ kind }) => kind === 'next')!;
  await nav.moveTo(street[21]!);
  await settle();
  assert.equal(nav.getLinks(), null);
  assert.equal(host.markers, former);
  const move = nav.follow(forward, 'marker');
  await settle();
  assert.equal(nav.getImage()!.id, street[21]);
  answers.forEach((answer) => answer());
  const image = await move;
  assert.ok(street.indexOf(image!.id) > 21);
  assert.equal(last(host.of('navigate')).cause, 'marker');
});

test('more that is known about the image leaves the arrows of the former one while its ways out are not', async () => {
  const { host, nav } = await at(start, {
    getLinks: async (id) => {
      if (id !== start) await new Promise(() => {});
      return { links: world.links(id)!, alternates: [] };
    },
  }, { prefetch: false }, false);
  const former = host.markers;
  await nav.moveTo(street[21]!);
  await settle();
  nav.setPoseCorrections([{ sequenceId: mainId, cameraHeight: 3 }]);
  assert.equal(nav.getImage()!.pose.cameraHeight, 3);
  assert.equal(host.markers, former);
});

test('a press on an arrow that is still drawn after a move goes on from there', async () => {
  const { host, nav } = await at(start);
  const drawn = host.markers.find(({ kind }) => kind === 'next')!;
  await nav.follow(drawn, 'marker');
  await settle();
  const ahead = host.markers.find(({ kind }) => kind === 'next')!;
  const image = await nav.follow(drawn, 'marker');
  assert.equal(image!.id, ahead.id);
  assert.notEqual(image!.id, drawn.id);
});

test('what a sequence was taken from does not change with the frames that happen to be loaded', async () => {
  const stop = (i: number): number => (i < 40 ? i * 8 : i < 80 ? 320 : 320 + (i - 80) * 8);
  const all = Array.from({ length: 120 }, (_, i) => stub(`f${i}`, stop(i), 0, { capturedAt: secondsAfter(i) }));
  const answers: number[] = [];
  let from = 0;
  const graph = { ...graphFrom([]), frames: () => all.slice(from, from + 31), links: () => null };
  const { host, nav } = line(all, { getLinks: async () => ({ links: [], alternates: [] }) }, { graph });
  for (const i of [10, 60, 110]) {
    from = Math.max(0, i - 15);
    await nav.moveTo(`f${i}`);
    await settle();
    const { cameraHeight, hiddenBelow } = nav.getImage()!.pose;
    answers.push(Math.round(cameraHeight / Math.tan((hiddenBelow * Math.PI) / 180)));
  }
  assert.deepEqual(answers, [9, 9, 9]);
  assert.deepEqual(host.of('error'), []);
});

test('the arrows go when nobody can tell the ways out', async () => {
  const { host, nav } = await at(start, {
    getLinks: async (id) => {
      if (id !== start) throw viewerError('network');
      return { links: world.links(id)!, alternates: [] };
    },
  }, { prefetch: false }, false);
  const former = host.markers.find(({ kind }) => kind === 'next')!;
  await nav.moveTo(street[21]!);
  await settle();
  assert.deepEqual(host.markers, []);
  assert.equal(await nav.follow({ ...former, id: 'gone' }, 'marker'), null);
});

test('a press on the arrow of a move under way joins it', async () => {
  const { host, nav } = await at(start);
  host.manual = true;
  const arrow = host.markers.find(({ kind }) => kind === 'next')!;
  const moves = [nav.follow(arrow, 'marker'), nav.follow(arrow, 'marker')];
  await settle();
  host.shows[0]!.resolve();
  const [one, two] = await Promise.all(moves);
  assert.equal(one!.id, arrow.id);
  assert.equal(one, two);
  assert.deepEqual(host.of('navigate').map(({ phase }) => phase), ['start', 'end']);
});

test('destroy ends everything quietly', async () => {
  const { host, nav } = await at(start);
  host.manual = true;
  const move = nav.moveTo(String(closest('lane').id));
  await settle();
  nav.destroy();
  await assert.rejects(move, code('destroyed'));
  await assert.rejects(nav.moveTo(start), code('destroyed'));
  await assert.rejects(nav.step('next'), code('destroyed'));
  assert.deepEqual(host.log, ['navigate start']);
  assert.equal(nav.getImage()!.id, start);
  const pending = setup({ getSequence: (_, options) =>
      new Promise((_resolve, reject) => {
        options!.signal!.addEventListener('abort', () => reject(options!.signal!.reason));
      }),
  });
  await pending.nav.moveTo(start);
  const list = pending.nav.getSequence();
  pending.nav.destroy();
  await assert.rejects(list, code('destroyed'));
});

test('a listener may move on', async () => {
  const { host, nav } = await at(start);
  let once = true;
  host.listener = (type) => {
    if (type === 'image' && once) {
      once = false;
      void nav.moveTo(street[30]!);
    }
  };
  await assert.rejects(nav.moveTo(street[21]!), code('superseded'));
  await settle();
  assert.equal(nav.getImage()!.id, street[30]);
  assert.deepEqual(host.of('image').map(({ image }) => image.id), [street[21], street[30]]);
  assert.deepEqual(host.of('links').map(({ imageId }) => imageId), host.of('links').map(({ imageId }) => imageId).filter((id) => id !== start));
});

test('a provider that only knows what is near gets links, and clicks on the ground', async () => {
  const provider = withClientGraph(mockProvider(world, { getLinks: undefined }));
  const host = new FakeHost();
  const nav = createNavigator(host, provider, {});
  await nav.moveTo(start);
  while (!nav.getLinks()) await settle();
  const kinds = (links: readonly { kind: string; imageId: string }[]): string[] => links.map(({ kind, imageId }) => `${kind} ${imageId}`);
  assert.deepEqual(kinds(nav.getLinks()!), kinds(world.links(start)!));
  const { bearing } = nav.getLinks()![0]!;
  assert.ok(nav.groundClick({ bearing, pitch: -9 } as never));
  assert.equal((await nav.step('next'))!.id, street[21]);
  nav.destroy();
  provider.destroy!();
});
