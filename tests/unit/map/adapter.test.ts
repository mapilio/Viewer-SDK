import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attachMap } from '../../../src/map/adapter.ts';
import { viewerError } from '../../../src/shared/errors.ts';
import { metresBetween } from '../../../src/shared/local.ts';
import type { LngLat, MapAdapterOptions, MapLike, ViewerEventMap } from '../../../src/types/index.ts';
import { sequence } from '../../fixtures/town.ts';
import { MockViewer } from '../../helpers/mock-viewer.ts';
import { mockProvider } from '../../helpers/mock-world.ts';
import { FakeMap } from './fake-map.ts';

const DRIVE = sequence('main-east').points.map(({ id }) => String(id));
const STYLE = ['background', 'road', 'label'];

const task = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

const reported = (viewer: MockViewer): Promise<unknown> => new Promise((resolve) => viewer.once('view', resolve));

async function setUp(options?: MapAdapterOptions, map = new FakeMap(), image: string | undefined = DRIVE[3]) {
  const viewer = new MockViewer({ image });
  while (!viewer.getImage()) await task();
  const adapter = attachMap(viewer, map, options);
  const own = () => map.ids.filter((id) => !STYLE.includes(id));
  const camera = () => [...map.sources].find(([id]) => id.endsWith('-camera'))![1].data!.features;
  const place = (): LngLat => viewer.getImage()!.lngLat;
  return { viewer, map, adapter, own, camera, place };
}

const tail = (ids: string[]): string[] => ids.map((id) => id.replace(/^.*-\d+-/, ''));

test('the camera is on the map from the start and turns with the view', async () => {
  const { viewer, own, camera, place } = await setUp();
  assert.deepEqual(tail(own()), ['cone', 'dot']);
  assert.deepEqual(camera()[1]!.geometry, { type: 'Point', coordinates: place() });
  const before = structuredClone(camera()[0]);
  viewer.mock.look({ bearing: viewer.getView().bearing + 90 });
  await task();
  assert.notDeepEqual(camera()[0], before);
});

test('the cone keeps its size when the map zooms', async () => {
  const { map, camera, place } = await setUp();
  const length = (): number => metresBetween(place(), camera()[0]!.geometry.coordinates[0][1]);
  const before = length();
  map.zoom = 20;
  map.fire('zoom');
  assert.ok(Math.abs(length() * 8 - before) < 0.05);

  const plain = new FakeMap();
  (plain as MapLike).getZoom = undefined;
  const other = await setUp({}, plain);
  assert.ok(Math.abs(metresBetween(other.place(), other.camera()[0]!.geometry.coordinates[0][1]) - 40) < 0.05);
});

test('a map that cannot tell its zoom does not hold up the viewer', async (t) => {
  t.mock.method(console, 'error', () => {});
  const map = new FakeMap();
  map.getZoom = () => {
    throw new Error('No map any more');
  };
  const { viewer, camera, place } = await setUp({}, map);
  assert.ok(Math.abs(metresBetween(place(), camera()[0]!.geometry.coordinates[0][1]) - 40) < 0.05);
  viewer.mock.look({ bearing: viewer.getView().bearing + 90 });
  assert.equal(viewer.getImage()!.id, DRIVE[3]);
});

test('the shape follows the accuracy of the bearing', async () => {
  const { viewer, camera } = await setUp();
  const event: ViewerEventMap['view'] = { ...viewer.getView(), reason: 'api', moving: false, imageId: DRIVE[3]!, lngLat: [-40, 30] };
  const seen = (['exact', 'approximate', 'assumed', 'none'] as const).map((bearingAccuracy) => {
    viewer.mock.emit('view', { ...event, bearingAccuracy });
    return camera().map(({ geometry, properties }) => [geometry.type, properties.accuracy, geometry.coordinates[0].length]);
  });
  assert.deepEqual(
    seen.map((shapes) => shapes.map(([type, accuracy]) => [type, accuracy])),
    [
      [['Polygon', 'exact'], ['Point', 'exact']],
      [['Polygon', 'approximate'], ['Point', 'approximate']],
      [['Polygon', 'assumed'], ['Point', 'assumed']],
      [['Point', 'none']],
    ],
  );
});

test('a viewer without an image leaves the map alone', async () => {
  const viewer = new MockViewer({});
  const map = new FakeMap();
  attachMap(viewer, map);
  assert.deepEqual([...map.sources.values()][0]!.data!.features, []);
  assert.deepEqual(map.moves, []);
  await viewer.moveTo(DRIVE[0]!);
  assert.equal([...map.sources.values()][0]!.data!.features.length, 2);
  assert.deepEqual(map.moves, [{ center: viewer.getImage()!.lngLat }]);
});

