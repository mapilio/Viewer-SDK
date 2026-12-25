import { isViewerError, viewerError } from './errors.ts';

export interface LinkedAbort {
  readonly signal: AbortSignal;
  abort(reason?: unknown): void;
  /** Lets go of the parents once the work is done. Needed when a parent outlives the work. */
  release(): void;
}

/** A controller that aborts by itself as soon as one of the parents does, with the parent's reason. */
export function linkAbort(...parents: (AbortSignal | null | undefined)[]): LinkedAbort {
  const controller = new AbortController();
  const follow = (event: Event): void => abort((event.target as AbortSignal).reason);
  const release = (): void => {
    for (const parent of parents) parent?.removeEventListener('abort', follow);
  };
  const abort = (reason?: unknown): void => {
    release();
    controller.abort(reason);
  };
  const aborted = parents.find((parent) => parent?.aborted);
  if (aborted) controller.abort(aborted.reason);
  else for (const parent of parents) parent?.addEventListener('abort', follow);
  return { signal: controller.signal, abort, release };
}

/** The timer functions of a window, or of a clock that a test turns by hand. */
export interface Timers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

export interface Timeout {
  /** Starts the time over, with another length if one is given. */
  restart(ms?: number): void;
  stop(): void;
}

/** Calls `run` once after `ms`, unless it is stopped or restarted before. */
export function startTimeout(ms: number, run: () => void, timers: Timers = globalThis as Timers): Timeout {
  let id: unknown;
  const stop = (): void => timers.clearTimeout(id);
  const restart = (next = ms): void => {
    stop();
    ms = next;
    id = timers.setTimeout(run, ms);
  };
  restart();
  return { restart, stop };
}

/** Whether an error says that the work was called off, not that it failed. */
export function isAborted(error: unknown): boolean {
  if (isViewerError(error)) return error.code === 'aborted' || error.code === 'superseded';
  return (error as { name?: unknown } | null | undefined)?.name === 'AbortError';
}

export function throwIfAborted(signal: AbortSignal | null | undefined): void {
  if (signal?.aborted) throw viewerError('aborted', undefined, { cause: signal.reason });
}
