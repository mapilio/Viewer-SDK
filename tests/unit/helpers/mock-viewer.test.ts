import assert from 'node:assert/strict';
import { mock as spies, test } from 'node:test';
import { closest, sequence } from '../../fixtures/town.ts';
import { Clock } from '../../helpers/clock.ts';
import { FakeElement } from '../../helpers/dom.ts';
import { MockViewer, mockViewerClass } from '../../helpers/mock-viewer.ts';
import type { MockSetup } from '../../helpers/mock-viewer.ts';
import { mockProvider, townWorld } from '../../helpers/mock-world.ts';
import { angleDiff } from '../../../src/shared/angles.ts';
import { bearingBetween } from '../../../src/shared/local.ts';
import type { ErrorCode, LngLat, MoveTarget, Overlay, Viewer, ViewerConstructor, ViewerOptions } from '../../../src/types/index.ts';

const world = townWorld();
const street = sequence('main-east');
const at = (index: number): string => String(street.points[index]!.id);
const phone = String(sequence('cross-phone').points[3]!.id);

function setUp(options: ViewerOptions = {}, setup: MockSetup = {}): { viewer: MockViewer; clock: Clock; log: () => string[] } {
  const clock = new Clock();
  const viewer = new MockViewer(options, { world, window: clock.window, ...setup });
  const log = (): string[] =>
    viewer.mock.events.map(({ type, event }) => {
      if (type === 'load') return `load ${event.stage}`;
      if (type === 'navigate') return `navigate ${event.phase}${event.error ? ` ${event.error.code}` : ''}`;
      if (type === 'playback') return `playback ${event.state}${event.buffering ? ' buffering' : ''}`;
      if (type === 'error') return `error ${event.code}`;
      return type;
    });
  return { viewer, clock, log };
}

async function opened(options: ViewerOptions = {}, setup: MockSetup = {}): Promise<ReturnType<typeof setUp>> {
  const all = setUp({ image: at(5), ...options }, setup);
  await all.clock.run(100);
  all.viewer.mock.clear();
  return all;
}

const code = (expected: ErrorCode): { name: string; code: ErrorCode } => ({ name: 'ViewerError', code: expected });

test('the mock stands in for the public class', () => {
  const Type: ViewerConstructor = MockViewer;
  const viewer: Viewer = new Type({});
  assert.ok(viewer instanceof MockViewer);
  viewer.destroy();
});

test('it works without a document', async () => {
  const viewer = new MockViewer({ image: at(5) });
  assert.equal('element' in viewer, false);
  assert.equal('container' in viewer.core, false);
  await viewer.ready;
  assert.equal((await viewer.moveTo(at(6))).id, at(6));
  viewer.focus();
  viewer.destroy();
});

test('ready comes one task after construction, once', async () => {
  const { viewer, clock, log } = setUp();
  let ready = 0;
  void viewer.ready.then(() => ready++);
  await clock.settle();
  assert.equal(ready, 0);
  await clock.run(0);
  assert.equal(ready, 1);
  assert.deepEqual(log(), ['ready']);
  await clock.run(1000);
  assert.deepEqual(log(), ['ready']);
  await viewer.ready;
  await viewer.core.ready;
});

test('the events of a move come in the documented order', async () => {
  const { clock, log } = setUp({ image: at(5) });
  await clock.run(0);
  assert.deepEqual(log(), [
    'ready',
    'navigate start',
    'renderer',
    'load preview',
    'image',
    'view',
    'links',
    'alternates',
    'sequence',
    'load base',
    'navigate end',
    'load sharp',
  ]);
});

test('a move inside a sequence does not announce the sequence again', async () => {
  const { viewer, clock, log } = await opened();
  const move = viewer.moveTo(Number(at(6)));
  await clock.run(0);
  const image = await move;
  assert.equal(image.id, at(6));
  assert.equal(image, viewer.getImage());
  assert.deepEqual(image.sequence, { id: street.id, position: 6, count: street.points.length });
  assert.deepEqual(log(), ['navigate start', 'image', 'view', 'links', 'alternates', 'load base', 'navigate end', 'load sharp']);
  const start = viewer.mock.events[0]!;
  assert.deepEqual(start.event, { phase: 'start', cause: 'api', from: at(5), to: at(6) });
});

test('the promise settles in the task of navigate end, before the sharp image', async () => {
  const { viewer, clock } = await opened();
  const seen: string[] = [];
  viewer.on('navigate', ({ phase }) => seen.push(phase));
  viewer.on('load', ({ stage }) => seen.push(stage));
  void viewer.moveTo(at(6)).then(() => seen.push('resolved'));
  await clock.run(0);
  assert.deepEqual(seen, ['start', 'base', 'end', 'resolved', 'sharp']);
});

test('getters before the first image', async () => {
  const { viewer } = setUp({ view: { bearing: 120, fov: 70 } });
  assert.equal(viewer.getImage(), null);
  assert.equal(viewer.getLinks(), null);
  assert.equal(viewer.getAlternates(), null);
  assert.equal(await viewer.getSequence(), null);
  assert.equal(await viewer.step('next'), null);
  const { bearing, pitch, fov, bearingAccuracy } = viewer.getView();
  assert.deepEqual([bearing, pitch, fov, bearingAccuracy], [120, 0, 70, 'none']);
  assert.deepEqual(viewer.getState(), {
    imageId: null, bearing: 120, pitch: 0, fov: 70, lngLat: null, sequenceId: null, position: null, count: null, playing: false, fullscreen: false, motion: false,
  });
  await assert.rejects(viewer.lookAt([...street.points[0]!.lngLat]), code('not_ready'));
});

test('the view set before the first image is the one it opens with', async () => {
  const { viewer, clock } = setUp({ image: at(5), view: { bearing: 10, fov: 60 } });
  void viewer.setView({ bearing: 200 });
  viewer.zoomIn();
  await clock.run(100);
  const { bearing, pitch, fov } = viewer.getView();
  assert.equal(bearing, 200);
  assert.ok(Math.abs(fov - 42) < 1e-9);
  assert.ok(pitch > 0);
});

