import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readTilePoints } from '../../../src/data/mvt.ts';
import type { TilePoint } from '../../../src/data/mvt.ts';
import { lngLatToTile, tileToLngLat } from '../../../src/data/tilemath.ts';
import { metresBetween } from '../../../src/shared/local.ts';
import { clipLine, commands, decodeTile, encodeTile, sint } from '../../fixtures/mvt.ts';
import type { WireLayer } from '../../fixtures/mvt.ts';
import {
  EXTENT,
  LINE_BUFFER,
  LINE_LAYER,
  LINE_MIN_ZOOM,
  POINT_BUFFER,
  POINT_LAYER,
  POINT_MIN_ZOOM,
  TILE_ZOOM,
  tileAt,
  tileBytes,
  tileOfPath,
  tilePath,
  tilePoints,
  tileResponse,
  tilesInBox,
  townTiles,
} from '../../fixtures/tiles.ts';
import type { TileAddress } from '../../fixtures/tiles.ts';
import { TOWN, pointById, sequence, sequenceById } from '../../fixtures/town.ts';
import type { TownPoint } from '../../fixtures/town.ts';

const LINED: TileAddress[] = [
  { z: 17, x: 54613, y: 47150 },
  { z: 17, x: 54614, y: 47150 },
  { z: 17, x: 54615, y: 47150 },
  { z: 17, x: 54613, y: 47151 },
  { z: 17, x: 54614, y: 47151 },
];
const LONE: TileAddress = { z: 17, x: 54615, y: 47151 };
const TILES: TileAddress[] = [...LINED, LONE];
const EMPTY: TileAddress = { z: 17, x: 54616, y: 47151 };
const PUBLIC_IDS = TOWN.points.map((p) => p.id);
const SINGLE = sequence('single').points[0]!;
const GALLERY = sequence('gallery');
const LINE_TAGS = [
  'organization_key string',
  'sequence_uuid string',
  'project_key string',
  'created_by_id sint',
  'fov double',
  'capture_time string',
];

const name = ({ z, x, y }: TileAddress): string => `${z}/${x}/${y}`;
const data = ({ z, x, y }: TileAddress): Uint8Array => tileBytes(z, x, y);
const ascending = (values: readonly number[]): number[] => [...values].sort((a, b) => a - b);
const expected = ({ z, x, y }: TileAddress): TilePoint[] =>
  tilePoints(z, x, y).map((held) => ({ x: held.x, y: held.y, properties: stored(held.point) }));

function stored(point: TownPoint): TilePoint['properties'] {
  const properties: TilePoint['properties'] = {};
  for (const [key, value] of Object.entries(point.properties)) {
    if (value !== null) properties[key] = value;
  }
  return properties;
}

function read(tile: TileAddress): TilePoint[] {
  const layer = readTilePoints(data(tile), POINT_LAYER);
  assert.ok(layer, name(tile));
  assert.equal(layer.extent, 4096);
  return layer.points;
}

function layers(tile: TileAddress): { lines: WireLayer; points: WireLayer } {
  const [lines, points, ...more] = decodeTile(data(tile));
  assert.ok(lines && points && more.length === 0, name(tile));
  assert.deepEqual([lines.name, points.name], ['map_roads_line', 'map_points']);
  return { lines, points };
}

function units(tile: TileAddress, point: TownPoint): [u: number, v: number] {
  const [column, row] = lngLatToTile(tile.z, point.lngLat[0], point.lngLat[1]);
  return [(column - tile.x) * 4096, (row - tile.y) * 4096];
}

test('the town reaches six tiles at the zoom the viewer reads', () => {
  assert.equal(TILE_ZOOM, 17);
  assert.deepEqual(townTiles(), TILES);
  assert.deepEqual(TILES.map((tile) => read(tile).length), [39, 158, 15, 133, 154, 1]);
  for (let y = 47149; y <= 47152; y++) {
    for (let x = 54612; x <= 54616; x++) {
      const reached = TILES.some((tile) => tile.x === x && tile.y === y);
      assert.equal(tileBytes(17, x, y).length > 0, reached, `${x}/${y}`);
    }
  }
});

