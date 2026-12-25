// The cells the graph is loaded in: the tiles of zoom 17 of the web-mercator pyramid, y counted from the top.

import { RAD } from '../shared/angles.ts';
import { localFrame } from '../shared/local.ts';
import type { LngLat } from '../types/index.ts';

export interface CellAddress {
  x: number;
  y: number;
}

/** Column and row of a position in cells, with fractions. */
export type CellPlace = readonly [x: number, y: number];

/** What can change the links of a photo lies within this many metres: the search radius and the reach of a track. */
export const REACH = 140;

const COLUMNS = 2 ** 17;

export const cellKey = (x: number, y: number): string => `${x}/${y}`;

export function placeInCells([lng, lat]: LngLat): CellPlace {
  return [((lng + 180) / 360) * COLUMNS, ((1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2) * COLUMNS];
}

/** The key of the cell that a position is in. */
export const homeOf = (lngLat: LngLat): string => cellKey(...(placeInCells(lngLat).map(Math.floor) as [number, number]));

/** The cells that a disc around a position touches. */
export function cellsAround(lngLat: LngLat, radius: number): CellAddress[] {
  const [x, y] = placeInCells(lngLat);
  const { east, north } = localFrame(lngLat);
  const perDegree = (radius * COLUMNS) / 360;
  const reachX = perDegree / east;
  const reachY = perDegree / north / Math.cos(lngLat[1] * RAD);
  const cells: CellAddress[] = [];
  for (let row = Math.max(0, Math.floor(y - reachY)); row <= y + reachY && row < COLUMNS; row++) {
    for (let column = Math.floor(x - reachX); column <= x + reachX; column++) {
      // From the centre of the disc to the nearest point of the cell, in radii.
      const dx = Math.max(column - x, 0, x - column - 1) / reachX;
      const dy = Math.max(row - y, 0, y - row - 1) / reachY;
      if (dx * dx + dy * dy <= 1) cells.push({ x: (column + COLUMNS) % COLUMNS, y: row });
    }
  }
  return cells;
}

/** Whether every cell that the straight line between two places touches passes the test. */
export function everyCellBetween(a: CellPlace, b: CellPlace, test: (x: number, y: number) => boolean): boolean {
  if (a[0] > b[0]) [a, b] = [b, a];
  // The short way round, across the antimeridian.
  if (b[0] - a[0] > COLUMNS / 2) [a, b] = [b, [a[0] + COLUMNS, a[1]]];
  const slope = (b[1] - a[1]) / (b[0] - a[0]);
  for (let x = Math.floor(a[0]); x <= b[0]; x++) {
    const from = x <= a[0] ? a[1] : a[1] + (x - a[0]) * slope;
    const to = x + 1 >= b[0] ? b[1] : a[1] + (x + 1 - a[0]) * slope;
    for (let y = Math.floor(Math.min(from, to)); y <= Math.max(from, to); y++) if (!test(x % COLUMNS, y)) return false;
  }
  return true;
}