test('a panorama opens along the road and a little up', async () => {
  const { viewer, clock } = await opened();
  const { bearing, pitch, fov } = viewer.getView();
  assert.equal(bearing, viewer.getImage()!.pose.travelBearing);
  assert.equal(fov, 100);
  assert.ok(pitch > 7 && pitch < 8);
  viewer.mock.setSize(390, 844);
  const upright = viewer.getView().pitch;
  assert.ok(upright > pitch);
  viewer.setOptions({ restPitch: 0 });
  assert.equal(viewer.getView().pitch, 0);
  viewer.mock.look({ pitch: 20 });
  viewer.mock.setSize(960, 540);
  await clock.run(16);
  assert.equal(viewer.getView().pitch, 20);
  viewer.mock.press('reset');
  assert.equal(viewer.getView().pitch, 0);
});

test('a photo opens whole, or fills the frame when little of it is cut off', async () => {
  const wide = await opened({ image: phone }, { size: { width: 1000, height: 400 } });
  const { hfov, vfov, maxFov, fov, pitch } = wide.viewer.getView();
  assert.ok(Math.abs(fov - hfov) < 1e-9);
  assert.ok(hfov > 84 && hfov <= maxFov && vfov > 40);
  assert.equal(pitch, 0);
  const close = await opened({ image: phone }, { size: { width: 800, height: 400 } });
  assert.ok(Math.abs(close.viewer.getView().hfov - 70) < 1e-6);
  close.viewer.mock.setSize(1000, 400);
  assert.ok(close.viewer.getView().hfov > 70);
});

test('a move keeps the view unless told otherwise', async () => {
  const { viewer, clock } = await opened();
  void viewer.setView({ bearing: 300, pitch: -10, fov: 60 });
  await clock.run(16);
  void viewer.moveTo(at(6));
  await clock.run(0);
  assert.deepEqual([viewer.getView().bearing, viewer.getView().pitch, viewer.getView().fov], [300, -10, 60]);
  void viewer.moveTo(at(7), { view: { bearing: 20 } });
  await clock.run(0);
  assert.deepEqual([viewer.getView().bearing, viewer.getView().fov], [20, 60]);
  const place: LngLat = [...closest('lane').lngLat];
  void viewer.moveTo(at(8), { lookAt: place });
  await clock.run(0);
  assert.equal(viewer.getView().bearing, bearingBetween(viewer.getImage()!.lngLat, place));
  void viewer.moveTo(at(9), { keepView: false });
  await clock.run(0);
  assert.equal(viewer.getView().yaw, 0);
});

test('where the direction is unknown the view is kept relative to the image', async () => {
  const lost = townWorld({ amend: (node) => (node.id === at(6) ? { ...node, pose: { ...node.pose, bearing: null, bearingSource: 'none' } } : node) });
  const { viewer, clock } = await opened({}, { world: lost });
  void viewer.setView({ bearing: viewer.getView().bearing + 40 });
  void viewer.moveTo(at(6));
  await clock.run(0);
  const { bearing, yaw, bearingAccuracy } = viewer.getView();
  assert.ok(Math.abs(yaw - 40) < 1e-9 && Math.abs(bearing - 40) < 1e-9);
  assert.equal(bearingAccuracy, 'none');
  await assert.rejects(viewer.lookAt([...street.points[0]!.lngLat]), code('pose_insufficient'));
  assert.equal(await viewer.step('forward'), null);
});

test('the latest move wins', async () => {
  const { viewer, clock, log } = await opened();
  const first = viewer.moveTo(at(10));
  const second = viewer.moveTo(at(11));
  await assert.rejects(first, code('superseded'));
  assert.deepEqual(log(), ['navigate start', 'navigate cancel superseded', 'navigate start']);
  await clock.run(0);
  assert.equal((await second).id, at(11));
  assert.equal(log().includes('error superseded'), false);
});

test('a move asked for by a listener is later than the one it interrupts', async () => {
  const { viewer, clock } = await opened();
  void viewer.moveTo(at(10));
  let inner: Promise<unknown> | null = null;
  viewer.once('navigate', () => (inner = viewer.moveTo(at(12))));
  const outer = viewer.moveTo(at(11));
  await assert.rejects(outer, code('superseded'));
  await clock.run(0);
  await inner;
  assert.equal(viewer.getImage()!.id, at(12));
});

test('the current image and the one a move is heading for start nothing', async () => {
  const { viewer, clock, log } = await opened();
  assert.equal((await viewer.moveTo(at(5))).id, at(5));
  assert.deepEqual(log(), []);
  const first = viewer.moveTo(at(6));
  const second = viewer.moveTo({ imageId: Number(at(6)) });
  await clock.run(0);
  assert.equal(await first, await second);
  assert.equal(log().filter((line) => line === 'navigate start').length, 1);
});

test('going back to the current image drops the move under way', async () => {
  const { viewer, log } = await opened();
  const away = viewer.moveTo(at(6));
  await viewer.moveTo(at(5));
  await assert.rejects(away, code('superseded'));
  assert.deepEqual(log(), ['navigate start', 'navigate cancel superseded']);
});

test('a place and a position lead to an image', async () => {
  const { viewer, clock } = await opened();
  const place: LngLat = [...closest('cross').lngLat];
  const go = async (target: MoveTarget): Promise<string> => {
    const move = viewer.moveTo(target);
    await clock.run(0);
    return (await move).id;
  };
  assert.equal(await go({ lngLat: place }), world.nearest(place));
  assert.equal(await go({ lngLat: place, radius: 20, prefer: 'nearest' }), String(closest('cross').id));
  assert.equal(await go({ sequenceId: street.id }), at(0));
  assert.equal(await go({ sequenceId: street.id, position: 4 }), at(4));
  assert.equal(await go({ sequenceId: street.id, legacyIndex: 3 }), at(2));
  const phases = viewer.mock.events.flatMap(({ type, event }) => (type === 'navigate' ? [[event.phase, event.to]] : []));
  assert.deepEqual(phases.slice(-2), [['start', null], ['end', at(2)]]);
});

