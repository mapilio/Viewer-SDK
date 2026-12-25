import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ViewerWindow } from '../../../src/shared/env.ts';
import type { View } from '../../../src/types/index.ts';
import { createMotion, motionWay } from '../../../src/viewer/orientation.ts';
import { createWakeLock } from '../../../src/viewer/wakelock.ts';
import { fakeEvent } from '../../helpers/dom.ts';

type Permission = (() => Promise<'granted' | 'denied'>) | undefined;

function phone(requestPermission?: Permission, more: object = {}): ViewerWindow {
  const win = Object.assign(new EventTarget(), {
    isSecureContext: true,
    navigator: { maxTouchPoints: 5 },
    screen: { orientation: { angle: 0 } },
    document: {},
    DeviceOrientationEvent: { requestPermission },
    ...more,
  });
  return win as unknown as ViewerWindow;
}

function motionOf(win: ViewerWindow, look = { bearing: 200, pitch: 30 }): { motion: ReturnType<typeof createMotion>; look: Pick<View, 'bearing' | 'pitch'>; told: boolean[]; read(alpha: number, beta: number): void } {
  const told: boolean[] = [];
  const motion = createMotion(win, () => ({ ...look }), (to) => Object.assign(look, to), (active) => told.push(active));
  return { motion, look, told, read: (alpha, beta) => void win.dispatchEvent(fakeEvent('deviceorientation', { alpha, beta, gamma: 0 })) };
}

const near = (actual: number, expected: number, slack: number): void => assert.ok(Math.abs(actual - expected) <= slack, `${actual} is not ${expected}`);

test('a device needs a sensor, a secure page and a touch screen', () => {
  assert.equal(motionWay(phone()), 'available');
  assert.equal(motionWay(phone(async () => 'granted')), 'needs-permission');
  assert.equal(motionWay(phone(undefined, { DeviceOrientationEvent: undefined })), 'unavailable');
  assert.equal(motionWay(phone(undefined, { isSecureContext: false })), 'unavailable');
  assert.equal(motionWay(phone(undefined, { navigator: { maxTouchPoints: 0 } })), 'unavailable');
  assert.equal(motionWay(phone(undefined, { document: { featurePolicy: { allowsFeature: () => false } } })), 'unavailable');
});

test('the view does not jump, then turns by as much as the device', async () => {
  const { motion, look, told, read } = motionOf(phone());
  assert.equal(await motion.set(true), true);
  read(10, 90);
  near(look.bearing, 200, 1e-9);
  near(look.pitch, 30, 1.3);
  read(350, 90);
  near(look.bearing, 220, 1e-9);
  look.bearing = 100;
  read(340, 90);
  near(look.bearing, 110, 1e-9);
  for (let i = 0; i < 200; i++) read(340, 100);
  near(look.pitch, 10, 0.1);
  assert.equal(await motion.set(false), true);
  read(0, 90);
  near(look.bearing, 110, 1e-9);
  assert.deepEqual(told, [true, false]);
});

test('readings without a sensor behind them are left out', async () => {
  const win = phone();
  const { motion, look } = motionOf(win);
  await motion.set(true);
  win.dispatchEvent(fakeEvent('deviceorientation', { alpha: null, beta: null, gamma: null }));
  assert.deepEqual(look, { bearing: 200, pitch: 30 });
});

test('the permission is asked for within the call', async () => {
  let asked = 0;
  const granted = motionOf(phone(async () => (asked++, 'granted')));
  const answer = granted.motion.set(true);
  assert.equal(asked, 1);
  assert.equal(await answer, true);
  assert.equal(granted.motion.active, true);
  const denied = motionOf(phone(async () => 'denied'));
  assert.equal(await denied.motion.set(true), false);
  const failing = motionOf(phone(() => Promise.reject(new Error('no gesture'))));
  assert.equal(await failing.motion.set(true), false);
  assert.deepEqual(failing.told, []);
  await assert.rejects(motionOf(phone(undefined, { DeviceOrientationEvent: undefined })).motion.set(true), { code: 'unsupported' });
});

test('the latest call counts, however late the permission comes', async () => {
  const { motion, told } = motionOf(phone(async () => 'granted'));
  const on = motion.set(true);
  const off = motion.set(false);
  assert.deepEqual([await on, await off, motion.active, told], [false, true, false, []]);
  const [first, , last] = [motion.set(true), motion.set(false), motion.set(true)];
  assert.deepEqual([await first, await last, motion.active, told], [true, true, true, [true]]);
});

test('an answer that comes after the end starts nothing', async () => {
  const { motion, told } = motionOf(phone(async () => 'granted'));
  const late = motion.set(true);
  motion.destroy();
  assert.equal(await late, false);
  assert.equal(motion.active, false);
  assert.deepEqual(told, []);
});

function screen(): { win: ViewerWindow; hide(hidden: boolean): Promise<void>; held(): number; asked(): number } {
  let held = 0;
  let asked = 0;
  const document = Object.assign(new EventTarget(), { hidden: false });
  const request = async (): Promise<unknown> => {
    asked++;
    await null;
    held++;
    return { release: async () => void held-- };
  };
  return {
    win: { document, navigator: { wakeLock: { request } } } as unknown as ViewerWindow,
    async hide(hidden) {
      document.hidden = hidden;
      if (hidden) held = 0;
      document.dispatchEvent(new Event('visibilitychange'));
      await rest();
    },
    held: () => held,
    asked: () => asked,
  };
}

const rest = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

test('the screen stays on while it is wanted and the page is seen', async () => {
  const { win, hide, held, asked } = screen();
  const lock = createWakeLock(win);
  lock.want(true);
  lock.want(true);
  await rest();
  assert.deepEqual([held(), asked()], [1, 1]);
  await hide(true);
  assert.equal(held(), 0);
  await hide(false);
  assert.equal(held(), 1);
  lock.want(false);
  await rest();
  assert.equal(held(), 0);
  await hide(false);
  assert.equal(asked(), 2);
});

test('a lock that comes too late is given back', async () => {
  const { win, held } = screen();
  const lock = createWakeLock(win);
  lock.want(true);
  lock.destroy();
  await rest();
  assert.equal(held(), 0);
  const without = createWakeLock({ document: win.document, navigator: {} } as unknown as ViewerWindow);
  without.want(true);
  await rest();
  without.destroy();
});
