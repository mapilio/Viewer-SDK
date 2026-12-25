import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SceneHost } from '../../../src/core/internal.ts';
import { DetectionsLayer } from '../../../src/overlays/detections.ts';
import { GeoJsonLayer } from '../../../src/overlays/geojson.ts';
import { within } from '../../../src/overlays/shapes.ts';
import { fromLocal, localFrame } from '../../../src/shared/local.ts';
import type { Detection, DrawFrame, GeoJsonObject } from '../../../src/types/index.ts';
import { frameOf, HERE, recorder, towardsPano } from '../core/scene/dom.ts';
import type { Call } from '../core/scene/dom.ts';

const middle = { x: 480, y: 270 };

const found = (key: string, box: Detection['box'], more: Partial<Detection> = {}): Detection => ({ key, class: `class-${key}`, box, ...more });

const host = (more: Partial<SceneHost> = {}): SceneHost => ({
  remove() {},
  invalidate() {},
  setView: () => Promise.resolve(),
  getImageId: () => 'a',
  towards: towardsPano,
  ...more,
});

function draw(layer: DetectionsLayer | GeoJsonLayer, frame: DrawFrame = frameOf({ bearingAccuracy: 'exact' })): Call[] {
  const calls: Call[] = [];
  layer.draw(recorder(calls), frame);
  return calls;
}

const texts = (calls: Call[]): unknown[] => calls.flatMap(([name, value]) => (name === 'fillText' ? [value] : []));
const keys = (layer: DetectionsLayer | GeoJsonLayer): string[] => layer.mirror()?.items?.map(({ key }) => key) ?? [];

const turns = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await Promise.resolve();
};

test('detections are drawn for the image they belong to, with their names', () => {
  const layer = new DetectionsLayer({ labels: { 'class-1': 'Stop sign' }, minScore: 0.3, filter: ({ key }) => key !== '4' });
  layer.attach(host());
  layer.setData('a', [found('1', [0.45, 0.45, 0.5, 0.5], { score: 0.9 }), found('2', [0.52, 0.45, 0.57, 0.5]), found('3', [0.4, 0.4, 0.5, 0.5], { score: 0.1 }), found('4', [0.4, 0.4, 0.5, 0.5])]);
  assert.deepEqual(texts(draw(layer)).sort(), ['Stop sign', 'class-2']);
  assert.deepEqual(layer.mirror()?.items, [{ key: '1', label: 'Stop sign' }, { key: '2', label: 'class-2' }]);
  assert.deepEqual(draw(layer, frameOf({}, { imageId: 'b' })), []);
  assert.equal(layer.mirror(), null);
});

test('the smallest detection near the pointer is hit', () => {
  const layer = new DetectionsLayer();
  layer.attach(host());
  const [large, small] = [found('large', [0.4, 0.4, 0.6, 0.6]), found('small', [0.495, 0.49, 0.505, 0.51])];
  layer.setData('a', [small, large]);
  draw(layer);
  assert.equal(layer.hitTest(middle), small);
  assert.equal(layer.hitTest({ x: 560, y: 270 }), large);
  assert.equal(layer.hitTest({ x: 900, y: 270 }), null);
  assert.deepEqual(layer.locate('large')?.detail, large);
});

test('each detection can have a style of its own', () => {
  const layer = new DetectionsLayer({ style: ({ class: name }) => ({ stroke: name === 'class-1' ? 'red' : 'green' }) });
  layer.attach(host());
  layer.setData('a', [found('1', [0.4, 0.45, 0.45, 0.55]), found('2', [0.55, 0.45, 0.6, 0.55])]);
  const inks = new Set(draw(layer).flatMap(([name, color]) => (name === 'ink' ? [color] : [])));
  assert.ok(inks.has('red') && inks.has('green'));
  layer.setStyle({ stroke: 'blue' });
  assert.ok(!draw(layer).some(([name, color]) => name === 'ink' && (color === 'red' || color === 'green')));
});