test('bad arguments reject and start nothing', async () => {
  const { viewer, log } = await opened();
  for (const target of ['', 1.5, NaN, { imageId: '' }]) await assert.rejects(viewer.moveTo(target), code('invalid_id'));
  const wrong = [null, {}, { lngLat: [1] }, { lngLat: [0, 91] }, { lngLat: [0, 0], radius: -1 }, { sequenceId: '' }, { sequenceId: 'x', position: -1 }, { sequenceId: 'x', legacyIndex: 0 }];
  for (const target of wrong) await assert.rejects(viewer.moveTo(target as MoveTarget), code('invalid_target'));
  await assert.rejects(viewer.setView({ bearing: NaN }), code('invalid_options'));
  await assert.rejects(viewer.lookAt([1] as unknown as LngLat), code('invalid_target'));
  assert.deepEqual(log(), []);
});

test('a target that is not found ends the move and leaves the image', async () => {
  const { viewer, clock, log } = await opened();
  const cases: [MoveTarget, ErrorCode][] = [
    ['no-such-image', 'image_not_found'],
    [{ lngLat: [0, 0] }, 'no_image_near'],
    [{ sequenceId: street.id, position: 9999 }, 'image_not_found'],
  ];
  for (const [target, expected] of cases) {
    viewer.mock.clear();
    const move = viewer.moveTo(target);
    await clock.run(0);
    await assert.rejects(move, code(expected));
    assert.deepEqual(log(), ['navigate start', `navigate cancel ${expected}`, `error ${expected}`]);
  }
  assert.equal(viewer.getImage()!.id, at(5));
});

test('a failure can be scripted', async () => {
  const { viewer, clock, log } = await opened();
  viewer.mock.failNext('network', { status: 503 });
  viewer.mock.failNext('image_timeout', { stage: 'base' });
  const first = viewer.moveTo(at(6));
  await clock.run(0);
  await assert.rejects(first, { code: 'network', status: 503, imageId: at(6), fatal: false });
  assert.equal(viewer.getImage()!.id, at(5));
  viewer.mock.clear();
  const second = viewer.moveTo(at(6));
  await clock.run(0);
  await assert.rejects(second, { code: 'image_timeout', fatal: true });
  assert.deepEqual(log().slice(-2), ['navigate cancel image_timeout', 'error image_timeout']);
  assert.equal(viewer.getImage()!.id, at(6));
  void viewer.moveTo(at(7));
  await clock.run(0);
  assert.equal(viewer.getImage()!.id, at(7));
});

test('the error event carries failures of the work of the viewer, not answers to a caller', async () => {
  const { viewer, clock, log } = await opened();
  const emitted: ErrorCode[] = [
    'webgl2_unavailable', 'renderer_selftest_failed', 'context_lost', 'zero_size', 'image_not_found', 'image_unavailable', 'image_timeout', 'image_decode_failed',
    'image_route_degraded', 'provider_error', 'network', 'timeout', 'rate_limited', 'local_network_blocked', 'no_image_near',
  ];
  const answered: ErrorCode[] = [
    'invalid_id', 'invalid_target', 'invalid_options', 'pose_insufficient', 'superseded', 'aborted', 'unsupported', 'destroyed', 'unknown_method', 'invalid_params',
    'not_ready', 'unsupported_version',
  ];
  for (const name of [...emitted, ...answered]) {
    viewer.mock.clear();
    viewer.mock.failNext(name);
    const move = viewer.moveTo(at(6));
    await clock.run(0);
    await assert.rejects(move, code(name));
    assert.deepEqual(log(), ['navigate start', `navigate cancel ${name}`, ...(emitted.includes(name) ? [`error ${name}`] : [])]);
  }
});

test('a stage can be delayed and held', async () => {
  const { viewer, clock, log } = await opened({}, { delays: { base: 200 } });
  viewer.mock.delay('links', 300);
  void viewer.moveTo(at(6));
  await clock.run(199);
  assert.equal(viewer.getImage()!.id, at(6));
  assert.equal(viewer.getLinks(), null);
  assert.equal(log().includes('load base'), false);
  await clock.run(1);
  assert.deepEqual(log().slice(-3), ['load base', 'navigate end', 'load sharp']);
  await clock.run(100);
  assert.deepEqual(log().slice(-1)[0], 'links');

  viewer.mock.delay('base', 0);
  viewer.mock.hold('base');
  const held = viewer.moveTo(at(7));
  await clock.run(10_000);
  assert.equal(log().slice(-1)[0], 'links');
  viewer.mock.release('base');
  await clock.run(0);
  assert.equal((await held).id, at(7));
});

test('late stages of an image that was left are dropped', async () => {
  const { viewer, clock } = await opened({}, { delays: { links: 50 } });
  viewer.mock.clear();
  void viewer.moveTo(at(6));
  await clock.run(10);
  void viewer.moveTo(at(7));
  await clock.run(100);
  const links = viewer.mock.events.flatMap(({ type, event }) => (type === 'links' ? [event.imageId] : []));
  assert.deepEqual(links, [at(7)]);
});

test('a signal ends a move', async () => {
  const { viewer, clock, log } = await opened();
  const controller = new AbortController();
  const move = viewer.moveTo(at(6), { signal: controller.signal });
  controller.abort();
  await assert.rejects(move, code('aborted'));
  await clock.run(100);
  assert.deepEqual(log(), ['navigate start', 'navigate cancel aborted']);
  viewer.mock.clear();
  await assert.rejects(viewer.moveTo(at(6), { signal: controller.signal }), code('aborted'));
  assert.deepEqual(log(), []);
});

test('steps follow the links and the view', async () => {
  const { viewer, clock } = await opened();
  const step = async (...args: Parameters<MockViewer['step']>): Promise<string | undefined> => {
    const promise = viewer.step(...args);
    await clock.run(0);
    return (await promise)?.id;
  };
  assert.equal(await step('next'), at(6));
  assert.equal(await step('prev'), at(5));
  assert.equal(await step('forward'), at(6));
  assert.equal(await step('back'), at(5));
  void viewer.setView({ bearing: viewer.getView().bearing + 180 });
  assert.equal(await step('forward'), at(4));
  void viewer.setView({ bearing: viewer.getView().bearing + 90 });
  assert.equal(await step('left'), at(3));
});

