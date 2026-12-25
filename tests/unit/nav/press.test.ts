import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNavigator } from '../../../src/nav/controller.ts';
import { bindGraph } from '../../../src/nav/graph.ts';
import { angleDiff } from '../../../src/shared/angles.ts';
import { viewerError } from '../../../src/shared/errors.ts';
import { metresBetween } from '../../../src/shared/local.ts';
import type { ImageryProvider, ImageStub, NavLink, SceneClickEvent, Unprojected, ViewerOptions } from '../../../src/types/index.ts';
import { sequence } from '../../fixtures/town.ts';
import { mockProvider, townWorld } from '../../helpers/mock-world.ts';
import { FakeHost, last, settle } from './host.ts';
import { at, capabilities, east, nodeOf, setup, toward, type Setup } from './line.ts';
import { graphFrom, secondsAfter, stub } from './world.ts';

const look = (bearing: number, distance: number, height = 2): Unprojected => ({
  bearing,
  pitch: (-Math.atan(height / distance) * 180) / Math.PI,
  sphere: { yaw: 0, pitch: 0 },
  image: null,
  ground: null,
  accuracy: 'assumed',
});

const sky = (bearing: number, pitch = 10): Unprojected => ({ ...look(bearing, 1), pitch });

const event = (point: Unprojected, x = 100, y = 100): SceneClickEvent => ({ ...point, point: { x, y }, pointerType: 'mouse' });

const goes = (line: Setup, ...points: Unprojected[]): (string | null)[] => points.map((point) => line.nav.groundClick(point));

const quiet: ViewerOptions = { prefetch: false };

const withLinks = (links: NavLink[]): Partial<ImageryProvider> => ({
  capabilities: { ...capabilities, links: 'server' },
  getLinks: async () => ({ links, alternates: [] }),
});

test('a press on the ground goes to the image nearest that spot', async () => {
  const line = await at('e15', east, {}, { options: quiet });
  assert.deepEqual(goes(line, look(90, 6), look(90, 14), look(90, 16), look(90, 24), look(90, 26), look(270, 21)), ['e16', 'e16', 'e17', 'e17', 'e18', 'e13']);
});

test('a press up to 100 m away goes to the image there, and one beyond that counts as 30 m away', async () => {
  const line = await at('e15', east, {}, { options: { ...quiet, clickToGo: 'ground' } });
  assert.deepEqual(goes(line, look(90, 30), look(90, 31), look(90, 44), look(90, 61), look(90, 99), look(270, 88)), ['e18', 'e18', 'e19', 'e21', 'e25', 'e6']);
  assert.deepEqual(goes(line, look(90, 101), look(90, 300), look(75, 300), look(60, 300)), ['e18', 'e18', 'e18', null]);
  assert.deepEqual(goes(line, look(84, 80), look(80, 80), look(70, 80)), ['e23', 'e20', null]);
});

test('where the images end before the place, the press goes to the last one on the way', async () => {
  const line = await at('e22', east, {}, { options: { ...quiet, clickToGo: 'ground' } });
  assert.deepEqual(goes(line, look(90, 60), look(90, 78), look(90, 98), look(270, 98)), ['e28', 'e29', 'e29', 'e12']);
  const broken = east.filter(({ id }) => !/^e(19|2\d)$/.test(id) || id === 'e29');
  const gap = await at('e15', broken, {}, { options: { ...quiet, clickToGo: 'ground' } });
  assert.deepEqual(goes(gap, look(90, 60), look(90, 98)), ['e18', 'e18']);
  const without = async (...ids: string[]): Promise<Setup> => at('e15', east.filter(({ id }) => !ids.includes(id)), {}, { options: { ...quiet, clickToGo: 'ground' } });
  assert.deepEqual(goes(await without('e19', 'e20', 'e21'), look(90, 55), look(90, 62)), ['e18', 'e22']);
  assert.deepEqual(goes(await without('e17', 'e18', 'e19', 'e20', 'e21', 'e22'), look(90, 80)), [null]);
});

test('a press on a house does not lead into the street behind it', async () => {
  const corner = [...Array.from({ length: 8 }, (_, i) => [i * 10, 0]), ...Array.from({ length: 5 }, (_, i) => [70, 10 + i * 10]), ...Array.from({ length: 12 }, (_, i) => [60 - i * 10, 50])];
  const block = corner.map(([x, y], i) => stub(`b${i}`, x!, y!, { sequenceId: 'b', capturedAt: secondsAfter(i) }));
  const behind = Array.from({ length: 20 }, (_, i) => stub(`s${i}`, i * 10 - 100, -48, { sequenceId: 's', capturedAt: secondsAfter(9e5 + i) }));
  const line = await at('b1', [...block, ...behind], {}, { options: { ...quiet, clickToGo: 'ground' } });
  assert.deepEqual(goes(line, look(0, 50), look(20, 53), look(45, 71), look(180, 48), look(200, 51)), [null, null, null, null, null]);
  assert.deepEqual(goes(line, look(90, 60), look(81, 61)), ['b7', 'b8']);
});