test('coverage lies below the camera, and everything below the layer the host names', async () => {
  const { viewer, map, own } = await setUp({ coverage: true, beforeId: 'label' });
  assert.deepEqual(tail(own()), ['lines', 'points', 'cone', 'dot']);
  assert.equal(map.ids[map.ids.length - 1], 'label');
  const tiles = viewer.provider.coverage!()!;
  const [source] = [...map.sources.values()].filter(({ type }) => type === 'vector');
  assert.deepEqual(source, {
    type: 'vector',
    tiles: tiles.tiles,
    minzoom: tiles.minzoom,
    maxzoom: tiles.maxzoom,
    attribution: 'Example Imagery',
  });
  const [lines, points] = map.layers.slice(2);
  assert.equal(lines!['source-layer'], tiles.lineLayer);
  assert.deepEqual([points!['source-layer'], points!.minzoom], [tiles.pointLayer, tiles.pointMinzoom]);
});

test('a provider without coverage adds none', async () => {
  const provider = mockProvider();
  delete provider.coverage;
  const map = new FakeMap();
  attachMap(new MockViewer({ provider }), map, { coverage: true });
  assert.deepEqual([...map.sources.values()].map(({ type }) => type), ['geojson']);
});

test('coverage follows the provider of the viewer', async () => {
  const { viewer, map } = await setUp({ coverage: true });
  const tiles = ['https://tiles.example.invalid/{z}/{x}/{y}'];
  const provider = mockProvider();
  viewer.setOptions({ provider: { ...provider, coverage: () => ({ ...provider.coverage!()!, tiles }) } });
  await viewer.moveTo(DRIVE[7]!);
  assert.deepEqual([...map.sources.values()].flatMap((source) => source.tiles ?? []), tiles);
});

test('coverage changes with the provider, also when the image stays', async () => {
  const { viewer, map, own, camera, place } = await setUp({ coverage: true });
  viewer.setOptions({ provider: { ...mockProvider(), coverage: () => null } });
  await reported(viewer);
  assert.deepEqual(tail(own()), ['cone', 'dot']);
  assert.equal(map.sources.size, 1);
  assert.deepEqual(camera()[1]!.geometry.coordinates, place());
});

test('the camera goes from the map when a new provider does not know the image', async () => {
  const { viewer, camera, own } = await setUp();
  assert.equal(camera().length, 2);
  viewer.setOptions({ provider: { ...mockProvider(), getImage: () => Promise.reject(viewerError('image_not_found')) } });
  await reported(viewer);
  assert.equal(viewer.getImage(), null);
  assert.deepEqual(camera(), []);
  assert.deepEqual(tail(own()), ['cone', 'dot']);
});

test('the attribution of a provider is text, not markup', async () => {
  const provider = { ...mockProvider(), attribution: 'Roads & <b>"Streets"</b>' };
  const map = new FakeMap();
  attachMap(new MockViewer({ provider }), map, { coverage: true });
  const [source] = [...map.sources.values()].filter(({ type }) => type === 'vector');
  assert.equal(source!.attribution, 'Roads &#38; &#60;b&#62;&#34;Streets&#34;&#60;/b&#62;');
});

test('the cone is fainter unless its bearing is exact, and each layer takes its own shapes', async () => {
  const { map } = await setUp();
  const [cone, dot] = map.layers.slice(3);
  assert.deepEqual(cone!.paint!['fill-opacity'], ['match', ['get', 'accuracy'], 'exact', 0.4, 0.2]);
  assert.deepEqual(cone!.filter, ['==', ['geometry-type'], 'Polygon']);
  assert.deepEqual(dot!.filter, ['==', ['geometry-type'], 'Point']);
});

test('paint of the host reaches the layers it is for', async () => {
  const { map } = await setUp({
    coverage: true,
    paint: { cone: { 'fill-color': 'red' }, dot: { 'circle-radius': 9 }, coverage: { 'line-width': 5, 'circle-radius': 1 } },
  });
  const paint = Object.fromEntries(map.layers.slice(3).map(({ id, paint }) => [tail([id])[0], paint!]));
  assert.equal(paint.lines!['line-width'], 5);
  assert.equal(paint.points!['circle-radius'], 1);
  assert.equal(paint.cone!['fill-color'], 'red');
  assert.equal(paint.dot!['circle-radius'], 9);
});

test('two adapters share a map, and one leaves without the other', async () => {
  const { map, adapter } = await setUp({ coverage: true });
  const second = await setUp({ coverage: true }, map);
  assert.equal(new Set(map.ids).size, STYLE.length + 8);
  assert.equal(map.sources.size, 4);
  const before = map.listening;
  adapter.detach();
  assert.equal(map.ids.length, STYLE.length + 4);
  assert.equal(map.sources.size, 2);
  assert.equal(map.listening, before / 2);
  second.adapter.detach();
  assert.deepEqual([map.ids, map.sources.size, map.listening], [STYLE, 0, 0]);
});

