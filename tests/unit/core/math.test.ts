import assert from 'node:assert/strict';
import { test } from 'node:test';
import { directionToImage, imageToDirection, verticalFov } from '../../../src/core/math/camera.ts';
import type { Camera } from '../../../src/core/math/camera.ts';
import { groundDirection, groundHit } from '../../../src/core/math/ground.ts';
import { apply, applyInverse, basis, bearingPitch, direction, relative } from '../../../src/core/math/mat3.ts';
import type { Vec3 } from '../../../src/core/math/mat3.ts';
import { fieldOfView, lens, planetAt, project, unproject } from '../../../src/core/math/projection.ts';

const near = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps;
const nearVec = (a: readonly number[], b: readonly number[], eps = 1e-9): boolean => a.every((v, i) => near(v, b[i]!, eps));

test('direction follows the compass', () => {
  assert.ok(nearVec(direction(0), [0, 0, 1]));
  assert.ok(nearVec(direction(90), [1, 0, 0]));
  assert.ok(nearVec(direction(180), [0, 0, -1]));
  assert.ok(nearVec(direction(270), [-1, 0, 0]));
  assert.ok(nearVec(direction(123, 90), [0, 1, 0]));
  for (const [b, p] of [[0, 0], [37, 12], [181, -60], [359.5, 89]] as const) {
    const [gb, gp] = bearingPitch(direction(b, p));
    assert.ok(near(gb, b, 1e-9) && near(gp, p, 1e-9), `${b}/${p}`);
  }
  assert.deepEqual(bearingPitch([0, -1, 0]), [0, -90]);
});

test('a camera basis is orthonormal and looks where it is pointed', () => {
  for (const [b, p, r] of [[0, 0, 0], [90, 0, 0], [200, 35, 0], [45, -20, 15], [300, 80, -40]] as const) {
    const m = basis(b, p, r);
    const cols: Vec3[] = [[m[0]!, m[1]!, m[2]!], [m[3]!, m[4]!, m[5]!], [m[6]!, m[7]!, m[8]!]];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const dot = cols[i]![0] * cols[j]![0] + cols[i]![1] * cols[j]![1] + cols[i]![2] * cols[j]![2];
        assert.ok(near(dot, i === j ? 1 : 0, 1e-12));
      }
    }
    assert.ok(nearVec(apply(m, [0, 0, 1]), direction(b, p), 1e-12));
    const v: Vec3 = [0.3, -0.5, 0.81];
    assert.ok(nearVec(applyInverse(m, apply(m, v)), v, 1e-12));
  }
  assert.ok(nearVec(apply(basis(0), [1, 0, 0]), [1, 0, 0]));
  assert.ok(nearVec(apply(basis(90), [1, 0, 0]), [0, 0, -1]));
  assert.ok(nearVec(apply(basis(0, 30), [0, 1, 0]), [0, Math.cos(Math.PI / 6), -0.5]));
});

test('a positive roll dips the right side of the camera', () => {
  assert.ok(nearVec(apply(basis(0, 0, 90), [1, 0, 0]), [0, -1, 0]));
  assert.ok(apply(basis(40, 0, 10), [1, 0, 0])[1] < 0);
  assert.ok(apply(basis(40, 0, -10), [1, 0, 0])[1] > 0);
});

test('relative rotation takes view rays into the photo frame', () => {
  const photo = basis(30, 5, 2);
  const view = basis(75, -10);
  const ray: Vec3 = [0.1, 0.2, 0.97];
  assert.ok(nearVec(apply(relative(photo, view), ray), applyInverse(photo, apply(view, ray)), 1e-12));
});

test('the field of view is measured along the longer side', () => {
  const wide = lens(90, 1600, 900);
  assert.ok(near(wide.sx, 1) && near(wide.sy, 0.5625));
  const [h, v] = fieldOfView(wide);
  assert.ok(near(h, 90, 1e-9));
  assert.ok(near(v, (2 * Math.atan(0.5625) * 180) / Math.PI, 1e-9));
  const tall = lens(90, 900, 1600);
  assert.ok(near(tall.sy, 1) && near(tall.sx, 0.5625));
  assert.ok(near(fieldOfView(tall)[1], 90, 1e-9));
  assert.ok(near(fieldOfView(lens(240, 1000, 1000, 1))[0], 240, 1e-9));
});