test('every tile that touches the town decodes to exactly the expected points', () => {
  for (const tile of TILES) {
    const points = read(tile);
    const want = expected(tile);
    assert.deepEqual(points, want, name(tile));
    points.forEach((point, n) => assert.deepEqual(Object.keys(point.properties), Object.keys(want[n]!.properties)));
    assert.deepEqual(data(tile), data(tile));
  }
});

test('a tile holds the public points inside it and up to 172 units around it', () => {
  assert.deepEqual([EXTENT, POINT_BUFFER], [4096, 172]);
  for (const tile of TILES) {
    const held = tilePoints(tile.z, tile.x, tile.y);
    const inside = TOWN.points.filter((p) => units(tile, p).every((n) => n >= -172 && n <= 4268));
    assert.deepEqual(ascending(held.map(({ point }) => point.id)), ascending(inside.map((p) => p.id)), name(tile));
    for (const { point, x, y } of held) {
      const [u, v] = units(tile, point);
      assert.ok(Number.isInteger(x) && Number.isInteger(y));
      assert.ok(!Object.is(x, -0) && !Object.is(y, -0));
      assert.ok(Math.abs(x - u) <= 0.5 && Math.abs(y - v) <= 0.5);
    }
  }
  const outside = TILES.flatMap(read).filter((point) => point.x < 0 || point.x > 4096 || point.y < 0 || point.y > 4096);
  const reach = outside.flatMap((point) => [point.x, point.y]);
  assert.equal(outside.length, 105);
  assert.deepEqual([Math.min(...reach), Math.max(...reach)], [-172, 4264]);
});

test('positions come back from a tile to within one tile unit', () => {
  for (const tile of TILES) {
    const unit = metresBetween(tileToLngLat(tile.z, tile.x, tile.y, 0, 0, 4096), tileToLngLat(tile.z, tile.x, tile.y, 1, 0, 4096));
    assert.ok(unit > 0.05 && unit < 0.06);
    for (const { x, y, properties } of read(tile)) {
      const point = pointById(Number(properties.id));
      assert.ok(point);
      assert.ok(metresBetween(tileToLngLat(tile.z, tile.x, tile.y, x, y, 4096), point.lngLat) < unit);
      const [u, v] = units(tile, point);
      assert.ok(Math.abs(u - x) < 1 && Math.abs(v - y) < 1);
    }
  }
});

test('a point in the buffer of a neighbouring tile is in both tiles', () => {
  const west = TILES[3]!;
  const east = TILES[4]!;
  const inWest = new Map(read(west).map((point) => [point.properties.id, point]));
  const inEast = new Map(read(east).map((point) => [point.properties.id, point]));

  const shared = TOWN.points.filter((p) => inWest.has(p.id) && inEast.has(p.id));
  assert.equal(shared.length, 24);
  for (const p of TOWN.points) {
    const [u, v] = units(east, p);
    const nearEdge = Math.abs(u) <= 172 && v >= -172 && v <= 4268;
    assert.equal(shared.includes(p), nearEdge, String(p.id));
  }
  for (const p of shared) {
    const a = inWest.get(p.id)!;
    const b = inEast.get(p.id)!;
    assert.deepEqual([a.x - b.x, a.y - b.y], [4096, 0]);
    assert.deepEqual(a.properties, b.properties);
  }
  assert.ok(shared.some((p) => inEast.get(p.id)!.x < 0));
  assert.ok(shared.some((p) => inEast.get(p.id)!.x > 0));

  const tilesOf = new Map<number, number>();
  for (const { properties } of TILES.flatMap(read)) tilesOf.set(Number(properties.id), (tilesOf.get(Number(properties.id)) ?? 0) + 1);
  assert.deepEqual([1, 2, 3, 4].map((n) => [...tilesOf.values()].filter((count) => count === n).length), [308, 78, 0, 9]);
  for (const [id, count] of tilesOf) {
    const atCorner = units(east, pointById(id)!).every((n) => Math.abs(n) <= 172);
    assert.equal(count === 4, atCorner, String(id));
  }
});

