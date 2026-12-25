// Loads ahead of the next move: what is known about an image, then its base.

import { linkAbort, type LinkedAbort } from '../shared/abort.ts';
import type { ImageId, NavLink, ProviderNode } from '../types/index.ts';

/** Requests for data, and for pictures, that run at a time. */
const MOST_ASKED = 3;
const MOST_DRAWN = 3;

export const ignore = (): void => {};

/** A promise that is settled from outside, and that nobody has to listen to. */
export interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

export function defer<T>(): Deferred<T> {
  let resolve!: Deferred<T>['resolve'];
  let reject!: Deferred<T>['reject'];
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  promise.catch(ignore);
  return { promise, resolve, reject };
}

export interface Want {
  id: ImageId;
  /** Its picture too. */
  base?: boolean;
  /** Only the file of its picture, which is not decoded yet. */
  file?: boolean;
  /** Its links too, because the image behind it is wanted. */
  onward?: boolean;
  /** Somebody waits for it, so it does not queue. */
  now?: boolean;
}

export interface PrefetchSource {
  /**
   * What is wanted, the most likely first. Asked again whenever something has arrived, because the links of one
   * image lead to the next. Null: leave everything as it is.
   */
  rank(): readonly Want[] | null;
  node(id: ImageId, signal: AbortSignal): Promise<ProviderNode>;
  links(node: ProviderNode, signal: AbortSignal): Promise<readonly NavLink[]>;
  draw(node: ProviderNode, signal: AbortSignal, isFile: boolean): Promise<void>;
  failed(id: ImageId, error: unknown): void;
}

interface Job {
  readonly control: LinkedAbort;
  node?: ProviderNode;
  links?: readonly NavLink[];
  asking?: boolean;
  drawing?: boolean;
  /** Not asked again as long as it is wanted. */
  failed?: boolean;
  /** How much of the picture was asked for. */
  drawn?: 'file' | 'base';
  /** Whether at least its file has come. */
  there?: boolean;
  /** Resolves when the picture is there, or will not come. */
  readonly ready: Deferred<void>;
}

export interface Prefetch {
  /** Goes by the ranking of this moment. What is no longer in it is called off. */
  update(): void;
  known(id: ImageId): Pick<Job, 'node' | 'links' | 'drawn' | 'there'> | undefined;
  /** Resolves when the picture of an image is there, or will not come this way. */
  ready(id: ImageId): Promise<void>;
}

export function createPrefetch(source: PrefetchSource): Prefetch {
  const jobs = new Map<ImageId, Job>();

  /** Runs a request of a job, unless too many of its kind are under way. */
  function run(id: ImageId, job: Job, state: 'asking' | 'drawing', most: number, work: () => Promise<void>): void {
    if ([...jobs.values()].filter((other) => other[state]).length >= most) return;
    job[state] = true;
    work()
      .catch((error: unknown) => {
        job.failed = true;
        job.ready.resolve();
        if (jobs.get(id) === job) source.failed(id, error);
      })
      .then(() => {
        job[state] = false;
        if (jobs.get(id) === job) update();
      });
  }

  function update(): void {
    const wants = source.rank();
    if (!wants) return;
    for (const [id, job] of jobs) {
      if (wants.some((want) => want.id === id)) continue;
      jobs.delete(id);
      job.control.abort();
      job.ready.resolve();
    }
    /** Whether an image that is needed before cannot ask for its picture yet. That one goes first. */
    let isHeld = false;
    for (const { id, base, file, onward, now } of wants) {
      let job = jobs.get(id)!;
      if (!job) jobs.set(id, (job = { control: linkAbort(), ready: defer() }));
      const { signal } = job.control;
      const { node } = job;
      // Where only the picture has failed, the way still leads through the image.
      if (!job.asking && (node ? onward && !job.links : !job.failed)) {
        run(id, job, 'asking', now ? Infinity : MOST_ASKED, async () => {
          // Without its links the image itself is still of use.
          if (node) job.links = await source.links(node, signal).catch(() => []);
          else job.node = await source.node(id, signal);
        });
      }
      if (job.failed) continue;
      if (!node) isHeld ||= !!(base || file);
      else if (!isHeld && !job.drawing && (base ? job.drawn !== 'base' : file && !job.drawn)) {
        // To decode a file that is there costs the host nothing.
        run(id, job, 'drawing', now || job.drawn ? Infinity : MOST_DRAWN, async () => {
          job.drawn = base ? 'base' : 'file';
          await source.draw(node, signal, !base);
          job.there = true;
          if (base) job.ready.resolve();
        });
      }
    }
  }

  return { update, known: (id) => jobs.get(id), ready: async (id) => jobs.get(id)?.ready.promise };
}