test('the lens turns into a little planet as the view opens', () => {
  assert.equal(planetAt(60), 0);
  assert.equal(planetAt(90), 0);
  assert.equal(planetAt(120), 0.5);
  assert.equal(planetAt(150), 1);
  assert.equal(planetAt(280), 1);
  assert.ok(planetAt(100) < planetAt(110));
});

test('project and unproject are inverses, with and without the planet lens', () => {
  for (const planet of [0, 0.4, 1]) {
    const l = lens(planet ? 200 : 100, 1280, 720, planet);
    for (const [nx, ny] of [[0, 0], [1, 0], [-1, 1], [0.3, -0.7], [-0.95, 0.2]] as const) {
      const v = unproject(l, nx, ny);
      assert.ok(near(Math.hypot(...v), 1, 1e-12));
      const back = project(l, v);
      assert.ok(back && nearVec(back, [nx, ny], 1e-9), `planet ${planet} at ${nx},${ny}`);
    }
  }
  const l = lens(90, 1000, 1000);
  assert.ok(nearVec(unproject(l, 1, 0), [Math.SQRT1_2, 0, Math.SQRT1_2], 1e-12));
  assert.equal(project(l, [0, 0, -1]), null);
  assert.ok(project(lens(200, 1000, 1000, 1), [1, 0, -0.5]));
  assert.equal(project(lens(200, 1000, 1000, 1), [0, 0, -1]), null);
  assert.ok(nearVec(project(l, [0, 0, 5])!, [0, 0]));
});

test('equirectangular mapping', () => {
  const pano: Camera = { projection: 'equirectangular' };
  assert.ok(nearVec(directionToImage(pano, [0, 0, 1])!, [0.5, 0.5]));
  assert.ok(nearVec(directionToImage(pano, [1, 0, 0])!, [0.75, 0.5]));
  assert.ok(nearVec(directionToImage(pano, [-1, 0, 0])!, [0.25, 0.5]));
  assert.ok(nearVec(directionToImage(pano, [0, 1, 0])!, [0.5, 0]));
  assert.ok(nearVec(directionToImage(pano, [0, -3, 0])!, [0.5, 1]));
  for (const [u, v] of [[0.1, 0.2], [0.5, 0.5], [0.99, 0.8], [0.3, 0.95]] as const) {
    assert.ok(nearVec(directionToImage(pano, imageToDirection(pano, u, v))!, [u, v], 1e-12));
  }
});

test('perspective mapping', () => {
  const photo: Camera = { projection: 'perspective', width: 1500, height: 1000, hfov: 90 };
  assert.ok(near(verticalFov(photo), (2 * Math.atan(2 / 3) * 180) / Math.PI, 1e-12));
  assert.ok(nearVec(directionToImage(photo, [0, 0, 1])!, [0.5, 0.5]));
  assert.ok(nearVec(directionToImage(photo, [1, 0, 1])!, [1, 0.5]));
  assert.ok(nearVec(directionToImage(photo, [0, 2 / 3, 1])!, [0.5, 0]));
  assert.equal(directionToImage(photo, [1.01, 0, 1]), null);
  assert.equal(directionToImage(photo, [0, 0, -1]), null);
  for (const model of [photo, { ...photo, k1: -0.12, k2: 0.02 }] as Camera[]) {
    for (const [u, v] of [[0.5, 0.5], [0.05, 0.1], [0.9, 0.95], [0.33, 0.6]] as const) {
      const got = directionToImage(model, imageToDirection(model, u, v));
      assert.ok(got && nearVec(got, [u, v], 1e-7), `${u},${v}`);
    }
  }
});

test('the ground is where the rays below the horizon land', () => {
  assert.equal(groundHit(direction(0, 0), 2), null);
  assert.equal(groundHit(direction(0, 10), 2), null);
  const hit = groundHit(direction(90, -45), 2)!;
  assert.ok(nearVec(hit, [2, 0], 1e-12));
  const far = groundHit(direction(30, -5), 2)!;
  assert.ok(near(Math.hypot(...far), 2 / Math.tan((5 * Math.PI) / 180), 1e-9));
  assert.ok(nearVec(groundHit(groundDirection(12, -7, 1.3), 1.3)!, [12, -7], 1e-9));
});