test('all tiles together hold the public town once duplicates are dropped by id', () => {
  const seen = new Map<number, TilePoint['properties']>();
  let count = 0;
  for (const tile of TILES) {
    for (const { properties } of read(tile)) {
      seen.set(Number(properties.id), properties);
      count++;
    }
  }
  assert.equal(count, 500);
  assert.deepEqual(ascending([...seen.keys()]), PUBLIC_IDS);
  for (const p of TOWN.points) assert.deepEqual(seen.get(p.id), stored(p));
  for (const p of TOWN.images) assert.equal(seen.has(p.id), !p.hidden);
});

test('the line layer comes first and the reader skips it', () => {
  for (const tile of LINED) {
    const { lines, points } = layers(tile);
    assert.ok(lines.features.length > 0);
    assert.equal(points.features.length, read(tile).length);
    assert.deepEqual(readTilePoints(data(tile), LINE_LAYER), { extent: 4096, points: [] });
    assert.equal(readTilePoints(data(tile), 'map_lines'), null);
  }
});

test('the tile around a sequence of one image has its point and no line layer', () => {
  assert.deepEqual(tileAt(SINGLE.lngLat), LONE);
  const [points, ...more] = decodeTile(data(LONE));
  assert.deepEqual([points?.name, points?.features.length, more.length], ['map_points', 1, 0]);
  assert.deepEqual(read(LONE), expected(LONE));
  assert.deepEqual(read(LONE).map((point) => point.properties.id), [SINGLE.id]);
  assert.equal(readTilePoints(data(LONE), LINE_LAYER), null);

  const drawnAt = (z: number): unknown[] => {
    const lines = townTiles(z).flatMap((tile) => decodeTile(data(tile)).filter((layer) => layer.name === LINE_LAYER));
    return [...new Set(lines.flatMap((layer) => layer.features.map((feature) => feature.properties[1]?.[1].value)))].sort();
  };
  const others = TOWN.sequences.filter((s) => s.id !== SINGLE.sequence).map((s) => s.id).sort();
  for (const z of [17, 15, 10]) assert.deepEqual(drawnAt(z), others, String(z));
  assert.equal(drawnAt(6).includes(SINGLE.sequence), false);
});

test('an image without fov has no such key in its point, and the line that starts with it has none either', () => {
  const bare = GALLERY.points[0]!;
  assert.equal(bare.properties.fov, null);
  const tile = tileAt(bare.lngLat);
  const { lines, points } = layers(tile);
  const keysOf = (id: number): string[] | undefined => {
    const feature = points.features.find((drawn) => drawn.properties.some(([key, value]) => key === 'id' && value.value === id));
    return feature?.properties.map(([key]) => key);
  };
  const keys = ['device_model', 'heading', 'fov', 'resolution', 'device_make', 'filename', 'sequence_uuid', 'uploaded_hash', 'created_by_id', 'id'];
  assert.deepEqual(keysOf(GALLERY.points[1]!.id), [...keys, 'capture_time']);
  assert.deepEqual(keysOf(bare.id), [...keys.filter((key) => key !== 'fov'), 'capture_time']);
  const seen = read(tile).find((point) => point.properties.id === bare.id);
  assert.equal(seen && 'fov' in seen.properties, false);

  const tagsOf = (id: string): string[] | undefined =>
    lines.features.find((feature) => feature.properties[1]?.[1].value === id)?.properties.map(([key, value]) => `${key} ${value.type}`);
  assert.deepEqual(tagsOf(GALLERY.id), LINE_TAGS.filter((tag) => tag !== 'fov double'));
  assert.deepEqual(tagsOf(sequence('main-east').id), LINE_TAGS);

  const without = TILES.flatMap((at) => decodeTile(data(at)))
    .flatMap((layer) => layer.features.map((feature) => ({ layer: layer.name, keys: feature.properties.map(([key]) => key) })))
    .filter(({ keys }) => !keys.includes('fov'));
  assert.deepEqual(without.map(({ layer }) => layer), ['map_roads_line', 'map_points']);
});

