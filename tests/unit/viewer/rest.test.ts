import assert from 'node:assert/strict';
import { test } from 'node:test';
import { directionToImage, imagePoint } from '../../../src/core/math/camera.ts';
import { apply, basis, direction } from '../../../src/core/math/mat3.ts';
import { screenOf } from '../../../src/core/math/screen.ts';
import { rayAt } from '../../../src/core/math/view.ts';
import type { CameraModel, ImageNode, ViewState } from '../../../src/types/index.ts';
import { withCarrier } from '../../../src/nav/pose.ts';
import { arrowPlace, photoFov, restPitch } from '../../../src/viewer/rest.ts';

const horizon = (width: number, height: number, fov = 100): number => {
  const view = { bearing: 0, pitch: restPitch({ width, height }, fov), fov, width, height } as ViewState;
  return screenOf(view)(direction(0, 0))!.y / height;
};

const near = (actual: number, expected: number, slack = 1e-6): void => assert.ok(Math.abs(actual - expected) <= slack, `${actual} is not ${expected}`);

test('the horizon rests at 60 % of a landscape frame and at 56.5 % of a portrait one', () => {
  for (const [width, height] of [[1440, 900], [960, 540], [500, 400]] as const) near(horizon(width, height), 0.6);
  for (const [width, height] of [[390, 844], [300, 400]] as const) near(horizon(width, height), 0.565);
  near(horizon(400, 400), 0.5825);
  const rising = [0.76, 0.9, 1.1, 1.24].map((aspect) => horizon(aspect * 1000, 1000));
  assert.deepEqual(rising, [...rising].sort());
  assert.ok(rising[0]! > 0.565 && rising[3]! < 0.6);
});

test('it rests there at any field of view, and level without a size', () => {
  for (const fov of [30, 60, 90, 120, 200]) near(horizon(1280, 720, fov), 0.6);
  near(restPitch({ width: 0, height: 0 }, 100), 0);
});

const photo = (width: number, height: number, hfov = 70): CameraModel => ({ projection: 'perspective', width, height, hfov, hfovSource: 'default' });

test('a photo fills the frame when an eighth or less of it is cut off', () => {
  const frame = { width: 1440, height: 900 };
  for (const camera of [photo(4000, 2800), photo(4000, 2350), photo(4000, 2500, 110)]) {
    const fov = photoFov(frame, camera)!;
    const seen = (x: number, y: number): boolean => !!directionToImage(camera as never, apply(basis(0, 0), rayAt({ ...frame, fov, flat: true }, x, y)));
    assert.ok([[1, 1], [1439, 1], [1, 899], [1439, 899], [720, 1], [1, 450]].every(([x, y]) => seen(x!, y!)));
    near(Math.min(...imagePoint(camera as never, rayAt({ ...frame, fov, flat: true }, 0, 0))!), 0);
  }
});

test('any other photo opens whole, and a panorama has no such view', () => {
  const whole = [[1440, 900, 4000, 3000], [330, 250, 4000, 2250], [500, 500, 4000, 2250], [330, 250, 3000, 4000], [0, 0, 4000, 3000], [390, 0, 4000, 3000]] as const;
  for (const [width, height, w, h] of whole) assert.equal(photoFov({ width, height }, photo(w, h)), undefined, `${w}x${h} in ${width}x${height}`);
  assert.equal(photoFov({ width: 1440, height: 900 }, { projection: 'equirectangular', width: 4000, height: 2000 }), undefined);
});

function shares(width: number, height: number, camera: CameraModel, fit?: 'auto' | 'contain' | 'cover'): Record<'across' | 'down' | 'seenAcross' | 'seenDown', number> {
  const frame = { width, height, flat: true };
  const fov = photoFov(frame, camera, fit)!;
  const [u, v] = imagePoint(camera as never, rayAt({ ...frame, fov }, 0, 0))!;
  const [across, down] = [1 - 2 * u!, 1 - 2 * v!];
  return { across: Math.min(1, 1 / across), down: Math.min(1, 1 / down), seenAcross: Math.min(1, across), seenDown: Math.min(1, down) };
}

