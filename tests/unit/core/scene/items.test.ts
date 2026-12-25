import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SceneHost } from '../../../../src/core/internal.ts';
import { CustomLayer, Marker, Overlay } from '../../../../src/core/scene/items.ts';
import type { DrawFrame, PoseTier } from '../../../../src/types/index.ts';
import { frameOf, HERE, recorder, towardsPano } from './dom.ts';
import type { Call } from './dom.ts';

const centre = { space: 'sphere' as const, yaw: 0, pitch: 0 };
const middle = { x: 480, y: 270 };

const host = (more: Partial<SceneHost> = {}): SceneHost => ({
  remove() {},
  invalidate() {},
  setView: () => Promise.resolve(),
  getImageId: () => 'a',
  towards: towardsPano,
  ...more,
});

function shows(marker: Marker, frame: DrawFrame): boolean {
  const calls: Call[] = [];
  marker.draw(recorder(calls), frame);
  return calls.length > 0;
}

test('an overlay has an id of its own', () => {
  const [a, b] = [new Marker({ position: centre }), new Marker({ position: centre })];
  assert.notEqual(a.id, b.id);
  assert.equal(new Marker({ id: 'pin', position: centre }).id, 'pin');
  assert.ok(a instanceof Overlay);
});

test('a position in the image belongs to the image shown when it was added', () => {
  let now = 'b';
  const own = host({ getImageId: () => now });
  const pin = new Marker({ position: centre });
  pin.attach(own);
  now = 'a';
  assert.equal(shows(pin, frameOf()), false);
  now = 'b';
  assert.equal(shows(pin, frameOf()), true);
  pin.attach(null);
  now = 'a';
  pin.attach(own);
  assert.equal(shows(pin, frameOf()), true);
});

test('images without an id are told apart as well', () => {
  let now = 'https://host.invalid/a.jpg';
  const pin = new Marker({ position: centre });
  pin.attach(host({ getImageId: () => now }));
  const nameless = frameOf({}, { imageId: null });
  assert.equal(shows(pin, nameless), true);
  now = 'https://host.invalid/b.jpg';
  assert.equal(shows(pin, nameless), false);
  now = 'c';
  assert.equal(shows(pin, frameOf({}, { imageId: 'c' })), false);
  now = 'https://host.invalid/a.jpg';
  assert.equal(shows(pin, nameless), true);
});

test('added before there is an image, it belongs to the first', () => {
  const pin = new Marker({ position: centre });
  let now: string | null = null;
  pin.attach(host({ getImageId: () => now }));
  now = 'a';
  assert.equal(shows(pin, frameOf()), true);
  now = 'b';
  assert.equal(shows(pin, frameOf()), false);
});

test('a host can name the image, also by a number', () => {
  const pin = new Marker({ position: centre, imageId: 7 as unknown as string });
  pin.attach(host());
  assert.equal(shows(pin, frameOf()), false);
  assert.equal(shows(pin, frameOf({}, { imageId: '7' })), true);
});

test('a place on the map needs a pose that is good enough', () => {
  const tiers: PoseTier[] = ['exact', 'approximate', 'assumed', 'none'];
  const seen = (minPoseTier?: 'approximate' | 'assumed'): PoseTier[] =>
    tiers.filter((bearingAccuracy) => {
      const pin = new Marker({ position: { space: 'geo', lngLat: [HERE[0], HERE[1] + 0.0001] }, ...(minPoseTier && { minPoseTier }) });
      pin.attach(host());
      return shows(pin, frameOf({ bearingAccuracy }, { imageId: 'other' }));
    });
  assert.deepEqual(seen(), ['exact']);
  assert.deepEqual(seen('approximate'), ['exact', 'approximate']);
  assert.deepEqual(seen('assumed'), ['exact', 'approximate', 'assumed']);
});

test('a marker is a dot with a halo and its label beside it, and only a dot while the view moves', () => {
  const pin = new Marker({ position: centre, label: 'Door', style: { stroke: 'red', radius: 8 } });
  pin.attach(host());
  const draw = (moving: boolean): Call[] => {
    const calls: Call[] = [];
    pin.draw(recorder(calls), frameOf({}, { moving }));
    return calls;
  };
  assert.deepEqual(draw(false).filter(([name]) => name === 'ink' || name === 'fillText').map(([, value]) => value), ['#111', 'red', 'Door']);
  assert.equal(draw(true).some(([name]) => name === 'fillText'), false);
});

test('a marker behind the view is not drawn and not hit', () => {
  const pin = new Marker({ position: centre, data: 'door' });
  pin.attach(host());
  assert.equal(shows(pin, frameOf()), true);
  assert.equal(pin.hitTest(middle, frameOf()), 'door');
  assert.equal(shows(pin, frameOf({ bearing: 180 })), false);
  assert.equal(pin.hitTest(middle, frameOf()), null);
});

test('what is hidden or not interactive takes no part', () => {
  const pin = new Marker({ position: centre, data: 'door', label: 'Door' });
  pin.attach(host());
  shows(pin, frameOf());
  assert.deepEqual(pin.mirror(), { label: 'Door' });
  pin.setVisible(false);
  shows(pin, frameOf());
  assert.equal(pin.mirror(), null);
  assert.equal(pin.hitTest(middle, frameOf()), null);
  const still = new Marker({ position: centre, interactive: false });
  still.attach(host());
  assert.equal(shows(still, frameOf()), true);
  assert.equal(still.mirror(), null);
  assert.equal(still.hitTest(middle, frameOf()), null);
});

test('changes ask for a frame and remove() asks the host', () => {
  const done: string[] = [];
  const pin = new Marker({ position: centre });
  assert.equal(pin.setStyle({ stroke: 'red' }), pin);
  pin.remove();
  pin.attach(host({ remove: (item) => void done.push(item.id), invalidate: () => void done.push('frame') }));
  pin.setStyle({ radius: 3 }).setVisible(true).setPosition({ space: 'image', u: 0.5, v: 0.5 }).remove();
  assert.deepEqual(done, ['frame', 'frame', 'frame', pin.id]);
});

test('a second host adds to what the first one knew', () => {
  let turned: unknown;
  const pin = new Marker({ position: { space: 'sphere', yaw: 90, pitch: 10 } });
  pin.attach(host());
  const { remove, invalidate } = host();
  pin.attach({ remove, invalidate, setView: (view) => Promise.resolve(void (turned = view)) });
  pin.reveal();
  assert.deepEqual(Object.values(turned as object).map(Math.round), [90, 10]);
});

test('a custom layer draws, and claims a click with any value but null and undefined', () => {
  const seen: unknown[] = [];
  let answer: unknown;
  const layer = new CustomLayer({ draw: (ctx, frame) => void seen.push(ctx.fillStyle, frame.moving), hitTest: () => answer });
  layer.attach(host());
  assert.equal(layer.hitTest(middle, frameOf()), null);
  layer.draw(recorder(), frameOf());
  assert.deepEqual(seen, ['#fff', false]);
  for (const value of [0, '', false, 'x']) {
    answer = value;
    assert.equal(layer.hitTest(middle, frameOf()), value);
  }
  answer = undefined;
  assert.equal(layer.hitTest(middle, frameOf()), null);
  assert.equal(layer.mirror(), null);
});