test('an empty tile is answered with status 200 and no bytes', () => {
  const empty = tileResponse(EMPTY.z, EMPTY.x, EMPTY.y);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.headers, {
    'content-type': 'application/vnd.mapbox-vector-tile',
    'cache-control': 'public, max-age=14400',
    'access-control-allow-origin': '*',
  });
  assert.equal(empty.body.length, 0);
  assert.equal(data(EMPTY).length, 0);
  assert.deepEqual(tilePoints(EMPTY.z, EMPTY.x, EMPTY.y), []);
  assert.equal(readTilePoints(empty.body, POINT_LAYER), null);
  assert.deepEqual(decodeTile(empty.body), []);

  const full = tileResponse(17, 54614, 47151);
  assert.deepEqual([full.status, full.headers], [empty.status, empty.headers]);
  assert.deepEqual(full.body, tileBytes(17, 54614, 47151));
  assert.ok(full.body.length > 10000);
});

test('a tile has one fixed layout', () => {
  for (const tile of TILES) {
    const written = decodeTile(data(tile));
    const points = written[written.length - 1]!;
    assert.deepEqual(written.map((layer) => layer.name), tile === LONE ? ['map_points'] : ['map_roads_line', 'map_points']);
    for (const layer of written) {
      assert.deepEqual([layer.version, layer.extent, layer.fields], [2, 4096, [1, 2, 3, 4, 5, 15]]);
      const used = layer.features.flatMap((feature) => feature.properties);
      assert.deepEqual(layer.keys, [...new Set(used.map(([key]) => key))]);
      assert.deepEqual(
        layer.values.map((value) => `${value.type} ${value.value}`),
        [...new Set(used.map(([, value]) => `${value.type} ${value.value}`))],
      );
      for (const feature of layer.features) {
        assert.equal(feature.id, undefined);
        assert.deepEqual(feature.fields, [2, 3, 4]);
      }
    }
    for (const feature of points.features) {
      assert.equal(feature.type, 1);
      assert.deepEqual(feature.geometry.map((part) => part.length), [1]);
      for (const [key, value] of feature.properties) {
        const stored = key === 'heading' || key === 'fov' ? 'double' : key === 'id' || key === 'created_by_id' ? 'sint' : 'string';
        assert.equal(value.type, stored, key);
      }
    }
  }
});

