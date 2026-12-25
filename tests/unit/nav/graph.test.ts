import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readCell } from '../../../src/data/mapilio/tiles.ts';
import { cellKey, cellsAround } from '../../../src/nav/cells.ts';
import { bindGraph, createClientGraph, graphOf } from '../../../src/nav/graph.ts';
import type { PointColumns } from '../../../src/nav/internal.ts';
import { angleDiff } from '../../../src/shared/angles.ts';
import type { ImageryProvider, ImageStub } from '../../../src/types/index.ts';
import { tileBytes } from '../../fixtures/tiles.ts';
import { addCell, byCell, cellOf, graphFrom, readVectors, secondsAfter, stub } from './world.ts';

interface TownScene {
  name: string;
  tiles: { column: number; row: number; x: number[]; y: number[]; missing: [number, number][] };
  rows: [id: number, ...rest: unknown[]][];
  expected: { track: (number | null)[]; links: string[]; alternates: string[] };
}

function pass(name: string, count: number, at: (i: number) => [x: number, y: number], rest: (i: number) => Partial<ImageStub> = () => ({})): ImageStub[] {
  return Array.from({ length: count }, (_, i) =>
    stub(`${name}${i}`, ...at(i), { sequenceId: name, capturedAt: secondsAfter(i), contributorId: name, ...rest(i) }),
  );
}

const street = pass('s', 60, (i) => [i * 10 - 300, 0]);

const kinds = (links: { kind: string; imageId: string }[] | undefined): string[] => (links ?? []).map(({ kind, imageId }) => `${kind} ${imageId}`);

