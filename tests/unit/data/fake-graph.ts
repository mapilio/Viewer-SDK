// A navigation graph in the plainest form: every query looks at every point. `useFakeGraph` puts it in the place of
// src/nav/graph.ts for the modules loaded after the call.

import { registerHooks } from 'node:module';
import { bearingBetween, metresBetween } from '../../../src/shared/local.ts';
import type { BindGraph, ClientGraph, GraphOf, PointColumns } from '../../../src/nav/internal.ts';
import type { ImageryProvider, ImageStub, LngLat } from '../../../src/types/index.ts';
import { tilesInBox } from '../../fixtures/tiles.ts';

const REACH = 140;

export interface FakeGraph extends ClientGraph {
  log: string[];
  cells: Map<string, PointColumns | null>;
}

export function createClientGraph(): FakeGraph {
  const cells = new Map<string, PointColumns | null>();
  const gone = new Set<string>();
  const log: string[] = [];
  const listeners = new Set<(ids: readonly string[]) => void>();

  const all = (): ImageStub[] =>
    [...cells.values()].flatMap((points) => (points ? Array.from({ length: points.length }, (_, i) => points.stub(i)) : [])).filter(({ id }) => !gone.has(id));
  const find = (id: string): ImageStub | undefined => all().find((stub) => stub.id === id);
  const frames = (sequenceId: string): ImageStub[] =>
    all()
      .filter((stub) => stub.sequenceId === sequenceId)
      .sort((a, b) => (a.capturedAt! < b.capturedAt! ? -1 : a.capturedAt! > b.capturedAt! ? 1 : Number(a.id) - Number(b.id)));
  const missing = (id: string): { x: number; y: number }[] => {
    const own = find(id);
    if (!own) return [];
    const [lng, lat] = own.lngLat;
    const north = REACH / 111_200;
    const east = north / Math.cos((lat * Math.PI) / 180);
    return tilesInBox(lng - east, lat - north, lng + east, lat + north).filter(({ x, y }) => !cells.has(`${x}/${y}`));
  };
  const changed = (): void => {
    for (const listener of listeners) listener(all().map(({ id }) => id));
  };

  return {
    log,
    cells,
    addCell(x, y, points) {
      log.push(`add ${x}/${y} ${points ? points.length : 'failed'}`);
      cells.set(`${x}/${y}`, points);
      changed();
    },
    removeCell(x, y) {
      log.push(`remove ${x}/${y}`);
      cells.delete(`${x}/${y}`);
    },
    remove(id) {
      gone.add(id);
    },
    restore(id) {
      gone.delete(id);
    },
    near: (lngLat: LngLat, radius) =>
      all()
        .filter((stub) => metresBetween(stub.lngLat, lngLat) <= radius)
        .sort((a, b) => metresBetween(a.lngLat, lngLat) - metresBetween(b.lngLat, lngLat)),
    frames,
    track(id) {
      const own = find(id);
      if (!own?.sequenceId) return null;
      const list = frames(own.sequenceId);
      const at = list.findIndex((stub) => stub.id === id);
      const [from, to] = [list[Math.max(0, at - 1)]!, list[Math.min(list.length - 1, at + 1)]!];
      return from === to ? null : bearingBetween(from.lngLat, to.lngLat);
    },
    missing,
    links(id) {
      const own = find(id);
      if (!own || missing(id).length) return null;
      const list = frames(own.sequenceId!);
      const at = list.findIndex((stub) => stub.id === id);
      const link = (kind: 'next' | 'prev', to: ImageStub | undefined) =>
        to
          ? [
              {
                imageId: to.id,
                kind,
                bearing: bearingBetween(own.lngLat, to.lngLat),
                distance: metresBetween(own.lngLat, to.lngLat),
                projection: to.projection,
                capturedAt: to.capturedAt,
              },
            ]
          : [];
      return { links: [...link('next', list[at + 1]), ...link('prev', list[at - 1])], alternates: [] };
    },
    onChange(cb) {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
  };
}

const bound = new WeakMap<ImageryProvider, ClientGraph>();
export const bindGraph: BindGraph = (provider, graph) => void bound.set(provider, graph);
export const graphOf: GraphOf = (provider) => bound.get(provider) ?? null;
export const fakeOf = (provider: ImageryProvider): FakeGraph => graphOf(provider) as FakeGraph;

export function useFakeGraph(): void {
  registerHooks({
    resolve: (specifier, context, next) => (specifier.endsWith('/nav/graph.ts') ? { url: import.meta.url, shortCircuit: true } : next(specifier, context)),
  });
}