test('a function of the page that fails for one shape spoils neither the others nor the console', (t) => {
  const { mock } = t.mock.method(console, 'error', () => {});
  const fail = (name: unknown): never => {
    throw new Error(`No answer for ${name}`);
  };
  const layer = new DetectionsLayer({
    style: ({ key }) => (key === '1' ? fail(key) : key === '2' ? (null as never) : { stroke: 'red' }),
    labels: (name) => (name === 'class-1' ? fail(name) : name.toUpperCase()),
    filter: ({ key }) => (key === '4' ? fail(key) : true),
  });
  layer.attach(host());
  layer.setData('a', ['1', '2', '3', '4'].map((key, i) => found(key, [0.35 + i / 10, 0.45, 0.4 + i / 10, 0.55])));
  assert.ok(draw(layer).some(([name, color]) => name === 'ink' && color === 'red'));
  assert.deepEqual(layer.mirror()!.items, [{ key: '1', label: 'class-1' }, { key: '2', label: 'CLASS-2' }, { key: '3', label: 'CLASS-3' }]);
  draw(layer);
  assert.equal(mock.callCount(), 1);

  const town = new GeoJsonLayer({ geojson: { type: 'Point', coordinates: metres(0, 10) } as never, featureLabel: fail, style: fail, label: 'Town' });
  town.attach(host());
  draw(town);
  assert.deepEqual(town.mirror()!.items!.map(({ label }) => label), ['Town']);
  assert.equal(mock.callCount(), 2);
});

test('a small detection is an icon, a smaller one a dot, and crowded ones are counted', () => {
  const picture = {} as CanvasImageSource;
  const layer = new DetectionsLayer({ icon: (name) => (name === 'class-none' ? null : picture) });
  layer.attach(host());
  const at = (key: string, u: number, size: number): Detection => found(key, [u, 0.5, u + size, 0.5 + size]);
  layer.setData('a', [at('icon', 0.5, 0.01), at('beside', 0.501, 0.009), at('dot', 0.55, 0.001), at('none', 0.45, 0.01)]);
  const calls = draw(layer);
  assert.equal(calls.filter(([name]) => name === 'drawImage').length, 1);
  assert.equal(calls.filter(([name]) => name === 'closePath').length, 1);
  assert.ok(texts(calls).includes('+1'));
  assert.deepEqual(keys(layer), ['icon', 'beside', 'dot', 'none']);
});

test('the provider is asked once per image, and a late answer for another image is dropped', async () => {
  const answers = new Map<string, (list: Detection[]) => void>();
  const signals: AbortSignal[] = [];
  let frames = 0;
  const layer = new DetectionsLayer();
  layer.attach(host());
  draw(layer);
  layer.attach(
    host({
      invalidate: () => void frames++,
      getDetections: (id, options) => {
        signals.push(options!.signal!);
        return new Promise((resolve) => answers.set(id, resolve));
      },
    }),
  );
  const [a, b] = [frameOf(), frameOf({}, { imageId: 'b' })];
  draw(layer, a);
  draw(layer, a);
  assert.deepEqual([...answers.keys()], ['a']);
  draw(layer, b);
  assert.deepEqual(signals.map(({ aborted }) => aborted), [true, false]);
  answers.get('a')!([found('late', [0.4, 0.4, 0.6, 0.6])]);
  await turns();
  assert.equal(frames, 0);
  assert.deepEqual(draw(layer, b), []);
  answers.get('b')!([found('right', [0.4, 0.4, 0.6, 0.6])]);
  await turns();
  assert.equal(frames, 1);
  assert.deepEqual(texts(draw(layer, b)), ['class-right']);
  layer.attach(null);
});

test('a failed answer leaves the picture as it is, and own data goes before that of the provider', async () => {
  let asked = 0;
  const getDetections = (): Promise<Detection[]> => {
    asked++;
    return Promise.reject(new Error('No'));
  };
  const layer = new DetectionsLayer();
  layer.attach(host({ getDetections }));
  draw(layer);
  await turns();
  draw(layer);
  assert.equal(asked, 1);
  layer.setData('b', [found('own', [0.4, 0.4, 0.6, 0.6])]);
  draw(layer, frameOf({}, { imageId: 'b' }));
  assert.deepEqual(keys(layer), ['own']);
  const manual = new DetectionsLayer({ source: 'manual' });
  manual.attach(host({ getDetections }));
  draw(manual);
  assert.equal(asked, 1);
});