test('a viewer below the fold loads when it comes near or is started', async () => {
  for (const wake of ['appear', 'start'] as const) {
    const { viewer, clock, log } = setUp({ image: at(5) }, { visible: false });
    await clock.run(1000);
    assert.deepEqual(log(), ['ready', 'navigate start']);
    if (wake === 'start') viewer.start();
    else viewer.mock.appear();
    await clock.run(0);
    assert.equal(log().slice(-1)[0], 'load sharp');
  }
  const eager = setUp({ image: at(5), start: 'eager' }, { visible: false });
  await eager.clock.run(0);
  assert.equal(eager.viewer.getImage()!.id, at(5));
});

test('a poster names the image and waits for the start', async () => {
  const { viewer, clock, log } = setUp({ image: at(5), start: 'poster' });
  await clock.run(1000);
  assert.equal(viewer.getImage()!.id, at(5));
  assert.ok(viewer.getImage()!.source.poster);
  assert.equal(log().includes('load base'), false);
  viewer.start();
  await clock.run(0);
  assert.deepEqual(log().slice(-3), ['load base', 'navigate end', 'load sharp']);
});

test('view events come at most once per frame', async () => {
  const { viewer, clock } = await opened();
  const views: [number, string, boolean, string | null][] = [];
  viewer.on('view', (v) => views.push([v.bearing, v.reason, v.moving, v.imageId]));
  const first = viewer.setView({ bearing: 10 });
  const second = viewer.setView({ bearing: 370 + 20 });
  assert.equal(viewer.getView().bearing, 30);
  assert.deepEqual(views, []);
  await clock.run(16);
  await Promise.all([first, second]);
  assert.deepEqual(views, [[30, 'api', false, at(5)]]);
  await viewer.setView({ bearing: 30 });
  assert.equal(views.length, 1);
});

test('an animated view takes the shorter way and ends still', async () => {
  const { viewer, clock } = await opened({ view: { bearing: 350 } });
  const views: [number, string, boolean][] = [];
  viewer.on('view', (v) => views.push([v.bearing, v.reason, v.moving]));
  const turn = viewer.setView({ bearing: 10 }, { duration: 100 });
  await clock.run(60);
  const middle = viewer.getView().bearing;
  assert.ok(middle > 350 || middle < 10);
  await clock.run(60);
  await turn;
  assert.deepEqual(views.slice(-1)[0], [10, 'animation', false]);
  assert.ok(views.slice(0, -1).every((v) => v[2]));
});

test('an animation can be interrupted and aborted', async () => {
  const { viewer, clock } = await opened();
  const first = viewer.setView({ pitch: 40 }, { duration: 100 });
  await clock.run(30);
  const controller = new AbortController();
  const second = viewer.setView({ pitch: -40 }, { duration: 100, signal: controller.signal });
  await assert.rejects(first, code('superseded'));
  await clock.run(50);
  controller.abort();
  await assert.rejects(second, code('aborted'));
  const { pitch } = viewer.getView();
  await clock.run(100);
  assert.equal(viewer.getView().pitch, pitch);
});

test('reduced motion applies a view at once', async () => {
  const { viewer, clock } = await opened({ reducedMotion: true });
  const turn = viewer.setView({ pitch: 30 }, { duration: 1000 });
  assert.equal(viewer.getView().pitch, 30);
  await clock.run(16);
  await turn;
});

test('zoom stays inside the limits in force', async () => {
  const { viewer } = await opened({ minFov: 40, maxFov: 110 });
  for (let i = 0; i < 10; i++) viewer.zoomIn();
  assert.equal(viewer.getView().fov, 40);
  for (let i = 0; i < 10; i++) viewer.zoomOut();
  assert.equal(viewer.getView().fov, 110);
  void viewer.setView({ pitch: -90, fov: 280 });
  assert.equal(viewer.getView().fov, 280);
});

test('hfov is converted for the shape of the viewer', async () => {
  const { viewer } = await opened({}, { size: { width: 400, height: 800 } });
  void viewer.setView({ hfov: 50 });
  const { fov, hfov, vfov } = viewer.getView();
  assert.ok(Math.abs(hfov - 50) < 1e-6);
  assert.ok(Math.abs(vfov - fov) < 1e-6 && fov > 50);
});

test('lookAt turns to a place and names the accuracy', async () => {
  const { viewer, clock } = await opened();
  const place: LngLat = [...closest('lane').lngLat];
  const look = viewer.lookAt(place);
  await clock.run(16);
  assert.equal(await look, 'assumed');
  assert.ok(angleDiff(viewer.getView().bearing, bearingBetween(viewer.getImage()!.lngLat, place)) < 1e-9);
  const point = viewer.project({ space: 'geo', lngLat: place });
  assert.ok(point && Math.abs(point.x - 480) < 1e-6);
});

test('project and unproject are inverse', async () => {
  const { viewer } = await opened();
  const { yaw, pitch } = viewer.getView();
  const centre = viewer.project({ space: 'sphere', yaw, pitch })!;
  assert.ok(Math.hypot(centre.x - 480, centre.y - 270) < 1e-6);
  assert.equal(viewer.project({ space: 'sphere', yaw: yaw + 180, pitch: 0 }), null);
  const hit = viewer.unproject({ x: 500, y: 500 })!;
  assert.equal(hit.accuracy, 'assumed');
  const { u, v } = hit.image!;
  const back = viewer.project({ space: 'image', u, v })!;
  assert.ok(Math.hypot(back.x - 500, back.y - 500) < 1e-6);
  const ground = viewer.project({ space: 'geo', lngLat: hit.ground!.lngLat! })!;
  assert.ok(Math.hypot(ground.x - 500, ground.y - 500) < 0.1);
  assert.equal(viewer.unproject({ x: 480, y: 100 })!.ground, null);
  assert.equal(viewer.unproject({ x: -1, y: 0 }), null);
});

