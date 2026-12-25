import assert from 'node:assert/strict';
import { test } from 'node:test';
import { imagePoint, imageToDirection, pixelDensity, radialLimit } from '../../../../src/core/math/camera.ts';
import type { Camera } from '../../../../src/core/math/camera.ts';
import { apply, basis, bearingPitch } from '../../../../src/core/math/mat3.ts';
import { planetAt } from '../../../../src/core/math/projection.ts';
import { createView, fovToFit, rayAt, screenDensity } from '../../../../src/core/math/view.ts';
import type { ViewModel } from '../../../../src/core/math/view.ts';
import { signedDiff } from '../../../../src/shared/angles.ts';
import type { PoseTier, ViewState } from '../../../../src/types/index.ts';

const near = (got: number, want: number, eps = 1e-6): void => assert.ok(Math.abs(got - want) <= eps, `${got}, not ${want}`);

const panorama = (width: number): number => width / (2 * Math.PI);

function open({ width = 800, height = 600, ratio = 1, density = 0, calm = false, bearing = 0, tier = 'exact' as PoseTier, flat = false } = {}): ViewModel & { wakes: number } {
  const model = createView(() => void view.wakes++, () => calm);
  const view = Object.assign(Object.create(model) as ViewModel, { wakes: 0 });
  model.setFrame(width, height, ratio, 1);
  model.setImage({ bearing, tier, density, flat });
  model.changes();
  return view;
}

const throughPoint = (view: ViewState, x: number, y: number): [number, number] =>
  bearingPitch(apply(basis(view.bearing, view.pitch), rayAt(view, x, y)));

function run(view: ViewModel, most = 1000): number {
  let frames = 0;
  while (view.tick(16) && frames < most) frames++;
  return frames;
}

test('pixels per radian of screens and pictures', () => {
  near(screenDensity({ fov: 100, width: 390, height: 844 }) * 2, 735, 1);
  near(screenDensity({ fov: 100, width: 1920, height: 1080 }), 836, 1);
  for (const [width, want] of [[5376, 856], [7680, 1222], [2048, 326]] as const) near(pixelDensity({ projection: 'equirectangular', width }), want, 0.5);
  near(pixelDensity({ projection: 'perspective', width: 4000, height: 3000, hfov: 90 }), 2000);
  near(planetAt(100), 0.074, 0.0005);
  near((Math.acos(-planetAt(100)) * 180) / Math.PI, 94.2, 0.05);
});

test('zoom ends where a stored pixel covers three of the screen', () => {
  for (const [width, want] of [[5376, 31], [7680, 22]] as const) {
    const view = open({ width: 1440, height: 900, density: panorama(width) });
    near(view.getView().minFov, want, 0.5);
    view.zoomAt(0.001, 720, 450);
    near(view.getView().fov, view.getView().minFov);
  }
  const view = open({ width: 1440, height: 900, density: 1e6 });
  assert.equal(view.getView().minFov, 10);
});

test('gestures end at the upper limit, methods may go beyond it', async () => {
  const view = open();
  view.zoomAt(100, 400, 300);
  assert.equal(view.getView().fov, 120);
  await view.animateTo({ fov: 280, pitch: -90 });
  assert.equal(view.getView().fov, 280);
  view.zoomAt(2, 400, 300);
  assert.equal(view.getView().fov, 280);
  await view.animateTo({ fov: 1000, pitch: -300, bearing: 725 });
  assert.deepEqual([view.getView().fov, view.getView().pitch, view.getView().bearing], [320, -90, 5]);
});

test('a flat photo keeps the view between its edges', async () => {
  const view = open({ bearing: 350 });
  view.setLimits({ minFov: 10, maxFov: 80, maxScale: 3, yaw: [-30, 30], pitch: [-20, 20] });
  await view.animateTo({ bearing: 100, pitch: 50, fov: 300 });
  let now = view.getView();
  assert.deepEqual([now.bearing, now.yaw, now.pitch, now.fov], [20, 30, 20, 80]);
  view.panBy(4000, 0);
  now = view.getView();
  near(now.yaw, -30);
  near(now.bearing, 320);
});

