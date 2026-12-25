import { setImmediate as turn } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { afterEach } from 'node:test';
import { createImageLoader } from '../../../../src/core/load/imageloader.ts';
import type { ImageLoader, TextureStore, TileRef } from '../../../../src/core/internal.ts';
import { pageRecord } from '../../../../src/core/page.ts';
import type { PageRecord } from '../../../../src/core/page.ts';
import { mapilioSource } from '../../../../src/shared/mapilio-source.ts';
import type { DeviceClass, ImageLevel, ImageSource, TransformRequest, ViewerError } from '../../../../src/types/index.ts';
import { World } from '../../../fixtures/world.ts';
import type { WorldRequest } from '../../../fixtures/world.ts';
import type { TownPoint, TownSequenceName } from '../../../fixtures/town.ts';
import { sequence } from '../../../fixtures/town.ts';
import { Clock } from '../../../helpers/clock.ts';

export const IMAGES = 'https://cdn.example.invalid';

export const town = (name: TownSequenceName, index = 10): TownPoint => sequence(name).points[index]!;

export function squaresOf(point: TownPoint, more: Partial<ImageSource> = {}): ImageSource {
  const { uploaded_hash: hash, filename } = point.properties;
  const source = mapilioSource({ hash, filename, width: point.width, height: point.height, imageHost: IMAGES });
  return { ...source, throttled: true, maxConcurrent: 3, ...more };
}

export function sourceOf(point: TownPoint, more: Partial<ImageSource> = {}): ImageSource {
  const source = squaresOf(point);
  return { ...source, levels: source.levels.map((level) => ({ ...level, anyRect: false })), ...more };
}

const tileName = ({ level, col, row }: TileRef): string => `${level}/${col}/${row}`;

export function cells(level: number, cols: number, count: number, from = 0): TileRef[] {
  return Array.from({ length: count }, (_, i) => ({ level, col: (from + i) % cols, row: Math.floor((from + i) / cols) }));
}

export class FakeStore implements TextureStore {
  deviceClass: DeviceClass = 'high';
  readonly log: string[] = [];
  readonly bases = new Map<string, ImageBitmap>();
  readonly tiles = new Map<string, Set<string>>();
  readonly levels = new Map<string, readonly ImageLevel[]>();
  retained: readonly string[] = [];
  limited = false;
  steady = true;
  accepts = true;
  shown = true;
  private _wanted: readonly TileRef[] = [];
  private _changed = new Set<(key: string) => void>();
  private _restored = new Set<() => void>();

  uploadPlaceholder(key: string, bitmap: ImageBitmap): void {
    this.log.push(`placeholder ${key} ${bitmap.width}x${bitmap.height}`);
  }

  uploadBase(key: string, bitmap: ImageBitmap): void {
    this.log.push(`base ${key} ${bitmap.width}x${bitmap.height}`);
    this.bases.set(key, bitmap);
  }

  hasBase(key: string): boolean {
    return this.bases.has(key);
  }

  configureTiles(key: string, levels: readonly ImageLevel[]): void {
    this.levels.set(key, levels);
    this.tiles.set(key, new Set());
  }

  wanted(key: string): ReturnType<TextureStore['wanted']> {
    const tiles = (this.levels.get(key)?.length ?? 0) > 1 ? this._wanted : [];
    return { tiles: this.shown ? tiles : [], limited: this.limited || (!this.shown && tiles.length > 0), steady: this.steady };
  }

  onWantedChange(cb: (key: string) => void): () => void {
    this._changed.add(cb);
    return () => this._changed.delete(cb);
  }

  showTiles(shown: boolean): void {
    this.shown = shown;
  }

  uploadTile(key: string, tile: TileRef, bitmap: ImageBitmap): boolean {
    bitmap.close();
    if (!this.accepts || !this.shown || !this._wanted.some((other) => tileName(other) === tileName(tile))) return false;
    this.log.push(`tile ${tileName(tile)} ${bitmap.width}x${bitmap.height}`);
    this.tiles.get(key)!.add(tileName(tile));
    return true;
  }

  hasTile(key: string, tile: TileRef): boolean {
    return this.tiles.get(key)?.has(tileName(tile)) ?? false;
  }

  retain(keys: readonly string[]): void {
    this.retained = keys;
  }

  onContextRestored(cb: () => void): () => void {
    this._restored.add(cb);
    return () => this._restored.delete(cb);
  }

  get listeners(): number {
    return this._changed.size + this._restored.size;
  }
  want(tiles: readonly TileRef[], key?: string): void {
    this._wanted = tiles;
    if (key !== undefined) for (const cb of [...this._changed]) cb(key);
  }

  loseContext(): void {
    this.bases.clear();
    for (const set of this.tiles.values()) set.clear();
  }

  restoreContext(): void {
    for (const cb of [...this._restored]) cb();
  }
}

export interface Bitmap {
  box: number[] | null;
  width: number;
  height: number;
  options: ImageBitmapOptions;
  closed: boolean;
  close(): void;
}

export interface RigOptions {
  world?: World;
  navigator?: object;
  document?: object;
  transformRequest?: TransformRequest;
  deviceClass?: DeviceClass;
}

