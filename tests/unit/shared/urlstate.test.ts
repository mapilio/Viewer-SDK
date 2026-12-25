import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ViewerError } from '../../../src/shared/errors.ts';
import { applyUrlState, formatUrlState, parseUrlState } from '../../../src/shared/urlstate.ts';
import type { ImageNode, MoveTarget, UrlState, Viewer, ViewerState } from '../../../src/types/index.ts';

const SEQUENCE = '00000000-0000-4000-8000-000000000001';

const parses = (rows: [query: string, state: UrlState][]): void => {
  for (const [query, state] of rows) assert.deepEqual(parseUrlState(query), state, query);
};

test('image, sequence and position', () => {
  parses([
    ['image=100042', { target: '100042' }],
    ['?image=%20a%2Fb%20', { target: 'a/b' }],
    ['image=', {}],
    [`sequence=${SEQUENCE}`, { target: { sequenceId: SEQUENCE } }],
    [`sequence=${SEQUENCE}&position=0`, { target: { sequenceId: SEQUENCE, position: 0 } }],
    [`sequence=${SEQUENCE}&position=33`, { target: { sequenceId: SEQUENCE, position: 33 } }],
    [`sequence=${SEQUENCE}&position=-1`, { target: { sequenceId: SEQUENCE } }],
    ['position=33', {}],
  ]);
});

test('places and their mirrored form', () => {
  parses([
    ['lnglat=10.5,20.25', { target: { lngLat: [10.5, 20.25] } }],
    ['lnglat=10.5%2C20.25&radius=30', { target: { lngLat: [10.5, 20.25], radius: 30 } }],
    ['latlng=20.25,10.5', { target: { lngLat: [10.5, 20.25] } }],
    ['lat=20.25&lng=10.5&radius=0.2', { target: { lngLat: [10.5, 20.25], radius: 1 } }],
    ['lnglat=10.5,20.25&radius=wide', { target: { lngLat: [10.5, 20.25] } }],
    ['lnglat=10.5,95', {}],
    ['lnglat=10.5', {}],
    ['lat=20.25', {}],
    ['radius=30', {}],
    ['lookat-lnglat=10.5,20.25', { lookAt: [10.5, 20.25] }],
    ['lookat-latlng=20.25,10.5', { lookAt: [10.5, 20.25] }],
    ['lookat-lnglat=x&lookat-latlng=20.25,10.5', { lookAt: [10.5, 20.25] }],
  ]);
});

test('the view', () => {
  parses([
    ['bearing=120&pitch=-5.5&fov=80', { view: { bearing: 120, pitch: -5.5, fov: 80 } }],
    ['heading=120', { view: { bearing: 120 } }],
    ['heading=120&bearing=10', { view: { bearing: 10 } }],
    ['heading=120&bearing=east', { view: { bearing: 120 } }],
    ['bearing=-10', { view: { bearing: 350 } }],
    ['bearing=360', { view: { bearing: 0 } }],
    ['bearing=730', { view: { bearing: 10 } }],
    ['pitch=200&fov=1000', { view: { pitch: 90, fov: 320 } }],
    ['bearing=0', { view: { bearing: 0 } }],
    ['bearing=&pitch=NaN&fov=Infinity', {}],
  ]);
});

test('options', () => {
  parses([
    ['start=poster', { options: { start: 'poster' } }],
    ['ui=minimal', { options: { ui: 'minimal' } }],
    ['controls=zoom,-share,-dateRail', { options: { controls: { zoom: true, share: false, dateRail: false } } }],
    ['theme=dark', { options: { theme: 'dark' } }],
    ['lang=tr', { options: { locale: 'tr' } }],
    ['locale=tr-TR', { options: { locale: 'tr-TR' } }],
    ['locale=tr&lang=en', { options: { locale: 'en' } }],
    ['units=imperial', { options: { units: 'imperial' } }],
    ['gesture=greedy', { options: { gesture: 'greedy' } }],
    ['quality=low', { options: { quality: 'low' } }],
    ['transition=cut', { options: { transition: 'cut' } }],
    ['linkmarkers=pad', { options: { linkMarkers: 'pad' } }],
    ['autoplay=1&speed=4', { options: { autoplay: true, speed: 4 } }],
    ['clicktogo=0&timetravel=false&keyboard=true', { options: { clickToGo: false, timeTravel: false, keyboard: true } }],
    ['ui=huge&speed=3&autoplay=yes&autoplay&theme=', {}],
    ['clicktogo=', {}],
    ['clicktogo=ground', { options: { clickToGo: 'ground' } }],
  ]);
});

