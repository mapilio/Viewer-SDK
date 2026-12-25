import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { MapilioViewer } from '../../../src/react/index.ts';

test('a server renders the wrapper and the children, and no option as an attribute', () => {
  const props = { className: 'street', image: 'a', theme: 'dark', lang: 'tr', style: { height: 300 }, onImage: () => assert.fail() } as const;
  const child = createElement('a', { href: '/street' }, 'Street photo');
  assert.equal(
    renderToStaticMarkup(createElement(MapilioViewer, props, child)),
    '<div class="street" style="height:300px"><a href="/street">Street photo</a></div>',
  );
});

test('rendering on a server warns about nothing', (t) => {
  const warn = t.mock.method(console, 'error', () => {});
  renderToString(createElement(MapilioViewer, { image: 'a', ref: { current: null } }));
  assert.equal(warn.mock.callCount(), 0);
});

test('the JSX runtime is not used', () => {
  const source = readFileSync(new URL('../../../src/react/index.ts', import.meta.url), 'utf8');
  assert.deepEqual([...source.matchAll(/from '(react[^']*)'/g)].map(([, name]) => name), ['react', 'react']);
});
