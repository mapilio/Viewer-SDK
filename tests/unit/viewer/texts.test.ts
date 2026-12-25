import assert from 'node:assert/strict';
import { test } from 'node:test';
import { en } from '../../../src/locales/en.ts';
import { viewerError } from '../../../src/shared/errors.ts';
import { createI18n } from '../../../src/shared/i18n.ts';
import type { ErrorCode, ImageNode } from '../../../src/types/index.ts';
import { attributionOf } from '../../../src/viewer/attribution.ts';
import { errorText, imageText, moveText } from '../../../src/viewer/texts.ts';

const texts = createI18n({ catalogues: { en } });

const image = (more: Partial<ImageNode> = {}): ImageNode =>
  ({ id: '7', lngLat: [29, 41], capturedAt: '2026-05-04T10:00:00', pose: { tier: 'exact' }, sequence: { id: 's', position: 33, count: 210 }, ...more }) as ImageNode;

test('a move is one sentence', () => {
  assert.equal(moveText(texts, image({ lngLat: [28.9999, 40.99992] }), image()), 'Moved 12 m north-east, photo 34 of 210, May 2026');
  assert.equal(moveText(createI18n({ catalogues: { en }, units: 'imperial' }), image({ lngLat: [28.9999, 41] }), image()), 'Moved 28 ft east, photo 34 of 210, May 2026');
  assert.equal(moveText(texts, image(), image({ sequence: { id: 's' }, capturedAt: '2024-01-02' })), 'January 2024');
  assert.equal(moveText(texts, null, image({ sequence: null, capturedAt: null })), '');
});

test('an image is described by its date, its direction and its place', () => {
  assert.equal(imageText(texts, image(), 44), 'Street-level photo, taken May 4, 2026, facing north-east, longitude 29, latitude 41');
  assert.equal(imageText(texts, { ...image({ capturedAt: null, lngLat: [28.978412345, 41.0082] }), pose: { tier: 'none' } }, 44), 'Street-level photo, longitude 28.97841, latitude 41.0082');
});

test('failures have a text, answers to a caller have none', () => {
  const tell = (code: ErrorCode, target?: Parameters<typeof errorText>[2]): string | null => errorText(texts, viewerError(code), target);
  assert.equal(tell('image_not_found'), 'This photo is not available');
  assert.equal(tell('timeout'), 'No connection to the photo service');
  assert.equal(tell('no_image_near', { lngLat: [28.9784, 41.0082] }), 'No photo near longitude 28.9784, latitude 41.0082');
  for (const code of ['superseded', 'aborted', 'destroyed', 'invalid_target', 'zero_size'] as const) assert.equal(tell(code), null);
});

test('the attribution line says who made the image and under which terms', () => {
  const page = 'https://example.org/7';
  const full = attributionOf(image({ license: { id: 'CC-BY-4.0', url: 'https://example.org/licence' } }), 'Example', page, texts, 'Ada');
  assert.deepEqual(full, {
    text: 'Example · May 4, 2026 · Ada · CC-BY-4.0',
    parts: [
      { kind: 'provider', text: 'Example', url: 'https://example.org/7' },
      { kind: 'date', text: 'May 4, 2026' },
      { kind: 'contributor', text: 'Ada' },
      { kind: 'license', text: 'CC-BY-4.0', url: 'https://example.org/licence' },
    ],
  });
  assert.equal(attributionOf(image({ attribution: 'City', contributor: { name: 'Bo' }, license: { name: 'Open', id: 'o' } }), 'Example', page, texts, 'Ada').text, 'City · May 4, 2026 · Bo · Open');
  assert.deepEqual(attributionOf(null, 'Example', null, texts), { text: 'Example', parts: [{ kind: 'provider', text: 'Example' }] });
});

test('only https addresses become links', () => {
  const { parts } = attributionOf(image({ license: { name: 'Odd', url: 'javascript:alert(1)' } }), 'A', 'http://example.org/', texts);
  assert.ok(parts.every((part) => !('url' in part)));
});
