import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ViewerOptions } from '../../../src/types/index.ts';
import { Viewer } from '../../../src/viewer/viewer.ts';
import { FakeElement } from '../../helpers/dom.ts';

const refused = (options: unknown): void =>
  assert.throws(() => new Viewer(options as ViewerOptions), { name: 'ViewerError', code: 'invalid_options' }, JSON.stringify(options));

test('a viewer needs one element', () => {
  for (const options of [undefined, null, {}, { container: 'nowhere' }, { container: {} }, { host: null }, { container: null }]) refused(options);
  refused({ container: new FakeElement({}, null) });
});

test('an image or a target that can never be one is refused before anything else', () => {
  const container = new FakeElement({}, {});
  for (const wrong of [{ image: '' }, { image: {} }, { image: 1.5 }, { image: null }, { target: {} }, { target: [] }, { target: { lngLat: [29] } }, { target: { lngLat: [0, 91] } }, { target: { sequenceId: 's', position: -1 } }, { target: { sequenceId: 's', legacyIndex: 0 } }]) {
    refused({ container, ...wrong });
  }
});

test('an element that takes no shadow root is refused', () => {
  const host = Object.assign(new FakeElement({}, { document: {} }), { attachShadow: () => { throw new Error('NotSupportedError'); } });
  refused({ host });
});