test('the quality is the option and what the connection makes of it', async () => {
  const { viewer } = await opened();
  const seen: unknown[] = [];
  viewer.on('quality', (event) => seen.push(event));
  assert.deepEqual(viewer.getQuality(), { quality: 'auto', hd: true });
  viewer.mock.setConnection(false);
  viewer.setOptions({ quality: 'high' });
  viewer.setOptions({ quality: 'high' });
  viewer.mock.setConnection(true);
  viewer.setOptions({ quality: 'low' });
  viewer.setOptions({ quality: undefined });
  assert.deepEqual(seen, [
    { quality: 'auto', hd: false },
    { quality: 'high', hd: true },
    { quality: 'low', hd: false },
    { quality: 'auto', hd: true },
  ]);
});

test('playback goes along the sequence and ends with it', async () => {
  const last = street.points.length - 1;
  const alone = townWorld({ sequences: ['main-east'] });
  const { viewer, clock, log } = await opened({ image: at(last - 2) }, { world: alone });
  viewer.play({ speed: 4 });
  assert.deepEqual(viewer.getPlayback(), { state: 'playing', speed: 4, direction: 'forward', buffering: false });
  await clock.run(499);
  assert.equal(viewer.getImage()!.id, at(last - 2));
  await clock.run(1);
  assert.equal(viewer.getImage()!.id, at(last - 1));
  await clock.run(5000);
  assert.equal(viewer.getImage()!.id, at(last));
  assert.deepEqual(log().filter((line) => line.startsWith('playback')), ['playback playing', 'playback ended']);
  const causes = viewer.mock.events.flatMap(({ type, event }) => (type === 'navigate' ? [event.cause] : []));
  assert.ok(causes.every((cause) => cause === 'playback'));
});

test('playback follows the road into the next sequence and runs backwards', async () => {
  const { viewer, clock } = await opened({ image: at(street.points.length - 1) });
  viewer.play();
  await clock.run(1500);
  assert.equal(viewer.getImage()!.sequence!.id, sequence('main-onward').id);
  viewer.pause();
  const { position } = viewer.getState();
  viewer.play({ direction: 'back' });
  await clock.run(1500);
  assert.ok(viewer.getState().position! < position! || viewer.getImage()!.sequence!.id !== sequence('main-onward').id);
});

test('playback says when it waits', async () => {
  const { viewer, clock, log } = await opened({}, { delays: { base: 800 } });
  await clock.run(1000);
  viewer.mock.clear();
  viewer.play();
  await clock.run(700);
  assert.deepEqual(viewer.getPlayback().buffering, true);
  await clock.run(1000);
  assert.deepEqual(log().filter((line) => line.startsWith('playback')).slice(0, 3), ['playback playing', 'playback playing buffering', 'playback playing']);
});

test('a move pauses playback unless it goes where playback goes', async () => {
  const { viewer, clock } = await opened();
  viewer.play();
  await viewer.moveTo(at(5));
  assert.equal(viewer.getPlayback().state, 'playing');
  viewer.mock.hold('base');
  await clock.run(1500);
  void viewer.moveTo(at(6));
  assert.equal(viewer.getPlayback().state, 'playing');
  void viewer.moveTo(at(20));
  assert.equal(viewer.getPlayback().state, 'paused');
  viewer.mock.release('base');
  await clock.run(5000);
  assert.equal(viewer.getImage()!.id, at(20));
});

test('autoplay starts after the first image, except under reduced motion', async () => {
  const moving = setUp({ image: at(5), autoplay: true, speed: 2 });
  await moving.clock.run(0);
  assert.deepEqual(moving.viewer.getPlayback(), { state: 'playing', speed: 2, direction: 'forward', buffering: false });
  const calm = setUp({ image: at(5), autoplay: true }, { reducedMotion: true });
  await calm.clock.run(0);
  assert.equal(calm.viewer.getPlayback().state, 'paused');
});

test('the list of the sequence can be awaited', async () => {
  const { viewer, clock } = setUp({ image: at(5) }, { delays: { sequence: 100 } });
  await clock.run(10);
  assert.equal(viewer.getState().position, null);
  const list = viewer.getSequence();
  await clock.run(100);
  assert.equal((await list)!.frames.length, street.points.length);
  assert.equal(viewer.getState().position, 5);
  assert.equal(viewer.getState().count, street.points.length);
  assert.equal((await viewer.getSequence())!.sequenceId, street.id);
});

test('pose corrections apply to the shown image at once', async () => {
  const { viewer, clock, log } = await opened();
  const { bearing } = viewer.getImage()!.pose;
  viewer.setPoseCorrection({ sequenceId: street.id, mountOffset: 30, cameraHeight: 2.4 });
  assert.equal(viewer.getImage()!.pose.tier, 'approximate');
  assert.ok(angleDiff(viewer.getImage()!.pose.bearing!, bearing! - 30) < 1e-9);
  assert.equal(viewer.getImage()!.pose.cameraHeight, 2.4);
  assert.ok(Math.abs(viewer.getView().yaw) < 1e-9);
  await clock.run(16);
  assert.deepEqual(log(), ['view']);
  viewer.setPoseCorrection({ imageId: at(5), bearing: 200 });
  assert.equal(viewer.getImage()!.pose.bearing, 200);
  viewer.setPoseCorrection({ imageId: at(5), bearing: 210 });
  assert.deepEqual(viewer.getPoseCorrections().map((c) => c.bearing), [undefined, 210]);
  viewer.removePoseCorrection({ imageId: at(5) });
  viewer.removePoseCorrection({ sequenceId: street.id });
  assert.equal(viewer.getImage()!.pose.tier, 'assumed');
  assert.deepEqual(viewer.getPoseCorrections(), []);
});

test('a measured field of view makes the ground of a flat photo usable', async () => {
  const { viewer } = await opened({ image: phone });
  const { height } = viewer.getView();
  assert.equal(viewer.unproject({ x: 480, y: height - 1 })!.ground, null);
  viewer.setPoseCorrection({ imageId: phone, hfov: 68 });
  assert.ok(viewer.unproject({ x: 480, y: height - 1 })!.ground);
});

