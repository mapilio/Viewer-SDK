import type { NavHost, NavShowOptions, PosedNode } from '../../../src/nav/internal.ts';
import { wrap360 } from '../../../src/shared/angles.ts';
import { throwIfAborted } from '../../../src/shared/abort.ts';
import { Clock } from '../../helpers/clock.ts';
import type { GroundCursor, GroundMarker, ImageDescriptor, NavigateEvent, ViewerEventMap, ViewState } from '../../../src/types/index.ts';

export interface Shown {
  node: PosedNode;
  options: NavShowOptions;
  enter(): void;
  resolve(): void;
  reject(error: unknown): void;
}

type Events = { [K in keyof ViewerEventMap]: { type: K; event: ViewerEventMap[K] } }[keyof ViewerEventMap];

class FakeDocument extends EventTarget {
  hidden = false;
}

export class FakeHost implements NavHost {
  manual = false;
  enters = true;
  log: string[] = [];
  events: Events[] = [];
  shows: Shown[] = [];
  markers: readonly GroundMarker[] = [];
  busy: boolean[] = [];
  yaw = 0;
  centre = 0;
  clock = new Clock({ window: { document: new FakeDocument() } });
  page = new EventTarget();
  window = Object.assign(this.clock.asWindow(), {
    addEventListener: this.page.addEventListener.bind(this.page),
    removeEventListener: this.page.removeEventListener.bind(this.page),
  });
  cursors: (GroundCursor | null)[] = [];
  preloads: { id: string; signal: AbortSignal; at: number; isFile: boolean }[] = [];
  loadTime = 0;
  loads: string[] = [];
  size = { width: 6000, height: 3000 };
  loaded = new Set<string>();

  hide(hidden: boolean): void {
    const page = this.clock.window.document;
    page.hidden = hidden;
    page.dispatchEvent(new Event('visibilitychange'));
  }

  back(): void {
    this.page.dispatchEvent(new Event('online'));
  }

  load(id: string, signal?: AbortSignal): Promise<void> {
    if (this.loaded.has(id)) return Promise.resolve();
    this.loads.push(id);
    return new Promise((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason));
      const done = (): void => {
        if (!signal?.aborted) this.loaded.add(id);
        resolve();
      };
      if (this.loadTime) this.clock.window.setTimeout(done, this.loadTime);
      else done();
    });
  }

  async preload(node: PosedNode, { signal, isFile = false }: { signal?: AbortSignal; isFile?: boolean } = {}): Promise<void> {
    this.preloads.push({ id: node.id, signal: signal!, at: this.clock.now, isFile });
    await this.load(node.id, signal);
  }

  setGroundCursor(cursor: GroundCursor | null): void {
    this.cursors.push(cursor);
  }

  async show(node: PosedNode, options: NavShowOptions): Promise<void> {
    let resolve = (): void => {};
    let reject = (_error: unknown): void => {};
    const promise = new Promise<void>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    const enter = (): void => {
      this.log.push('load preview');
      this.centre = node.pose.bearing ?? 0;
      if (options.view?.bearing !== undefined) this.yaw = options.view.bearing - this.centre;
      if (this.enters) options.onEnter?.();
    };
    promise.catch(() => {});
    options.signal?.addEventListener('abort', () => reject(options.signal!.reason));
    this.shows.push({ node, options, enter, resolve, reject });
    if (!this.manual) {
      await this.load(node.id, options.signal);
      throwIfAborted(options.signal);
      enter();
      this.log.push('load base');
      resolve();
    }
    return promise;
  }

  getImage(): ImageDescriptor | null {
    const node = this.shows[this.shows.length - 1]?.node;
    if (!node || node.source) return node ?? null;
    const { width, height } = this.size;
    return { ...node, source: { key: node.id, width, height, levels: [{ url: node.url!, width, height }] } };
  }

  getView(): ViewState {
    return { yaw: this.yaw, bearing: wrap360(this.centre + this.yaw), pitch: 0, fov: 75 } as ViewState;
  }

  space: [most: number, decoded: number] = [Infinity, 3];

  room(): [most: number, decoded: number] {
    return this.space;
  }

  asleep(): Promise<void> | undefined {
    return undefined;
  }

  place = 12;

  getPlace(): number {
    return this.place;
  }

  setGroundMarkers(markers: readonly GroundMarker[]): void {
    this.markers = markers;
  }

  setBusy(busy: boolean): void {
    this.busy.push(busy);
  }

  format(key: string, values?: Record<string, unknown>): string {
    return `${key} ${Math.round(Number(values?.['distance']))}`;
  }

  distance(metres: number): string {
    return `${Math.round(metres)} m`;
  }

  stays = 0;

  stayed(): void {
    this.stays++;
  }

  losses = 0;

  lost(): void {
    this.losses++;
  }

  emit<K extends keyof ViewerEventMap>(type: K, event: ViewerEventMap[K]): void {
    this.events.push({ type, event } as Events);
    const { phase, error } = event as NavigateEvent;
    this.log.push(type === 'navigate' ? `navigate ${phase}${error ? ` ${error.code}` : ''}` : type);
    this.listener?.(type);
  }

  listener?: (type: keyof ViewerEventMap) => void;

  of<K extends keyof ViewerEventMap>(type: K): ViewerEventMap[K][] {
    return this.events.filter((entry) => entry.type === type).map((entry) => entry.event as ViewerEventMap[K]);
  }
}

export const last = <T>(list: readonly T[]): T => list[list.length - 1]!;

export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
}
