import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<div id="street"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
const events = ['Event', 'CustomEvent', 'EventTarget', 'AbortController', 'AbortSignal'];
const replaced = new Set(['window', 'self', 'navigator', 'Blob', ...events]);
for (const name of Object.getOwnPropertyNames(window)) {
  if (name in globalThis && !replaced.has(name)) continue;
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: window[name] });
}

const { Viewer } = await import('@mapilio/viewer');
const { CoreViewer } = await import('@mapilio/viewer/core');
const container = document.getElementById('street');

for (const Class of [Viewer, CoreViewer]) {
  const first = new Class({ container });
  first.destroy();
  assert.equal(container.childElementCount, 0);

  const second = new Class({ container: 'street' });
  await second.ready;
  assert.equal(second.getImage(), null);
  assert.equal(container.childElementCount, 1);
  second.destroy();
  second.destroy();
  assert.equal(container.childElementCount, 0);
}

window.close();