test('farther out a press also follows the passes that an arrow leads into and those that come by here', async () => {
  const cross = Array.from({ length: 21 }, (_, i) => stub(`c${i}`, 4, i * 10 - 101, { sequenceId: 'c', capturedAt: secondsAfter(9e5 + i) }));
  const older = Array.from({ length: 30 }, (_, i) => stub(`o${i}`, i * 10 - 148, 3, { sequenceId: 'o', capturedAt: secondsAfter(-9e6 + i) }));
  const short = east.slice(0, 19);
  const line = await at('e15', [...short, ...cross, ...older], {}, { options: { ...quiet, clickToGo: 'ground' } });
  assert.ok(line.nav.getLinks()!.some(({ kind, sequenceId }) => kind === 'branch' && sequenceId === 'c'));
  assert.deepEqual(goes(line, look(3, 79), look(178, 81)), ['c18', 'c2']);
  assert.deepEqual(goes(line, look(5, 45), look(175, 45), look(176, 59)), ['c15', 'c6', 'c4']);
  assert.deepEqual(goes(line, look(88, 72), look(90, 44), look(270, 72)), ['o22', 'e18', 'e8']);
  const few = Array.from({ length: 20 }, (_, i) => stub(`f${i}`, i * 16 - 152.5, 3, { sequenceId: 'f', capturedAt: secondsAfter(-9e6 + i) }));
  const sparse = await at('e15', [...east.slice(14, 17), ...few], {}, { options: { ...quiet, clickToGo: 'ground' } });
  assert.deepEqual(goes(sparse, look(270, 41), look(90, 40), look(270, 57)), ['f7', 'f12', 'f6']);
  const bend = [39.5, 23.5, 7.5, -8.5, -24.5].map((x) => [x, 3]).concat([19, 35, 51].map((y) => [-24.5, y])).map(([x, y], i) => stub(`n${i}`, x!, y!, { sequenceId: 'n', capturedAt: secondsAfter(-9e6 + i) }));
  assert.deepEqual(goes(await at('e15', [...east.slice(14, 17), ...bend], {}, { options: { ...quiet, clickToGo: 'ground' } }), look(325, 43)), ['n5']);
});

test('farther out a press also follows a street that the own sequence crosses, closes or comes back through', async () => {
  const strict = { options: { ...quiet, clickToGo: 'ground' } } as const;
  const drive = (name: string, places: number[][]): ImageStub[] => places.map(([x, y], i) => stub(`${name}${i}`, x!, y!, { sequenceId: name, capturedAt: secondsAfter(i) }));
  const row = (count: number, place: (metres: number) => number[]): number[][] => Array.from({ length: count }, (_, i) => place(i * 10));
  const crossing = drive('w', [...row(31, (d) => [d - 150, 0]), ...row(8, (d) => [150, 10 + d]), ...row(14, (d) => [140 - d, 80]), ...row(18, (d) => [4, 72 - d])]);
  assert.deepEqual(goes(await at('w15', crossing, {}, strict), look(4, 60), look(176, 60), look(90, 60)), ['w54', 'w66', 'w21']);
  const loop = drive('l', [...row(15, (d) => [60 + d, 0]), ...row(20, (d) => [200, 10 + d]), ...row(20, (d) => [190 - d, 200]), ...row(20, (d) => [0, 190 - d]), ...row(5, (d) => [10 + d, 0])]);
  assert.deepEqual(goes(await at('l79', loop, {}, strict), look(90, 60), look(270, 42)), ['l5', 'l75']);
  const back = drive('t', [...row(15, (d) => [d, 0]), ...row(25, (d) => [137 - d, 3])]);
  assert.deepEqual(goes(await at('t5', back, {}, strict), look(90, 60), look(87, 66), look(270, 93)), ['t11', 't12', 't33']);
});

test('a camera that has waited on the way does not make the way longer', async () => {
  const wait = Array.from({ length: 60 }, (_, i) => stub(`g${i}`, 20 + Math.cos(i * 2), Math.sin(i * 2), { sequenceId: 'e', capturedAt: secondsAfter(i + 17) }));
  const later = east.slice(18).map((frame, i) => ({ ...frame, capturedAt: secondsAfter(i + 90) }));
  const line = await at('e15', [...east.slice(0, 17), ...wait, ...later], {}, { options: { ...quiet, clickToGo: 'ground' } });
  assert.deepEqual(goes(line, look(90, 43), look(90, 60), look(90, 98)), ['e19', 'e21', 'e25']);
});

