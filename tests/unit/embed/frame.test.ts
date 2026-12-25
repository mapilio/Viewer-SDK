import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HandOverOptions } from '../../../src/embed/frame.ts';
import { EMBED_EVENTS, EMBED_METHODS } from '../../../src/embed/protocol.ts';
import { sequence } from '../../fixtures/town.ts';
import { FRAME, HOST, last, Link } from './harness.ts';

const LANE = sequence('main-east').points;
const [first, second] = LANE.map(({ id }) => String(id)) as [string, string];
const ORIGIN = `?api=1&origin=${encodeURIComponent(HOST)}&cid=abc`;

test('ready is sent at once and in answer to every hello', async () => {
  const link = new Link({ search: ORIGIN });
  link.open();
  assert.equal(link.toHost.length, 1);
  const [{ message, targetOrigin }] = link.toHost as [(typeof link.toHost)[0]];
  assert.equal(targetOrigin, HOST);
  assert.equal(message.type, 'ready');
  assert.equal(message.cid, 'abc');
  assert.equal(message.v, 1);
  assert.deepEqual(message.data.versions, [1]);
  assert.deepEqual(message.data.methods, [...EMBED_METHODS]);
  assert.deepEqual(message.data.events, [...EMBED_EVENTS]);
  assert.equal(message.data.caps.popups, true);
  assert.equal(message.data.state.imageId, null);
  assert.equal(typeof message.data.sdk, 'string');

  const answers = [...(await link.say({ type: 'hello' })), ...(await link.say({ type: 'hello', cid: 'other' }))];
  assert.deepEqual(answers.map(({ type, cid, data }) => [type, cid, data.session]), [
    ['ready', 'by-hand', message.data.session],
    ['ready', 'other', message.data.session],
  ]);
});

test('the session changes when the page is loaded again', () => {
  const link = new Link();
  link.open();
  link.open();
  const [a, b] = link.toHost.map(({ message }) => message.data.session);
  assert.notEqual(a, b);
});

test('only the named origin is heard, and only from the parent', async () => {
  const link = new Link({ search: ORIGIN });
  link.open();
  const hello = { type: 'hello' };
  assert.deepEqual(await link.say(hello, { origin: 'https://other.example.invalid' }), []);
  assert.deepEqual(await link.say(hello, { origin: 'null' }), []);
  assert.deepEqual(await link.say(hello, { source: link.frame }), []);
  assert.deepEqual(await link.say(hello, { source: null }), []);
  assert.equal((await link.say(hello)).length, 1);
  assert.equal((await link.say({ type: 'call', seq: 1, name: 'getView' })).length, 1);
});

for (const search of ['?api=1', '?api=1&origin=null']) {
  test(`with ${search} the first host that says hello is pinned`, async () => {
    const link = new Link({ search });
    const viewer = link.open();
    assert.equal(link.toHost[0]!.targetOrigin, '*');
    assert.deepEqual(await link.say({ type: 'call', seq: 1, name: 'zoomIn' }), []);
    assert.deepEqual(await link.say('no message'), []);
    assert.deepEqual(await link.say({ type: 'hello', mapilio: 'other' }), []);
    viewer.mock.emit('error', { code: 'network', message: '', fatal: false } as never);
    assert.equal(link.toHost.length, 1);
    assert.equal(viewer.mock.callsTo('zoomIn').length, 0);

    await link.say({ type: 'hello' });
    assert.equal(last(link.toHost)!.targetOrigin, HOST);
    assert.deepEqual(await link.say({ type: 'hello' }, { origin: 'https://other.example.invalid' }), []);
    assert.equal((await link.say({ type: 'call', seq: 2, name: 'zoomIn' }))[0].ok, true);
  });
}

test('a host with an opaque origin is pinned and gets its messages by *', async () => {
  const link = new Link({ search: '?api=1&origin=null', hostOrigin: 'null' });
  link.open();
  await link.say({ type: 'hello' });
  assert.equal(last(link.toHost)!.targetOrigin, '*');
  assert.deepEqual(await link.say({ type: 'hello' }, { origin: HOST }), []);
  assert.equal((await link.say({ type: 'call', seq: 1, name: 'getState' }))[0].ok, true);
});

