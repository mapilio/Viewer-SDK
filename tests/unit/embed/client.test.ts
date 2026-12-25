import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectEmbed, createEmbed } from '../../../src/embed/client.ts';
import { parseUrlState } from '../../../src/shared/urlstate.ts';
import type { EmbedReady, ErrorCode, UrlState } from '../../../src/types/index.ts';
import { sequence } from '../../fixtures/town.ts';
import { FakeElement } from '../../helpers/dom.ts';
import { FRAME, HOST, last, Link } from './harness.ts';

const [first, second] = sequence('main-east').points.map(({ id }) => String(id)) as [string, string];

const code = (expected: ErrorCode) => (error: { name: string; code: string }) => error.name === 'ViewerError' && error.code === expected;

const hellos = (link: Link) => link.toFrame.filter(({ message }) => message.type === 'hello');
const calls = (link: Link, name: string) => link.toFrame.filter(({ message }) => message.name === name).map(({ message }) => message.data);

test('a frame that is ready answers the first hello', async () => {
  const link = new Link();
  link.open();
  const client = await link.now(link.start());
  assert.deepEqual(hellos(link).map(({ targetOrigin }) => targetOrigin), ['*', FRAME]);
  assert.deepEqual(Object.keys(hellos(link)[0]!.message).sort(), ['cid', 'mapilio', 'type', 'v']);
  assert.equal(client.iframe, link.iframe);
  assert.equal(client.ready.state.imageId, null);
  await link.clock.run(2000);
  assert.equal(hellos(link).length, 2);
  assert.ok(link.toFrame.slice(1).every(({ targetOrigin }) => targetOrigin === FRAME));
  await link.clock.run(200);
  assert.equal(link.clock.pending.timeouts, 0);
});

test('hello is said every 250 ms until the frame is there', async () => {
  const link = new Link();
  const connected = link.start();
  await link.clock.run(1000);
  assert.equal(hellos(link).length, 5);
  link.open();
  await link.clock.run(250);
  await connected;
  assert.equal(hellos(link).length, 7);
  await link.clock.run(1000);
  assert.equal(hellos(link).length, 7);
});

test('the channel of the URL is used, so the first ready counts', async () => {
  const link = new Link({ search: `?cid=abc&api=true&origin=${HOST}#x` });
  const connected = link.start();
  link.open();
  await link.now(connected);
  assert.equal(link.toHost[0]!.message.cid, 'abc');
});

for (const [search, hostOrigin] of [['?api=1&cid=abc', HOST], ['?api=1&cid=abc&origin=null', 'null']] as const) {
  test(`with ${search} nothing is lost that follows the connection at once, or a reload`, async () => {
    const link = new Link({ search, hostOrigin });
    const views: number[] = [];
    let answer: unknown;
    void link.start({ timeout: 1000 }).then((client) => {
      client.on('view', ({ bearing }) => views.push(bearing));
      client.on('reconnect', () => void client.call('getView').then(({ bearing }) => (answer = bearing)));
      void client.call('getImage').then((image) => (answer = image));
    });
    await link.clock.run(100);
    for (const bearing of [11, 22]) {
      answer = undefined;
      const viewer = link.open();
      await link.clock.run(16);
      assert.notEqual(answer, undefined);
      assert.deepEqual(last(calls(link, 'subscribe')).events.includes('view'), true);
      viewer.mock.look({ bearing });
      await link.clock.run(16);
      assert.equal(last(views), bearing);
      link.iframe.dispatchEvent(new Event('load'));
      await link.clock.run(2000);
    }
    assert.equal(link.clock.pending.timeouts, 0);
  });
}

test('calls resolve with the answer or reject with the error of the frame', async () => {
  const link = new Link();
  link.open();
  const client = await link.connect();
  assert.equal(await link.now(client.call('getImage')), null);
  assert.equal((await link.now(client.call('moveTo', { target: first }))).id, first);
  assert.equal(await link.now(client.call('setView', { view: { bearing: 10 } })), undefined);
  await assert.rejects(link.now(client.call('moveTo', { target: 'nowhere' })), code('image_not_found'));
  await assert.rejects(link.now(client.call('moveTo', {} as never)), code('invalid_params'));
  await assert.rejects(link.now(client.call('explode' as 'getView')), code('unknown_method'));
  const round: { view: { self?: unknown } } = { view: {} };
  round.view.self = round;
  await assert.rejects(link.now(client.call('setView', round as never)), code('invalid_params'));
});

