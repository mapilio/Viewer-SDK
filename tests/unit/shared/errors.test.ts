import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { isViewerError, ViewerError, viewerError } from '../../../src/shared/errors.ts';
import type { ErrorCode } from '../../../src/types/index.ts';

const fatal: ErrorCode[] = [
  'image_not_found',
  'image_unavailable',
  'image_timeout',
  'image_decode_failed',
  'local_network_blocked',
];

const degraded: ErrorCode[] = [
  'webgl2_unavailable',
  'renderer_selftest_failed',
  'context_lost',
  'zero_size',
  'image_route_degraded',
  'provider_error',
  'network',
  'timeout',
  'rate_limited',
  'invalid_id',
  'invalid_target',
  'invalid_options',
  'no_image_near',
  'pose_insufficient',
  'superseded',
  'aborted',
  'unsupported',
  'destroyed',
  'unknown_method',
  'invalid_params',
  'not_ready',
  'unsupported_version',
];

test('an error carries its code, name and message', () => {
  const error = new ViewerError('no_image_near', 'No image within 50 m');
  assert.ok(error instanceof Error);
  assert.ok(error instanceof ViewerError);
  assert.equal(error.name, 'ViewerError');
  assert.equal(error.code, 'no_image_near');
  assert.equal(error.message, 'No image within 50 m');
  assert.equal(String(error), 'ViewerError: No image within 50 m');
  assert.ok(error.stack);
});

test('the code stands in for a missing message', () => {
  assert.equal(new ViewerError('network').message, 'network');
  assert.equal(viewerError('network', undefined, { status: 503 }).message, 'network');
});

test('the code decides whether an error is fatal', () => {
  for (const code of fatal) assert.equal(new ViewerError(code).fatal, true, code);
  for (const code of degraded) assert.equal(new ViewerError(code).fatal, false, code);
});

test('details that are not given are absent', () => {
  const errors = [new ViewerError('timeout'), viewerError('timeout'), viewerError('timeout', 'x', { status: undefined })];
  for (const error of errors) {
    assert.deepEqual(Object.keys(error).sort(), ['code', 'fatal', 'name']);
    assert.equal('cause' in error, false);
  }
});

test('the factory sets the details', () => {
  const cause = new TypeError('Failed to fetch');
  const error = viewerError('image_unavailable', 'Gone', { fatal: false, imageId: 'a1', status: 410, cause });
  assert.ok(error instanceof ViewerError);
  assert.equal(error.fatal, false);
  assert.equal(error.imageId, 'a1');
  assert.equal(error.status, 410);
  assert.equal(error.cause, cause);
  assert.equal(viewerError('network', 'Offline', { fatal: true }).fatal, true);
  assert.equal(viewerError('image_timeout', 'Slow', { imageId: 'a1' }).fatal, true);
});

test('errors are recognised by name and code', () => {
  assert.ok(isViewerError(new ViewerError('aborted')));
  assert.ok(isViewerError(viewerError('aborted')));
  const other: unknown = vm.runInNewContext("Object.assign(new Error('x'), { name: 'ViewerError', code: 'aborted' })");
  assert.equal(other instanceof Error, false);
  assert.ok(isViewerError(other));
});

test('other values are not viewer errors', () => {
  const systemError = Object.assign(new Error('x'), { code: 'ENOENT' });
  const unnamed = Object.assign(new Error('x'), { name: 'ViewerError' });
  for (const value of [null, undefined, 'ViewerError', 7, {}, new Error('x'), systemError, unnamed]) {
    assert.equal(isViewerError(value), false);
  }
});