test('calls reach the viewer and are answered', async () => {
  const link = new Link({ search: ORIGIN });
  const viewer = link.open();
  const call = async (name: string, data?: unknown) => {
    const from = link.toHost.length;
    await link.say({ type: 'call', seq: 5, name, data });
    await link.clock.run(16);
    const result = link.toHost.slice(from).find(({ message }) => message.type === 'result')!.message;
    assert.equal(result.seq, 5);
    assert.equal(result.cid, 'by-hand');
    return result.ok ? result.data : result.error.code;
  };

  for (const name of ['getImage', 'getLinks', 'getAlternates']) assert.equal(await call(name), null);
  assert.equal(await call('step', { direction: 'forward' }), null);
  assert.equal(await call('lookAt', { lngLat: [0, 0] }), 'not_ready');
  assert.equal(await call('setView', { view: { bearing: 200 } }), undefined);
  assert.equal((await call('getView')).bearing, 200);
  assert.equal((await call('getState')).bearing, 200);

  const image = await call('moveTo', { target: first, options: { transition: 'cut' } });
  assert.deepEqual(Object.keys(image).sort(), ['bearing', 'capturedAt', 'id', 'lngLat', 'poseTier', 'projection', 'sequence']);
  assert.equal(image.id, first);
  assert.deepEqual(image.sequence.id, sequence('main-east').id);
  assert.deepEqual(viewer.mock.callsTo('moveTo'), [[first, { transition: 'cut' }]]);
  assert.equal((await call('getImage')).id, first);
  assert.ok((await call('getLinks')).length > 0);
  assert.equal((await call('getAlternates')).imageId, first);
  assert.equal((await call('step', { direction: 'next' })).id, second);
  assert.equal(await call('lookAt', { lngLat: LANE[5]!.lngLat, duration: 0 }), viewer.getImage()!.pose.tier);

  await call('play', { speed: 2 });
  assert.deepEqual((await call('getPlayback')).speed, 2);
  await call('pause');
  assert.equal((await call('getPlayback')).state, 'paused');
  for (const name of ['start', 'zoomIn', 'zoomOut']) {
    assert.equal(await call(name, null), undefined);
    assert.deepEqual(viewer.mock.callsTo(name), [[]]);
  }
  await call('setOptions', { theme: 'dark' });
  assert.equal(viewer.mock.options.theme, 'dark');
  assert.equal(await call('moveTo', { target: 'nowhere' }), 'image_not_found');
});

test('a host sets the quality, and hears what comes of it', async () => {
  const link = new Link({ search: ORIGIN });
  const viewer = link.open({ quality: 'low' });
  const ask = async (name: string, data?: unknown): Promise<any> => (await link.say({ type: 'call', seq: 1, name, data }))[0].data;
  assert.deepEqual(await ask('getQuality'), { quality: 'low', hd: false });
  await link.say({ type: 'call', seq: 1, name: 'subscribe', data: { events: ['quality'] } });
  await link.say({ type: 'call', seq: 1, name: 'setOptions', data: { quality: 'high' } });
  await link.say({ type: 'call', seq: 1, name: 'setOptions', data: { quality: 'auto' } });
  viewer.mock.setConnection(false);
  assert.deepEqual(link.events('quality'), [{ quality: 'high', hd: true }, { quality: 'auto', hd: true }, { quality: 'auto', hd: false }]);
});

test('a permalink carries nothing of the connection', async () => {
  const link = new Link({ search: `${ORIGIN}&theme=dark&bridge=rn&bridgeobject=app&lookat-lnglat=1,2&lookat-latlng=2,1` });
  link.open();
  await link.say({ type: 'call', seq: 1, name: 'moveTo', data: { target: first } });
  const [{ data }] = await link.say({ type: 'call', seq: 2, name: 'getPermalink' });
  const { origin, pathname, searchParams } = new URL(data);
  assert.equal(origin + pathname, `${FRAME}/embed/v1/`);
  assert.deepEqual([...searchParams.keys()].sort(), ['bearing', 'fov', 'image', 'pitch', 'theme']);
});