test('two clients of one frame do not mix up their results', async () => {
  const link = new Link({ search: '?api=1&cid=same' });
  link.open();
  const [a, b] = [await link.connect({ fullscreen: false }), await link.connect({ fullscreen: false })];
  const [view, image] = [a.call('getView'), b.call('getImage')];
  await link.clock.run(0);
  assert.equal(typeof (await view).bearing, 'number');
  assert.equal(await image, null);
});

test('the first listener subscribes and the last one that leaves ends that', async () => {
  const link = new Link();
  const viewer = link.open();
  const client = await link.connect({ fullscreen: false });
  const heard: string[] = [];
  const failing = client.on('view', () => {
    throw new Error('of the listener');
  });
  const listener = () => heard.push('view');
  const once = client.on('view', listener);
  const twice = client.on('view', listener);
  client.on('image', ({ image }) => heard.push(image.id));
  client.on('error', () => undefined);
  client.on('reconnect', () => undefined);
  await link.clock.run(0);
  assert.deepEqual(calls(link, 'subscribe'), [{ events: ['view'] }]);

  const { error } = console;
  const reports: unknown[] = [];
  console.error = (report: unknown) => void reports.push(report);
  await link.now(viewer.moveTo(first));
  await link.clock.run(200);
  console.error = error;
  assert.deepEqual(heard, [first, 'view', 'view']);
  assert.equal(reports.length, 1);

  once();
  once();
  failing();
  assert.deepEqual(calls(link, 'unsubscribe'), []);
  twice();
  assert.deepEqual(calls(link, 'unsubscribe'), [{ events: ['view'] }]);
  client.on('view', listener);
  assert.equal(calls(link, 'subscribe').length, 2);
});

test('an event reaches those who listened when it came, and nobody who left', async () => {
  const link = new Link();
  const viewer = link.open();
  const client = await link.connect();
  const heard: string[] = [];
  const renew = () => {
    heard.push('renewed');
    off();
    if (heard.length < 9) off = client.on('view', renew);
    leave();
  };
  let off = client.on('view', renew);
  const leave = client.on('view', () => heard.push('gone'));
  client.on('view', () => heard.push('idle'));
  await link.clock.run(0);
  viewer.mock.look({ bearing: 1 });
  await link.clock.run(0);
  assert.deepEqual(heard, ['renewed', 'idle']);
});

test('a frame that is loaded again gets its subscriptions back', async () => {
  const link = new Link();
  const viewer = link.open();
  const client = await link.connect();
  const views: number[] = [];
  const again: EmbedReady[] = [];
  client.on('view', ({ bearing }) => views.push(bearing));
  client.on('reconnect', (ready) => again.push(ready));
  await link.clock.run(0);
  viewer.mock.hold('resolve');
  const lost = client.call('moveTo', { target: first });
  await link.clock.run(0);

  const next = link.open();
  link.iframe.dispatchEvent(new Event('load'));
  await link.clock.run(300);
  await assert.rejects(lost, code('aborted'));
  assert.deepEqual(again, [client.ready]);
  assert.deepEqual(last(calls(link, 'subscribe')), { events: ['fullscreenrequest', 'view'] });
  next.mock.look({ bearing: 77 });
  await link.clock.run(0);
  assert.deepEqual(views, [77]);

  link.iframe.dispatchEvent(new Event('load'));
  await link.clock.run(300);
  assert.equal(again.length, 1);
});

test('a frame that is silent after it was loaded again fails its calls until it is back', async () => {
  const link = new Link();
  link.open();
  const client = await link.connect({ timeout: 1000 });
  link.endpoint.destroy();
  const pending = client.call('getView');
  link.iframe.dispatchEvent(new Event('load'));
  await link.clock.run(1000);
  const waiting = Promise.reject(new Error('still waiting'));
  await assert.rejects(Promise.race([pending, waiting]), code('timeout'));
  await assert.rejects(Promise.race([client.call('getView'), waiting]), code('timeout'));
  const views: number[] = [];
  client.on('view', ({ bearing }) => views.push(bearing));
  await link.clock.run(200);
  assert.equal(link.clock.pending.timeouts, 0);

  const viewer = link.open();
  link.iframe.dispatchEvent(new Event('load'));
  await link.clock.run(16);
  assert.equal(await link.now(client.call('getImage')), null);
  viewer.mock.look({ bearing: 5 });
  await link.clock.run(200);
  assert.deepEqual(views, [5]);
});

