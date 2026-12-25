// Loads the capture points around a place, cell by cell, and keeps the navigation graph in step with what is
// loaded. A cell is a tile of zoom 17. Where the points of a cell come from is up to the provider.

import { type CellAddress, cellKey, cellsAround, homeOf, REACH } from '../nav/cells.ts';
import type { ClientGraph, PointColumns } from '../nav/internal.ts';
import { startTimeout, type Timeout } from '../shared/abort.ts';
import { viewerError } from '../shared/errors.ts';
import { Lru } from '../shared/lru.ts';
import type { ImageId, ImageryProvider, ImageStub, LngLat, RequestOptions } from '../types/index.ts';
import { joinPoints } from './points.ts';
import { aborted, type Scope, type Shared } from './request.ts';

/** The zoom whose tiles are the cells. */
export const CELL_ZOOM = 17;

/** Half the side of the box that is asked for around an image when its cell cannot tell. */
const NEARBY = 60;
/** Milliseconds until a cell that failed is asked for again; twice as many after each further failure. */
const RETRY = 30_000;
/** Cells kept, on top of those around the images in use. */
const KEPT = 16;
/** Areas that count as in use because a viewer went there last. */
const VISITED = 8;

type Links = Awaited<ReturnType<NonNullable<ImageryProvider['getLinks']>>>;

interface Held extends CellAddress {
  /** Null as long as the cell could not be loaded, for the reason in `error`. */
  tile: PointColumns | null;
  error: unknown;
  /** Images that were found by other means, by id. */
  extra: Map<ImageId, ImageStub>;
  failures: number;
  retry?: Timeout;
}

export interface CellSource {
  /** `urgent`: somebody stands in this cell and waits. */
  load(cell: CellAddress, options: RequestOptions & { signal: AbortSignal }, urgent: boolean): Promise<PointColumns>;
  /** Asks for the images in a box by other means, where a cell failed or does not know an image yet. */
  around?(center: LngLat, radius: number, options: RequestOptions): Promise<ImageStub[]>;
}

const keyOf = ({ x, y }: CellAddress): string => cellKey(x, y);
const reachOf = (lngLat: LngLat): string[] => cellsAround(lngLat, REACH).map(keyOf);

export interface Cells {
  /** A viewer goes to this place. It need not say when it leaves, so the last few places stay. */
  use(lngLat: LngLat): void;
  near(center: LngLat, radius: number, options: RequestOptions): Promise<ImageStub[]>;
  /** The links of an image, once every cell of its neighbourhood is loaded or has failed. */
  links(own: ImageStub, options: RequestOptions): Promise<Links>;
  destroy(): void;
}