test('what cannot be done is answered with a code', async () => {
  const link = new Link({ search: ORIGIN });
  const viewer = link.open();
  const code = async (message: object) => (await link.say({ type: 'call', seq: 1, ...message }))[0].error.code;
  assert.equal(await code({ name: 'destroy' }), 'unknown_method');
  assert.equal(await code({ name: 'constructor' }), 'unknown_method');
  assert.equal(await code({ name: 'moveTo', data: { target: {} } }), 'invalid_params');
  assert.equal(await code({ name: 'setOptions', data: { onLink: 'https://other.example.invalid' } }), 'invalid_params');
  assert.equal(await code({ name: 'getView', v: 2 }), 'unsupported_version');
  assert.deepEqual((await link.say({ type: 'hello', v: 2 }))[0].data.versions, [1]);
  assert.deepEqual(viewer.mock.calls.filter(({ method }) => !method.startsWith('get')), []);
  viewer.zoomIn = () => {
    throw new TypeError('broken');
  };
  assert.equal(await code({ name: 'zoomIn' }), 'unsupported');
});

test('image and error come without a subscription, the rest after one', async () => {
  const link = new Link({ search: ORIGIN });
  const viewer = link.open();
  await link.now(viewer.moveTo(first));
  assert.deepEqual([...new Set(link.toHost.slice(1).map(({ message }) => message.name))], ['image']);
  assert.deepEqual(link.events('image').map(({ image, previousImageId }) => [image.id, previousImageId]), [[first, null]]);

  await link.say({ type: 'call', seq: 1, name: 'subscribe', data: { events: ['navigate', 'load', 'sequence', 'links', 'alternates', 'image'] } });
  await link.now(viewer.moveTo(second));
  assert.deepEqual(last(link.events('image')).previousImageId, first);
  assert.deepEqual(link.events('navigate').map(({ phase }) => phase), ['start', 'end']);
  assert.deepEqual(link.events('load').map(({ stage }) => stage), ['base', 'sharp']);
  assert.equal(link.events('links')[0].imageId, second);
  assert.equal(link.events('alternates')[0].imageId, second);

  const other = sequence('main-west');
  await link.now(viewer.moveTo(String(other.points[0]!.id)));
  assert.deepEqual(link.events('sequence'), [{ sequenceId: other.id, position: 0, count: other.points.length }]);

  viewer.mock.failNext('image_unavailable');
  await assert.rejects(link.now(viewer.moveTo(first)));
  assert.deepEqual(link.events('error'), [{ code: 'image_unavailable', message: 'image_unavailable', fatal: true, imageId: first }]);
  assert.deepEqual(last(link.events('navigate')), {
    phase: 'cancel',
    cause: 'api',
    from: String(other.points[0]!.id),
    to: first,
    error: { code: 'image_unavailable', message: 'image_unavailable' },
  });

  await link.say({ type: 'call', seq: 2, name: 'unsubscribe', data: { events: [...EMBED_EVENTS] } });
  const from = link.toHost.length;
  await link.now(viewer.moveTo(second));
  assert.deepEqual(link.toHost.slice(from).map(({ message }) => message.name), ['image']);
});

test('views are sent ten times a second at most, and the last one always', async () => {
  const link = new Link({ search: ORIGIN });
  const viewer = link.open();
  await link.now(viewer.moveTo(first));
  await link.clock.run(500);
  await link.say({ type: 'call', seq: 1, name: 'subscribe', data: { events: ['view'] } });

  const count = () => link.events('view').length;
  for (let step = 0; step < 100; step++) {
    viewer.mock.look({ bearing: step }, step < 99);
    link.clock.advance(10);
  }
  link.clock.advance(1000);
  const views = link.events('view');
  assert.ok(views.length >= 10 && views.length <= 11, `${views.length} views in a second`);
  assert.equal(views[0].bearing, 0);
  assert.equal(last(views).bearing, 99);
  assert.equal(last(views).moving, false);
  const times = link.toHost.filter(({ message }) => message.name === 'view').map(({ at }) => at);
  assert.ok(times.every((time, i) => !i || time - times[i - 1]! >= 100));

  viewer.mock.look({ bearing: 5 });
  assert.equal(last(link.events('view')).bearing, 5);
  link.clock.advance(1000);
  assert.equal(count(), views.length + 1);
  assert.equal(link.clock.pending.timeouts, 0);
});