test('detach leaves nothing behind and ends everything', async () => {
  const { viewer, map, adapter } = await setUp({ coverage: true });
  const moves = map.moves.length;
  adapter.detach();
  adapter.detach();
  adapter.setOptions({ coverage: true });
  map.fire('click', { lngLat: { lng: 0, lat: 0 } });
  map.setStyle(STYLE);
  await viewer.moveTo(DRIVE[8]!);
  assert.deepEqual([map.ids, map.sources.size, map.listening, map.moves.length], [STYLE, 0, 0, moves]);
  assert.equal(viewer.mock.callsTo('moveTo').length, 1);
});

test('detaching while the viewer or the map reports something is final', async () => {
  const viewer = new MockViewer({ image: DRIVE[3] });
  while (!viewer.getImage()) await task();
  const map = new FakeMap();
  let leave = false;
  const maybe = () => leave && adapter.detach();
  viewer.on('image', maybe);
  viewer.on('view', maybe);
  map.on('click', maybe);
  let adapter = attachMap(viewer, map, { coverage: true });
  const again = () => {
    adapter = attachMap(viewer, map, { coverage: true });
    viewer.mock.clear();
    return map.moves.length;
  };

  let moves = map.moves.length;
  leave = true;
  viewer.setOptions({ provider: mockProvider() });
  await viewer.moveTo(DRIVE[8]!);
  assert.deepEqual([map.ids, map.sources.size, map.listening, map.moves.length], [STYLE, 0, 1, moves]);

  leave = false;
  moves = again();
  leave = true;
  viewer.setOptions({ provider: mockProvider() });
  await reported(viewer);
  assert.deepEqual([map.ids, map.sources.size, map.moves.length], [STYLE, 0, moves]);

  leave = false;
  again();
  leave = true;
  map.fire('click', { lngLat: { lng: -30, lat: 45 } });
  assert.deepEqual(viewer.mock.callsTo('moveTo'), []);
});

test('a destroyed viewer leaves the map', async () => {
  const { viewer, map } = await setUp();
  viewer.destroy();
  assert.deepEqual([map.ids, map.sources.size, map.listening], [STYLE, 0, 0]);
});

test('a map that refuses to move does not keep the adapter from starting', async () => {
  const map = new FakeMap();
  map.easeTo = () => {
    throw new Error('The map is gone');
  };
  const { adapter, own } = await setUp({}, map);
  assert.deepEqual(tail(own()), ['cone', 'dot']);
  adapter.detach();
  assert.equal(map.listening, 0);
});

test('a map that is gone does not keep the adapter from ending', async () => {
  const { viewer, map, adapter } = await setUp();
  map.remove();
  viewer.mock.look({ bearing: 10 });
  await task();
  adapter.detach();
  assert.equal(map.listening, 0);
});

for (const event of ['style.load', 'styledata']) {
  test(`a new style gets the layers back (${event})`, async () => {
    const { viewer, map, own, camera } = await setUp({ coverage: true, beforeId: 'label' });
    await viewer.moveTo(DRIVE[9]!);
    map.setStyle(['sky', 'label'], event);
    assert.deepEqual(tail(own().slice(1)), ['lines', 'points', 'cone', 'dot']);
    assert.equal(map.ids[map.ids.length - 1], 'label');
    assert.deepEqual(camera()[1]!.geometry.coordinates, viewer.getImage()!.lngLat);
    map.setStyle(['sky'], event);
    assert.equal(map.ids.length, 5);
  });
}

test('a map that has no style yet is given everything once it has', async () => {
  const map = new FakeMap({ style: null });
  const { own } = await setUp({ coverage: true }, map);
  assert.deepEqual(map.ids, []);
  map.setStyle(STYLE);
  assert.deepEqual(tail(own()), ['lines', 'points', 'cone', 'dot']);
});

test('a click moves to what is near it', async () => {
  const { viewer, map } = await setUp();
  const place = sequence('main-east').points[20]!.lngLat;
  map.fire('click', { lngLat: { lng: place[0], lat: place[1] } });
  await task();
  assert.deepEqual(viewer.mock.callsTo('moveTo').map(([target]) => target), [{ lngLat: [place[0], place[1]], radius: 50 }]);
});

