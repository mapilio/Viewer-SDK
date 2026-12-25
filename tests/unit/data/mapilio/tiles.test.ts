import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { readCell } from '../../../../src/data/mapilio/tiles.ts';
import { toRecord } from '../../../../src/data/node.ts';
import { runSliced } from '../../../../src/data/points.ts';
import type { PointColumns } from '../../../../src/nav/internal.ts';
import { metresBetween } from '../../../../src/shared/local.ts';
import { DENSE, denseBytes } from '../../../fixtures/dense.ts';
import { EXTENT, tileBytes, tilePoints, townTiles } from '../../../fixtures/tiles.ts';
import type { TownTilePoint } from '../../../fixtures/tiles.ts';
import { TOWN } from '../../../fixtures/town.ts';
import { Clock } from '../../../helpers/clock.ts';

function columns(data: Uint8Array, zoom: number, x: number, y: number): PointColumns {
  const work = readCell(data, zoom, x, y);
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}

const stubs = (points: PointColumns) => Array.from({ length: points.length }, (_, i) => points.stub(i));
const inside = ({ x, y }: TownTilePoint): boolean => x >= 0 && x < EXTENT && y >= 0 && y < EXTENT;
const CELL = 2 * Math.PI * 6378137 * Math.cos((45 * Math.PI) / 180) / 2 ** 17 / EXTENT;

test('the columns hold the points of each tile, one by one and in its order, without its margin', () => {
  for (const { z, x, y } of townTiles()) {
    const points = columns(tileBytes(z, x, y), z, x, y);
    const held = tilePoints(z, x, y).filter(inside).map(({ point }) => point);
    assert.equal(points.length, held.length);
    held.forEach((point, i) => {
      const { properties } = point;
      const at = [points.lng[i]!, points.lat[i]!] as const;
      assert.ok(metresBetween(at, point.lngLat) < CELL, `${point.id}`);
      assert.equal(points.time[i], Math.floor(point.time * 1000) / 1000);
      assert.equal(points.pano[i], +point.pano);
      assert.equal(points.sequences[points.sequence[i]!], point.sequence);
      assert.equal(points.creators[points.creator[i]!], String(properties.created_by_id));
      assert.ok(Number.isNaN(points.frame[i]));
      const { raw, ...stub } = points.stub(i);
      assert.deepEqual(stub, {
        id: String(point.id),
        lngLat: [...at],
        sequenceId: point.sequence,
        capturedAt: new Date(Math.floor(point.time * 1000)).toISOString().replace(/(\.000)?Z$/, ''),
        projection: point.pano ? 'equirectangular' : 'perspective',
        heading: properties.heading > 0 ? properties.heading : null,
        contributorId: String(properties.created_by_id),
      });
      assert.deepEqual(raw, toRecord({ ...properties }));
    });
  }
});

test('every public image is in exactly one cell', () => {
  const ids = townTiles().flatMap(({ z, x, y }) => stubs(columns(tileBytes(z, x, y), z, x, y)).map(({ id }) => Number(id)));
  assert.deepEqual(ids.sort((a, b) => a - b), TOWN.points.map((p) => p.id));
});

test('cells can be read out of tiles of a lower zoom', () => {
  for (const zoom of [16, 15]) {
    const cells = 2 ** (17 - zoom);
    const ids = townTiles(zoom).flatMap((tile) =>
      Array.from({ length: cells * cells }, (_, n) => {
        const [x, y] = [tile.x * cells + (n % cells), tile.y * cells + Math.floor(n / cells)];
        const points = columns(tileBytes(zoom, tile.x, tile.y), zoom, x, y);
        for (const { lngLat } of stubs(points)) {
          assert.equal(Math.floor(((lngLat[0] + 180) / 360) * 2 ** 17), x);
        }
        return stubs(points).map(({ id }) => Number(id));
      }).flat(),
    );
    assert.deepEqual(ids.sort((a, b) => a - b), TOWN.points.map((p) => p.id));
  }
});

test('a tile without bytes or without points is an empty cell', () => {
  assert.equal(columns(new Uint8Array(0), 17, 1, 1).length, 0);
  assert.equal(columns(tileBytes(14, 6826, 5893), 14, 54614, 47151).length, 0);
});

test('the dense tile gives every point back', () => {
  const { tile } = DENSE;
  const points = columns(denseBytes(), 17, tile.x, tile.y);
  assert.equal(points.length, 19_022);
  DENSE.points.forEach(({ id, pano, properties }, i) => {
    const stub = points.stub(i);
    if (stub.id !== String(id) || points.pano[i] !== +pano || stub.heading !== properties.heading) assert.fail(`${id}`);
  });
  for (const i of [0, 7_777, 19_021]) assert.deepEqual(points.stub(i).raw, toRecord({ ...DENSE.points[i]!.properties }));
});

test('the dense tile is read in slices of at most four milliseconds', async () => {
  const LOOK = 1 / 8;
  let time = 0;
  let looks = 0;
  const slices: number[] = [];
  let start = 0;
  const clock = new Clock({
    window: {
      performance: {
        now: () => {
          if (looks++) time += LOOK;
          return time;
        },
      },
    },
  });
  const { setTimeout } = clock.window;
  clock.window.setTimeout = ((run: () => void, ms: number) => {
    slices.push(time - start);
    return setTimeout(() => {
      start = time + LOOK;
      run();
    }, ms);
  }) as typeof clock.window.setTimeout;
  const work = runSliced(readCell(denseBytes(), 17, DENSE.tile.x, DENSE.tile.y), clock.asWindow(), new AbortController().signal, false);
  await clock.runUntilIdle();
  assert.equal((await work).length, 19_022);
  assert.ok(slices.length >= 18, `${slices.length} slices`);
  assert.ok(Math.max(...slices) <= 4, `${Math.max(...slices)} ms`);
  assert.ok(looks > 19_022 / 33);
});

test('the slices of the dense tile on this machine', async (t) => {
  const data = denseBytes();
  const slices: number[] = [];
  let start = performance.now();
  const scope = {
    performance,
    setTimeout: (run: () => void) => {
      slices.push(performance.now() - start);
      return setTimeout(() => {
        start = performance.now();
        run();
      });
    },
  } as unknown as Window & typeof globalThis;
  const points = await runSliced(readCell(data, 17, DENSE.tile.x, DENSE.tile.y), scope, new AbortController().signal, false);
  assert.equal(points.length, 19_022);
  t.diagnostic(`${slices.length} slices, the longest ${Math.max(0, ...slices).toFixed(1)} ms`);
});

test('the dense tile stays below 1.5 MB of objects and 4 MB of buffers', () => {
  setFlagsFromString('--expose-gc');
  const collect = runInNewContext('gc') as () => void;
  const data = Uint8Array.from(denseBytes());
  const read = (): PointColumns => columns(data.slice(), 17, DENSE.tile.x, DENSE.tile.y);
  read();
  collect();
  const before = process.memoryUsage();
  const kept = [read(), read(), read(), read()];
  collect();
  const after = process.memoryUsage();
  assert.equal(kept.length, 4);
  assert.ok((after.heapUsed - before.heapUsed) / kept.length < 1.5e6);
  assert.ok((after.arrayBuffers - before.arrayBuffers) / kept.length < 4e6);
});