test('hfov is turned into the field of view of the longer side', async () => {
  const view = open({ width: 390, height: 844 });
  await view.animateTo({ hfov: 60 });
  near(view.getView().hfov, 60, 1e-6);
  assert.ok(view.getView().fov > 60);
  near(fovToFit({ width: 800, height: 400 }, 70, 20), 70);
  near(fovToFit({ width: 400, height: 800 }, 20, 70), 70);
});

test('zooming keeps the direction under the pointer', () => {
  for (const [bearing, pitch, x, y] of [[10, 0, 700, 100], [200, 40, 50, 550], [0, -70, 400, 580], [90, 85, 100, 100]] as const) {
    const view = open();
    view.jump({ bearing, pitch, fov: 100 }, 'api');
    const before = throughPoint(view.getView(), x, y);
    view.zoomAt(0.6, x, y);
    near(view.getView().fov, 60);
    const after = throughPoint(view.getView(), x, y);
    if (Math.abs(view.getView().pitch) < 90) {
      near(after[0], before[0], 1e-6);
      near(after[1], before[1], 1e-6);
    }
  }
});

test('a drag moves the picture with the pointer', () => {
  const view = open();
  view.jump({ fov: 60 }, 'api');
  const before = throughPoint(view.getView(), 400, 300);
  view.panBy(5, 0);
  const after = throughPoint(view.getView(), 405, 300);
  near(signedDiff(before[0], after[0]), 0, 0.01);
  view.panBy(0, 40);
  assert.ok(view.getView().pitch > 0);
});

test('a gesture is over after a rest', () => {
  const view = open();
  view.panBy(10, 0);
  assert.equal(view.tick(16), true);
  assert.deepEqual(view.changes(), { reason: 'user', moving: true });
  assert.equal(view.tick(100), true);
  assert.equal(view.changes(), null);
  assert.equal(view.tick(50), false);
  assert.deepEqual(view.changes(), { reason: 'user', moving: false });
  assert.equal(view.changes(), null);
});

test('a gesture in a slow frame is not over with that frame', () => {
  const view = open();
  for (let i = 0; i < 5; i++) {
    view.panBy(10, 0);
    assert.equal(view.tick(400), true);
  }
  assert.equal(view.tick(400), false);
});

test('inertia fades, and is off where motion is unwanted', () => {
  const view = open();
  view.panBy(1, 0);
  const from = view.getView().bearing;
  view.fling(-1, 0);
  const frames = run(view);
  assert.ok(frames > 60 && frames < 110, String(frames));
  const turned = signedDiff(from, view.getView().bearing);
  near(turned, (325 / screenDensity(view.getView())) * (180 / Math.PI), 1);
  const calm = open({ calm: true });
  calm.panBy(1, 0);
  calm.fling(-1, 0);
  assert.equal(calm.tick(16), false);
});

test('an animation takes the shorter way and tells when it is there', async () => {
  const view = open();
  view.jump({ bearing: 350, fov: 100 }, 'api');
  view.changes();
  let done = false;
  const going = view.animateTo({ bearing: 20, fov: 25 }, { duration: 160 }).then(() => void (done = true));
  view.tick(80);
  near(view.getView().bearing, 5);
  near(view.getView().fov, 50);
  assert.deepEqual(view.changes(), { reason: 'animation', moving: true });
  view.tick(80);
  assert.deepEqual(view.changes(), { reason: 'animation', moving: false });
  await going;
  assert.equal(done, true);
  assert.deepEqual([view.getView().bearing, view.getView().fov], [20, 25]);
});

test('an animation gives way to a gesture, to the next one and to a signal', async () => {
  const code = (promise: Promise<void>): Promise<string> => promise.then(() => 'done', ({ code: name }) => name);
  const view = open();
  const first = code(view.animateTo({ bearing: 90 }, { duration: 500 }));
  view.tick(16);
  const controller = new AbortController();
  const second = code(view.animateTo({ bearing: 180 }, { duration: 500, signal: controller.signal }));
  view.tick(16);
  controller.abort();
  const third = code(view.animateTo({ bearing: 270 }, { duration: 500 }));
  view.panBy(1, 0);
  assert.deepEqual(await Promise.all([first, second, third]), ['superseded', 'aborted', 'superseded']);
  assert.equal(await code(view.animateTo({ bearing: 1 }, { signal: controller.signal })), 'aborted');
  assert.notEqual(view.getView().bearing, 1);
});