test('beside the road there is no more to go to than at 30 m', async () => {
  const street = Array.from({ length: 40 }, (_, i) => stub(`q${i}`, i * 5.2 - 104, 0, { sequenceId: 'q', capturedAt: secondsAfter(i) }));
  const line = await at('q20', street, {}, { options: { ...quiet, clickToGo: 'ground' } });
  assert.deepEqual(goes(line, look(62, 29), look(62, 31), look(62, 45), look(118, 60), look(62, 95)), [null, null, null, null, null]);
  assert.deepEqual(goes(line, look(76, 31), look(76, 45), look(80, 98)), ['q26', 'q27', 'q31']);
});

test('what the road leads to is worked out anew for every image and with everything that becomes known', async () => {
  const strict: ViewerOptions = { ...quiet, clickToGo: 'ground' };
  const own = { getImage: async (id: string) => ({ ...nodeOf(east.find((item) => item.id === id)!), links: [toward(id === 'e15' ? 'e16' : 'e11', 90, 'next')] }) };
  const line = await at('e15', east, own, { options: strict });
  assert.deepEqual(goes(line, look(90, 60)), ['e21']);
  await line.nav.moveTo('e10');
  await settle();
  assert.deepEqual(goes(line, look(90, 60)), ['e16']);

  const older = Array.from({ length: 30 }, (_, i) => stub(`o${i}`, i * 10 - 148, 3, { sequenceId: 'o', capturedAt: secondsAfter(-9e6 + i) }));
  const early = setup([...east.slice(0, 19), ...older], {}, { options: strict });
  const { emit } = early.host;
  const told: (string | null)[] = [];
  early.host.emit = (type, sent) => {
    emit.call(early.host, type, sent);
    if (type === 'links') told.push(early.nav.groundClick(look(90, 72)));
  };
  await early.nav.moveTo('e15');
  await settle();
  assert.deepEqual([...told, early.nav.groundClick(look(90, 72))], ['o22', 'o22']);

  let list = (): void => {};
  const slow = { getSequence: (sequenceId: string) => new Promise<{ sequenceId: string; frames: ImageStub[] }>((resolve) => (list = () => resolve({ sequenceId, frames: east }))) };
  const bare = await at('e15', east, slow, { bound: false, options: strict });
  assert.deepEqual(goes(bare, look(90, 60)), [null]);
  list();
  await settle();
  assert.deepEqual(goes(bare, look(90, 60)), ['e21']);
});

test('a press farther out does not go to an image that is gone', async () => {
  const line = await at('e15', east, { getSequence: async (sequenceId) => ({ sequenceId, frames: east }) }, { options: { ...quiet, clickToGo: 'ground' } });
  assert.deepEqual(goes(line, look(90, 61)), ['e21']);
  line.graph.remove('e21');
  await settle();
  assert.deepEqual(goes(line, look(90, 61)), ['e22']);
});

test('a press farther out waits for the links unless the own sequence has an image there', async () => {
  const older = Array.from({ length: 30 }, (_, i) => stub(`o${i}`, i * 10 - 148, 3, { sequenceId: 'o', capturedAt: secondsAfter(-9e6 + i) }));
  const all = [...east.slice(0, 20), ...older];
  const graph = graphFrom(all);
  let answer = (): void => {};
  const held = { getLinks: (id: string) => new Promise<ReturnType<typeof graph.links> & {}>((resolve) => (answer = () => resolve(graph.links(id)!))) };
  const { nav, host } = await at('e15', all, { ...held, capabilities: { ...capabilities, links: 'server' } }, { graph, options: { ...quiet, doubleClickZoom: false } });
  assert.equal(nav.getLinks(), null);
  nav.press(event(look(90, 71)));
  await settle();
  assert.deepEqual(host.of('sceneclick'), []);
  answer();
  await settle();
  assert.equal(last(host.of('sceneclick')).targetImageId, 'o22');
  const second = await at('e10', all, { ...held, capabilities: { ...capabilities, links: 'server' } }, { graph, options: { ...quiet, doubleClickZoom: false } });
  second.nav.press(event(look(90, 71)));
  assert.equal(last(second.host.of('sceneclick')).targetImageId, 'e17');
});