test('capabilities follow the options and the script', async () => {
  const { viewer } = await opened();
  assert.deepEqual(viewer.getCapabilities(), { webgl2: true, fullscreen: 'native', motion: 'available', share: 'native', report: false, blur: false, detections: false, popups: true });
  viewer.setOptions({ onReport: () => undefined });
  assert.equal(viewer.getCapabilities().report, true);
  viewer.setOptions({ onBlurRequest: () => undefined });
  assert.equal(viewer.getCapabilities().blur, true);
  viewer.mock.setCapabilities({ share: 'none', report: false });
  assert.equal(viewer.getCapabilities().share, 'none');
  assert.equal(viewer.getCapabilities().report, false);
  viewer.setOptions({ onShare: () => undefined });
  assert.equal(viewer.getCapabilities().share, 'native');
  viewer.setOptions({ onShare: undefined });
  assert.equal(viewer.getCapabilities().share, 'none');
});

test('the interface finds what it needs next to the viewer', async () => {
  const links: string[] = [];
  const { viewer, clock } = await opened({ start: 'poster', onLink: ({ url }) => links.push(url), contributorName: () => 'Ada Example' });
  const { uiHost } = viewer.mock;
  assert.equal(uiHost.waiting(), true);
  viewer.start();
  await clock.run(100);
  assert.equal(uiHost.waiting(), false);
  assert.deepEqual(uiHost.attribution().parts.map(({ kind }) => kind), ['provider', 'date', 'contributor']);
  assert.equal(uiHost.texts().text('Control.Play'), 'Play');
  let told = 0;
  const stop = uiHost.onChange(() => told++);
  const step = uiHost.step('next', {}, 'control');
  await clock.run(0);
  assert.equal((await step)!.id, at(6));
  assert.equal(told, 1);
  stop();
  viewer.mock.failNext('network');
  const lost = viewer.moveTo(at(8));
  await clock.run(0);
  await assert.rejects(lost, code('network'));
  uiHost.retry();
  await clock.run(0);
  assert.equal(viewer.getImage()!.id, at(8));
  const causes = viewer.mock.events.flatMap(({ type, event }) => (type === 'navigate' && event.phase === 'start' ? [event.cause] : []));
  assert.deepEqual(causes.slice(-3), ['control', 'api', 'control']);
  uiHost.open({ url: 'https://example.org/', kind: 'attribution' });
  assert.deepEqual(links, ['https://example.org/']);
  uiHost.report();
  let reported = '';
  viewer.setOptions({ onReport: ({ image }) => (reported = image.id) });
  uiHost.report();
  assert.equal(reported, at(8));
});

test('without WebGL 2 the viewer is static', async () => {
  const { viewer, clock, log } = setUp({ image: at(5) }, { capabilities: { webgl2: false } });
  await clock.run(0);
  assert.deepEqual(viewer.mock.events[0]!.event, { renderer: 'static', capabilities: viewer.getCapabilities() });
  assert.ok(log().includes('error webgl2_unavailable'));
  await assert.rejects(viewer.snapshot(), code('unsupported'));
});

test('motion, fullscreen, sharing and snapshots', async () => {
  const { viewer, log } = await opened();
  assert.equal(await viewer.setMotion(true), true);
  await viewer.setFullscreen(true);
  await viewer.setFullscreen(true);
  assert.deepEqual([viewer.getState().motion, viewer.getState().fullscreen], [true, true]);
  assert.deepEqual(log(), ['motion', 'fullscreen']);
  viewer.mock.setCapabilities({ motion: 'needs-permission', fullscreen: 'pseudo' });
  viewer.mock.allowMotion(false);
  assert.equal(await viewer.setMotion(false), true);
  assert.equal(await viewer.setMotion(true), false);
  viewer.mock.setCapabilities({ motion: 'unavailable' });
  await assert.rejects(viewer.setMotion(true), code('unsupported'));
  await viewer.setFullscreen(false);
  assert.deepEqual(viewer.mock.events.slice(-1)[0], { type: 'fullscreen', event: { active: false, mode: 'pseudo' } });
  assert.equal((await viewer.snapshot({ type: 'image/png' })).type, 'image/png');

  assert.equal(await viewer.share({ title: 'Here' }), 'shared');
  assert.equal(viewer.mock.shared[0]!.title, 'Here');
  assert.equal(viewer.mock.shared[0]!.url, viewer.getPermalink());
  viewer.mock.dismissNextShare();
  assert.equal(await viewer.share(), 'cancelled');
  viewer.mock.setCapabilities({ share: 'clipboard' });
  assert.equal(await viewer.share(), 'copied');
  viewer.mock.setCapabilities({ share: 'none' });
  await assert.rejects(viewer.share(), code('unsupported'));
  const urls: string[] = [];
  viewer.setOptions({ onShare: ({ url }) => urls.push(url), shareUrl: ({ imageId }) => `https://host.example.invalid/i/${imageId}` });
  assert.equal(await viewer.share(), 'shared');
  assert.deepEqual(urls, [`https://host.example.invalid/i/${at(5)}`]);
});

test('a frame can hand fullscreen on', async () => {
  const { viewer, log } = await opened({}, { capabilities: { fullscreen: 'none' } });
  const asked: boolean[] = [];
  viewer.setOptions({ onFullscreen: (active: boolean) => asked.push(active) } as ViewerOptions);
  assert.equal(viewer.getCapabilities().fullscreen, 'native');
  await viewer.setFullscreen(true);
  await viewer.setFullscreen(false);
  assert.deepEqual(asked, [true, false]);
  assert.deepEqual(log(), ['fullscreen', 'fullscreen']);
  viewer.setOptions({ onFullscreen: undefined } as ViewerOptions);
  assert.equal(viewer.getCapabilities().fullscreen, 'none');
});

test('a shared link is named after the viewer and carries the attribution line', async () => {
  const licensed = townWorld({ amend: (node) => ({ ...node, capturedAt: '2031-05-04T10:00:00Z', license: { name: 'Example Licence' }, contributor: { name: 'Ada Example' } }) });
  const texts = async (options: ViewerOptions, setup: MockSetup = {}, given?: { title?: string; text?: string }): Promise<string[]> => {
    const { viewer } = await opened(options, setup);
    await viewer.share(given);
    const { title, text } = viewer.mock.shared[0]!;
    return [title, text];
  };
  assert.deepEqual(await texts({}, { world: licensed }), ['Street-level photo', 'Example Imagery · May 4, 2031 · Ada Example · Example Licence']);
  assert.deepEqual(await texts({ label: 'Harbour' }, { world: licensed }, { text: 'Look' }), ['Harbour', 'Look']);
  assert.deepEqual(await texts({ strings: { 'Viewer.Label': 'Foto' } }, {}, { title: '', text: '' }), ['', '']);
  assert.equal((await texts({ strings: { 'Viewer.Label': 'Foto' } }))[0], 'Foto');
  assert.ok((await texts({ contributorName: () => 'Grace Example' }))[1]!.endsWith(' · Grace Example'));
});