test('a new size does not end what is moving', async () => {
  const view = open();
  let ended = '';
  view.animateTo({ bearing: 90 }, { duration: 160 }).then(() => (ended = 'there'), ({ code }) => (ended = code));
  view.tick(80);
  view.setFrame(300, 600, 1, 1);
  view.jump({ fov: 70 }, 'resize');
  near(view.getView().bearing, 45);
  view.tick(80);
  await Promise.resolve();
  assert.equal(ended, 'there');
  assert.equal(view.getView().bearing, 90);
});

test('a flat photo keeps its lines straight in a frame of any shape', () => {
  const tall = { width: 390, height: 844, flat: true };
  const fov = fovToFit(tall, 70, 43);
  near(fov, (2 * Math.atan((Math.tan((35 * Math.PI) / 180) * 844) / 390) * 180) / Math.PI);
  const view = open({ ...tall, tier: 'approximate' });
  view.jump({ fov }, 'image');
  assert.equal(view.getView().flat, true);
  near(view.getView().hfov, 70);
  const edge = [0, 0.25, 0.5, 0.75, 1].map((part) => {
    const [x, , z] = rayAt(view.getView(), 0, 844 * part);
    return x / z;
  });
  for (const x of edge) near(x, edge[0]!);
  view.setImage({ bearing: 0, tier: 'exact', density: 0, flat: false });
  assert.equal(view.getView().flat, false);
  assert.ok(view.getView().hfov < 69);
});

test('unwanted motion becomes a jump', async () => {
  const view = open({ calm: true });
  await view.animateTo({ bearing: 33 }, { duration: 5000 });
  assert.equal(view.getView().bearing, 33);
});

test('a new image explains the changes it causes', () => {
  const view = open();
  view.setImage({ bearing: 90, tier: 'none', density: 0, flat: false });
  view.setLimits({ minFov: 10, maxFov: 50, maxScale: 3 });
  view.jump({ bearing: 90, fov: 40 }, 'image');
  assert.deepEqual(view.changes(), { reason: 'image', moving: false });
  assert.equal(view.getView().bearingAccuracy, 'none');
  view.setFrame(300, 300, 1, 1);
  assert.deepEqual(view.changes(), { reason: 'resize', moving: false });
});

test('a view without a size is harmless', async () => {
  const view = open({ width: 0, height: 0 });
  await view.animateTo({ bearing: 10, hfov: 40 }, { duration: 100 });
  view.jump({ pitch: 4, fov: 80 }, 'api');
  view.zoomAt(0.5, 0, 0);
  near(view.getView().fov, 40);
  near(view.getView().bearing, 10);
  near(view.getView().pitch, 4);
  view.panBy(3, 3);
  for (const value of Object.values(view.getView())) assert.ok(typeof value !== 'number' || Number.isFinite(value));
});

test('distortion stops where it would fold the picture', () => {
  near(Math.sqrt(radialLimit(-0.3)), 1.054, 0.001);
  assert.equal(radialLimit(), 1e9);
  assert.equal(radialLimit(0.1, 0.05), 1e9);
  const camera: Camera = { projection: 'perspective', width: 1600, height: 1200, hfov: 60, k1: -0.3 };
  const edge = imagePoint(camera, [1.054, 0, 1])!;
  for (const x of [1.2, 2, 5]) near(imagePoint(camera, [x, 0, 1])![0], edge[0], 1e-5);
  for (const [u, v] of [[0.1, 0.2], [0.5, 0.5], [0.95, 0.9]] as const) {
    const back = imagePoint(camera, imageToDirection(camera, u, v))!;
    near(back[0], u);
    near(back[1], v);
  }
  assert.equal(imagePoint(camera, [0, 0, -1]), null);
});