test('an image counts within 10 m of the spot, and only when it is nearer to it than the camera', async () => {
  const clicked = async (y: number, distance = 20): Promise<string | null> => {
    const line = await at('e29', [...east, stub('z', 160, y, { sequenceId: 'z' })], {}, { options: { clickToGo: 'ground' } });
    return line.nav.groundClick(look(90, distance));
  };
  assert.equal(await clicked(9.8), 'z');
  assert.equal(await clicked(10.3), null);
  assert.equal(await clicked(0, 11), 'z');
  assert.equal(await clicked(0, 9.9), null);
  const line = await at('e15', east, {}, { options: { clickToGo: 'ground' } });
  assert.deepEqual(goes(line, look(90, 4.9), look(90, 5.1)), [null, 'e16']);
});

test('frames of the own sequence come first, then those of the passes ahead, then the others', async () => {
  const cross = Array.from({ length: 11 }, (_, i) => stub(`c${i}`, 4, i * 6 - 31, { sequenceId: 'c', capturedAt: secondsAfter(9e5 + i) }));
  const lone = stub('lone', 4.2, 24, { sequenceId: 'lone', capturedAt: secondsAfter(9e6) });
  const near = stub('near', 21, 0.5, { sequenceId: 'near', capturedAt: secondsAfter(9e6) });
  const all = [...east, ...cross, lone, near];
  const line = await at('e15', all, {}, { options: { ...quiet, clickToGo: 'ground' } });
  const branch = line.nav.getLinks()!.filter(({ kind }) => kind === 'branch');
  assert.ok(branch.every(({ imageId }) => imageId.startsWith('c')) && branch.length > 0);
  assert.equal(line.nav.groundClick(look(90, 21)), 'e17');
  const spot = look((Math.atan2(4, 24) * 180) / Math.PI, Math.hypot(4, 24));
  const chosen = line.nav.groundClick(spot)!;
  assert.match(chosen, /^c/);
  const without = await at('e15', all, withLinks([]), { options: { ...quiet, clickToGo: 'ground' } });
  assert.equal(without.nav.groundClick(look(90, 21)), 'e17');
  assert.equal(without.nav.groundClick(spot), 'lone');
});

test('every other press takes the link nearest to its direction', async () => {
  const line = await at('e15', east, withLinks([toward('e16', 90, 'next'), toward('x', 50), toward('e14', 270, 'prev')]), { options: quiet });
  const known = [sky(90), sky(149), sky(151), sky(71), sky(69), sky(359), sky(340), sky(270, 80), sky(180, 0)];
  assert.deepEqual(goes(line, ...known), ['e16', 'e16', null, 'e16', 'x', 'x', null, 'e14', null]);
  assert.deepEqual(goes(line, look(50, 20), look(180, 20), look(90, 3)), ['x', null, 'e16']);
});

test('the ground that the carrier hides stands for its direction only', async () => {
  const hidden = { getImage: async (id: string) => nodeOf(east.find((item) => item.id === id)!, { hiddenBelow: 12, hiddenBelowSource: 'measured' }) };
  const line = await at('e15', east, hidden, { options: quiet });
  assert.deepEqual(goes(line, look(100, 8), look(180, 8), look(90, 16)), ['e16', null, 'e17']);
  const strict = await at('e15', east, hidden, { options: { ...quiet, clickToGo: 'ground' } });
  assert.deepEqual(goes(strict, look(100, 8), look(90, 16)), [null, 'e17']);
});

test('a photo with a guessed field of view has directions, but no ground', async () => {
  const photo = (hfovSource: 'default' | 'measured'): Partial<ImageryProvider> => ({
    getImage: async (id) => ({
      ...nodeOf(east.find((item) => item.id === id)!),
      camera: { projection: 'perspective', width: 4000, height: 3000, hfov: 70, hfovSource },
    }),
  });
  const guessed = await at('e15', east, photo('default'), { options: quiet });
  assert.deepEqual(goes(guessed, look(90, 26), look(31, 26), look(29, 26)), ['e16', 'e16', null]);
  assert.deepEqual(goes(await at('e15', east, photo('measured'), { options: quiet }), look(90, 26)), ['e18']);
  assert.deepEqual(goes(await at('e15', east, photo('default'), { options: { ...quiet, clickToGo: 'ground' } }), look(90, 26)), [null]);
});

test('ground takes presses on the ground only, and false none', async () => {
  const ground = await at('e15', east, {}, { options: { ...quiet, clickToGo: 'ground' } });
  assert.deepEqual(goes(ground, look(90, 20), sky(90), look(180, 20)), ['e17', null, null]);
  const off = await at('e15', east, {}, { options: { ...quiet, clickToGo: false } });
  assert.deepEqual(goes(off, look(90, 20), sky(90)), [null, null]);
  const blind = await at('e15', east, { getImage: async (id) => nodeOf(east.find((item) => item.id === id)!, { bearing: null, bearingSource: 'none' }) });
  assert.deepEqual(goes(blind, look(90, 20), sky(90)), [null, null]);
});