test('the line layer draws each sequence through its public frames', () => {
  assert.equal(LINE_BUFFER, 284);
  for (const tile of LINED) {
    const { lines } = layers(tile);
    const drawn = new Set<string>();
    for (const feature of lines.features) {
      assert.equal(feature.type, 2);
      const values = feature.properties.map(([, value]) => value.value);
      const s = sequenceById(String(values[1]));
      assert.ok(s);
      const start = s.points[0]!.properties;
      const time = start.capture_time.replace(/\.0$/, '');
      const angle = start.fov === null ? [] : [start.fov];
      assert.deepEqual(feature.properties.map(([key, value]) => `${key} ${value.type}`), LINE_TAGS.filter((tag) => angle.length > 0 || tag !== 'fov double'));
      assert.deepEqual(values, [start.organization_key ?? '', s.id, start.project_key ?? '', s.user, ...angle, time]);
      assert.equal(drawn.has(s.id), false);
      drawn.add(s.id);

      const frames = s.points.map((p) => units(tile, p));
      const vertices = feature.geometry.flat().map(([x, y]) => `${x} ${y}`);
      for (const part of feature.geometry) {
        assert.ok(part.length > 1);
        part.forEach(([x, y], n) => {
          assert.ok(x >= -284 && x <= 4380 && y >= -284 && y <= 4380);
          assert.notDeepEqual(part[n - 1], [x, y]);
          const cut = [x, y].some((at) => at === -284 || at === 4380);
          assert.ok(cut || frames.some(([u, v]) => Math.round(u) === x && Math.round(v) === y));
        });
      }
      for (const [u, v] of frames) {
        if (u > -284 && u < 4380 && v > -284 && v < 4380) assert.ok(vertices.includes(`${Math.round(u)} ${Math.round(v)}`));
      }
    }
    for (const { point } of tilePoints(tile.z, tile.x, tile.y)) assert.ok(drawn.has(point.sequence));
  }

  const { lines } = layers(TILES[4]!);
  const rig = lines.features.find((feature) => feature.properties[1]?.[1].value === sequence('rig').id);
  assert.deepEqual(
    rig?.properties.map(([, value]) => value.value),
    ['org0org0org0org0org0org0', 'TownRigs-0000-0000-0001-NotAUuid', 'project001', 9006, 360, '2023-07-30 07:55:12'],
  );
  const east = lines.features.find((feature) => feature.properties[1]?.[1].value === sequence('main-east').id);
  assert.deepEqual(
    east?.properties.map(([, value]) => value.value),
    ['', '00000000-0000-4000-8000-000000000001', '', 9001, 0, '2025-06-14 09:12:04'],
  );
});

test('the points of a tile are in no useful order', () => {
  const held = tilePoints(17, 54614, 47151);
  const ids = held.map(({ point }) => point.id);
  const sequences = held.map(({ point }) => point.sequence);
  assert.notDeepEqual(ids, ascending(ids));
  assert.ok(sequences.filter((id, n) => id !== sequences[n - 1]).length > 100);
  assert.deepEqual(tilePoints(17, 54614, 47151), held);
});

test('other zooms hold the same town', () => {
  assert.deepEqual(townTiles(15), [{ z: 15, x: 13653, y: 11787 }]);
  assert.deepEqual(townTiles(16), [{ z: 16, x: 27306, y: 23575 }, { z: 16, x: 27307, y: 23575 }]);
  assert.equal(read({ z: 15, x: 13653, y: 11787 }).length, 395);
  for (const [z, count, lone] of [[15, 1, false], [16, 2, false], [18, 11, true], [20, 52, true]] as const) {
    const tiles = townTiles(z);
    const seen = new Set<number>();
    const unlined: string[] = [];
    assert.equal(tiles.length, count);
    for (const tile of tiles) {
      assert.deepEqual(readTilePoints(data(tile), POINT_LAYER)?.points ?? [], expected(tile), name(tile));
      if (decodeTile(data(tile))[0]?.name !== LINE_LAYER) unlined.push(name(tile));
      for (const { point } of tilePoints(tile.z, tile.x, tile.y)) seen.add(point.id);
    }
    assert.deepEqual(ascending([...seen]), PUBLIC_IDS);
    assert.deepEqual(unlined, lone ? [name(tileAt(SINGLE.lngLat, z))] : []);
  }
});

