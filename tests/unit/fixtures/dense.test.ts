import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { buildDense, DENSE, DENSE_COUNT, denseAnswer, denseBytes } from '../../fixtures/dense.ts';
import { decodeTile } from '../../fixtures/mvt.ts';
import { EXTENT, tileAt, tileBytes } from '../../fixtures/tiles.ts';
import { TOWN } from '../../fixtures/town.ts';
import { World } from '../../fixtures/world.ts';

const { tile, points } = DENSE;

test('one tile at zoom 17 around the junction holds 19,022 points', () => {
  assert.equal(points.length, 19_022);
  assert.equal(DENSE_COUNT, 19_022);
  assert.deepEqual(tile, tileAt(TOWN.origin));
  assert.equal(tile.z, 17);
  assert.equal(new Set(points.map((p) => p.id)).size, points.length);
  assert.ok(points.every(({ x, y }) => x >= 0 && x < EXTENT && y >= 0 && y < EXTENT));
});

test('no id, sequence or file is one of the plain town', () => {
  const ids = new Set(TOWN.images.map((p) => p.id));
  const sequences = new Set(TOWN.sequences.map((s) => s.id));
  const hashes = new Set(TOWN.images.map((p) => p.properties.uploaded_hash));
  assert.ok(points.every((p) => !ids.has(p.id) && !sequences.has(p.properties.sequence_uuid) && !hashes.has(p.properties.uploaded_hash)));
});

test('the points are the same on every run', () => {
  assert.deepEqual(buildDense(), points);
  assert.equal(createHash('sha256').update(denseBytes()).digest('hex'), '38d726ab302f80acc4e3fe232b1a2f22c85f8e31246079f75680dd65e83577cd');
});

test('the tile carries the points in the layout of the town', () => {
  const layers = decodeTile(denseBytes());
  assert.deepEqual(layers.map((l) => l.name), ['map_points']);
  const [layer] = layers;
  assert.equal(layer!.extent, EXTENT);
  assert.equal(layer!.features.length, points.length);
  for (const i of [0, 1, 9_999, points.length - 1]) {
    const { geometry, properties } = layer!.features[i]!;
    assert.deepEqual(geometry, [[[points[i]!.x, points[i]!.y]]]);
    assert.deepEqual(Object.fromEntries(properties.map(([key, { value }]) => [key, value])), points[i]!.properties);
  }
  const town = decodeTile(tileBytes(17, tile.x, tile.y)).find((l) => l.name === 'map_points')!;
  const kinds = (l: typeof town): Map<string, string> => new Map(l.features.flatMap((f) => f.properties.map(([key, { type }]) => [key, type] as const)));
  for (const [key, type] of kinds(layer!)) assert.equal(kinds(town).get(key), type, key);
});

test('a world serves it in place of its own tile, and the others as they are', async () => {
  const world = new World();
  world.behave('tiles', { answer: denseAnswer });
  const get = async (x: number, y: number): Promise<{ type: string | null; body: Uint8Array }> => {
    const response = await world.fetch(world.tileUrl(17, x, y));
    return { type: response.headers.get('content-type'), body: new Uint8Array(await response.arrayBuffer()) };
  };
  const here = await get(tile.x, tile.y);
  assert.equal(here.type, 'application/vnd.mapbox-vector-tile');
  assert.ok(Buffer.from(here.body).equals(denseBytes()));
  assert.ok(Buffer.from((await get(tile.x + 1, tile.y)).body).equals(tileBytes(17, tile.x + 1, tile.y)));
  world.assertNoStrays();
});
