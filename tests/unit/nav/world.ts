import { readFileSync } from 'node:fs';
import { joinPoints } from '../../../src/data/points.ts';
import { cellKey, placeInCells } from '../../../src/nav/cells.ts';
import { createClientGraph } from '../../../src/nav/graph.ts';
import type { ClientGraph } from '../../../src/nav/internal.ts';
import { fromLocal, localFrame } from '../../../src/shared/local.ts';
import type { ImageStub, LngLat } from '../../../src/types/index.ts';

export const ORIGIN: LngLat = [10, 50];

const DAY = Date.UTC(2020, 5, 1, 12);

export const place = (x: number, y: number, origin: LngLat = ORIGIN): LngLat => fromLocal(localFrame(origin), x, y);

export const secondsAfter = (seconds: number): string => new Date(DAY + seconds * 1000).toISOString();

export function stub(id: string, x: number, y: number, rest: Partial<ImageStub> = {}): ImageStub {
  return {
    id,
    lngLat: place(x, y),
    sequenceId: 'a',
    capturedAt: null,
    projection: 'equirectangular',
    heading: null,
    contributorId: 'someone',
    ...rest,
  };
}

export const cellOf = (lngLat: LngLat): [x: number, y: number] => placeInCells(lngLat).map(Math.floor) as [number, number];

export function byCell(stubs: readonly ImageStub[]): Map<string, ImageStub[]> {
  const cells = new Map<string, ImageStub[]>();
  for (const item of stubs) {
    const key = cellKey(...cellOf(item.lngLat));
    cells.set(key, [...(cells.get(key) ?? []), item]);
  }
  return cells;
}

export function addCell(graph: ClientGraph, key: string, stubs: readonly ImageStub[] | null): void {
  const [x, y] = key.split('/').map(Number) as [number, number];
  graph.addCell(x, y, stubs && joinPoints(null, stubs));
}

export function graphFrom(stubs: readonly ImageStub[]): ClientGraph {
  const graph = createClientGraph();
  const cells = byCell(stubs);
  for (const [key, list] of cells) addCell(graph, key, list);
  for (const { id } of stubs) for (const { x, y } of graph.missing(id)) addCell(graph, cellKey(x, y), []);
  return graph;
}

export const readVectors = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../../vectors/${name}`, import.meta.url), 'utf8')) as T;