test('a press is told at once and moves when no second one can follow', async () => {
  const line = await at('e15', east, {}, { options: quiet });
  const { nav, host } = line;
  host.log.length = 0;
  const press = event(look(90, 20));
  nav.press(press);
  assert.deepEqual(host.of('sceneclick'), [{ ...press, targetImageId: 'e17' }]);
  await host.clock.run(249);
  assert.deepEqual(host.log, ['sceneclick']);
  assert.deepEqual(host.preloads.map(({ id }) => id), ['e17']);
  await host.clock.run(1);
  assert.equal(nav.getImage()!.id, 'e17');
  assert.deepEqual(last(host.of('navigate')), { phase: 'end', cause: 'click', from: 'e15', to: 'e17' });
});

test('the load that a press began goes on into the move', async () => {
  const { nav, host } = await at('e15', east, {}, { options: quiet });
  host.loadTime = 1000;
  nav.press(event(look(90, 20)));
  await host.clock.run(999);
  assert.equal(host.preloads[0]!.signal.aborted, false);
  assert.equal(last(host.of('navigate')).phase, 'start');
  nav.press(event(look(180, 20)));
  await host.clock.run(300);
  assert.equal(nav.getImage()!.id, 'e17');
});

test('a press that goes nowhere is told as well', async () => {
  for (const clickToGo of [true, 'ground', false] as const) {
    const { nav, host } = await at('e15', east, {}, { options: { ...quiet, clickToGo } });
    nav.press(event(look(180, 20)));
    await host.clock.run(500);
    assert.deepEqual(host.of('sceneclick').map(({ targetImageId }) => targetImageId), [null]);
    assert.equal(nav.getImage()!.id, 'e15');
  }
  const { host, nav } = await at('e15', east);
  const empty = createNavigator(host, mockProvider(townWorld()), {});
  empty.press(event(sky(90)));
  assert.equal(last(host.of('sceneclick')).targetImageId, null);
  nav.destroy();
});

test('a press takes the place of the one before it, wherever it is', async () => {
  const pair = async (ms: number, second = look(90, 20)): Promise<[string, (string | null)[]]> => {
    const { nav, host } = await at('e15', east, {}, { options: quiet });
    nav.press(event(look(90, 20)));
    await host.clock.run(ms);
    nav.press(event(second));
    await host.clock.run(1000);
    return [nav.getImage()!.id, host.of('sceneclick').map(({ targetImageId }) => targetImageId)];
  };
  assert.deepEqual(await pair(100), ['e17', ['e17', 'e17']]);
  assert.deepEqual(await pair(100, look(270, 20)), ['e13', ['e17', 'e13']]);
  assert.deepEqual(await pair(300), ['e19', ['e17', 'e19']]);
});

test('neither press of a pair moves', async () => {
  const { nav, host } = await at('e15', east, {}, { options: quiet });
  nav.press(event(look(90, 20)));
  await host.clock.run(100);
  nav.press(event(look(90, 20)));
  nav.dropPress();
  await host.clock.run(1000);
  assert.equal(nav.getImage()!.id, 'e15');
  assert.equal(host.of('navigate').length, 2);
  assert.ok(host.preloads.every(({ signal }) => signal.aborted));
  nav.press(event(look(90, 20)));
  await host.clock.run(250);
  assert.equal(nav.getImage()!.id, 'e17');
});

test('a walk that has begun is called off, unless it has arrived or somebody else wants it', async () => {
  const begun = async (joined: boolean): Promise<Setup> => {
    const line = await at('e15', east, {}, { options: quiet });
    line.host.loadTime = 1000;
    line.nav.press(event(look(90, 20)));
    await line.host.clock.run(260);
    assert.deepEqual([last(line.host.of('navigate')).phase, last(line.host.of('navigate')).to], ['start', 'e17']);
    if (joined) void line.nav.moveTo('e17');
    line.nav.press(event(look(90, 20)));
    line.nav.dropPress();
    await line.host.clock.run(2000);
    return line;
  };
  const alone = await begun(false);
  assert.equal(alone.nav.getImage()!.id, 'e15');
  assert.equal(last(alone.host.of('navigate')).error!.code, 'aborted');
  assert.deepEqual(alone.host.of('error'), []);
  assert.equal((await begun(true)).nav.getImage()!.id, 'e17');

  const { nav, host } = await at('e15', east, {}, { options: quiet });
  nav.press(event(look(90, 20)));
  await host.clock.run(260);
  assert.equal(nav.getImage()!.id, 'e17');
  nav.dropPress();
  const step = nav.step('next');
  nav.dropPress();
  assert.equal((await step)!.id, 'e18');
});

