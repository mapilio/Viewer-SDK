// Which tiles a view needs.

import type { ImageLevel } from '../../types/index.ts';
import { imagePoint, imageToDirection } from '../math/camera.ts';
import type { Camera } from '../math/camera.ts';
import type { Mat3 } from '../math/mat3.ts';
import { apply } from '../math/mat3.ts';
import { unproject } from '../math/projection.ts';
import type { Lens } from '../math/projection.ts';

/**
 * A level is sharp enough when it has so many times the pixels that the screen shows at its centre. A flat view spreads
 * a panorama towards its edges, so a level that only just does in the middle is soft there. A flat photo is not spread,
 * and needs no more than the screen shows. Devices with little memory have no room for so many tiles, and take a level
 * that is not quite enough.
 */
const ENOUGH = 1.25;
export const ENOUGH_ON_SMALL = 0.8;
/** A finer level in use stays until a coarser one has so many times the pixels it needs. */
const MARGIN = 1.25;
/** Points along each side of the screen that are looked up. An even number, so that none sits on a pole. */
const SAMPLES = 18;

export interface TileLevel {
  /** Place among the levels of the source. */
  index: number;
  /** Levels between this one and the finest. */
  shift: number;
  width: number;
  /** Size in tiles. The last column and row can be partial. */
  grid: readonly [x: number, y: number];
  cols: number;
  rows: number;
}

export interface TileGrid {
  /** Size of a tile, px. */
  size: readonly [width: number, height: number];
  /** Finest first. */
  levels: readonly TileLevel[];
}

/** The levels made of tiles. Null when there are none. */
export function tileGrid(levels: readonly ImageLevel[]): TileGrid | null {
  const ordered = levels.map((level, index) => ({ ...level, index })).reverse();
  const finest = ordered.find((level) => level.tileWidth);
  if (!finest) return null;
  const width = finest.tileWidth!;
  const height = finest.tileHeight ?? width;
  // All layers of the array have one size.
  const tiled = ordered.filter((level) => level.tileWidth === width && (level.tileHeight ?? width) === height);
  return {
    size: [width, height],
    levels: tiled.map((level) => {
      const grid = [level.width / width, level.height / height] as const;
      return {
        index: level.index,
        shift: Math.round(Math.log2(finest.width / level.width)),
        width: level.width,
        grid,
        cols: Math.ceil(grid[0]),
        rows: Math.ceil(grid[1]),
      };
    }),
  };
}

/**
 * Picks a level by its pixels per radian. `densities` ascend and start with the base, `screen` is what the
 * screen shows at the centre, `current` the level in use. The coarsest level that is good enough wins, but a
 * finer one in use stays for a while, so that a view at the limit does not flip.
 */
export function chooseLevel(densities: readonly number[], screen: number, current = 0, isSmall = false, isPhoto = false): number {
  const needed = screen * (isSmall ? ENOUGH_ON_SMALL : isPhoto ? 1 : ENOUGH);
  const enough = densities.findIndex((density) => density >= needed);
  let level = enough < 0 ? densities.length - 1 : enough;
  while (level < current && densities[level]! < needed * MARGIN) level++;
  return level;
}

/**
 * The cells of a level that the view touches, nearest to the centre of the view first. `view` takes
 * view-space directions into the frame of the image.
 */
export function visibleCells(level: TileLevel, camera: Camera, view: Mat3, lens: Lens): { col: number; row: number }[] {
  const { cols, rows } = level;
  const [across, down] = level.grid;
  const around = camera.projection === 'equirectangular';
  const cells = new Set<number>();

  const add = (x: number, y: number): void => {
    if (around) x = (x + across) % across;
    else if (x < 0 || y < 0 || x > across || y > down) return;
    cells.add(Math.min(Math.floor(y), rows - 1) * cols + Math.min(Math.floor(x), cols - 1));
  };

  const points: ([number, number] | null)[] = [];
  /** Adds what lies between a point and an earlier one. */
  const join = (at: [number, number], other: [number, number] | null | undefined): void => {
    if (!other) return;
    let dx = other[0] - at[0];
    if (around) dx -= across * Math.round(dx / across);
    const dy = other[1] - at[1];
    const steps = Math.ceil(4 * Math.max(Math.abs(dx), Math.abs(dy)));
    // Between two points beside a photo there can be a corner of it, but a photo that small needs no tiles.
    for (let i = 1; i < Math.min(steps, 64); i++) add(at[0] + (dx * i) / steps, at[1] + (dy * i) / steps);
  };

  for (let i = 0; i < SAMPLES * SAMPLES; i++) {
    const col = i % SAMPLES;
    const row = (i - col) / SAMPLES;
    const uv = imagePoint(camera, apply(view, unproject(lens, (2 * col) / (SAMPLES - 1) - 1, 1 - (2 * row) / (SAMPLES - 1))));
    const at: [number, number] | null = uv && [uv[0] * across, uv[1] * down];
    points.push(at);
    if (!at) continue;
    add(...at);
    if (col) join(at, points[i - 1]);
    join(at, points[i - SAMPLES]);
  }

  return [...cells]
    .map((cell) => {
      const col = cell % cols;
      const row = (cell - col) / cols;
      const centre = imageToDirection(camera, (col + Math.min(1, across - col) / 2) / across, (row + Math.min(1, down - row) / 2) / down);
      return { col, row, near: centre[0] * view[6]! + centre[1] * view[7]! + centre[2] * view[8]! };
    })
    .sort((a, b) => b.near - a.near)
    .map(({ col, row }) => ({ col, row }));
}
