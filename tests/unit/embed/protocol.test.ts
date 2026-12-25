import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createParamsCheck, EMBED_EVENTS, EMBED_METHODS, readMessage, writeMessage } from '../../../src/embed/protocol.ts';
import type { EmbedMethod } from '../../../src/types/index.ts';

const isValid = createParamsCheck();

const bodies = [
  { type: 'hello' },
  { type: 'ready', data: { versions: [1], session: 'a', sdk: '1.0.0', methods: [], events: [], caps: {}, state: {} } },
  { type: 'ready', data: { versions: [2, 3] } },
  { type: 'call', seq: 1, name: 'zoomIn' },
  { type: 'call', seq: 7, name: 'noSuchMethod', data: [1] },
  { type: 'result', seq: 1, ok: true },
  { type: 'result', seq: 1, ok: true, data: { a: null } },
  { type: 'result', seq: 1, ok: false, error: { code: 'aborted', message: 'why' } },
  { type: 'event', name: 'view', data: {} },
];

test('every message comes back as it was written', () => {
  for (const body of bodies) {
    const text = writeMessage('channel', body as never);
    assert.equal(typeof text, 'string');
    assert.deepEqual(readMessage(text), { mapilio: 'viewer', v: 1, cid: 'channel', ...body });
  }
});

test('members that a later version adds do no harm', () => {
  const text = JSON.stringify({ mapilio: 'viewer', v: 1, cid: '', type: 'hello', more: true });
  assert.equal(readMessage(text)?.type, 'hello');
});

test('another protocol version can be read', () => {
  assert.equal(readMessage(JSON.stringify({ mapilio: 'viewer', v: 2, cid: 'a', type: 'hello' }))?.v, 2);
});

test('what is not a message is null', () => {
  const envelope = { mapilio: 'viewer', v: 1, cid: 'a' };
  const wrong: unknown[] = [
    undefined,
    null,
    1,
    { ...envelope, type: 'hello' },
    '',
    'hello',
    '{',
    'null',
    '[]',
    '"viewer"',
    ...[
      {},
      { type: 'hello' },
      { ...envelope },
      { ...envelope, mapilio: 'other', type: 'hello' },
      { ...envelope, v: '1', type: 'hello' },
      { ...envelope, v: 1.5, type: 'hello' },
      { ...envelope, cid: 1, type: 'hello' },
      { ...envelope, type: 'constructor' },
      { ...envelope, type: 'goodbye' },
      { ...envelope, type: 'ready' },
      { ...envelope, type: 'ready', data: { versions: 1 } },
      { ...envelope, type: 'call', name: 'zoomIn' },
      { ...envelope, type: 'call', seq: '1', name: 'zoomIn' },
      { ...envelope, type: 'call', seq: 1 },
      { ...envelope, type: 'call', seq: 1, name: 5 },
      { ...envelope, type: 'result', seq: 1 },
      { ...envelope, type: 'result', seq: 1, ok: 'yes' },
      { ...envelope, type: 'result', seq: 1, ok: false },
      { ...envelope, type: 'result', seq: 1, ok: false, error: { message: 'no code' } },
      { ...envelope, type: 'result', ok: true },
      { ...envelope, type: 'event', data: {} },
    ].map((message) => JSON.stringify(message)),
  ];
  for (const text of wrong) assert.equal(readMessage(text), null, String(text));
});