test('a third press starts anew', async () => {
  const { nav, host } = await at('e15', east, {}, { options: quiet });
  for (let i = 0; i < 3; i++) {
    nav.press(event(look(90, 20)));
    await host.clock.run(100);
  }
  await host.clock.run(200);
  assert.equal(nav.getImage()!.id, 'e17');
});

test('without the double click a press moves at once', async () => {
  const { nav, host } = await at('e15', east, {}, { options: { ...quiet, doubleClickZoom: false } });
  nav.press(event(look(90, 20)));
  await settle();
  assert.equal(nav.getImage()!.id, 'e17');
  nav.press(event(look(90, 20)));
  await settle();
  assert.equal(nav.getImage()!.id, 'e19');
  assert.equal(host.clock.now, 1000);
});

test('a move of somebody else takes the place of a press that waits', async () => {
  const { nav, host } = await at('e15', east, {}, { options: quiet });
  nav.press(event(look(90, 20)));
  await host.clock.run(100);
  await nav.step('prev');
  await host.clock.run(1000);
  assert.equal(nav.getImage()!.id, 'e14');
  nav.press(event(look(90, 20)));
  nav.destroy();
  await host.clock.run(1000);
  assert.equal(nav.getImage()!.id, 'e14');
});

test('playback goes on until the press moves, and not after a double click', async () => {
  const { nav, host } = await at('e15', east);
  nav.play();
  await host.clock.run(1100);
  nav.press(event(look(270, 20)));
  await host.clock.run(200);
  assert.deepEqual([nav.getImage()!.id, nav.getPlayback().state], ['e16', 'playing']);
  await host.clock.run(60);
  assert.deepEqual([nav.getImage()!.id, nav.getPlayback().state], ['e13', 'paused']);
  nav.play();
  nav.press(event(sky(90)));
  nav.press(event(sky(90)));
  nav.dropPress();
  await host.clock.run(300);
  assert.equal(nav.getPlayback().state, 'playing');
  nav.destroy();
});

test('a press waits for the links that are on their way', async () => {
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const graph = graphFrom(east);
  const slow = { getLinks: async (id: string) => gate.then(() => graph.links(id)!) };
  const line = await at('e15', east, slow, { bound: false, options: quiet });
  line.nav.press(event(sky(90)));
  await line.host.clock.run(1000);
  assert.deepEqual(line.host.of('sceneclick'), []);
  release();
  await settle();
  assert.deepEqual(line.host.of('sceneclick').map(({ targetImageId }) => targetImageId), ['e16']);
  assert.equal(line.nav.getImage()!.id, 'e16');
});

const crossing = (): ImageStub[] => [
  ...east,
  ...Array.from({ length: 11 }, (_, i) => stub(`c${i}`, 4, i * 6 - 31, { sequenceId: 'c', capturedAt: secondsAfter(9e5 + i) })),
  stub('lone', 4.2, 24, { sequenceId: 'lone', capturedAt: secondsAfter(9e6) }),
];
const aside = look((Math.atan2(4, 24) * 180) / Math.PI, Math.hypot(4, 24));

test('an image beside the own sequence is taken once the links have told whose it is', async () => {
  for (const [fails, target] of [[false, 'c9'], [true, 'lone']] as const) {
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const all = crossing();
    const line = await at('e15', all, {
      capabilities: { ...capabilities, links: 'server' },
      getLinks: async () => {
        await gate;
        if (fails) throw viewerError('network');
        return { links: [{ ...toward('c5', 104), distance: 4.1 }], alternates: [] };
      },
    }, { options: quiet });
    const told = (): (string | null)[] => line.host.of('sceneclick').map(({ targetImageId }) => targetImageId);
    line.nav.press(event(look(90, 20), 400));
    assert.deepEqual(told(), ['e17']);
    line.nav.press(event(aside));
    await line.host.clock.run(400);
    assert.deepEqual(told(), ['e17']);
    release();
    await settle();
    assert.deepEqual(told(), ['e17', target]);
    assert.equal(line.nav.getImage()!.id, target);
  }
});

test('without a graph the images around the spot tell which passes the links lead along', async () => {
  const all = crossing();
  const line = await at('e15', all, {
    capabilities: { ...capabilities, links: 'server' },
    getLinks: async () => ({ links: [toward('c8', 11)], alternates: [] }),
  }, { bound: false, options: quiet });
  line.nav.press(event(aside));
  await line.host.clock.run(400);
  assert.equal(line.nav.getImage()!.id, 'c9');
});

