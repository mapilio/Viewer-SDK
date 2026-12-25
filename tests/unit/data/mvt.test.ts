import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPointLayer, readTilePoints } from '../../../src/data/mvt.ts';
import { lngLatToTile, tileToLngLat } from '../../../src/data/tilemath.ts';
import { bytes, double, feature, field, float, layer, text, varint, zz } from '../../fixtures/mvt.ts';

const keys = ['id', 'heading', 'filename', 'pano', 'offset', 'fov', 'delta'].flatMap((k) => text(3, k));
const values = [
  bytes(4, [...field(4, 0), ...varint(100042)]),
  bytes(4, double(3, 123.5)),
  bytes(4, text(1, 'a/b ç.jpg')),
  bytes(4, [...field(7, 0), 1]),
  bytes(4, [...field(4, 0), ...varint(-5)]),
  bytes(4, float(2, 90.5)),
  bytes(4, [...field(6, 0), ...varint(zz(-300))]),
].flat();

function open(data: Uint8Array, name: string) {
  const work = openPointLayer(data, name);
  let breaks = 0;
  for (;;) {
    const step = work.next();
    if (step.done) return { layer: step.value, breaks };
    breaks++;
  }
}

const tile = new Uint8Array([
  ...layer('roads', [...feature(2, [], [9, zz(1), zz(1), 10, zz(5), zz(5)], 7)]),
  ...layer('map_points', [
    ...feature(1, [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6], [9, zz(2048), zz(1024)], 7),
    ...feature(1, [0, 0], [17, zz(-170), zz(4200), zz(10), zz(-20)], 7),
    ...feature(3, [], [9, zz(0), zz(0)], 7),
    ...keys,
    ...values,
  ]),
]);

test('reads the points of the requested layer', () => {
  const got = readTilePoints(tile, 'map_points');
  assert.ok(got);
  assert.equal(got.extent, 4096);
  assert.equal(got.points.length, 3);
  assert.deepEqual(got.points[0], {
    x: 2048,
    y: 1024,
    properties: { id: 100042, heading: 123.5, filename: 'a/b ç.jpg', pano: true, offset: -5, fov: 90.5, delta: -300 },
  });
  assert.deepEqual([got.points[1]!.x, got.points[1]!.y], [-170, 4200]);
  assert.deepEqual([got.points[2]!.x, got.points[2]!.y], [-160, 4180]);
  assert.equal(got.points[1]!.properties, got.points[2]!.properties);
});

test('accepts an ArrayBuffer and a view with an offset', () => {
  const padded = new Uint8Array(tile.length + 3);
  padded.set(tile, 3);
  assert.equal(readTilePoints(padded.subarray(3), 'map_points')!.points.length, 3);
  assert.equal(readTilePoints(tile.buffer.slice(0), 'map_points')!.points.length, 3);
});

test('a missing layer gives null, a layer without points gives an empty list', () => {
  assert.equal(readTilePoints(tile, 'nothing'), null);
  assert.deepEqual(readTilePoints(tile, 'roads'), { extent: 4096, points: [] });
  assert.equal(readTilePoints(new Uint8Array(0), 'map_points'), null);
});

test('tile positions convert to longitude and latitude and back', () => {
  const [lng, lat] = tileToLngLat(17, 54614, 47151, 2048, 2048, 4096);
  assert.ok(Math.abs(lng - -29.996795654296875) < 1e-9);
  assert.ok(Math.abs(lat - 44.99685374310616) < 1e-9);
  const [x, y] = lngLatToTile(17, lng, lat);
  assert.ok(Math.abs(x - 54614.5) < 1e-6);
  assert.ok(Math.abs(y - 47151.5) < 1e-6);
  assert.deepEqual(tileToLngLat(0, 0, 0, 0, 2048, 4096).map((v) => Math.round(v * 1e6) / 1e6), [-180, 0]);
});

test('a layer reads one feature at a time, and only the properties asked for', () => {
  const layer = open(tile, 'map_points').layer!;
  assert.equal(layer.length, 3);
  assert.equal(layer.extent, 4096);
  assert.deepEqual(layer.feature(1), { positions: [-170, 4200, -160, 4180], properties: { id: 100042 } });
  assert.deepEqual(layer.feature(0, new Set(['fov', 'delta'])), { positions: [2048, 1024], properties: { fov: 90.5, delta: -300 } });
  assert.deepEqual(layer.feature(2).positions, []);
  const seen = new Map<number, string>();
  layer.feature(0, new Set(['filename', 'fov']), seen);
  assert.deepEqual([...seen.values()], ['a/b ç.jpg']);
  seen.set([...seen.keys()][0]!, 'kept');
  assert.equal(layer.feature(0, new Set(['filename']), seen).properties.filename, 'kept');
});

test('integers of 64 bits stay exact on both sides of zero', () => {
  const numbers = [0, 1, -1, 127, -128, 2 ** 31, -(2 ** 31), -(2 ** 32) - 1, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER];
  const points = numbers.flatMap((_, i) => feature(1, [0, i], [9, 0, 0]));
  const stored = numbers.flatMap((n) => bytes(4, [...field(4, 0), ...varint(n)]));
  const read = readTilePoints(new Uint8Array(layer('n', [...points, ...text(3, 'v'), ...stored])), 'n')!;
  assert.deepEqual(read.points.map((p) => p.properties.v), numbers);
});

test('bytes that are no tile throw', () => {
  assert.throws(() => open(tile.subarray(0, tile.length - 40), 'map_points').layer?.feature(2));
  assert.throws(() => readTilePoints(new TextEncoder().encode('<!DOCTYPE html>'), 'map_points'));
});

test('opening a large layer leaves room for frames', () => {
  const large = new Uint8Array(layer('n', Array.from({ length: 9_000 }, () => feature(1, [], [9, 0, 0])).flat()));
  const { layer: found, breaks } = open(large, 'n');
  assert.equal(found!.length, 9_000);
  assert.equal(breaks, 4);
  assert.equal(open(tile, 'map_points').breaks, 0);
});