test('accent and the message protocol', () => {
  parses([
    ['accent=00aa77', { accent: '00aa77' }],
    ['accent=%2300AA77', { accent: '00AA77' }],
    ['accent=red', {}],
    ['accent=00aa7', {}],
    ['api=1', { api: true }],
    ['api=true', { api: true }],
    ['api=0', { api: false }],
    ['api=2', {}],
    ['origin=https%3A%2F%2Fhost.example', { origin: 'https://host.example' }],
    ['origin=https://HOST.example:443/page?x=1', { origin: 'https://host.example' }],
    ['origin=http://localhost:8080', { origin: 'http://localhost:8080' }],
    ['origin=capacitor://localhost', { origin: 'capacitor://localhost' }],
    ['origin=null', { origin: 'null' }],
    ['origin=file:///page.html', {}],
    ['origin=*', {}],
    ['cid=channel-1', { cid: 'channel-1' }],
    ['bridge=rn', { bridge: { kind: 'rn' } }],
    ['bridge=webkit', { bridge: { kind: 'webkit' } }],
    ['bridge=android&bridgeobject=Host', { bridge: { kind: 'android' } }],
    ['bridge=object&bridgeobject=MyHost_1', { bridge: { kind: 'object', object: 'MyHost_1' } }],
    ['bridge=object', {}],
    ['bridge=object&bridgeobject=a.b', {}],
    ['bridge=object&bridgeobject=1a', {}],
    ['bridge=pigeon', {}],
  ]);
});

test('legacy links', () => {
  parses([
    [`sequenceId=${SEQUENCE}&photoId=34&mapStyle=split`, { target: { sequenceId: SEQUENCE, legacyIndex: 34 } }],
    [`sequenceId=${SEQUENCE}`, { target: { sequenceId: SEQUENCE } }],
    [`sequenceId=${SEQUENCE}&photoId=0`, { target: { sequenceId: SEQUENCE } }],
    ['pId=100042', { target: '100042' }],
    ['pId=100042&lat=20.25&lng=10.5&zoom=17', { target: '100042' }],
    ['photoId=3', {}],
  ]);
});

test('the first usable target wins', () => {
  const targets: [query: string, target: MoveTarget][] = [
    ['image=1', '1'],
    ['pId=2', '2'],
    ['sequence=s3', { sequenceId: 's3' }],
    ['sequenceId=s4', { sequenceId: 's4' }],
    ['lnglat=5,5', { lngLat: [5, 5] }],
    ['latlng=6,6', { lngLat: [6, 6] }],
    ['lat=7&lng=7', { lngLat: [7, 7] }],
  ];
  for (let i = 0; i < targets.length; i++) {
    const query = targets.slice(i).map(([text]) => text);
    assert.deepEqual(parseUrlState(query.reverse().join('&')), { target: targets[i]![1] });
  }
  assert.deepEqual(parseUrlState('image=&lnglat=x&latlng=6,6'), { target: { lngLat: [6, 6] } });
});

test('nothing makes the parser throw', () => {
  for (const query of ['', '?', '&&&', '=', '%', 'image=%E0%A4%A', 'origin=%00', 'lnglat=,', '__proto__=1&constructor=2', 'mapStyle=split&zoom=3&foo=bar']) {
    assert.doesNotThrow(() => parseUrlState(query), query);
  }
  assert.deepEqual(parseUrlState('mapStyle=split&zoom=3&foo=bar'), {});
  assert.deepEqual(parseUrlState(new URLSearchParams({ image: '100042' })), { target: '100042' });
});

const STATE: ViewerState = {
  imageId: '100042',
  bearing: 120.04,
  pitch: -3.26,
  fov: 90,
  lngLat: [10.5, 20.25],
  sequenceId: SEQUENCE,
  position: 3,
  count: 9,
  playing: false,
  fullscreen: false,
  motion: false,
};

test('the state of a viewer becomes image, bearing, pitch and fov', () => {
  assert.equal(formatUrlState(STATE), 'image=100042&bearing=120&pitch=-3.3&fov=90');
  assert.equal(formatUrlState({ ...STATE, bearing: 359.96 }), 'image=100042&bearing=0&pitch=-3.3&fov=90');
  assert.equal(formatUrlState({ ...STATE, bearing: 359.94 }), 'image=100042&bearing=359.9&pitch=-3.3&fov=90');
  assert.equal(formatUrlState({ ...STATE, imageId: null }), 'bearing=120&pitch=-3.3&fov=90');
});