test('without a graph a link can tell its pass itself', async () => {
  const all = crossing();
  const chosen = async (link: Partial<NavLink>): Promise<string> => {
    const line = await at('e15', all, {
      capabilities: { ...capabilities, links: 'server' },
      getLinks: async () => ({ links: [{ ...toward('c0', 170), ...link }], alternates: [] }),
    }, { bound: false, options: quiet });
    line.nav.press(event(aside));
    await line.host.clock.run(400);
    return line.nav.getImage()!.id;
  };
  assert.equal(await chosen({}), 'lone');
  assert.equal(await chosen({ sequenceId: 'c' }), 'c9');
  assert.equal(await chosen({ sequenceId: null }), 'lone');
});

test('without a graph an image that was loaded ahead tells its pass', async () => {
  const all = crossing();
  const line = await at('e15', all, {
    capabilities: { ...capabilities, links: 'server' },
    getLinks: async () => ({ links: [toward('c5', 90)], alternates: [] }),
  }, { bound: false });
  line.nav.press(event(aside));
  await line.host.clock.run(400);
  assert.equal(line.nav.getImage()!.id, 'c9');
});

test('a press during playback counts from the image it was made on', async () => {
  const graph = graphFrom(east);
  const late: Partial<ImageryProvider> = {
    getNear: (center, radius) => new Promise((resolve) => line.host.clock.window.setTimeout(() => resolve(graph.near(center, radius)), 200)),
  };
  const line: Setup = await at('e8', east, late, { bound: false });
  const { nav, host } = line;
  nav.play({ speed: 4 });
  await host.clock.run(200);
  nav.press(event(look(270, 20)));
  await host.clock.run(150);
  assert.equal(nav.getImage()!.id, 'e9');
  await host.clock.run(50);
  assert.deepEqual(host.of('sceneclick').map(({ targetImageId }) => targetImageId), ['e6']);
  await host.clock.run(100);
  assert.deepEqual([nav.getImage()!.id, nav.getPlayback().state], ['e6', 'paused']);
});

test('what a press asks for is called off with it', async () => {
  const signals: AbortSignal[] = [];
  const never: Partial<ImageryProvider> = {
    getNear: (_center, _radius, options) => {
      signals.push(options!.signal!);
      return new Promise(() => {});
    },
  };
  const { nav, host } = await at('e15', east, never, { bound: false, options: quiet });
  nav.press(event(look(90, 20)));
  nav.press(event(look(270, 20), 300));
  await settle();
  assert.deepEqual(signals.map(({ aborted }) => aborted), [true, false]);
  assert.deepEqual(host.of('sceneclick').map(({ targetImageId }) => targetImageId), [null]);
  await nav.step('next');
  assert.equal(signals[1]!.aborted, true);
  assert.equal(host.of('sceneclick').length, 2);
  nav.press(event(look(90, 20)));
  nav.destroy();
  await settle();
  assert.equal(signals[2]!.aborted, true);
  assert.equal(host.of('sceneclick').length, 2);
  assert.deepEqual(host.of('error'), []);
});

test('an image without a place is never the target', async () => {
  const lost = { ...stub('lost', 0, 0), lngLat: [NaN, NaN] as [number, number] };
  const { nav, host } = await at('e15', east, { getNear: async () => [lost, east[17]!, lost] }, { bound: false, options: quiet });
  nav.press(event(look(90, 20)));
  await settle();
  assert.equal(last(host.of('sceneclick')).targetImageId, 'e17');
});

test('a provider without a graph is asked what lies around the spot', async () => {
  const asked: number[] = [];
  const graph = graphFrom(east);
  let fails = false;
  const near: Partial<ImageryProvider> = {
    getNear: async (center, radius) => {
      asked.push(radius);
      if (fails) throw viewerError('network');
      return graph.near(center, radius);
    },
  };
  const { nav, host } = await at('e15', east, near, { bound: false, options: quiet });
  assert.equal(nav.groundClick(look(90, 20)), null);
  assert.equal(nav.groundClick(sky(90)), 'e16');
  nav.press(event(look(90, 20)));
  await host.clock.run(250);
  assert.deepEqual(asked, [10]);
  assert.equal(nav.getImage()!.id, 'e17');
  nav.press(event(sky(90)));
  await host.clock.run(250);
  assert.deepEqual([asked.length, nav.getImage()!.id], [1, 'e18']);
  fails = true;
  nav.press(event(look(90, 20)));
  await host.clock.run(250);
  assert.equal(nav.getImage()!.id, 'e19');
  assert.deepEqual(host.of('error').map(({ code }) => code), ['network']);
});