function finish(steps: Generator<undefined, PointColumns, undefined>): PointColumns {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

for (const name of ['town', 'town-cut']) {
  test(`${name}: point tiles give the links of the reference`, () => {
    const { tiles, rows, expected } = readVectors<{ scenes: TownScene[] }>('nav-frame-order.json').scenes.find((scene) => scene.name === name)!;
    const graph = createClientGraph();
    for (let column = -2; column < 6; column++) {
      for (let row = -2; row < 6; row++) {
        const [x, y] = [tiles.column + column, tiles.row + row];
        const failed = tiles.missing.some(([a, b]) => a === column && b === row);
        const bytes = failed ? null : tileBytes(17, x, y);
        graph.addCell(x, y, bytes && finish(readCell(bytes, 17, x, y)));
      }
    }
    assert.ok(rows.length > 250);
    rows.forEach(([number], i) => {
      const id = String(number);
      const track = graph.track(id);
      const wanted = expected.track[i]!;
      assert.ok(wanted === null ? track === null : angleDiff(track!, wanted) < 0.05, id);
      const { links, alternates } = graph.links(id)!;
      assert.equal(links.map(({ kind, imageId }) => kind[0] + imageId).join(' '), expected.links[i], `links of ${id}`);
      assert.equal(alternates.map(({ imageId, sameDirection }) => (sameDirection ? '' : '-') + imageId).join(' '), expected.alternates[i], `passes at ${id}`);
    });
  });
}

test('links wait for every cell within 140 m, and a failed cell counts as an answer', () => {
  const graph = createClientGraph();
  const cells = byCell(street);
  const focus = street[30]!;
  const needed = cellsAround(focus.lngLat, 140).map(({ x, y }) => cellKey(x, y));
  assert.ok(needed.length > 1);
  addCell(graph, cellKey(...cellOf(focus.lngLat)), cells.get(cellKey(...cellOf(focus.lngLat)))!);
  assert.equal(graph.links(focus.id), null);
  const missing = graph.missing(focus.id).map(({ x, y }) => cellKey(x, y));
  assert.deepEqual(missing.sort(), needed.filter((key) => key !== cellKey(...cellOf(focus.lngLat))).sort());
  missing.forEach((key, i) => {
    assert.equal(graph.links(focus.id), null);
    addCell(graph, key, i ? cells.get(key) ?? [] : null);
  });
  assert.deepEqual(graph.missing(focus.id), []);
  assert.ok(graph.links(focus.id));
});

test('a link and an alternate carry what the point says', () => {
  const other = pass('t', 60, (i) => [i * 10 - 302, 4], (i) => ({ projection: 'perspective', capturedAt: secondsAfter(1000 + i) }));
  const graph = graphFrom([...street, ...other]);
  const { links, alternates } = graph.links('s30')!;
  const next = links[0]!;
  assert.deepEqual({ ...next, bearing: Math.round(next.bearing), distance: Math.round(next.distance * 100) / 100 }, {
    imageId: 's31',
    kind: 'next',
    bearing: 90,
    distance: 10,
    projection: 'equirectangular',
    capturedAt: secondsAfter(31),
    sequenceId: 's',
  });
  assert.equal(alternates.length, 1);
  const { distance, ...rest } = alternates[0]!;
  assert.ok(Math.abs(distance - Math.hypot(2, 4)) < 0.01);
  assert.deepEqual(rest, { imageId: 't30', capturedAt: secondsAfter(1030), sameDirection: true, projection: 'perspective', sequenceId: 't' });
});

test('a cell that arrives late names the images around it that somebody asked about', () => {
  const graph = createClientGraph();
  const cells = byCell(street);
  const edge = street.find(({ lngLat }, i) => i > 20 && cellKey(...cellOf(lngLat)) !== cellKey(...cellOf(street[i + 1]!.lngLat)))!;
  const at = street.indexOf(edge);
  const inner = street[at - 3]!;
  const late = cellKey(...cellOf(street[at + 1]!.lngLat));
  for (const { x, y } of [...cellsAround(edge.lngLat, 140), ...cellsAround(inner.lngLat, 140)]) {
    const key = cellKey(x, y);
    addCell(graph, key, key === late ? null : cells.get(key) ?? []);
  }
  const heard: (readonly string[])[] = [];
  const stop = graph.onChange((ids) => heard.push(ids));
  assert.deepEqual(kinds(graph.links(edge.id)?.links), [`prev s${at - 1}`]);
  assert.deepEqual(kinds(graph.links(inner.id)?.links), [`next s${at - 2}`, `prev s${at - 4}`]);
  addCell(graph, late, cells.get(late)!);
  assert.deepEqual(heard, [[edge.id, inner.id]]);
  assert.deepEqual(kinds(graph.links(edge.id)?.links), [`next s${at + 1}`, `prev s${at - 1}`]);
  addCell(graph, late, cells.get(late)!);
  assert.deepEqual(heard.slice(1), [[edge.id]]);
  graph.links(edge.id);
  stop();
  graph.remove(`s${at + 1}`);
  assert.equal(heard.length, 2);
});

test('an image is named however many others were asked about since', () => {
  const graph = graphFrom(street);
  const heard: string[] = [];
  graph.onChange((ids) => heard.push(...ids));
  graph.links('s30');
  for (const { id } of street.filter((item) => item.id !== 's30')) graph.links(id);
  graph.remove('s31');
  assert.ok(heard.includes('s30'));
  assert.equal(graph.links('s30')!.links[0]!.imageId, 's32');
});

test('an image that waits for its cells is named when one of them comes', () => {
  const graph = createClientGraph();
  const cells = byCell(street);
  const home = cellKey(...cellOf(street[30]!.lngLat));
  addCell(graph, home, cells.get(home)!);
  const heard: string[] = [];
  graph.onChange((ids) => heard.push(...ids));
  assert.equal(graph.links('s30'), null);
  const [first, ...others] = graph.missing('s30').map(({ x, y }) => cellKey(x, y));
  addCell(graph, first!, cells.get(first!) ?? []);
  assert.deepEqual(heard, ['s30']);
  assert.ok(others.length);
});

test('headings of a camera are no direction of travel', () => {
  const strides = (heading: number): ImageStub[] => pass('d', 12, (i) => [i * 70 - 350, 0], () => ({ heading }));
  assert.equal(graphFrom(strides(180)).track('d5'), null);
  assert.equal(graphFrom(strides(98)).track('d5'), 98);
  assert.equal(graphFrom(strides(98)).track('d5', true), null);
  assert.ok(angleDiff(graphFrom(street).track('s30', true)!, 90) < 0.1);
  assert.equal(graphFrom(strides(180).slice(0, 5)).track('d2'), 180);
});

test('a cell that is dropped takes its answers along', () => {
  const graph = graphFrom(street);
  const heard: (readonly string[])[] = [];
  graph.onChange((ids) => heard.push(ids));
  assert.ok(graph.links('s30'));
  graph.removeCell(...cellOf(street[30]!.lngLat));
  assert.equal(graph.links('s30'), null);
  assert.equal(graph.track('s30'), null);
  assert.deepEqual(graph.missing('s30'), []);
  assert.deepEqual(heard, [['s30']]);
});

test('an image that is taken out is walked past', () => {
  const graph = graphFrom(street);
  const heard: (readonly string[])[] = [];
  graph.onChange((ids) => heard.push(ids));
  assert.deepEqual(kinds(graph.links('s30')?.links), ['next s31', 'prev s29']);
  graph.remove('s31');
  assert.deepEqual(heard, [['s30']]);
  assert.deepEqual(kinds(graph.links('s30')?.links), ['next s32', 'prev s29']);
  assert.ok(!graph.frames('s').some(({ id }) => id === 's31'));
  assert.ok(!graph.near(street[31]!.lngLat, 20).some(({ id }) => id === 's31'));
  const [x, y] = cellOf(street[31]!.lngLat);
  addCell(graph, cellKey(x, y), byCell(street).get(cellKey(x, y))!);
  assert.equal(graph.track('s31'), null);
  const before = heard.length;
  graph.remove('nowhere');
  graph.remove('s31');
  assert.equal(heard.length, before);
});

test('an image that was taken out can be put back', () => {
  const graph = graphFrom(street);
  const whole = graph.links('s30');
  graph.remove('s31');
  graph.links('s30');
  const heard: (readonly string[])[] = [];
  graph.onChange((ids) => heard.push(ids));
  graph.restore('s29');
  graph.restore('nowhere');
  assert.deepEqual(heard, []);
  graph.restore('s31');
  assert.deepEqual(heard, [['s30']]);
  assert.deepEqual(graph.links('s30'), whole);
  assert.deepEqual(kinds(graph.links('s31')?.links), ['next s32', 'prev s30']);
  assert.ok(graph.near(street[31]!.lngLat, 20).some(({ id }) => id === 's31'));
});

test('images around a place come nearest first', () => {
  const graph = graphFrom(street);
  assert.deepEqual(graph.near(street[30]!.lngLat, 10.5).map(({ id }) => id), ['s30', 's29', 's31']);
  assert.deepEqual(graph.near(street[30]!.lngLat, 9), [street[30]]);
  assert.deepEqual(graph.near([0, 0], 50), []);
});

test('images without a sequence stand alone', () => {
  const lone = [0, 1, 2].map((i) => stub(`x${i}`, i * 10, 0, { sequenceId: null, heading: i * 90 }));
  const graph = graphFrom(lone);
  assert.deepEqual(['x0', 'x1', 'x2'].map((id) => graph.track(id)), [null, 90, 180]);
  assert.deepEqual(kinds(graph.links('x1')?.links).filter((link) => /next|prev/.test(link)), []);
});

test('unknown times and creators never reach a comparison as numbers', () => {
  const later = pass('t', 30, (i) => [i * 10 + 300, 0]);
  const bare = [...street, ...later].map((item) => {
    const { contributorId: _, ...rest } = item;
    return { ...rest, capturedAt: null };
  });
  const graph = graphFrom(bare);
  for (const { id } of bare) {
    for (const { bearing, distance } of graph.links(id)!.links) assert.ok(Number.isFinite(bearing) && Number.isFinite(distance));
  }
  assert.deepEqual(
    graph.frames('s').map(({ id }) => id),
    [...street].map(({ id }) => id).sort((a, b) => (a < b ? -1 : 1)),
  );
});

test('a graph belongs to the provider it was bound to', () => {
  const [one, two] = [{}, {}] as ImageryProvider[];
  const graph = createClientGraph();
  bindGraph(one!, graph);
  assert.equal(graphOf(one!), graph);
  assert.equal(graphOf(two!), null);
});