export interface Rig {
  world: World;
  clock: Clock;
  window: Window & typeof globalThis;
  page: PageRecord;
  store: FakeStore;
  loader: ImageLoader;
  bitmaps: Bitmap[];
  events: string[];
  errors: ViewerError[];
  /** Called when the connection is back. */
  listeners: Set<() => void>;
  sent(route?: string): { at: number; request: Readonly<WorldRequest> }[];
  another(): { loader: ImageLoader; store: FakeStore; events: string[]; errors: ViewerError[] };
  check(): void;
  fetch: { wrap: ((url: string, response: Response, signal: AbortSignal) => Response) | null };
}

const readSize = async (blob: Blob): Promise<{ width: number; height: number }> => {
  const bytes = new DataView(await blob.arrayBuffer());
  if (bytes.byteLength < 24 || bytes.getUint32(0) !== 0x89504e47) throw new DOMException('Not a picture', 'InvalidStateError');
  return { width: bytes.getUint32(16), height: bytes.getUint32(20) };
};

const rigs: Rig[] = [];

afterEach(() => {
  for (const { world, page, check } of rigs.splice(0)) {
    world.assertNoStrays();
    if (page.limiters.get(IMAGES)?.bucket) check();
  }
});

export function rig({ world = new World({ fileWidth: 1024 }), navigator, document, transformRequest, deviceClass = 'high' }: RigOptions = {}): Rig {
  const bitmaps: Bitmap[] = [];
  const times: number[] = [];
  const control: Rig['fetch'] = { wrap: null };
  const listeners = new Set<() => void>();
  const clock = new Clock({
    fetch: (input, init) => {
      const before = world.requests.length;
      const answer = world.fetch(input, init);
      if (world.requests.length > before) times.push(clock.now);
      return answer.then((response) => control.wrap?.(String(input), response, init!.signal!) ?? response);
    },
    window: {
      navigator,
      document,
      addEventListener: (_type: string, listener: () => void) => void listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => void listeners.delete(listener),
      createImageBitmap: async (picture: Blob | Bitmap, ...rest: [ImageBitmapOptions] | [x: number, y: number, width: number, height: number, options: ImageBitmapOptions]) => {
        const options = rest[rest.length - 1] as ImageBitmapOptions;
        const box = rest.length > 1 ? (rest.slice(0, 4) as number[]) : null;
        if (!(picture instanceof Blob) && picture.closed) throw new DOMException('Closed', 'InvalidStateError');
        const size = box ? { width: box[2]!, height: box[3]! } : picture instanceof Blob ? await readSize(picture) : picture;
        const bitmap: Bitmap = {
          box,
          width: options.resizeWidth ?? size.width,
          height: options.resizeHeight ?? size.height,
          options,
          closed: false,
          close() {
            this.closed = true;
          },
        };
        bitmaps.push(bitmap);
        return bitmap;
      },
    },
  });
  const window = clock.asWindow();
  Object.assign(window, { parent: window });
  const viewer = (): { loader: ImageLoader; store: FakeStore; events: string[]; errors: ViewerError[] } => {
    const store = new FakeStore();
    store.deviceClass = deviceClass;
    const loader = createImageLoader(store, { window, transformRequest });
    const events: string[] = [];
    const errors: ViewerError[] = [];
    loader.onStage((key, stage, { complete, limited }) =>
      events.push(`${stage}${complete ? '' : ' incomplete'}${limited ? ' limited' : ''} ${key.split('/').pop()}`),
    );
    loader.onError((error) => {
      errors.push(error);
      events.push(`error ${error.code}`);
    });
    return { loader, store, events, errors };
  };
  const first = viewer();
  const made: Rig = {
    world,
    clock,
    window,
    listeners,
    page: pageRecord(window),
    ...first,
    bitmaps,
    sent: (route) => world.requests.map((request, i) => ({ at: times[i]! - 1000, request })).filter(({ request }) => !route || request.route === route),
    another: viewer,
    check() {
      world.assertNoStrays();
      assert.ok(world.peak(world.hosts.images) <= 3, `${world.peak(world.hosts.images)} requests at once`);
      assert.deepEqual(
        world.requests.filter(({ url }) => new URL(url).pathname.startsWith('/im/')),
        [],
      );
    },
    fetch: control,
  };
  rigs.push(made);
  return made;
}

export function dripping(all: Pick<Rig, 'clock' | 'fetch'>, bytes: number, gap: number): void {
  const { window } = all.clock;
  all.fetch.wrap = (_url, response, signal) => {
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
        const picture = new Uint8Array(await response.arrayBuffer());
        for (let i = 0; i < bytes; i++) window.setTimeout(() => signal.aborted || controller.enqueue(i ? new Uint8Array(1) : picture), gap * i);
        window.setTimeout(() => signal.aborted || controller.close(), gap * bytes);
      },
    });
    return new Response(body, { headers: response.headers });
  };
}

export function stalled(response: Response, signal: AbortSignal): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(8));
      signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
    },
  });
  return new Response(body, { status: response.status, headers: response.headers });
}

export const settled = async (promise: Promise<unknown>): Promise<'pending' | 'done' | string> => {
  let state = 'pending';
  promise.then(
    () => (state = 'done'),
    (error: { code: string }) => (state = error.code),
  );
  for (let i = 0; i < 12; i++) await turn();
  return state;
};