test('links, shares and fullscreen go to the host while it is subscribed', async () => {
  const link = new Link({ search: ORIGIN });
  const viewer = link.open();
  await link.now(viewer.moveTo(first));
  const permalink = { url: 'https://frame.example.invalid/a', kind: 'permalink' } as const;
  assert.equal(link.endpoint.handOver('link', permalink), false);
  await link.now(viewer.share());
  assert.equal(link.events('share').length, 0);

  const events = ['link', 'share', 'fullscreenrequest'];
  await link.say({ type: 'call', seq: 1, name: 'subscribe', data: { events } });
  viewer.mock.options.onLink!(permalink);
  assert.equal(link.endpoint.handOver('link', permalink), true);
  assert.deepEqual(link.events('link'), [permalink, permalink]);
  assert.equal(await link.now(viewer.share({ title: 'A title' })), 'shared');
  assert.equal(link.events('share')[0].title, 'A title');
  await viewer.setFullscreen(true);
  await viewer.setFullscreen(false);
  assert.deepEqual(link.events('fullscreenrequest'), [{ active: true }, { active: false }]);

  await link.say({ type: 'call', seq: 2, name: 'unsubscribe', data: { events } });
  const { onLink, onShare } = viewer.mock.options;
  assert.deepEqual([onLink, onShare], [undefined, undefined]);
  await viewer.setFullscreen(true);
  assert.equal(link.events('fullscreenrequest').length, 2);
});

test('an app that begins or ends fullscreen by itself can say so, and is not asked for it in return', async () => {
  for (const events of [['fullscreen'], ['fullscreen', 'fullscreenrequest']]) {
    const link = new Link({ search: ORIGIN });
    const viewer = link.open();
    await link.say({ type: 'call', seq: 1, name: 'subscribe', data: { events } });
    for (const active of [true, true, false, false, true]) {
      await link.say({ type: 'call', seq: 2, name: 'setFullscreen', data: { active } });
      assert.equal(viewer.getState().fullscreen, active);
    }
    assert.deepEqual(link.events('fullscreen').map(({ active }) => active), [true, false, true]);
    assert.deepEqual([link.events('fullscreenrequest').length, viewer.mock.callsTo('setFullscreen').length], [0, 0]);
  }
  const link = new Link({ search: ORIGIN });
  const viewer = link.open();
  await link.say({ type: 'call', seq: 1, name: 'subscribe', data: { events: ['fullscreenrequest'] } });
  await viewer.setFullscreen(true);
  await link.say({ type: 'call', seq: 2, name: 'setFullscreen', data: { active: true } });
  await link.say({ type: 'call', seq: 3, name: 'setFullscreen', data: { active: false } });
  assert.equal(viewer.getState().fullscreen, false);
  assert.deepEqual(link.events('fullscreenrequest'), [{ active: true }]);
});

test('the viewer learns that the host left fullscreen on its own', async () => {
  const media = new EventTarget();
  const link = new Link({ search: ORIGIN, frameWindow: { matchMedia: () => media } });
  const viewer = link.open();
  await link.say({ type: 'call', seq: 1, name: 'subscribe', data: { events: ['fullscreenrequest', 'fullscreen'] } });
  await viewer.setFullscreen(true);
  media.dispatchEvent(Object.assign(new Event('change'), { matches: false }));
  assert.equal(viewer.getState().fullscreen, false);
  assert.deepEqual(link.events('fullscreen').map(({ active }) => active), [true, false]);
  assert.deepEqual(link.events('fullscreenrequest'), [{ active: true }]);
});

test('an endpoint that is gone is silent', async () => {
  const link = new Link({ search: ORIGIN });
  const viewer = link.open();
  await link.now(viewer.moveTo(first));
  link.endpoint.destroy();
  const from = link.toHost.length;
  assert.deepEqual(await link.say({ type: 'hello' }), []);
  await link.now(viewer.moveTo(second));
  assert.equal(link.toHost.length, from);
});