test('a permalink merges the state into a URL', async () => {
  const { viewer } = await opened();
  void viewer.setView({ bearing: 359.96, pitch: -0.04, fov: 80.04 });
  assert.equal(viewer.getPermalink('https://host.example.invalid/p?a=1&fov=5#x'), `https://host.example.invalid/p?a=1&fov=80&image=${at(5)}&bearing=0&pitch=0#x`);
  void viewer.setView({ bearing: 68.94 });
  assert.equal(viewer.getView().bearing, 68.94);
  assert.equal(new URL(viewer.getPermalink()).searchParams.get('bearing'), '68.9');
});

test('the key map in force', async () => {
  const { viewer } = await opened();
  assert.deepEqual(viewer.getKeyMap().next, ['PageDown']);
  viewer.setOptions({ keyboard: { next: ['n'], help: false } });
  assert.deepEqual([viewer.getKeyMap().next, viewer.getKeyMap().help, viewer.getKeyMap().prev], [['n'], false, ['PageUp']]);
  viewer.setOptions({ keyboard: false });
  assert.ok(Object.values(viewer.getKeyMap()).every((keys) => keys === false));
});

test('keys act as they do on the stage', async () => {
  const { viewer, clock } = await opened();
  const actions: string[] = [];
  viewer.core.on('keyaction', ({ action, originalEvent }) => actions.push(`${action} ${originalEvent.key}`));
  const { bearing } = viewer.getView();
  viewer.mock.press('rotateRight');
  assert.ok(angleDiff(viewer.getView().bearing, bearing + 15) < 1e-9);
  viewer.mock.press('reset');
  assert.equal(viewer.getView().bearing, bearing);
  viewer.mock.press('next');
  await clock.run(0);
  assert.equal(viewer.getImage()!.id, at(6));
  viewer.mock.press('togglePlay');
  assert.equal(viewer.getPlayback().state, 'playing');
  viewer.mock.press('help');
  assert.deepEqual(actions, ['next PageDown', 'togglePlay  ', 'help ?']);
  const cause = viewer.mock.events.find(({ type }) => type === 'navigate')!;
  assert.equal((cause.event as { cause: string }).cause, 'keyboard');
});

test('options are merged, and those of the constructor stay', async () => {
  const { viewer, log } = await opened({ ui: 'minimal' });
  viewer.setOptions({ theme: 'dark', speed: 2, image: at(9) } as ViewerOptions);
  assert.equal(viewer.mock.options.theme, 'dark');
  assert.equal(viewer.mock.options.ui, 'minimal');
  assert.equal(viewer.mock.options.image, at(5));
  assert.equal(viewer.getPlayback().speed, 2);
  assert.deepEqual(log(), ['playback paused']);
  viewer.setOptions({ timeTravel: false });
  assert.equal(viewer.getAlternates(), null);
  viewer.setOptions({ timeTravel: true });
  assert.ok(viewer.getAlternates());
});

test('another provider keeps the image only when it knows it', async () => {
  const { viewer, clock, log } = await opened();
  const move = viewer.moveTo(at(9));
  const same = mockProvider(townWorld({ sequences: ['main-east'] }));
  viewer.setOptions({ provider: same });
  await assert.rejects(move, code('aborted'));
  assert.equal(viewer.provider, same);
  assert.equal(viewer.getLinks(), null);
  viewer.mock.clear();
  await clock.run(20);
  assert.equal(viewer.getImage()!.id, at(5));
  assert.deepEqual(log(), ['navigate start', 'image', 'links', 'alternates', 'sequence', 'navigate end', 'view']);
  viewer.mock.clear();
  viewer.setOptions({ provider: mockProvider(townWorld({ sequences: ['lane'] })) });
  await clock.run(20);
  assert.deepEqual(viewer.mock.events.map(({ type, event }) => [type, (event as { imageId: unknown }).imageId]), [['view', null]]);
  assert.equal(viewer.getImage(), null);
  assert.equal(viewer.getState().imageId, null);
  assert.equal(await viewer.getSequence(), null);
});

test('events that come from the engine are heard on the core first', async () => {
  const { viewer, clock } = await opened();
  const seen: string[] = [];
  viewer.on('view', () => seen.push('viewer view'));
  viewer.core.on('view', (event) => seen.push(`core view ${'imageId' in event}`));
  void viewer.core.setView({ bearing: 1 });
  await clock.run(16);
  assert.deepEqual(seen, ['core view false', 'viewer view']);
  viewer.core.on('gesturehint', ({ kind }) => seen.push(kind));
  viewer.mock.emit('gesturehint', { kind: 'touch' });
  assert.equal(seen.slice(-1)[0], 'touch');
  viewer.core.announce('Moved');
  assert.deepEqual(viewer.mock.announcements, ['Moved']);
  assert.deepEqual(viewer.mock.calls.map((call) => call.method), ['core.setView', 'core.announce']);
});

test('the script can turn the view, change the size and the links', async () => {
  const { viewer, clock } = await opened();
  viewer.mock.look({ fov: 300 }, true);
  const view = viewer.mock.events.slice(-1)[0]!;
  assert.deepEqual([view.type, (view.event as { reason: string }).reason, viewer.getView().fov], ['view', 'user', 120]);
  viewer.mock.setSize(300, 600);
  await clock.run(16);
  assert.deepEqual(viewer.mock.events.slice(-2).map(({ type }) => type), ['resize', 'view']);
  assert.equal(viewer.getView().width, 300);
  viewer.mock.setLinks([]);
  assert.deepEqual(viewer.getLinks(), []);
  const move = viewer.mock.move(at(8), 'marker');
  await clock.run(0);
  await move;
  assert.ok(viewer.mock.events.some(({ type, event }) => type === 'navigate' && event.cause === 'marker'));
});