test('a pair is one while its presses are still being looked up', async () => {
  let answer = (_stubs: ImageStub[]): void => {};
  const { nav, host } = await at('e15', east, { getNear: () => new Promise((resolve) => (answer = resolve)) }, { bound: false, options: quiet });
  nav.press(event(look(90, 20)));
  await host.clock.run(100);
  nav.press(event(look(90, 20)));
  nav.dropPress();
  answer([east[17]!]);
  await host.clock.run(1000);
  assert.equal(nav.getImage()!.id, 'e15');
  assert.deepEqual(host.of('sceneclick').map(({ targetImageId }) => targetImageId), [null, null]);
});

test('the cursor follows the ground up to 100 m and says where a press would move', async () => {
  const { nav, host } = await at('e15', east, {}, { options: { ...quiet, clickToGo: 'ground' } });
  const hover = (point: Unprojected | null): string | null => {
    const { length } = host.cursors;
    nav.groundHover(point);
    const cursor = last(host.cursors);
    return host.cursors.length === length ? 'untouched' : cursor && `${cursor.state} ${cursor.bearing} ${Math.round(cursor.distance)}`;
  };
  assert.equal(hover(null), 'untouched');
  assert.equal(hover(look(90, 20)), 'go 90 20');
  assert.equal(hover(look(0, 20)), 'none 0 20');
  assert.equal(hover(look(90, 99)), 'go 90 99');
  assert.equal(hover(look(0, 99)), 'none 0 99');
  assert.equal(hover(look(90, 101)), null);
  assert.equal(hover(sky(90)), 'untouched');
  assert.equal(hover(look(90, 3)), 'none 90 3');
  assert.equal(hover(null), null);
});

test('the cursor goes while the view turns, during a move and where no press moves', async () => {
  const line = await at('e15', east, {}, { options: quiet });
  const { nav, host } = line;
  nav.groundHover(look(90, 20));
  nav.viewChanged();
  assert.equal(last(host.cursors), null);
  nav.groundHover(look(90, 20));
  host.loadTime = 300;
  const move = nav.moveTo('e20');
  assert.equal(last(host.cursors), null);
  const { length } = host.cursors;
  nav.groundHover(look(90, 20));
  assert.equal(host.cursors.length, length);
  await host.clock.run(300);
  await move;
  nav.groundHover(look(90, 20));
  assert.equal(last(host.cursors)!.state, 'go');
  nav.destroy();
  assert.equal(last(host.cursors), null);
  const off = await at('e15', east, {}, { options: { ...quiet, clickToGo: false } });
  off.nav.groundHover(look(90, 20));
  assert.deepEqual(off.host.cursors, []);
  const bare = await at('e15', east, {}, { bound: false, options: quiet });
  bare.nav.groundHover(look(0, 20));
  assert.equal(last(bare.host.cursors)!.state, 'go');
});

test('the cursor and the press agree all over the town, and the cursor asks for nothing', async () => {
  const world = townWorld();
  const stubs = world.ids.map((id): ImageStub => world.near(world.node(id)!.lngLat, 0.5).find((item) => item.id === id)!);
  const graph = graphFrom(stubs);
  let requests = 0;
  const counted = <T>(answer: T): Promise<T> => {
    requests++;
    return Promise.resolve(answer);
  };
  const provider = mockProvider(world, {
    getImage: (id) => counted(world.node(id)!),
    getNear: (center, radius) => counted(world.near(center, radius)),
    getLinks: (id) => counted(graph.links(id)!),
  });
  bindGraph(provider, graph);
  const host = new FakeHost();
  const nav = createNavigator(host, provider, quiet);
  const drive = sequence('main-east').points.map(({ id }) => String(id));
  let own = 0;
  let far = 0;
  for (const id of drive.filter((_, i) => i % 9 === 4)) {
    await nav.moveTo(id);
    await settle();
    const image = nav.getImage()!;
    const before = requests;
    for (let bearing = 0; bearing < 360; bearing += 15) {
      for (const distance of [2, 6, 12, 25, 45, 70, 95]) {
        const point = look(bearing, distance);
        const target = nav.groundClick(point);
        nav.groundHover(point);
        assert.equal(last(host.cursors)!.state, target === null ? 'none' : 'go');
        if (target === null) continue;
        const link = nav.getLinks()!.find(({ imageId }) => imageId === target);
        if (link && angleDiff(link.bearing, bearing) <= 30) continue;
        const spot = metresBetween(image.lngLat, world.node(target)!.lngLat);
        assert.ok(spot <= Math.max(40, distance + 10));
        if (spot > 40) far++;
        if (drive.includes(target)) own++;
      }
    }
    assert.equal(requests, before);
  }
  assert.ok(own > 20 && far > 20);
  nav.destroy();
});