test('a line that leaves a tile and comes back is one feature in two parts', () => {
  const twice = (z: number): string[] =>
    townTiles(z).flatMap((tile) =>
      (decodeTile(data(tile)).find((layer) => layer.name === LINE_LAYER)?.features ?? [])
        .filter((feature) => feature.geometry.length > 1)
        .map((feature) => `${name(tile)} ${feature.properties[1]?.[1].value}`),
    );
  const rig = sequence('rig');
  assert.deepEqual(twice(17), []);
  assert.deepEqual(twice(21), [`21/873824/754417 ${rig.id}`]);

  const tile: TileAddress = { z: 21, x: 873824, y: 754417 };
  const [lines] = decodeTile(data(tile));
  const feature = lines?.features.find((drawn) => drawn.properties[1]?.[1].value === rig.id);
  assert.ok(feature);
  const [out, back, ...more] = feature.geometry;
  assert.ok(out && back && more.length === 0);
  assert.deepEqual([out.length, back.length], [3, 5]);
  assert.deepEqual([out[0], out[2], back[0], back[4]], [[-284, -178], [-30, -284], [2679, -284], [4380, 3528]]);

  const frames = rig.points.map((p) => units(tile, p).map(Math.round));
  const at = (vertex: readonly number[]): number => frames.findIndex(([u, v]) => u === vertex[0] && v === vertex[1]);
  assert.deepEqual(out.slice(1, -1).map(at), [15]);
  assert.deepEqual(back.slice(1, -1).map(at), [18, 19, 20]);
  for (const n of [16, 17]) assert.ok(frames[n]![1]! < -284);
  assert.deepEqual(frames.filter((frame) => frame.every((n) => n > -284 && n < 4380)).map(at), [15, 18, 19, 20]);
});

test('below zoom 15 a tile has lines and no points', () => {
  assert.deepEqual([POINT_MIN_ZOOM, LINE_MIN_ZOOM], [15, 6]);
  assert.deepEqual(townTiles(14).map(name), ['14/6826/5893', '14/6826/5894']);
  assert.deepEqual(townTiles(10).map(name), ['10/426/368']);
  assert.deepEqual(townTiles(6).map(name), ['6/26/22', '6/26/23']);
  for (const [z, home] of [[14, '14/6826/5893'], [6, '6/26/23']] as const) {
    for (const p of TOWN.points) assert.equal(name(tileAt(p.lngLat, z)), home);
  }
  for (const z of [14, 10, 6]) {
    for (const tile of townTiles(z)) {
      const [lines, ...more] = decodeTile(data(tile));
      assert.deepEqual([lines?.name, more.length], [LINE_LAYER, 0]);
      assert.equal(readTilePoints(data(tile), POINT_LAYER), null);
      assert.deepEqual(tilePoints(tile.z, tile.x, tile.y), []);
      for (const feature of lines?.features ?? []) {
        for (const part of feature.geometry) assert.ok(part.length > 1);
      }
    }
  }
  assert.equal(decodeTile(tileBytes(10, 426, 368))[0]?.features.length, 13);
  assert.equal(decodeTile(tileBytes(6, 26, 22))[0]?.features.length, 9);
});

test('below zoom 6 the town has no tiles', () => {
  const refusal = (z: number, x: number, y: number) => (error: Error) =>
    error instanceof RangeError && error.message === `The town has no tiles below zoom 6: ${z}/${x}/${y}`;
  for (const z of [5, 4, 3, 2, 1, 0]) {
    const { x, y } = tileAt(TOWN.origin, z);
    assert.throws(() => tileBytes(z, x, y), refusal(z, x, y));
    assert.throws(() => tileResponse(z, x, y), refusal(z, x, y));
    assert.throws(() => townTiles(z), RangeError);
    assert.deepEqual(tilePoints(z, x, y), []);
  }
  assert.throws(() => tileBytes(5, 0, 0), refusal(5, 0, 0));
  assert.throws(() => tileBytes(5, 32, 0), /^RangeError: No such tile: 5\/32\/0$/);
  assert.equal(tileBytes(6, 0, 0).length, 0);
  const { x, y } = tileAt(TOWN.origin, 6);
  assert.ok(tileBytes(6, x, y).length > 0);
});