test('overlays are kept until they are removed', async () => {
  const { viewer } = await opened();
  const overlay = (id: string): Overlay => ({ id, setVisible: () => overlay(id), setStyle: () => overlay(id), remove: () => undefined }) as unknown as Overlay;
  const one = overlay('one');
  assert.equal(viewer.addOverlay(one), one);
  viewer.core.addOverlay(overlay('two'));
  assert.deepEqual(viewer.mock.overlays.map(({ id }) => id), ['one', 'two']);
  viewer.removeOverlay('two');
  viewer.removeOverlay(one);
  assert.deepEqual(viewer.mock.overlays, []);
});

test('listeners can be removed, and one that throws stops nobody', async () => {
  const { viewer } = await opened();
  const seen: string[] = [];
  const listener = (): void => void seen.push('kept');
  const off = viewer.on('gesturehint', () => seen.push('removed'));
  viewer.on('gesturehint', () => {
    throw new Error('bad listener');
  });
  viewer.on('gesturehint', listener);
  viewer.once('gesturehint', listener);
  viewer.off('gesturehint', () => undefined);
  off();
  const report = spies.method(console, 'error', () => undefined);
  try {
    viewer.mock.emit('gesturehint', { kind: 'wheel' });
    viewer.off('gesturehint', listener);
    viewer.mock.emit('gesturehint', { kind: 'wheel' });
    assert.equal(report.mock.callCount(), 2);
  } finally {
    report.mock.restore();
  }
  assert.deepEqual(seen, ['kept', 'kept']);
});

test('destroy ends everything', async () => {
  const { viewer, clock, log } = await opened();
  viewer.mock.delay('sequence', 100);
  void viewer.moveTo(phone);
  await clock.run(0);
  viewer.mock.clear();
  const pending = [viewer.moveTo(at(9)), viewer.getSequence(), viewer.setView({ pitch: 50 }, { duration: 100 })];
  const state = viewer.getState();
  viewer.on('destroy', () => viewer.destroy());
  viewer.destroy();
  for (const promise of pending) await assert.rejects(promise, code('destroyed'));
  assert.deepEqual(log(), ['navigate start', 'destroy']);
  assert.deepEqual(clock.pending, { timeouts: 0, intervals: 0, frames: 0 });
  assert.equal(viewer.mock.destroyed, true);

  assert.deepEqual(viewer.getState(), state);
  assert.equal(viewer.getImage()!.id, phone);
  viewer.zoomIn();
  viewer.play();
  viewer.setOptions({ theme: 'dark' });
  viewer.setPoseCorrection({ imageId: phone, bearing: 1 });
  viewer.mock.emit('gesturehint', { kind: 'wheel' });
  assert.deepEqual(viewer.getState(), state);
  assert.equal(viewer.mock.options.theme, undefined);
  for (const call of [() => viewer.moveTo(phone), () => viewer.step('next'), () => viewer.getSequence(), () => viewer.setMotion(true), () => viewer.setFullscreen(true), () => viewer.share(), () => viewer.snapshot(), () => viewer.setView({}), () => viewer.lookAt([0, 0])]) {
    await assert.rejects(call(), code('destroyed'));
  }
  assert.deepEqual(log(), ['navigate start', 'destroy']);
});

test('destroy inside a listener stops the other listeners and the move', async () => {
  const { viewer, clock } = await opened();
  const seen: string[] = [];
  viewer.on('image', () => viewer.destroy());
  viewer.on('image', () => seen.push('image'));
  viewer.on('destroy', () => seen.push('destroy'));
  const move = viewer.moveTo(at(6));
  await clock.run(100);
  await assert.rejects(move, code('destroyed'));
  assert.deepEqual(seen, ['destroy']);
});

test('destroy before ready still settles it', async () => {
  const { viewer, log } = setUp({ image: at(5) });
  viewer.destroy();
  await viewer.ready;
  assert.deepEqual(log(), ['destroy']);
});

test('nobody has to look after a promise', async () => {
  const { viewer, clock } = await opened();
  const unhandled = spies.fn();
  process.on('unhandledRejection', unhandled);
  void viewer.moveTo('');
  void viewer.moveTo(at(6));
  void viewer.lookAt([NaN, 0]);
  void viewer.step('next');
  void viewer.setView({ pitch: 3 }, { duration: 50 });
  await clock.run(20);
  void viewer.moveTo(at(9));
  viewer.destroy();
  await new Promise((resolve) => setTimeout(resolve, 20));
  process.off('unhandledRejection', unhandled);
  assert.equal(unhandled.mock.callCount(), 0);
});

test('a host element is used as it is and gives the size', () => {
  const clock = new Clock();
  const host = new FakeElement({ width: 390, height: 844 }, clock.window);
  const viewer = new MockViewer({ host: host.asElement() });
  assert.equal(viewer.element, host.asElement());
  assert.deepEqual([viewer.getView().width, viewer.getView().height], [390, 844]);
  host.setBox({ width: 500 });
  viewer.resize();
  assert.equal(viewer.getView().width, 500);
  assert.throws(() => new MockViewer({ host: host.asElement(), container: 'street' }), code('invalid_options'));
});

test('a class is made for code that constructs its own viewer', () => {
  const { Viewer: Scripted, instances } = mockViewerClass({ world, capabilities: { motion: 'unavailable' } });
  const viewer = new Scripted({ image: at(5) });
  assert.equal(instances[0], viewer);
  assert.equal(viewer.getCapabilities().motion, 'unavailable');
  viewer.destroy();
  assert.equal(mockViewerClass().instances.length, 0);
});

test('a first image that can never be one is refused at once', async () => {
  const host = new FakeElement();
  const bad = [{ image: '' }, { image: 0.5 }, { image: {} }, { image: null }, { target: {} }, { target: { lngLat: [1] } }, { target: { sequenceId: 's', position: -1 } }];
  for (const options of bad) assert.throws(() => new MockViewer({ ...(options as object), host: host.asElement() }), code('invalid_options'), JSON.stringify(options));
  const viewer = new MockViewer({ image: '1' });
  await viewer.ready;
  viewer.destroy();
});