test('messages of others are not heard', async () => {
  const link = new Link({ search: '?api=1&cid=abc' });
  const connected = link.start({ timeout: 500 });
  const ready = { mapilio: 'viewer', v: 1, cid: 'abc', type: 'ready', data: { versions: [1], session: 'x', events: [] } };
  const tell = (data: object, sender: object) =>
    link.host.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify(data), origin: FRAME, ...sender }));
  tell(ready, { source: link.host });
  tell({ ...ready, cid: 'def' }, { source: link.iframe.contentWindow });
  tell({ ...ready, data: {} }, { source: link.iframe.contentWindow });
  await assert.rejects(link.now(Promise.race([connected, Promise.reject(new Error('still waiting'))])), /still waiting/);
  tell(ready, { source: link.iframe.contentWindow });
  const client = await connected;

  const heard: unknown[] = [];
  client.on('image', (event) => heard.push(event));
  const event = { ...ready, type: 'event', name: 'image', data: 1 };
  tell(event, { source: link.iframe.contentWindow, origin: 'https://other.example.invalid' });
  assert.deepEqual(heard, []);
  tell(event, { source: link.iframe.contentWindow });
  assert.deepEqual(heard, [1]);
});

test('a frame of another version is refused', async () => {
  const link = new Link({ search: '?api=1&cid=abc' });
  const connected = link.start();
  const data = JSON.stringify({ mapilio: 'viewer', v: 2, cid: 'abc', type: 'ready', data: { versions: [2] } });
  link.host.dispatchEvent(Object.assign(new Event('message'), { data, origin: FRAME, source: link.iframe.contentWindow }));
  await assert.rejects(connected, code('unsupported_version'));
  await link.clock.run(200);
  assert.equal(link.clock.pending.timeouts, 0);
});

test('the time to answer runs from the load event', async () => {
  const link = new Link();
  link.iframe.contentDocument = { URL: 'about:blank' };
  const connected = link.start();
  let failed = false;
  connected.catch(() => (failed = true));
  await link.clock.run(60_000);
  assert.equal(failed, false);
  link.iframe.dispatchEvent(new Event('load'));
  await link.clock.run(9_999);
  assert.equal(failed, false);
  await link.clock.run(1);
  await assert.rejects(connected, code('timeout'));
  await link.clock.run(200);
  assert.equal(link.clock.pending.timeouts, 0);
});

test('a frame that was loaded before has its time from the start', async () => {
  const link = new Link();
  const connected = link.start({ timeout: 700 });
  await link.clock.run(700);
  await assert.rejects(connected, code('timeout'));
});

test('the time of a sandboxed frame runs from its load event, for nobody sees what it holds', async () => {
  const link = new Link();
  link.iframe.sandbox = { length: 1, contains: () => false };
  let failed = false;
  const connected = link.start({ timeout: 1000 });
  connected.catch(() => (failed = true));
  await link.clock.run(5000);
  assert.equal(failed, false);
  link.iframe.dispatchEvent(new Event('load'));
  await link.clock.run(1000);
  await assert.rejects(connected, code('timeout'));
});

test('a signal ends the attempt, and nothing later', async () => {
  const link = new Link();
  await assert.rejects(link.start({ signal: AbortSignal.abort() }), code('aborted'));
  assert.equal(link.toFrame.length, 0);
  const early = new AbortController();
  const connected = link.start({ signal: early.signal });
  early.abort();
  await assert.rejects(connected, code('aborted'));
  await link.clock.run(200);
  assert.equal(link.clock.pending.timeouts, 0);

  link.open();
  const late = new AbortController();
  const client = await link.connect({ signal: late.signal });
  late.abort();
  assert.equal(await link.now(client.call('getImage')), null);
});

test('without api=1 there is nothing to connect to', async () => {
  for (const search of ['', '?api=0', '?image=1', '?image=1#?api=1']) {
    await assert.rejects(new Link({ search }).start(), code('invalid_options'), search);
  }
  for (const value of [null, undefined, {}, 'street']) await assert.rejects(connectEmbed(value as never), code('invalid_options'));
  await assert.rejects(createEmbed('street'), code('invalid_options'));
});