export function createCells(graph: ClientGraph, scope: Scope, shared: Shared, source: CellSource): Cells {
  // Areas that must stay, as the keys of their cells.
  const running = new Set<string[]>();
  const retained = new Map<object, string[]>();
  let visited: string[][] = [];
  /** Boxes whose images are in the graph already. */
  const asked = new Set<string>();
  const held = new Lru<string, Held>({
    max: KEPT,
    keep: isNeeded,
    onEvict: ({ x, y, retry }) => {
      retry?.stop();
      graph.removeCell(x, y);
    },
  });
  graph.retain = (owner, at) => {
    if (at) retained.set(owner, reachOf(at));
    else retained.delete(owner);
    held.trim();
  };

  function isNeeded(key: string): boolean {
    return [...running, ...retained.values(), ...visited].some((area) => area.includes(key));
  }

  const hasFailed = (cell: CellAddress): boolean => held.peek(keyOf(cell))?.tile === null;

  async function using<T>(cells: CellAddress[], work: () => Promise<T>): Promise<T> {
    const area = cells.map(keyOf);
    running.add(area);
    try {
      return await work();
    } finally {
      running.delete(area);
      held.trim();
    }
  }

  async function ensure(area: CellAddress[], options: RequestOptions, home?: string): Promise<void> {
    await Promise.all(
      area.map((cell) => {
        const key = keyOf(cell);
        return held.get(key) ?? shared.join(key, options.signal, (signal) => load(cell, { ...options, signal }, key === home && options.priority !== 'low'));
      }),
    );
  }

  async function load({ x, y }: CellAddress, options: RequestOptions & { signal: AbortSignal }, urgent: boolean): Promise<void> {
    const key = cellKey(x, y);
    let tile: PointColumns | null = null;
    let error: unknown;
    try {
      tile = await source.load({ x, y }, options, urgent);
    } catch (failure) {
      error = failure;
    }
    if (options.signal.aborted) throw aborted(options.signal);
    const cell: Held = held.peek(key) ?? { x, y, tile, error, extra: new Map(), failures: 0 };
    Object.assign(cell, { tile, error });
    if (!tile) cell.retry = startTimeout(RETRY * 2 ** cell.failures++, () => again(cell), scope);
    asked.clear();
    held.set(key, cell);
    // When it failed again the graph has all there is.
    if (tile || cell.failures < 2) put(cell);
  }

  function again(cell: Held): void {
    const key = keyOf(cell);
    if (!isNeeded(key)) held.delete(key);
    else void shared.join(key, undefined, (signal) => load(cell, { signal }, false)).catch(() => {});
  }

  function put({ x, y, tile, extra }: Held): void {
    const lacking = new Map(extra);
    if (tile && extra.size) for (let i = 0; i < tile.length; i++) lacking.delete(tile.id(i));
    graph.addCell(x, y, lacking.size ? joinPoints(tile, [...lacking.values()]) : tile);
  }

  /** Adds images to the cells around a place that are not in their tiles, `own` among them. */
  async function repair(center: LngLat, radius: number, options: RequestOptions, own?: ImageStub): Promise<void> {
    const home = held.peek(homeOf(center));
    const { around } = source;
    const box = [...center, radius].join();
    const found = own ? [own] : [];
    try {
      if (!around) {
        if (home?.error) throw home.error;
      } else if (!asked.has(box)) {
        found.push(...(await around(center, radius, options)));
        asked.add(box);
      }
    } catch (error) {
      // What is loaded still makes for links, unless it is the very cell that is not there.
      if (home?.error || options.signal?.aborted || shared.ended) throw error;
    }
    const known = new Set(graph.near(center, 2 * radius).map(({ id }) => id));
    const changed = new Set<Held>();
    for (const stub of found) {
      const cell = held.peek(homeOf(stub.lngLat));
      if (!cell || known.has(stub.id) || cell.extra.has(stub.id)) continue;
      cell.extra.set(stub.id, stub);
      changed.add(cell);
    }
    for (const cell of changed) put(cell);
  }

  function use(lngLat: LngLat): void {
    const area = reachOf(lngLat);
    visited = [area, ...visited.filter((other) => other.join() !== area.join())].slice(0, VISITED);
  }

  return {
    use,
    near(center, radius, options) {
      const area = cellsAround(center, radius);
      return using(area, async () => {
        await ensure(area, options, homeOf(center));
        if (area.some(hasFailed)) await repair(center, radius, options);
        return graph.near(center, radius);
      });
    },
    async links(own, options) {
      const { id, lngLat } = own;
      const area = cellsAround(lngLat, REACH);
      if (options.priority !== 'low') use(lngLat);
      return using(area, async () => {
        await ensure(area, options, homeOf(lngLat));
        const known = graph.near(lngLat, 1).some((stub) => stub.id === id);
        if (!known || cellsAround(lngLat, NEARBY).some(hasFailed)) await repair(lngLat, NEARBY, options, own);
        // The graph goes by the position in the tile, which is rounded.
        await ensure(graph.missing(id), options);
        const links = graph.links(id);
        if (!links) throw viewerError('provider_error', 'The surroundings of the image are not known', { imageId: id });
        return links;
      });
    },
    destroy() {
      visited = [];
      running.clear();
      retained.clear();
      held.clear();
    },
  };
}
