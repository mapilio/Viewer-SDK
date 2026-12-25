import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellKey, cellsAround, everyCellBetween, placeInCells } from '../../../src/nav/cells.ts';
import { Grid } from '../../../src/nav/grid.ts';
import { metresBetween } from '../../../src/shared/local.ts';
import { place } from './world.ts';

const pseudo = (seed: number) => () => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};

test('the grid finds everything within a radius', () => {
  const random = pseudo(7);
  const points = Array.from({ length: 2000 }, () => [(random() - 0.5) * 800, (random() - 0.5) * 800] as const);
  const grid = new Grid<number>();
  points.forEach(([x, y], i) => grid.add(x, y, i));
  for (let i = 0; i < 200; i++) {
    const [x, y, radius] = [(random() - 0.5) * 900, (random() - 0.5) * 900, random() * 150];
    const found = new Set(grid.around(x, y, radius));
    points.forEach(([px, py], at) => {
      const distance = Math.hypot(px - x, py - y);
      if (distance <= radius) assert.ok(found.has(at));
      if (found.has(at)) assert.ok(distance <= (radius + 25) * Math.SQRT2);
    });
  }
});

test('a cell is around a place when the disc reaches into it', () => {
  const centre = place(0, 0);
  const cells = new Set(cellsAround(centre, 140).map(({ x, y }) => cellKey(x, y)));
  const reached = new Set<string>();
  for (let x = -150; x <= 150; x += 1) {
    for (let y = -150; y <= 150; y += 1) {
      const spot = place(x, y);
      if (metresBetween(centre, spot) <= 140) reached.add(placeInCells(spot).map(Math.floor).join('/'));
    }
  }
  assert.deepEqual([...cells].sort(), [...reached].sort());
});

test('the cells around a place go on across the 180th meridian', () => {
  const columns = new Set(cellsAround([179.9999, 0], 140).map(({ x }) => x));
  assert.deepEqual(columns, new Set([131071, 0]));
});

test('the way between two places touches every cell it leads through', () => {
  const visited = (a: readonly [number, number], b: readonly [number, number]): string[] => {
    const cells: string[] = [];
    everyCellBetween(a, b, (x, y) => !!cells.push(`${x}/${y}`));
    return cells.sort();
  };
  assert.deepEqual(visited([1.5, 1.5], [1.6, 1.9]), ['1/1']);
  assert.deepEqual(visited([1.5, 1.5], [3.5, 1.5]), ['1/1', '2/1', '3/1']);
  assert.deepEqual(visited([1.5, 1.5], [1.5, 3.5]), ['1/1', '1/2', '1/3']);
  assert.deepEqual(visited([1.9, 1.5], [2.5, 2.9]), ['1/1', '2/1', '2/2']);
  assert.deepEqual(visited([2.5, 2.9], [1.9, 1.5]), ['1/1', '2/1', '2/2']);
  assert.deepEqual(visited([131071.5, 4.5], [0.5, 4.5]), ['0/4', '131071/4']);
  assert.equal(everyCellBetween([1.5, 1.5], [3.5, 1.5], (x) => x !== 2), false);
});
