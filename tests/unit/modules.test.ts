import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CustomLayer, Marker, Overlay } from '../../src/core/scene/items.ts';
import { defineElement, MapilioViewerElement } from '../../src/element/element.ts';
import { EMBED_EVENTS, EMBED_METHODS, PROTOCOL_MARK, PROTOCOL_VERSION } from '../../src/embed/protocol.ts';
import { en } from '../../src/locales/en.ts';
import turkish, { tr } from '../../src/locales/tr.ts';
import { Box } from '../../src/overlays/box.ts';
import { DetectionsLayer } from '../../src/overlays/detections.ts';
import { GeoJsonLayer } from '../../src/overlays/geojson.ts';
import { Polygon } from '../../src/overlays/polygon.ts';
import { Polyline } from '../../src/overlays/polyline.ts';
import type { EmbedEvent, EmbedMethod } from '../../src/types/index.ts';

const modules: Record<string, string[]> = {
  'core/viewer.ts': ['CoreViewer', 'internals'],
  'core/load/imageloader.ts': ['createImageLoader'],
  'core/input/input.ts': ['createInput'],
  'core/scene/stage.ts': ['createStage'],
  'core/scene/items.ts': ['CustomLayer', 'Marker', 'Overlay', 'SLACK', 'dot', 'strokes', 'write'],
  'overlays/box.ts': ['Box'],
  'overlays/polygon.ts': ['Polygon'],
  'overlays/polyline.ts': ['Polyline'],
  'overlays/geojson.ts': ['GeoJsonLayer'],
  'overlays/detections.ts': ['DetectionsLayer'],
  'nav/graph.ts': ['bindGraph', 'createClientGraph', 'graphOf'],
  'nav/controller.ts': ['createNavigator'],
  'data/provider.ts': ['withClientGraph'],
  'data/mapilio/provider.ts': ['mapilio'],
  'data/api/provider.ts': ['mapilioApi'],
  'data/static/provider.ts': ['staticProvider'],
  'data/stac/provider.ts': ['stac'],
  'viewer/viewer.ts': ['Viewer'],
  'ui/ui.ts': ['mountUi'],
  'element/element.ts': ['MapilioViewerElement', 'defineElement'],
  'react/index.ts': ['MapilioViewer'],
  'embed/protocol.ts': ['EMBED_EVENTS', 'EMBED_METHODS', 'PROTOCOL_MARK', 'PROTOCOL_VERSION', 'createParamsCheck', 'needsSubscription', 'randomId', 'readMessage', 'writeMessage'],
  'embed/bridge.ts': ['openBridge'],
  'embed/page/page.ts': ['startPage'],
  'embed/client.ts': ['connectEmbed', 'createEmbed'],
  'embed/frame.ts': ['createFrameEndpoint'],
  'map/adapter.ts': ['attachMap'],
  'map/cone.ts': ['drawSight'],
  'locales/tr.ts': ['default', 'tr'],
};

for (const [path, names] of Object.entries(modules)) {
  test(`${path} loads without a DOM and exports its names`, async () => {
    for (const name of ['window', 'document', 'HTMLElement', 'customElements']) assert.equal(name in globalThis, false);
    const module: object = await import(new URL(`../../src/${path}`, import.meta.url).href);
    assert.deepEqual(Object.keys(module).sort(), names);
  });
}

test('the overlay classes extend the published base', () => {
  for (const Class of [Marker, CustomLayer, Box, Polygon, Polyline, GeoJsonLayer, DetectionsLayer]) {
    assert.ok(Class.prototype instanceof Overlay);
  }
});

test('the element is registered once, and only where there are custom elements', (t) => {
  assert.doesNotThrow(defineElement);
  const defined = new Map<string, unknown>();
  Object.defineProperty(globalThis, 'customElements', {
    configurable: true,
    value: { get: (name: string) => defined.get(name), define: (name: string, Class: unknown) => defined.set(name, Class) },
  });
  t.after(() => Reflect.deleteProperty(globalThis, 'customElements'));
  defineElement();
  assert.deepEqual([...defined], [['mapilio-viewer', MapilioViewerElement]]);
  const other = class {};
  defined.set('mapilio-viewer', other);
  defineElement();
  assert.equal(defined.get('mapilio-viewer'), other);
});

test('the protocol lists every method and event', () => {
  const methods: Record<EmbedMethod, true> = {
    moveTo: true,
    step: true,
    start: true,
    getImage: true,
    getLinks: true,
    getAlternates: true,
    getView: true,
    setView: true,
    lookAt: true,
    zoomIn: true,
    zoomOut: true,
    play: true,
    pause: true,
    getPlayback: true,
    getQuality: true,
    getState: true,
    getPermalink: true,
    setOptions: true,
    setFullscreen: true,
    subscribe: true,
    unsubscribe: true,
  };
  const events: Record<EmbedEvent, true> = {
    image: true,
    error: true,
    load: true,
    view: true,
    links: true,
    alternates: true,
    sequence: true,
    navigate: true,
    playback: true,
    quality: true,
    sceneclick: true,
    fullscreen: true,
    link: true,
    share: true,
    fullscreenrequest: true,
  };
  assert.deepEqual([...EMBED_METHODS].sort(), Object.keys(methods).sort());
  assert.deepEqual([...EMBED_EVENTS].sort(), Object.keys(events).sort());
  assert.equal(PROTOCOL_MARK, 'viewer');
  assert.equal(PROTOCOL_VERSION, 1);
});

test('the Turkish table has every key', () => {
  assert.equal(turkish, tr);
  assert.deepEqual(Object.keys(tr), Object.keys(en));
});
