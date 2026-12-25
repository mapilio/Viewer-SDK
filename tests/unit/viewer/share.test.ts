import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ViewerWindow } from '../../../src/shared/env.ts';
import { parseUrlState } from '../../../src/shared/urlstate.ts';
import type { ViewerState } from '../../../src/types/index.ts';
import { canOpen, permalink, shareLink, shareWay } from '../../../src/viewer/share.ts';

const state = (more: Partial<ViewerState> = {}): ViewerState => ({
  imageId: '42', bearing: 359.96, pitch: -3.21, fov: 99.99, lngLat: [29, 41], sequenceId: null, position: null, count: null, playing: false, fullscreen: false, motion: false, ...more,
});

function page(href: string, { framed = false, navigator = {}, features }: { framed?: boolean; navigator?: object; features?: string[] } = {}): ViewerWindow {
  const win = {
    location: { href },
    navigator,
    document: { baseURI: 'https://parent.example/dir/', ...(features && { featurePolicy: { allowsFeature: (name: string) => features.includes(name) } }) },
    frameElement: null,
    origin: 'https://host.example',
  };
  return Object.assign(win, { parent: framed ? {} : win }) as unknown as ViewerWindow;
}

test('a link carries the image and the view next to what the page has in its address', () => {
  assert.equal(permalink(page('https://host.example/map?layer=a&bearing=5#top'), state()), 'https://host.example/map?layer=a&bearing=0&image=42&pitch=-3.2&fov=100#top');
  assert.equal(permalink(page('https://host.example/map?x=1'), state(), 'https://other.example/v'), 'https://other.example/v?image=42&bearing=0&pitch=-3.2&fov=100');
  assert.equal(permalink(page('https://host.example/map?x=1'), state({ imageId: null }), '/v'), 'https://host.example/v?bearing=0&pitch=-3.2&fov=100');
});

test('a link opens with the view it was made for', () => {
  const link = permalink(page('https://host.example/map?lookat-lnglat=-29.99,44.99&lookat-latlng=1,2&heading=77&origin=https%3A%2F%2Fa.example&cid=c'), state({ bearing: 300 }));
  assert.equal(new URL(link).searchParams.get('origin'), null);
  assert.equal(new URL(link).searchParams.get('cid'), 'c');
  const { view, lookAt, target } = parseUrlState(new URL(link).search);
  assert.deepEqual([view, lookAt, target], [{ bearing: 300, pitch: -3.2, fov: 100 }, undefined, '42']);
  assert.equal(permalink(page('https://host.example/'), state(), 'https://other.example/v?lookat-lnglat=1,2&origin=x'), 'https://other.example/v?origin=x&image=42&bearing=0&pitch=-3.2&fov=100');
});

test('a link from inside a frame leaves out what belongs to the visit', () => {
  const href = 'https://host.example/embed/?api=1&origin=https%3A%2F%2Fa.example&cid=c&theme=dark&lookat-lnglat=1,2';
  assert.equal(permalink(page(href, { framed: true }), state()), 'https://host.example/embed/?theme=dark&image=42&bearing=0&pitch=-3.2&fov=100');
  assert.equal(permalink(page(href), state()), 'https://host.example/embed/?api=1&cid=c&theme=dark&image=42&bearing=0&pitch=-3.2&fov=100');
  assert.doesNotMatch(permalink(page(`${href}&bridge=rn`), state()), /origin=|bridge=|cid=/);
  assert.match(permalink(page('about:blank', { framed: true }), state()), /^https:\/\/parent\.example\/dir\/\?image=42/);
});

const DATA = { url: 'https://a.example/', title: 't', text: 'x' };
const named = (name: string): Error => Object.assign(new Error(name), { name });

test('the share sheet comes first, the clipboard after it', async () => {
  const shared: unknown[] = [];
  const copied: string[] = [];
  const clipboard = { writeText: async (text: string) => void copied.push(text) };
  const share = async (data: unknown): Promise<void> => void shared.push(data);
  const both = page('https://a.example/', { navigator: { share, clipboard } });
  assert.equal(shareWay(both), 'native');
  assert.equal(await shareLink(both, DATA), 'shared');
  assert.deepEqual(shared, [DATA]);
  const refused = page('https://a.example/', { navigator: { clipboard, share: () => Promise.reject(named('NotAllowedError')) } });
  assert.equal(await shareLink(refused, DATA), 'copied');
  const without = page('https://a.example/', { navigator: { clipboard } });
  assert.equal(shareWay(without), 'clipboard');
  assert.equal(await shareLink(without, DATA), 'copied');
  assert.deepEqual(copied, [DATA.url, DATA.url]);
});

test('a dismissed sheet is an answer, nothing to share with is an error', async () => {
  const dismissed = page('https://a.example/', { navigator: { share: () => Promise.reject(named('AbortError')) } });
  assert.equal(await shareLink(dismissed, DATA), 'cancelled');
  assert.equal(shareWay(page('https://a.example/')), 'none');
  await assert.rejects(shareLink(page('https://a.example/'), DATA), { code: 'unsupported' });
  const closed = page('https://a.example/', { navigator: { share: () => {}, clipboard: {} }, features: [] });
  assert.equal(shareWay(closed), 'none');
  assert.equal(shareWay(page('https://a.example/', { navigator: { share: () => {}, clipboard: {} }, features: ['clipboard-write'] })), 'clipboard');
});

test('a picture goes along where the sheet takes files', async () => {
  const shared: unknown[] = [];
  const share = async (data: unknown): Promise<void> => void shared.push(data);
  const files = [new File(['x'], 'photo.jpg')];
  await shareLink(page('https://a.example/', { navigator: { share, canShare: () => true } }), DATA, files);
  await shareLink(page('https://a.example/', { navigator: { share, canShare: () => false } }), DATA, files);
  assert.deepEqual(shared, [{ ...DATA, files }, DATA]);
});

test('a sandbox can forbid new pages', () => {
  const inside = (sandbox: string | null): ViewerWindow =>
    ({ ...page('https://a.example/', { framed: true }), frameElement: { hasAttribute: () => sandbox !== null, getAttribute: () => sandbox } }) as unknown as ViewerWindow;
  assert.equal(canOpen(page('https://a.example/')), true);
  assert.equal(canOpen(page('https://a.example/', { framed: true })), true);
  assert.equal(canOpen(inside(null)), true);
  assert.equal(canOpen(inside('allow-scripts allow-same-origin')), false);
  assert.equal(canOpen(inside('allow-scripts allow-popups')), true);
  assert.equal(canOpen(inside('allow-popups-to-escape-sandbox')), false);
  assert.equal(canOpen({ ...page('about:srcdoc', { framed: true }), origin: 'null' } as ViewerWindow), false);
});

test('nobody looks for the element of a frame in a page of another origin', () => {
  const framed = page('https://a.example/', { framed: true });
  let asked = 0;
  const under = (parent: string): ViewerWindow =>
    Object.defineProperty({ ...framed, origin: 'https://a.example', location: { ...framed.location, ancestorOrigins: [parent] } }, 'frameElement', { get: () => (asked++, null) }) as unknown as ViewerWindow;
  assert.equal(canOpen(under('https://host.example')), true);
  assert.equal(asked, 0);
  assert.equal(canOpen(under('https://a.example')), true);
  assert.equal(asked, 1);
});