test('highlight() turns the view, at once or when the detection is known', () => {
  const views: number[] = [];
  const layer = new DetectionsLayer();
  layer.attach(host({ setView: ({ bearing }) => Promise.resolve(void views.push(Math.round(bearing!))) }));
  layer.highlight('2');
  draw(layer);
  assert.deepEqual(views, []);
  layer.setData('a', [found('1', [0.45, 0.45, 0.5, 0.5]), found('2', [0.7, 0.45, 0.8, 0.5])]);
  draw(layer);
  draw(layer);
  assert.deepEqual(views, [90]);
  layer.highlight('1');
  assert.equal(views.length, 2);
  const widths = (): unknown[] => draw(layer).flatMap(([name, , width]) => (name === 'ink' && width !== 1 && width !== 4 ? [width] : []));
  assert.deepEqual(widths(), [6.5, 4].filter((width) => width !== 4));
  layer.highlight(null);
  assert.equal(views.length, 2);
  assert.deepEqual(widths(), [4.5, 2]);
});

const frame = localFrame(HERE);
const metres = (east: number, north: number): [number, number] => fromLocal(frame, east, north);

test('the part of a line near the camera', () => {
  const [from, to] = within([-100, 30], [100, 30], 50)!;
  assert.ok(Math.abs(from - 0.3) < 1e-9 && Math.abs(to - 0.7) < 1e-9);
  assert.equal(within([-100, 60], [100, 60], 50), null);
  assert.deepEqual(within([-10, 0], [10, 0], 50), [0, 1]);
  assert.equal(within([60, 0], [90, 0], 50), null);
});

const town: GeoJsonObject = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', id: 'tree', geometry: { type: 'Point', coordinates: [...metres(0, 10), 900] }, properties: { name: 'Tree' } },
    { type: 'Feature', geometry: { type: 'MultiPoint', coordinates: [metres(3, 10), metres(0, 100)] }, properties: null },
    { type: 'Feature', geometry: { type: 'LineString', coordinates: [metres(-500, 20), metres(500, 20)] }, properties: null },
    { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[metres(-3, 12), metres(3, 12), metres(3, 18), metres(-3, 18), metres(-3, 12)]] }, properties: null },
    { type: 'Feature', geometry: null, properties: null },
    { type: 'Feature', geometry: { type: 'GeometryCollection', coordinates: null, geometries: [{ type: 'Point', coordinates: metres(-3, 10) }] } as never, properties: null },
  ],
};

test('features near the camera are drawn on the ground', () => {
  const layer = new GeoJsonLayer({ geojson: town, featureLabel: ({ properties }) => (properties?.name as string) ?? null, style: ({ id }) => ({ stroke: id ? 'green' : 'grey' }), label: 'Town' });
  layer.attach(host());
  const calls = draw(layer);
  assert.deepEqual(layer.mirror(), {
    label: 'Town',
    items: [
      { key: 'tree.0', label: 'Tree' },
      { key: '1.0', label: 'Town' },
      { key: '2.0', label: 'Town' },
      { key: '3.0', label: 'Town' },
      { key: '5.0', label: 'Town' },
    ],
  });
  assert.deepEqual(texts(calls), ['Tree']);
  assert.ok(calls.some(([name, color]) => name === 'ink' && color === 'green'));
  const [x, y, width, height] = layer.locate('tree.0')!.box!;
  assert.ok(Math.abs(x + width / 2 - 480) < 0.01);
  assert.ok(Math.abs(y + height / 2 - (270 + 480 * 0.2)) < 0.1);
  assert.equal(layer.hitTest({ x: 480, y: y + height / 2 }), town.features![0]);
});

test('the map is only shown where the pose is good enough', () => {
  const layer = new GeoJsonLayer({ geojson: town });
  layer.attach(host());
  assert.deepEqual(draw(layer, frameOf()), []);
  assert.equal(layer.mirror(), null);
});

test('a feature or a geometry alone is data as well, and new data takes the place of the old', () => {
  const layer = new GeoJsonLayer({ geojson: town.features![0] as unknown as GeoJsonObject, maxDistance: 20 });
  layer.attach(host());
  draw(layer);
  assert.deepEqual(keys(layer), ['tree.0']);
  layer.setData({ type: 'Point', coordinates: metres(0, 15) });
  draw(layer);
  assert.deepEqual(keys(layer), ['0.0']);
  layer.setData({ type: 'Point', coordinates: metres(0, 25) });
  draw(layer);
  assert.deepEqual(keys(layer), []);
});

const crowd = (...list: Detection[]) => {
  const layer = new DetectionsLayer({ source: 'manual' });
  layer.attach(host());
  layer.setData('a', list);
  draw(layer);
  return { layer, first: (): string => list.find(({ key }) => layer.hitTest(middle) === layer.locate(key)?.detail)!.key };
};