const good: Partial<Record<EmbedMethod, unknown[]>> = {
  moveTo: [
    { target: '100042' },
    { target: 100042 },
    { target: { imageId: 'a' } },
    { target: { lngLat: [-30, 45] } },
    { target: { lngLat: [190, -90], radius: 30, prefer: 'nearest' } },
    { target: { sequenceId: 's' } },
    { target: { sequenceId: 's', position: 0 } },
    { target: { sequenceId: 's', legacyIndex: 1 } },
    { target: '1', options: {} },
    { target: '1', options: { keepView: false, view: { bearing: -10, hfov: 60 }, lookAt: [1, 2], transition: 'cut' } },
  ],
  step: ['forward', 'back', 'left', 'right', 'next', 'prev'].map((direction) => ({ direction })),
  setView: [{ view: {} }, { view: { bearing: 720, pitch: -90, fov: 1, hfov: 2 }, duration: 0 }],
  lookAt: [{ lngLat: [0, 0] }, { lngLat: [0, 0], duration: 400 }],
  play: [undefined, null, {}, { speed: 2 }, { speed: 4, direction: 'back' }],
  setOptions: [
    {},
    {
      ui: 'minimal',
      controls: { zoom: false, dateRail: true },
      theme: 'dark',
      locale: 'tr-TR',
      units: 'imperial',
      linkMarkers: 'pad',
      photoFit: 'contain',
      clickToGo: 'ground',
      transition: 'fade',
      quality: 'low',
      timeTravel: false,
      speed: 1,
      gesture: 'greedy',
    },
    { clickToGo: true },
    { quality: 'high' },
  ],
  setFullscreen: [{ active: false }],
  subscribe: [{ events: [] }, { events: [...EMBED_EVENTS] }],
  unsubscribe: [{ events: ['view'] }],
};

const bad: Partial<Record<EmbedMethod, unknown[]>> = {
  moveTo: [
    undefined,
    {},
    '100042',
    { target: '' },
    { target: null },
    { target: 1.5 },
    { target: {} },
    { target: [1, 2] },
    { target: { imageId: '1', lngLat: [0, 0] } },
    { target: { lngLat: [0, 91] } },
    { target: { lngLat: [0] } },
    { target: { lngLat: ['0', '0'] } },
    { target: { lngLat: [0, 0], radius: -1 } },
    { target: { lngLat: [0, 0], prefer: 'far' } },
    { target: { sequenceId: 's', position: -1 } },
    { target: { sequenceId: 's', position: 0.5 } },
    { target: { sequenceId: 's', legacyIndex: 0 } },
    { target: { sequenceId: 's', position: 1, legacyIndex: 1 } },
    { target: '1', options: { signal: {} } },
    { target: '1', options: { view: { bearing: '90' } } },
    { target: '1', options: null },
    { target: '1', url: 'https://other.example.invalid' },
  ],
  step: [undefined, {}, { direction: 'up' }, { direction: 'constructor' }],
  start: [1, {}, 'now'],
  zoomIn: [{ factor: 2 }],
  setView: [undefined, {}, { view: null }, { view: { yaw: 3 } }, { view: { fov: null } }, { view: {}, duration: -1 }],
  lookAt: [undefined, {}, { lngLat: { lng: 0, lat: 0 } }],
  play: [1, { speed: 3 }, { direction: 'left' }],
  setOptions: [
    undefined,
    { ui: 'huge' },
    { controls: { warp: true } },
    { controls: { zoom: 1 } },
    { controls: { toString: true } },
    { controls: { constructor: true } },
    { controls: { hasOwnProperty: false } },
    { controls: ['zoom'] },
    { controls: { 'zoom compass': true } },
    { locale: '' },
    { locale: 5 },
    { timeTravel: 0 },
    { clickToGo: 'sky' },
    { speed: '2' },
    { provider: {} },
    { onLink: 'x' },
    { image: '1' },
    { transformRequest: {} },
  ],
  setFullscreen: [undefined, {}, false, { active: 0 }],
  subscribe: [undefined, {}, { events: 'view' }, { events: ['reconnect'] }, { events: [['view']] }],
};

test('the data of every method is checked', () => {
  for (const name of EMBED_METHODS) {
    for (const data of good[name] ?? [undefined, null]) assert.equal(isValid(name, data), true, `${name} ${JSON.stringify(data)}`);
    for (const data of bad[name] ?? [{}, 'x']) assert.equal(isValid(name, data), false, `${name} ${JSON.stringify(data)}`);
  }
});

test('data that only JSON can spell is refused', () => {
  assert.equal(isValid('setView', JSON.parse('{"view":{"bearing":1e999}}')), false);
  assert.equal(isValid('setOptions', JSON.parse('{"__proto__":{"ui":"none"}}')), false);
  assert.equal(isValid('setOptions', JSON.parse('{"controls":{"__proto__":true}}')), false);
  assert.equal(isValid('setView', JSON.parse('{"view":{"__proto__":{}}}')), false);
});