test('a box of degrees is covered by the tiles it touches, row by row', () => {
  const lngs = TOWN.points.map((p) => p.lngLat[0]);
  const lats = TOWN.points.map((p) => p.lngLat[1]);
  const box = [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)] as const;
  assert.deepEqual(tilesInBox(...box), TILES);
  assert.deepEqual(tilesInBox(...box, 17), tilesInBox(...box));
  assert.deepEqual(tilesInBox(...box, 15), [{ z: 15, x: 13653, y: 11787 }]);

  const [lng, lat] = TOWN.origin;
  assert.deepEqual(tilesInBox(lng, lat, lng, lat), [{ z: 17, x: 54614, y: 47151 }]);
  assert.deepEqual(tilesInBox(-180, -90, 180, 90, 0), [{ z: 0, x: 0, y: 0 }]);
  assert.deepEqual(tilesInBox(-180, -90, 180, 90, 1).map(name), ['1/0/0', '1/1/0', '1/0/1', '1/1/1']);
});

test('a position lies in one tile at each zoom', () => {
  assert.deepEqual(tileAt(TOWN.origin), { z: 17, x: 54614, y: 47151 });
  assert.deepEqual(tileAt(TOWN.origin, 15), { z: 15, x: 13653, y: 11787 });
  assert.deepEqual(tileAt([0, 0], 1), { z: 1, x: 1, y: 1 });
  assert.deepEqual(tileAt([-180, 90], 2), { z: 2, x: 0, y: 0 });
  assert.deepEqual(tileAt([180, -90], 2), { z: 2, x: 3, y: 3 });
  for (const p of TOWN.points) {
    const { z, x, y } = tileAt(p.lngLat);
    assert.ok(tilePoints(z, x, y).some(({ point }) => point === p));
  }
});

test('a tile path is spelled column, row, zoom', () => {
  assert.equal(tilePath(17, 54614, 47151), '/map/54614/47151/17');
  assert.deepEqual(tileOfPath('/map/54614/47151/17'), { z: 17, x: 54614, y: 47151 });
  for (const tile of TILES) assert.deepEqual(tileOfPath(tilePath(tile.z, tile.x, tile.y)), tile);
  for (const path of ['/map/54614/47151', '/map/54614/47151/17/', '/map/54614/47151/17.pbf', '/tiles/54614/47151/17', '/map/x/y/z']) {
    assert.equal(tileOfPath(path), null, path);
  }
});

test('a tile outside the grid is refused', () => {
  const outside = [[17, -1, 0], [17, 131072, 0], [17, 0, 131072], [17, 0.5, 0], [17.5, 0, 0], [-1, 0, 0], [31, 0, 0]] as const;
  for (const [z, x, y] of outside) {
    assert.throws(() => tileBytes(z, x, y), RangeError);
    assert.throws(() => tilePoints(z, x, y), RangeError);
    assert.throws(() => tileResponse(z, x, y), RangeError);
  }
  assert.equal(tileBytes(17, 131071, 131071).length, 0);
  assert.equal(tileBytes(30, 0, 0).length, 0);
});

test('a line is cut to a square, in pieces when it leaves and comes back', () => {
  const visits = clipLine([[-8, 4], [8, 4], [8, 20], [12, 20], [12, 4], [28, 4]], 0, 16);
  assert.deepEqual(visits, [[[0, 4], [8, 4], [8, 16]], [[12, 16], [12, 4], [16, 4]]]);
  assert.deepEqual(clipLine([[0, 4], [32, 8], [0, 12]], 0, 16), [[[0, 4], [16, 6]], [[16, 10], [0, 12]]]);
  assert.deepEqual(clipLine([[-8, 8], [24, 8]], 0, 16), [[[0, 8], [16, 8]]]);
  assert.deepEqual(clipLine([[2, 2], [14, 2], [14, 14]], 0, 16), [[[2, 2], [14, 2], [14, 14]]]);
  assert.deepEqual(clipLine([[-4, -4], [-4, 40], [40, 40]], 0, 16), []);
  assert.deepEqual(clipLine([[4, 4]], 0, 16), []);
});

