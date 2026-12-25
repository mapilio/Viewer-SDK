import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assumedHeight, cameraFor, isPanoramic } from '../../../src/shared/camera.ts';

test('a picture twice as wide as high is a panorama from 4000 px on', () => {
  assert.deepEqual([[4000, 2000], [8000, 4000], [3998, 1999], [4000, 2001], [4000, 3000]].map(([width, height]) => isPanoramic(width!, height!)), [true, true, false, false, false]);
});

test('cameras are taken to be on a car roof or behind a windscreen', () => {
  assert.deepEqual([assumedHeight(true), assumedHeight(false)], [2, 1.3]);
});

test('the size decides about the projection only where nobody has said it', () => {
  const large = { width: 6000, height: 3000 };
  const small = { width: 2000, height: 1000 };
  assert.deepEqual(cameraFor({}, large), { projection: 'equirectangular', ...large });
  assert.deepEqual(cameraFor({ projection: 'equirectangular' }, small), { projection: 'equirectangular', ...small });
  assert.deepEqual(cameraFor({}, small), { projection: 'perspective', ...small, hfov: 70, hfovSource: 'default' });
  assert.equal(cameraFor({ projection: 'perspective' }, large).projection, 'perspective');
});

test('a field of view counts where a flat picture can have it', () => {
  const size = { width: 4000, height: 3000 };
  const of = (hfov: unknown, source?: 'stored') => cameraFor({ hfov: hfov as number }, size, source);
  assert.deepEqual(of(95), { projection: 'perspective', ...size, hfov: 95, hfovSource: 'measured' });
  assert.deepEqual(of(95, 'stored'), { projection: 'perspective', ...size, hfov: 95, hfovSource: 'stored' });
  for (const hfov of [0, -5, 171, 360, NaN, null, '95']) assert.deepEqual(of(hfov), { projection: 'perspective', ...size, hfov: 70, hfovSource: 'default' }, String(hfov));
});
