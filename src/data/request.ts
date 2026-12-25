import { linkAbort, startTimeout } from '../shared/abort.ts';
import { isViewerError, type ViewerError, viewerError } from '../shared/errors.ts';
import type { ProviderRequestOptions, RequestKind, RequestOptions } from '../types/index.ts';

/** What the data layer uses of a window: the network, the timers and the clock. */
export type Scope = Pick<Window & typeof globalThis, 'fetch' | 'setTimeout' | 'clearTimeout' | 'performance'>;

/** Milliseconds a data request may take, body included. */
const TIMEOUT = 10_000;

export const aborted = (signal: AbortSignal): ViewerError => viewerError('aborted', undefined, { cause: signal.reason });

/**
 * Sends a request and hands the body of the answer to `read`, which throws when it is not what was asked for. With `form`
 * it is a POST of these fields, which needs no preflight.
 */
export type Send = <B, T>(url: string, kind: RequestKind, options: RequestOptions, body: 'json' | 'arrayBuffer' | 'text', read: (body: B) => T, form?: URLSearchParams) => Promise<T>;

/** Every failure rejects with a ViewerError. */
export function createSend(scope: Scope, { credentials = 'omit', transformRequest }: ProviderRequestOptions): Send {
  return async (url, kind, { signal, priority }, body, read, form) => {
    const work = linkAbort(signal);
    const timeout = startTimeout(TIMEOUT, () => work.abort(viewerError('timeout')), scope);
    let unreadable = false;
    try {
      if (signal?.aborted) throw signal.reason;
      const changed = transformRequest?.(url, kind);
      const request = typeof changed === 'string' ? { url: changed } : { url, ...changed };
      const response = await scope.fetch(request.url, {
        credentials: request.credentials ?? credentials,
        headers: request.headers,
        priority,
        signal: work.signal,
        ...(form && { method: 'POST', body: form }),
      });
      const { ok, status } = response;
      if (!ok) throw viewerError(status === 429 ? 'rate_limited' : 'provider_error', `The server answered ${status}`, { status });
      const content = await response[body]();
      unreadable = true;
      return read(content);
    } catch (error) {
      if (signal?.aborted) throw aborted(signal);
      if (work.signal.aborted) throw work.signal.reason;
      // The WFS reports its failures in XML with status 200, which ends up here as a syntax error.
      if (unreadable || (error as Error | null)?.name === 'SyntaxError') throw viewerError('provider_error', 'The answer cannot be read', { cause: error });
      throw isViewerError(error) ? error : viewerError('network', undefined, { cause: error });
    } finally {
      timeout.stop();
      work.release();
    }
  };
}

interface Job {
  promise: Promise<unknown>;
  controller: AbortController;
  /** How each caller is sent away with an error. */
  callers: Set<(error: unknown) => void>;
}

/** Runs one piece of work per key, however many callers wait for it. */
export class Shared {
  /** Nothing is started any more, and nobody waits. */
  ended = false;
  private _jobs = new Map<unknown, Job>();

  /** Joins the work under this key or starts it. It is called off once every caller has given up. */
  join<T>(key: unknown, signal: AbortSignal | undefined, start: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.ended) return Promise.reject(viewerError('destroyed'));
    if (signal?.aborted) return Promise.reject(aborted(signal));
    const jobs = this._jobs;
    let job = jobs.get(key)!;
    const over = (): void => {
      if (jobs.get(key) === job) jobs.delete(key);
    };
    if (!job) {
      const controller = new AbortController();
      jobs.set(key, (job = { promise: start(controller.signal), controller, callers: new Set() }));
      job.promise.then(over, over);
    }
    const { promise, controller, callers } = job;
    return new Promise<T>((resolve, reject) => {
      const giveUp = (): void => leave(aborted(signal!));
      const stay = (): void => signal?.removeEventListener('abort', giveUp);
      const leave = (error: unknown): void => {
        stay();
        reject(error);
        callers.delete(leave);
        if (callers.size) return;
        over();
        controller.abort();
      };
      callers.add(leave);
      signal?.addEventListener('abort', giveUp);
      (promise as Promise<T>).then((value) => {
        stay();
        resolve(value);
      }, leave);
    });
  }

  /** Calls everything off. All who wait, and all who come later, get the error 'destroyed'. */
  end(): void {
    this.ended = true;
    for (const { callers } of [...this._jobs.values()]) for (const leave of [...callers]) leave(viewerError('destroyed'));
  }
}