test('a geometry in several parts is written as one command stream', () => {
  const parts: [number, number][][] = [[[0, 0], [10, 0]], [[20, 5], [30, 5], [30, 15]]];
  assert.deepEqual(commands(2, parts), [9, 0, 0, 10, 20, 0, 9, 20, 10, 18, 20, 0, 0, 20]);
  assert.deepEqual(commands(3, parts), [9, 0, 0, 10, 20, 0, 15, 9, 20, 10, 18, 20, 0, 0, 20, 15]);
  assert.deepEqual(commands(1, parts), [41, 0, 0, 20, 0, 20, 10, 20, 0, 0, 20]);
  assert.deepEqual(commands(2, parts[0]!), [9, 0, 0, 10, 20, 0]);
  assert.deepEqual(commands(2, []), []);

  const [layer] = decodeTile(encodeTile([{ name: 'roads', features: [{ type: 2, geometry: parts }] }]));
  assert.deepEqual(layer?.features[0]?.geometry, parts);
});

test('the decoder reads back what the encoder wrote, with the stored types', () => {
  const tile = encodeTile([
    {
      name: 'first',
      extent: 512,
      features: [
        { type: 1, id: 7, properties: { name: 'a', size: 1.5, count: sint(-3), flag: true }, geometry: [[1, 2]] },
        { type: 1, properties: { name: 'a', big: { uint: 5 }, small: { float: 0.5 }, signed: { int: -4 } }, geometry: [[-3, 600]] },
      ],
    },
    { name: 'second', features: [{ type: 3, geometry: [[[0, 0], [8, 0], [8, 8]]] }] },
  ]);
  const [first, second, ...more] = decodeTile(tile);
  assert.equal(more.length, 0);
  assert.deepEqual(first, {
    name: 'first',
    version: 2,
    extent: 512,
    keys: ['name', 'size', 'count', 'flag', 'big', 'small', 'signed'],
    values: [
      { type: 'string', value: 'a' },
      { type: 'double', value: 1.5 },
      { type: 'sint', value: -3 },
      { type: 'bool', value: true },
      { type: 'uint', value: 5 },
      { type: 'float', value: 0.5 },
      { type: 'int', value: -4 },
    ],
    features: [
      {
        id: 7,
        type: 1,
        properties: [
          ['name', { type: 'string', value: 'a' }],
          ['size', { type: 'double', value: 1.5 }],
          ['count', { type: 'sint', value: -3 }],
          ['flag', { type: 'bool', value: true }],
        ],
        geometry: [[[1, 2]]],
        fields: [1, 2, 3, 4],
      },
      {
        type: 1,
        properties: [
          ['name', { type: 'string', value: 'a' }],
          ['big', { type: 'uint', value: 5 }],
          ['small', { type: 'float', value: 0.5 }],
          ['signed', { type: 'int', value: -4 }],
        ],
        geometry: [[[-3, 600]]],
        fields: [2, 3, 4],
      },
    ],
    fields: [1, 2, 3, 4, 5, 15],
  });
  assert.deepEqual([second?.name, second?.extent, second?.features[0]?.geometry], ['second', 4096, [[[0, 0], [8, 0], [8, 8]]]]);
  assert.deepEqual(second?.fields, [1, 2, 5, 15]);
});

test('the encoder leaves out a property that is null or undefined', () => {
  const properties = { name: 'a', fov: null, size: undefined, heading: 0 };
  const [layer] = decodeTile(encodeTile([{ name: 'points', features: [{ type: 1, properties, geometry: [[1, 2]] }] }]));
  assert.deepEqual(layer?.keys, ['name', 'heading']);
  assert.deepEqual(layer?.values, [{ type: 'string', value: 'a' }, { type: 'double', value: 0 }]);
  assert.deepEqual(layer?.features[0]?.properties.map(([key]) => key), ['name', 'heading']);
});