test('destroy() ends everything', async () => {
  const link = new Link();
  const viewer = link.open();
  const client = await link.connect();
  let heard = 0;
  client.on('image', () => {
    heard++;
    client.destroy();
  });
  client.on('image', () => heard++);
  const off = client.on('view', () => heard++);
  viewer.mock.hold('base');
  const pending = client.call('moveTo', { target: first });
  await link.clock.run(200);
  await assert.rejects(pending, code('destroyed'));
  assert.equal(heard, 1);
  assert.deepEqual(calls(link, 'unsubscribe'), [{ events: ['fullscreenrequest', 'view'] }]);
  client.destroy();
  off();
  viewer.mock.release('base');
  await link.now(viewer.moveTo(second));
  assert.equal(heard, 1);
  assert.equal(calls(link, 'unsubscribe').length, 1);
  await assert.rejects(client.call('getView'), code('destroyed'));
  assert.equal(client.ready.state.imageId, null);
  await link.clock.run(200);
  assert.equal(link.clock.pending.timeouts, 0);
});

test('nobody has to look after a promise', async () => {
  const lost: unknown[] = [];
  const note = (reason: unknown) => void lost.push(reason);
  process.on('unhandledRejection', note);
  const link = new Link();
  link.open();
  const client = await link.connect();
  void client.call('moveTo', { target: 'nowhere' });
  void connectEmbed(null as never);
  void createEmbed('street');
  await link.clock.run(100);
  client.destroy();
  void client.call('getView');
  await link.clock.run(100);
  process.off('unhandledRejection', note);
  assert.deepEqual(lost, []);
});

test('a fullscreen request is answered with the iframe, or with a box over the page', async () => {
  const link = new Link();
  const viewer = link.open();
  const client = await link.connect();
  await viewer.setFullscreen(true);
  await link.clock.run(0);
  const { style } = link.iframe;
  assert.match(style.cssText!, /^width: 50%;position:fixed;/);
  assert.match(style.cssText!, /;padding:env\(safe-area-inset-top,0px\) env\(safe-area-inset-right,0px\) /);
  await viewer.setFullscreen(true);
  await link.clock.run(0);
  await viewer.setFullscreen(false);
  await link.clock.run(0);
  assert.equal(style.cssText, 'width: 50%');

  const page = link.iframe.ownerDocument as unknown as { fullscreenElement: unknown; exitFullscreen(): Promise<void> };
  link.iframe.requestFullscreen = async () => void (page.fullscreenElement = link.iframe);
  page.exitFullscreen = async () => void (page.fullscreenElement = null);
  await viewer.setFullscreen(true);
  await link.clock.run(0);
  assert.equal(page.fullscreenElement, link.iframe);
  assert.equal(style.cssText, 'width: 50%');
  client.destroy();
  assert.equal(page.fullscreenElement, null);
});

test('a fullscreen request that is settled late does what is wanted by then', async () => {
  for (const granted of [false, true]) {
    for (const end of ['destroy', 'leave'] as const) {
      const link = new Link();
      const viewer = link.open();
      const client = await link.connect();
      const page = link.iframe.ownerDocument as unknown as { fullscreenElement: unknown; exitFullscreen(): Promise<void> };
      page.exitFullscreen = async () => void (page.fullscreenElement = null);
      link.iframe.requestFullscreen = async () => {
        await new Promise((done) => link.clock.window.setTimeout(done as () => void, 50));
        if (!granted) throw new TypeError('refused');
        page.fullscreenElement = link.iframe;
      };
      await viewer.setFullscreen(true);
      await link.clock.run(5);
      if (end === 'destroy') client.destroy();
      else await viewer.setFullscreen(false);
      await link.clock.run(100);
      assert.equal(link.iframe.style.cssText, 'width: 50%', `${granted} ${end}`);
      assert.ok(!page.fullscreenElement, `${granted} ${end}`);
    }
  }
});

test('with fullscreen: false the frame keeps fullscreen to itself', async () => {
  const link = new Link();
  link.open();
  await link.connect({ fullscreen: false });
  assert.deepEqual(calls(link, 'subscribe'), []);
});

interface Built {
  attributes: Record<string, string>;
  style: { cssText: string };
  attached: boolean;
  created: Promise<unknown>;
}