test('a photo that would be small opens halfway between whole and filling the frame', () => {
  for (const [width, height, camera] of [[390, 844, photo(4000, 2250)], [390, 844, photo(4000, 3000)], [360, 640, photo(1920, 1080, 110)]] as const) {
    const { across, down, seenAcross, seenDown } = shares(width, height, camera);
    near(across, 1, 1e-3);
    near(seenDown, 1, 1e-3);
    near(down, seenAcross, 1e-3);
    near(down, Math.sqrt((width * camera.height) / camera.width / height), 1e-3);
  }
  const { across, seenDown } = shares(1600, 900, photo(2250, 4000));
  near(across, seenDown, 1e-3);
  assert.ok(across > 0.5 && across < 0.6);
});

test('the host can have every photo whole, or have it fill the frame', () => {
  const phone = [390, 844] as const;
  assert.equal(photoFov({ width: 390, height: 844 }, photo(4000, 2250), 'contain'), undefined);
  assert.equal(photoFov({ width: 1440, height: 900 }, photo(4000, 2500), 'contain'), undefined);
  for (const [width, height, camera] of [[...phone, photo(4000, 2250)], [1440, 900, photo(4000, 3000)], [1440, 900, photo(3000, 4000)]] as const) {
    const { across, down } = shares(width, height, camera, 'cover');
    near(across, 1, 1e-3);
    near(down, 1, 1e-3);
  }
  for (const [width, height, camera] of [[200, 1000, photo(1000, 3000, 40)], [100, 1000, photo(1000, 5000, 100)], [2000, 500, photo(9000, 1500, 150)]] as const) {
    const { seenAcross, seenDown } = shares(width, height, camera, 'cover');
    near(Math.max(seenAcross, seenDown), 1, 1e-3);
  }
  assert.equal(photoFov({ width: 0, height: 0 }, photo(4000, 3000), 'cover'), undefined);
});

test('a photo whose edges the lens has bent fills the frame up to the middles of its sides', () => {
  for (const [k1, k2] of [[-0.3, 0.1], [-0.2, 0], [0.2, 0]]) {
    const camera = { ...photo(4000, 3000, 90), k1, k2 } as CameraModel;
    for (const [width, height] of [[390, 844], [844, 390], [500, 500]] as const) {
      const fov = photoFov({ width, height }, camera, 'cover')!;
      const points = [[0, 0], [0, height / 2], [width / 2, 0]].map(([x, y]) => imagePoint(camera as never, rayAt({ width, height, flat: true, fov }, x!, y!))!);
      near(Math.min(...points.flat()), 0, 1e-3);
    }
  }
});

const FRAMES = [[1440, 900], [844, 390], [640, 360], [330, 250]] as const;

const frameOf = (width: number, height: number): ViewState => ({ bearing: 0, width, height, pixelRatio: 1 }) as ViewState;

const taken = (camera: CameraModel, pose: Partial<ImageNode['pose']> = {}): ImageNode =>
  withCarrier({ camera, pose: { bearing: 0, cameraHeight: camera.projection === 'perspective' ? 1.3 : 2, hiddenBelow: 0, hiddenBelowSource: 'assumed', ...pose } } as ImageNode, true);

test('in a photo over a dashboard whose field of view is a guess, the arrow is on the road', () => {
  for (const [width, height] of FRAMES) {
    for (const [shape, least, most] of [[photo(4032, 3024), 0.6, 0.69], [photo(4000, 2256), 0.64, 0.77]] as const) {
      const middle = arrowPlace(frameOf(width, height), null, taken(shape), {});
      const [, v] = imagePoint(shape as never, [0, -1.3, middle])!;
      assert.ok(v > least && v < most, `${width}x${height}: ${v}`);
    }
  }
});

test('the place of the arrows leaves room for the controls, and is beyond what the carrier hides', () => {
  const panorama: CameraModel = { projection: 'equirectangular', width: 8000, height: 4000 };
  const walker = taken(panorama, { hiddenBelow: 60 });
  for (const [width, height] of FRAMES) {
    const frame = frameOf(width, height);
    const rest = { pitch: restPitch(frame, 100), fov: 100 };
    const free = arrowPlace(frame, null, walker, rest);
    assert.ok(arrowPlace(frame, { top: 0, right: 16, bottom: height / 4, left: 16 }, walker, rest) > free);
    assert.ok(arrowPlace(frame, null, taken(panorama), rest) > 9.4);
  }
});
