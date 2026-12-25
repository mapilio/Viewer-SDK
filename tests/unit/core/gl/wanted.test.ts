import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseLevel, tileGrid, visibleCells } from '../../../../src/core/gl/wanted.ts';
import type { TileLevel } from '../../../../src/core/gl/wanted.ts';
import type { Camera } from '../../../../src/core/math/camera.ts';
import { basis } from '../../../../src/core/math/mat3.ts';
import { viewLens } from '../../../../src/core/math/view.ts';
import type { ImageLevel } from '../../../../src/types/index.ts';

const PANORAMA: Camera = { projection: 'equirectangular' };
const base: ImageLevel = { width: 2048, height: 1024, url: '' };
const level = (width: number, height: number, tile: number): ImageLevel => ({ width, height, tileWidth: tile, tileHeight: tile, url: '' });

const density = (width: number): number => width / (2 * Math.PI);

const grid = (cols: number, rows: number): TileLevel => tileGrid([base, level(cols * 512, rows * 512, 512)])!.levels[0]!;

function count(width: number, height: number, pitch: number, cells: TileLevel): [mean: number, least: number, most: number] {
  const lens = viewLens({ fov: 100, width, height });
  const counts = Array.from({ length: 48 }, (_, i) => visibleCells(cells, PANORAMA, basis(i * 7.5, pitch), lens).length);
  return [counts.reduce((sum, n) => sum + n) / 48, Math.min(...counts), Math.max(...counts)];
}

test('the coarsest level that is sharp enough wins', () => {
  const large = [2048, 3840, 7680].map(density);
  const small = [2048, 5376].map(density);
  assert.equal(chooseLevel(large, 480), 1);
  assert.equal(chooseLevel(small, 480), 1);
  assert.equal(chooseLevel(large, 500), 2);
  assert.equal(chooseLevel(large, 144), 0);
  assert.equal(chooseLevel(large, 1e5), 2);
});

test('a level has a quarter more pixels than the middle of the screen, and stays until a coarser one has half as many again', () => {
  const levels = [100, 200, 400];
  assert.deepEqual([79, 80, 81].map((screen) => chooseLevel(levels, screen, 0)), [0, 0, 1]);
  assert.deepEqual([160, 161].map((screen) => chooseLevel(levels, screen, 1)), [1, 2]);
  assert.deepEqual([129, 128, 65, 64].map((screen) => chooseLevel(levels, screen, 2)), [2, 1, 1, 0]);
});

test('a device with little memory makes do with a level that has a fifth less', () => {
  const levels = [100, 200, 400];
  assert.deepEqual([125, 126, 250, 251].map((screen) => chooseLevel(levels, screen, 0, true)), [0, 1, 1, 2]);
  assert.deepEqual([201, 200, 101, 100].map((screen) => chooseLevel(levels, screen, 2, true)), [2, 1, 1, 0]);
});

test('a flat photo, which no view spreads towards the edges, needs no more than the screen shows', () => {
  const levels = [100, 200, 400];
  assert.deepEqual([100, 101, 200, 201].map((screen) => chooseLevel(levels, screen, 0, false, true)), [0, 1, 1, 2]);
  assert.deepEqual([125, 126, 250, 251].map((screen) => chooseLevel(levels, screen, 0, true, true)), [0, 1, 1, 2]);
});

test('tiled levels come finest first, with their shift and their partial cells', () => {
  const { size, levels } = tileGrid([base, level(2000, 1500, 1000), level(4000, 3000, 1000)])!;
  assert.deepEqual(size, [1000, 1000]);
  assert.deepEqual(levels.map(({ index, shift, cols, rows }) => [index, shift, cols, rows]), [[2, 0, 4, 3], [1, 1, 2, 2]]);
  assert.deepEqual(levels[1]!.grid, [2, 1.5]);
  assert.equal(tileGrid([base]), null);
  assert.equal(tileGrid([base, level(4096, 2048, 512), level(8192, 4096, 1024)])!.levels.length, 1);
});

for (const [name, width, height, pitch, native, half] of [
  ['a phone', 390, 844, 0, [8.7, 8, 12], [3.2, 2, 4]],
  ['a phone that looks down', 390, 844, -45, [12.7, 12, 13], [5.4, 5, 6]],
  ['a desktop', 1920, 1080, 0, [6.3, 6, 8], [4.2, 4, 6]],
  ['a desktop that looks down', 1920, 1080, -20, [9.5, 9, 10], [4.3, 4, 6]],
] as const) {
  test(`${name} needs as many tiles as were counted`, () => {
    for (const [cells, want] of [[grid(8, 4), native], [grid(4, 2), half]] as const) {
      const [mean, least, most] = count(width, height, pitch, cells);
      assert.ok(Math.abs(mean - want[0]) <= 0.06, `mean ${mean}, not ${want[0]}`);
      assert.ok(least >= want[1] && most <= want[2] + 1, `${least} to ${most}`);
    }
  });
}

test('the nearest cells come first, and the seam is no edge', () => {
  const cells = visibleCells(grid(8, 4), PANORAMA, basis(170, 20), viewLens({ fov: 90, width: 800, height: 600 }));
  assert.deepEqual(cells[0], { col: 7, row: 1 });
  assert.ok(cells.some(({ col }) => col === 0) && cells.some(({ col }) => col === 6));
  assert.ok(!cells.some(({ col }) => col === 3 || col === 4));
  assert.equal(new Set(cells.map(({ col, row }) => `${col}/${row}`)).size, cells.length);
});

test('a view of a pole needs the whole row', () => {
  const cells = visibleCells(grid(8, 4), PANORAMA, basis(0, 90), viewLens({ fov: 60, width: 500, height: 500 }));
  assert.deepEqual(cells.map(({ row }) => row), new Array(8).fill(0));
});

test('a photo has no tiles beyond its edges', () => {
  const camera: Camera = { projection: 'perspective', width: 4000, height: 3000, hfov: 70 };
  const photo = tileGrid([base, level(4000, 3000, 1000)])!.levels[0]!;
  const lens = viewLens({ fov: 40, width: 800, height: 400 });
  const at = (yaw: number, pitch: number, wide = lens): string[] =>
    visibleCells(photo, camera, basis(yaw, pitch), wide).map(({ col, row }) => `${col}/${row}`);
  assert.deepEqual(at(35, 0, viewLens({ fov: 10, width: 800, height: 400 })), ['3/1']);
  assert.deepEqual(at(180, 0), []);
  assert.equal(at(0, 0, viewLens({ fov: 120, width: 800, height: 800 })).length, 12);
});