test('a click on another copy of the world means the same place', async () => {
  const { viewer, map } = await setUp({ clickRadius: 20 });
  map.fire('click', { lngLat: { lng: 330, lat: 10 } });
  assert.deepEqual(viewer.mock.callsTo('moveTo')[0]![0], { lngLat: [-30, 10], radius: 20 });
});

test('clicks are left alone when the host wants them', async () => {
  const { viewer, map, adapter } = await setUp();
  const click = { lngLat: { lng: -40, lat: 30 } };
  map.fire('click', { ...click, defaultPrevented: true });
  adapter.setOptions({ clickToMove: false });
  map.fire('click', click);
  assert.deepEqual(viewer.mock.callsTo('moveTo'), []);
});

test('the map follows the camera, except to a place that was picked on it', async () => {
  const { viewer, map, place } = await setUp();
  assert.deepEqual(map.moves, [{ center: place() }]);
  await viewer.moveTo(DRIVE[5]!);
  assert.deepEqual(map.moves[1], { center: place() });
  const moves = map.moves.length;
  const [lng, lat] = sequence('main-east').points[20]!.lngLat;
  map.fire('click', { lngLat: { lng, lat } });
  await reported(viewer);
  assert.notEqual(viewer.getImage()!.id, DRIVE[5]);
  assert.equal(map.moves.length, moves);
  await viewer.moveTo(DRIVE[6]!);
  assert.equal(map.moves.length, moves + 1);
});

test('a click that finds nothing does not stop the map from following', async () => {
  const { viewer, map } = await setUp();
  map.fire('click', { lngLat: { lng: 0, lat: 0 } });
  await task();
  const moves = map.moves.length;
  await viewer.moveTo(DRIVE[6]!);
  assert.equal(map.moves.length, moves + 1);
});

test('playback does not pull the map back from where somebody has moved it', async () => {
  const { viewer, map } = await setUp();
  await viewer.mock.move(DRIVE[4]!, 'playback');
  assert.equal(map.moves.length, 2);
  map.fire('movestart', { originalEvent: {} });
  await viewer.mock.move(DRIVE[5]!, 'playback');
  assert.equal(map.moves.length, 2);
  await viewer.mock.move(DRIVE[6]!, 'keyboard');
  assert.equal(map.moves.length, 3);
});

test('following can be off, and turning it on brings the camera back', async () => {
  const { viewer, map, adapter, place } = await setUp({ follow: false });
  await viewer.moveTo(DRIVE[5]!);
  assert.deepEqual(map.moves, []);
  adapter.setOptions({ follow: true });
  assert.deepEqual(map.moves, [{ center: place() }]);
});

test('options change without loading the coverage again', async () => {
  const { map, adapter, own } = await setUp({ coverage: true });
  const added = map.added;
  adapter.setOptions({ paint: { dot: { 'circle-radius': 3 } }, beforeId: 'road' });
  assert.deepEqual(map.ids.map((id) => tail([id])[0]), ['background', 'lines', 'points', 'cone', 'dot', 'road', 'label']);
  assert.equal(map.layers[4]!.paint!['circle-radius'], 3);
  adapter.setOptions({ cone: false });
  assert.deepEqual(tail(own()), ['lines', 'points']);
  assert.equal(map.sources.size, 1);
  assert.equal(map.added, added);
  adapter.setOptions({ cone: undefined, coverage: false });
  assert.deepEqual(tail(own()), ['cone', 'dot']);
});

test('ids begin with the prefix of the host', async () => {
  const { map, adapter, own } = await setUp({ idPrefix: 'street', coverage: true });
  assert.ok([...own(), ...map.sources.keys()].every((id) => /^street-\d+-/.test(id)));
  adapter.setOptions({ idPrefix: 'lane-2' });
  assert.ok([...own(), ...map.sources.keys()].every((id) => /^lane-2-\d+-/.test(id)));
  assert.equal(map.sources.size, 2);
});

test('adapters of two copies of the module share a map', async () => {
  const load = (copy: number): Promise<{ attachMap: typeof attachMap }> => import(`../../../src/map/adapter.ts?copy=${copy}`);
  const copies = [(await load(1)).attachMap, (await load(2)).attachMap];
  assert.notEqual(copies[0], copies[1]);
  for (const style of [STYLE, null]) {
    const map = new FakeMap({ style });
    for (const attach of copies) attach(new MockViewer({}), map, { idPrefix: 'copy' });
    if (!style) map.setStyle(STYLE);
    assert.equal(map.sources.size, 2);
    assert.equal(map.ids.length, STYLE.length + 4);
  }
});

test('ids are told apart without a prefix too', async () => {
  const map = new FakeMap();
  for (let i = 0; i < 2; i++) attachMap(new MockViewer({}), map, { idPrefix: '' });
  assert.equal(map.sources.size, 2);
});
