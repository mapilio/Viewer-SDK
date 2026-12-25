import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellKey } from '../../../src/nav/cells.ts';
import { createClientGraph } from '../../../src/nav/graph.ts';
import { angleDiff } from '../../../src/shared/angles.ts';
import type { ImageStub } from '../../../src/types/index.ts';
import { TOWN } from '../../fixtures/town.ts';
import { addCell, byCell, place, readVectors } from './world.ts';

type Row = [id: number, seq: string, frame: number | null, x: number, y: number, t: number | null, pano: number, user: number | null, heading: number | null];

interface Scene {
  name: string;
  tiles: { column: number; row: number; x: number[]; y: number[]; missing: [number, number][] };
  rows: Row[];
  expected: { track: (number | null)[]; links: string[]; alternates: string[]; i: number[] };
}

const { scenes } = readVectors<{ scenes: Scene[] }>('nav-frame-order.json');

for (const { name, tiles, rows, expected } of scenes) {
  test(`${name}: frames in order, their links and the other passes`, () => {
    const stubs = rows.map(
      ([id, seq, frame, x, y, t, pano, user, heading]): ImageStub => ({
        id: String(id),
        lngLat: place(x, y, [...TOWN.origin]),
        sequenceId: seq || null,
        ...(frame !== null && { frame }),
        capturedAt: t === null ? null : new Date(t * 1000).toISOString(),
        projection: pano ? 'equirectangular' : 'perspective',
        heading,
        ...(user !== null && { contributorId: String(user) }),
      }),
    );
    const missing = new Set(tiles.missing.map(([column, row]) => cellKey(tiles.column + column, tiles.row + row)));
    const cells = byCell(stubs);
    const graph = createClientGraph();
    for (let column = -2; column < 6; column++) {
      for (let row = -2; row < 6; row++) {
        const key = cellKey(tiles.column + column, tiles.row + row);
        addCell(graph, key, missing.has(key) ? null : cells.get(key) ?? []);
      }
    }

    const position = new Map(stubs.map(({ id }, i) => [id, expected.i[i]!]));
    for (const seq of new Set(rows.map((row) => row[1]))) {
      if (!seq) continue;
      const order = graph.frames(seq).map(({ id }) => id);
      const wanted = rows.filter((row) => row[1] === seq).map(([id]) => String(id));
      assert.deepEqual(order, wanted.sort((a, b) => position.get(a)! - position.get(b)!));
    }

    stubs.forEach(({ id }, i) => {
      const track = graph.track(id);
      const wanted = expected.track[i]!;
      if (wanted === null) assert.equal(track, null, id);
      else assert.ok(angleDiff(track!, wanted) < 0.05, `${id}: ${track} for ${wanted}`);
      const { links, alternates } = graph.links(id)!;
      assert.equal(links.map(({ kind, imageId }) => kind[0] + imageId).join(' '), expected.links[i], `links of ${id}`);
      assert.equal(alternates.map(({ imageId, sameDirection }) => (sameDirection ? '' : '-') + imageId).join(' '), expected.alternates[i], `passes at ${id}`);
    });
  });
}