const speck = (key: string, more: Partial<Detection> = {}): Detection => found(key, [0.4995, 0.4995, 0.5005, 0.5005], more);

test('of detections in one place the selected one shows, then the hovered one, then the one with the highest score', () => {
  const [low, high, other] = [speck('low', { score: 0.2 }), speck('high', { score: 0.9 }), speck('other', { score: 0.5 })];
  const { layer, first } = crowd(low, high, other);
  assert.equal(first(), 'high');
  layer.mark({ detail: other });
  draw(layer);
  assert.equal(first(), 'other');
  layer.highlight('low');
  assert.deepEqual(texts(draw(layer)), ['+2']);
  assert.equal(first(), 'low');
  layer.highlight(null);
  layer.mark(null);
  draw(layer);
  assert.equal(first(), 'high');
});

test('of labels in one place that of the better score is written, then that of the larger box', () => {
  const labels = (one: Partial<Detection>, two: Partial<Detection>): unknown[] => {
    const layer = new DetectionsLayer({ source: 'manual' });
    layer.attach(host());
    layer.setData('a', [found('small', [0.45, 0.45, 0.5, 0.55], one), found('large', [0.45, 0.45, 0.52, 0.55], two)]);
    return texts(draw(layer));
  };
  assert.deepEqual(labels({}, {}), ['class-large']);
  assert.deepEqual(labels({ score: 0.9 }, { score: 0.3 }), ['class-small']);
});

test('nothing is written and nothing makes room while the view moves', () => {
  const { layer } = crowd(speck('one'), speck('two'), found('named', [0.4, 0.4, 0.45, 0.45]));
  const calls = draw(layer, frameOf({}, { moving: true }));
  assert.deepEqual(texts(calls), []);
  assert.equal(calls.filter(([name]) => name === 'arc').length, 2);
  assert.deepEqual(texts(draw(layer)).sort(), ['+1', 'class-named']);
});

test('a detection that made room is found at the one that stands for it', () => {
  const { layer } = crowd(speck('one', { score: 0.9 }), speck('two', { score: 0.1 }));
  assert.deepEqual(layer.locate('two')!.box, layer.locate('one')!.box);
  assert.equal((layer.locate('two')!.detail as Detection).key, 'two');
});

test('data that means no place is left out and told about once', async (t) => {
  const failed = t.mock.method(console, 'error', () => {});
  const good = found('good', [0.45, 0.45, 0.55, 0.55]);
  const bad = [null, [0.1, 0.2, 0.3], [0.1, 0.2, NaN, 0.4]].map((box, i) => found(`bad ${i}`, box as never));
  const manual = new DetectionsLayer();
  manual.attach(host({ getDetections: () => Promise.resolve([...bad, good]) }));
  manual.setData('a', [good, ...bad]);
  for (let i = 0; i < 3; i++) draw(manual);
  assert.deepEqual(keys(manual), ['good']);
  assert.equal(failed.mock.callCount(), 3);
  draw(manual, frameOf({}, { imageId: 'b' }));
  await turns();
  draw(manual, frameOf({}, { imageId: 'b' }));
  assert.deepEqual(keys(manual), ['good']);
  assert.equal(failed.mock.callCount(), 6);

  const geometry = (type: string, coordinates: unknown) => ({ type: 'Feature', geometry: { type, coordinates }, properties: null });
  const features = [geometry('Point', null), geometry('Point', []), geometry('LineString', [[1, 'x']]), null, geometry('Polygon', null), geometry('Point', metres(0, 10))];
  const layer = new GeoJsonLayer({ geojson: { type: 'FeatureCollection', features } as never });
  layer.attach(host());
  for (let i = 0; i < 3; i++) draw(layer);
  assert.deepEqual(keys(layer), ['5.0']);
  assert.equal(failed.mock.callCount(), 11);
});

test('a layer that was taken out can be told what to highlight when it comes back', () => {
  const views: unknown[] = [];
  const { layer } = crowd(found('1', [0.7, 0.45, 0.8, 0.5]));
  layer.attach(null);
  layer.highlight('1');
  assert.equal(layer.mirror(), null);
  layer.attach(host({ setView: (view) => Promise.resolve(void views.push(view)) }));
  draw(layer);
  assert.equal(views.length, 1);
});