test('an endpoint that is gone keeps nothing for itself and answers nothing late', async () => {
  const link = new Link({ search: ORIGIN });
  const viewer = link.open();
  await link.say({ type: 'call', seq: 1, name: 'subscribe', data: { events: ['view', 'link', 'share', 'fullscreenrequest'] } });
  viewer.mock.hold('base');
  await link.say({ type: 'call', seq: 2, name: 'moveTo', data: { target: first } });
  await link.clock.run(200);
  const { timeouts } = link.clock.pending;
  viewer.mock.look({ bearing: 1 });
  viewer.mock.look({ bearing: 2 });
  await link.clock.run(0);
  assert.equal(link.clock.pending.timeouts, timeouts + 1);
  link.endpoint.destroy();
  assert.equal(link.clock.pending.timeouts, timeouts);
  const from = link.toHost.length;
  const { onLink, onShare, onFullscreen } = viewer.mock.options as HandOverOptions;
  assert.deepEqual([onLink, onShare, onFullscreen], [undefined, undefined, undefined]);
  assert.equal(link.endpoint.handOver('link', { url: 'https://frame.example.invalid', kind: 'license' }), false);
  viewer.mock.release('base');
  await link.clock.run(1000);
  assert.equal(link.toHost.length, from);
});

test('a page at the top without a bridge speaks to nobody', async () => {
  const link = new Link({ top: true });
  link.open();
  assert.deepEqual(await link.say({ type: 'hello' }), []);
  assert.equal(link.endpoint.handOver('link', { url: 'https://frame.example.invalid', kind: 'license' }), false);
  link.endpoint.destroy();
  assert.equal(link.toHost.length, 0);
});

const bridges = {
  'bridge=rn': (object: object) => ({ ReactNativeWebView: object }),
  'bridge=webkit': (object: object) => ({ webkit: { messageHandlers: { mapilio: object } } }),
  'bridge=android': (object: object) => ({ MapilioHost: object }),
  'bridge=object&bridgeobject=myApp': (object: object) => ({ myApp: object }),
};

for (const [query, place] of Object.entries(bridges)) {
  test(`${query} speaks to the object of the app`, async () => {
    const sent: { type: string; cid: string; seq?: number }[] = [];
    const app = {
      postMessage(this: unknown, text: string) {
        assert.equal(this, app);
        sent.push(JSON.parse(text));
      },
    };
    const link = new Link({ top: true, search: `?api=1&cid=native&${query}`, frameWindow: place(app) });
    link.open();
    assert.deepEqual(sent.map(({ type, cid }) => [type, cid]), [['ready', 'native']]);
    const { MapilioBridge } = link.frame as unknown as { MapilioBridge: { receive(text: string): void } };
    MapilioBridge.receive(JSON.stringify({ mapilio: 'viewer', v: 1, cid: 'native', type: 'call', seq: 3, name: 'getView' }));
    MapilioBridge.receive('nonsense');
    await link.clock.run(0);
    assert.deepEqual(sent.map(({ type, seq }) => [type, seq]).slice(1), [['result', 3]]);
    await link.now(link.viewer.moveTo(first));
    assert.equal(last(sent)!.type, 'event');
    assert.deepEqual(await link.say({ type: 'hello' }), []);
    link.endpoint.destroy();
    assert.equal('MapilioBridge' in link.frame, false);
  });
}

test('an object of the app that throws is reported and does no harm', async () => {
  const lost: unknown[] = [];
  const note = (reason: unknown) => void lost.push(reason);
  process.on('unhandledRejection', note);
  const { error } = console;
  const reports: unknown[] = [];
  console.error = (report: unknown) => void reports.push(report);
  const app = {
    postMessage() {
      throw new Error('bridge gone');
    },
  };
  const link = new Link({ top: true, search: '?api=1&bridge=rn', frameWindow: { ReactNativeWebView: app } });
  assert.doesNotThrow(() => link.open());
  const { MapilioBridge } = link.frame as unknown as { MapilioBridge: { receive(text: string): void } };
  MapilioBridge.receive(JSON.stringify({ mapilio: 'viewer', v: 1, cid: 'a', type: 'call', seq: 1, name: 'getView' }));
  await link.clock.run(100);
  await new Promise((done) => setTimeout(done, 5));
  console.error = error;
  process.off('unhandledRejection', note);
  assert.deepEqual(lost, []);
  assert.deepEqual(reports.map(String), ['Error: bridge gone', 'Error: bridge gone']);
});

test('a bridge whose object is missing, and one in a frame, do no harm', async () => {
  const lost = new Link({ top: true, search: '?api=1&bridge=webkit' });
  assert.doesNotThrow(() => lost.open());
  const link = new Link({ search: `${ORIGIN}&bridge=rn` });
  link.open();
  assert.equal('MapilioBridge' in link.frame, false);
  assert.equal((await link.say({ type: 'hello' })).length, 1);
});