test('targets are written in the parameters that read them', () => {
  const rows: [target: MoveTarget, query: string][] = [
    ['100042', 'image=100042'],
    [100042, 'image=100042'],
    [{ imageId: 'a b' }, 'image=a+b'],
    [{ lngLat: [10.5, 20.25] }, 'lnglat=10.5,20.25'],
    [{ lngLat: [10.123456789, -20], radius: 30, prefer: 'nearest' }, 'lnglat=10.1234568,-20&radius=30'],
    [{ sequenceId: SEQUENCE, position: 0 }, `sequence=${SEQUENCE}&position=0`],
    [{ sequenceId: SEQUENCE }, `sequence=${SEQUENCE}`],
    [{ sequenceId: SEQUENCE, legacyIndex: 3 }, `sequenceId=${SEQUENCE}&photoId=3`],
  ];
  for (const [target, query] of rows) assert.equal(formatUrlState({ target }), query);
  assert.equal(formatUrlState({ options: { image: 7 } }), 'image=7');
  assert.equal(formatUrlState({ options: { image: 7, target: '8' } }), 'image=8');
  assert.equal(formatUrlState({ target: '9', options: { image: 7, view: { fov: 50 } } }), 'image=9&fov=50');
});

test('neither a key nor the message protocol is written', () => {
  const state: UrlState = { target: '1', api: true, origin: 'https://host.example', cid: 'c', bridge: { kind: 'rn' } };
  assert.equal(formatUrlState(state), 'image=1');
  assert.equal(formatUrlState({}), '');
});

test('a state survives the way through a link', () => {
  const state: UrlState = {
    target: { lngLat: [10.5, -20.25], radius: 40 },
    view: { bearing: 12.5, pitch: 0, fov: 60 },
    lookAt: [10.6, -20.3],
    options: {
      start: 'eager',
      ui: 'minimal',
      controls: { zoom: true, share: false },
      theme: 'light',
      locale: 'pt-BR',
      units: 'imperial',
      gesture: 'cooperative',
      quality: 'low',
      transition: 'fade',
      linkMarkers: 'none',
      photoFit: 'cover',
      autoplay: false,
      speed: 2,
      clickToGo: false,
      timeTravel: true,
      keyboard: false,
    },
    accent: '00aa77',
  };
  assert.deepEqual(parseUrlState(formatUrlState(state)), state);
  assert.equal(formatUrlState({ options: { lang: 'tr' } }), 'lang=tr');
});

interface Recorder {
  viewer: Viewer;
  calls: unknown[][];
}

function record(shown: string | null, lands: string | Error = 'new'): Recorder {
  const calls: unknown[][] = [];
  const note =
    (name: string, result?: unknown) =>
    (...args: unknown[]): unknown => {
      calls.push([name, ...args]);
      return result;
    };
  const viewer = {
    element: { style: { setProperty: note('style') } },
    getImage: () => (shown === null ? null : ({ id: shown } as ImageNode)),
    setOptions: note('setOptions'),
    refreshTheme: note('refreshTheme'),
    setView: note('setView', Promise.resolve()),
    lookAt: note('lookAt', Promise.resolve('exact')),
    moveTo: async (...args: unknown[]) => {
      calls.push(['moveTo', ...args]);
      if (lands instanceof Error) throw lands;
      return { id: lands };
    },
  };
  return { viewer: viewer as unknown as Viewer, calls };
}

test('a state is applied as options, move and view', async () => {
  const { viewer, calls } = record('old');
  const view = { bearing: 90 };
  await applyUrlState(viewer, {
    target: '100042',
    view,
    lookAt: [10.5, 20.25],
    options: { ui: 'none', start: 'eager', image: '5' },
    accent: '00aa77',
    api: true,
  });
  assert.deepEqual(calls, [
    ['style', '--mv-color-accent', '#00aa77'],
    ['setOptions', { ui: 'none' }],
    ['refreshTheme'],
    ['moveTo', '100042', { view, lookAt: [10.5, 20.25] }],
  ]);
});

test('without a move, or with one that goes nowhere, the view is set on its own', async () => {
  const still = record('100042');
  await applyUrlState(still.viewer, { view: { fov: 50 }, lookAt: [10.5, 20.25] });
  assert.deepEqual(still.calls, [
    ['setView', { fov: 50 }],
    ['lookAt', [10.5, 20.25]],
  ]);

  const same = record('100042', '100042');
  await applyUrlState(same.viewer, { target: 100042, view: { fov: 50 } });
  assert.deepEqual(same.calls.map(([name]) => name), ['moveTo', 'setView']);

  const empty = record(null);
  await applyUrlState(empty.viewer, {});
  assert.deepEqual(empty.calls, []);
});

test('a failed move reaches the caller, and nobody when it is ignored', async () => {
  const { viewer } = record(null, new ViewerError('image_not_found'));
  void applyUrlState(viewer, { target: '1' });
  await assert.rejects(applyUrlState(viewer, { target: '1' }), { code: 'image_not_found' });
});
