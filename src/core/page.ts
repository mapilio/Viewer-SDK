// What the viewers of a page share: browsers limit WebGL contexts and GPU memory per page or
// process, and an image host sees all viewers of a page as one client.
//
// Only the data is here. The engine decides who gets a context and memory, the loader decides
// when a request starts. Several copies of the library work on the same record, so a change to any
// shape below needs a new version. Times are in ms as returned by performance.now().

import { pageTable } from '../shared/registry.ts';
import type { RequestParameters } from '../types/index.ts';

/** A live WebGL context and the viewer that draws with it. */
export interface ContextSlot {
  /** When the viewer was last on screen; Infinity while it is. */
  visibleAt: number;
  /** The viewer waits for its context, or for a picture to draw with it. Taking it away now would only make it ask again. */
  readonly isBusy: boolean;
  /** Takes the context away: the viewer shows its last frame and leaves the slot. */
  demote(): void;
}

/** A released context. The next viewer restores it instead of creating one. */
export interface PooledContext {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext;
  /** Has to be kept: a lost context hands out no extensions. */
  readonly loss: WEBGL_lose_context;
  /** The attributes it was created with; a lost context does not tell. */
  readonly attributes: Readonly<WebGLContextAttributes>;
  /** The browser has told that it is lost. Before that it cannot be restored. */
  isLost: boolean;
}

/** GPU texture memory of one viewer. */
export interface GpuUse {
  baseBytes: number;
  tileBytes: number;
  /** Last interaction with the viewer; 0 = none yet. */
  usedAt: number;
  /** CSS pixels of the viewer on screen. */
  visibleArea: number;
  /** The viewers may have changed places in holdsTiles(): frees the tile array, or makes room for one again. */
  update(): void;
}

export interface CachedBlob {
  readonly blob: Blob;
  /** One token per viewer that asked for it. */
  readonly users: Set<object>;
}

/** Compressed image files. */
export interface BlobCache {
  /** By requestKey(), least recently used first. */
  readonly entries: Map<string, CachedBlob>;
  /** Sum of the sizes. */
  bytes: number;
  /** Most bytes to keep; 0 until a viewer sets it. */
  limit: number;
}

/** An image request that waits or runs. A second caller with the same key joins it. */
export interface PageRequest {
  /** See requestKey(). */
  readonly key: string;
  readonly promise: Promise<Blob>;
  /** 0 is the most urgent. A caller in more of a hurry lowers it. */
  priority: number;
  /** When it was made. */
  readonly since: number;
  /** Callers that still want the answer. */
  callers: number;
  /**
   * Called by whoever has a free slot, which may be another viewer. Resolves when the slot is free again; undefined
   * when nothing was sent.
   */
  start(): Promise<unknown> | undefined;
  abort(): void;
}

/** Whether a route of an image host is given a rest. */
export interface Breaker {
  /** Times of the latest failures. */
  failures: number[];
  /** Open, that is without requests, before this time; 0 when it is closed. */
  until: number;
  /** One request is finding out whether the route works again. */
  probing: boolean;
}

/** Shared limit for the requests to one image origin. */
export interface OriginLimiter {
  readonly origin: string;
  /** The lowest limit any source declared for the origin. */
  limit: number;
  /** Requests allowed at the moment, 1 to `limit`. Follows the response times. */
  concurrency: number;
  /**
   * Numbers of the occupied slots, counted from 0. A request to a throttled origin keeps its slot also when nobody
   * wants the answer any more.
   */
  readonly slots: Set<number>;
  /** How many of them tiles occupy. */
  tiles: number;
  /** Fast answers in a row. */
  streak: number;
  /** Header times in ms of the latest requests per route, oldest first. */
  readonly times: Map<string, number[]>;
  /** By route: no tile request before this time. */
  readonly tilesAfter: Map<string, number>;
  /** Token bucket of a throttled origin, else null. */
  bucket: { tokens: number; filledAt: number } | null;
  readonly waiting: PageRequest[];
  /** By route. */
  readonly breakers: Map<string, Breaker>;
}

/** What is known about the connection from the image files that have come in. See load/line.ts. */
export interface Line {
  /** Bodies that are coming in. */
  bodies: number;
  /** When that number or `bytes` was brought up to date. */
  at: number;
  /** Bytes, and the time they took. Both fade. */
  bytes: number;
  ms: number;
  /** All bytes since the page was opened. */
  sum: number;
  /** Undefined until enough has come in to tell. */
  isSlow?: boolean;
  /** Called when `isSlow` has changed. */
  readonly listeners: Set<() => void>;
}

export interface PageRecord {
  /** Whether the page gets a WebGL 2 context; null until a viewer has tried. */
  webgl2: boolean | null;
  readonly contexts: Set<ContextSlot>;
  readonly pool: PooledContext[];
  readonly gpu: Set<GpuUse>;
  readonly blobs: BlobCache;
  /** By image origin. */
  readonly limiters: Map<string, OriginLimiter>;
  /** By requestKey(). */
  readonly requests: Map<string, PageRequest>;
  readonly line: Line;
  /** Settles when the large files that are being decoded, one after the other, are done. */
  decoding: Promise<unknown>;
}

const INITIAL_CONCURRENCY = 2;

const createRecord = (): PageRecord => ({
  webgl2: null,
  contexts: new Set(),
  pool: [],
  gpu: new Set(),
  blobs: { entries: new Map(), bytes: 0, limit: 0 },
  limiters: new Map(),
  requests: new Map(),
  line: { bodies: 0, at: 0, bytes: 0, ms: 0, sum: 0, listeners: new Set() },
  decoding: Promise.resolve(),
});

/** The record of the page, the same one for every viewer and every copy of the library. */
export function pageRecord(scope: object = globalThis): PageRecord {
  return pageTable('page', 1, createRecord, scope);
}

/**
 * What makes two requests the same one. Viewers can send different credentials and headers for one URL, and
 * the answer to one of them must not reach another.
 */
export function requestKey({ url, credentials = 'omit', headers = {} }: RequestParameters): string {
  const fields = Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]);
  if (credentials === 'omit' && !fields.length) return url;
  return JSON.stringify([url, credentials, ...fields.sort()]);
}

/**
 * Whether a viewer is one of the `most` that may have tiles: first those used last, then those of which most is on
 * screen. The others go on with their base textures.
 */
export function holdsTiles(page: PageRecord, own: GpuUse, most: number): boolean {
  const order = [...page.gpu].sort((a, b) => b.usedAt - a.usedAt || b.visibleArea - a.visibleArea);
  return order.indexOf(own) < most;
}

/** Texture memory in use by all viewers of the page. */
export function gpuBytes(page: PageRecord): number {
  let sum = 0;
  for (const use of page.gpu) sum += use.baseBytes + use.tileBytes;
  return sum;
}

/** The limiter of an origin. `limit` is what the caller's source declares; the lowest one holds. */
export function originLimiter(page: PageRecord, origin: string, limit: number): OriginLimiter {
  let limiter = page.limiters.get(origin);
  if (!limiter) {
    limiter = {
      origin,
      limit,
      concurrency: INITIAL_CONCURRENCY,
      slots: new Set(),
      tiles: 0,
      streak: 0,
      times: new Map(),
      tilesAfter: new Map(),
      bucket: null,
      waiting: [],
      breakers: new Map(),
    };
    page.limiters.set(origin, limiter);
  }
  limiter.limit = Math.min(limiter.limit, limit);
  limiter.concurrency = Math.min(limiter.concurrency, limiter.limit);
  return limiter;
}