function build(options: Parameters<typeof createEmbed>[1]): Built {
  const link = new Link();
  const container = new FakeElement({}, link.host) as FakeElement & { append(element: Built): void };
  const built = { attributes: {}, attached: false } as Built;
  const frame = Object.assign(link.iframe, {
    setAttribute(name: string, value: string) {
      built.attributes[name] = value;
      if (name === 'src') link.iframe.src = value;
    },
    remove: () => (built.attached = false),
  });
  built.style = frame.style as unknown as Built['style'];
  Object.assign(container.ownerDocument, { baseURI: `${HOST}/map/`, createElement: () => frame });
  container.append = () => (built.attached = true);
  built.created = createEmbed(container.asElement(), options);
  return built;
}

test('createEmbed() builds the iframe that is recommended', async () => {
  const stop = new AbortController();
  const { attributes, style, attached, ...built } = build({ state: { target: first, view: { bearing: 120 } }, signal: stop.signal });
  const { src, ...rest } = attributes;
  assert.deepEqual(rest, {
    title: 'Street-level photo',
    loading: 'lazy',
    allow: 'fullscreen; accelerometer; gyroscope; magnetometer; screen-wake-lock; web-share; clipboard-write',
    referrerpolicy: 'strict-origin-when-cross-origin',
  });
  assert.equal(attached, true);
  assert.match(style.cssText, /width:100%;height:100%/);
  const url = new URL(src!);
  assert.equal(url.origin + url.pathname, 'https://mapilio.com/embed/v1/');
  const { cid, ...query } = Object.fromEntries(url.searchParams);
  assert.ok(cid);
  assert.deepEqual(query, { image: first, bearing: '120', api: '1', origin: HOST });
  stop.abort();
  await assert.rejects(built.created, code('aborted'));
});

test('an iframe that does not connect is taken away again', async () => {
  const stop = new AbortController();
  const built = build({ src: '../street/?theme=dark', title: 'Sokak', signal: stop.signal });
  assert.equal(built.attributes.title, 'Sokak');
  assert.ok(built.attributes.src!.startsWith(`${HOST}/street/?theme=dark&`));
  assert.equal(built.attached, true);
  stop.abort();
  await assert.rejects(built.created, code('aborted'));
  assert.equal(built.attached, false);
  await assert.rejects(build({ src: 'https://' }).created, code('invalid_options'));
});

const states: [UrlState, UrlState?][] = [
  [{}],
  [{ target: '100042' }],
  [{ target: 100042 }, { target: '100042' }],
  [{ target: { imageId: 'a b&c' } }, { target: 'a b&c' }],
  [{ target: { lngLat: [-29.99805, 44.99776], radius: 30 } }],
  [{ target: { sequenceId: 'one' } }],
  [{ target: { sequenceId: 'one', position: 0 } }],
  [{ target: { sequenceId: 'one', legacyIndex: 3 } }],
  [{ target: '1', view: { bearing: 270.25, pitch: -5, fov: 80 }, lookAt: [1.5, -2.5], accent: '0a84ff' }],
  [{ target: '1', view: { bearing: -90 } }, { target: '1', view: { bearing: 270 } }],
  [
    {
      options: {
        ui: 'minimal',
        controls: { zoom: false, dateRail: true },
        theme: 'dark',
        locale: 'tr',
        units: 'imperial',
        gesture: 'greedy',
        quality: 'low',
        transition: 'cut',
        linkMarkers: 'pad',
        photoFit: 'cover',
        autoplay: true,
        speed: 2,
        clickToGo: 'ground',
        timeTravel: false,
        keyboard: false,
        start: 'poster',
      },
    },
  ],
  [{ options: { image: '7', view: { fov: 60 }, lang: 'tr' } }, { target: '7', view: { fov: 60 }, options: { locale: 'tr' } }],
  [{ options: { target: { imageId: '8' }, onLink: () => undefined, strings: {} } }, { target: '8' }],
];

test('the page reads the state that createEmbed() was given', async () => {
  for (const [state, expected = state] of states) {
    const stop = new AbortController();
    const built = build({ state, signal: stop.signal });
    const { api, origin, cid, ...read } = parseUrlState(new URL(built.attributes.src!).search);
    assert.deepEqual(read, expected);
    assert.deepEqual([api, origin, typeof cid], [true, HOST, 'string']);
    stop.abort();
    await assert.rejects(built.created);
  }
});
