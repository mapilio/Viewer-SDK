import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ImageLoader, SceneHost, SceneItem, Stage, StageHit, TextureStore, TileRef } from '../../../src/core/internal.ts';
import * as core from '../../../src/core/internal.ts';
import type { ClientGraph, NavHost } from '../../../src/nav/internal.ts';
import * as nav from '../../../src/nav/internal.ts';
import { en } from '../../../src/locales/en.ts';
import { createI18n } from '../../../src/shared/i18n.ts';
import type { DrawFrame, ImageNode, Overlay, OverlayStyle } from '../../../src/types/index.ts';

test('the contracts have no runtime part', () => {
  assert.deepEqual(Object.keys(core), []);
  assert.deepEqual(Object.keys(nav), []);
});

test('an overlay can be a scene item at the same time', () => {
  class Dot implements Overlay, SceneItem {
    readonly id = 'dot';
    drawn = 0;
    private _host: SceneHost | null = null;
    draw(_ctx: CanvasRenderingContext2D, _frame: DrawFrame): void {
      this.drawn++;
    }
    mirror(): { label: string } {
      return { label: 'Dot' };
    }
    setVisible(_visible: boolean): this {
      return this;
    }
    setStyle(_style: OverlayStyle): this {
      return this;
    }
    attach(host: SceneHost | null): void {
      this._host = host;
    }
    remove(): void {
      this._host?.remove(this);
    }
  }
  const items: SceneItem[] = [];
  const stage: Pick<Stage, 'add'> = { add: (item) => void items.push(item) };
  const dot = new Dot();
  stage.add(dot);
  assert.deepEqual(items, [dot]);
  assert.equal(items[0]?.mirror?.()?.label, 'Dot');

  const host: SceneHost = {
    remove: (item) => {
      items.splice(items.findIndex((other) => other === item), 1);
      item.attach?.(null);
    },
    invalidate() {},
    setView: () => Promise.resolve(),
  };
  dot.attach(host);
  dot.remove();
  dot.remove();
  assert.deepEqual(items, []);
});

test('the wanted tiles can be handed back to the store', () => {
  const uploaded: TileRef[] = [];
  const tiles: readonly TileRef[] = [{ level: 1, col: 2, row: 0 }];
  const store: Pick<TextureStore, 'wanted' | 'uploadTile'> = {
    wanted: () => ({ tiles, limited: false, steady: true }),
    uploadTile: (_key, tile) => uploaded.push(tile) > 0,
  };
  for (const tile of store.wanted('a').tiles) assert.ok(store.uploadTile('a', tile, {} as ImageBitmap));
  assert.deepEqual(uploaded, tiles);
});

test('the loader takes an image node as it is', () => {
  const load = (node: ImageNode, loader: Pick<ImageLoader, 'load'>) => loader.load(node, 0);
  const node = { id: 'image-1' } as ImageNode;
  let seen: unknown;
  load(node, {
    load(image) {
      seen = image;
      return Promise.resolve({ width: 2, height: 1 });
    },
  });
  assert.equal(seen, node);
});

test('a graph tells links that are not computed from links that do not exist', () => {
  const graph: Pick<ClientGraph, 'links'> = { links: (id) => (id === 'loaded' ? { links: [], alternates: [] } : null) };
  assert.deepEqual(graph.links('loaded')?.links, []);
  assert.equal(graph.links('elsewhere'), null);
});

test('a mirror button leads to the same facts as a click', () => {
  let press!: Parameters<Stage['onActivate']>[0];
  const stage: Pick<Stage, 'hitTest' | 'onActivate'> = {
    hitTest: () => ({ item: { id: 'next', bearing: 90, label: 'Go forward' }, detail: null }),
    onActivate: (cb) => {
      press = cb;
      return () => {};
    },
  };
  const hits: StageHit[] = [];
  stage.onActivate((hit) => hits.push(hit));
  press({ ...stage.hitTest(0, 0)!, point: { x: 4, y: 5 } });
  assert.deepEqual(hits, [{ item: { id: 'next', bearing: 90, label: 'Go forward' }, detail: null, point: { x: 4, y: 5 } }]);
});

test('the navigator can ask for a text with numbers in it', () => {
  const texts = createI18n({ catalogues: { en } });
  const host: Pick<NavHost, 'format'> = { format: texts.text };
  assert.equal(host.format('Photo.Position', { position: 3, count: 1200 }), 'photo 3 of 1,200');
});
