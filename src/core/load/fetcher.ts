// Gets image files: from the blob cache, by joining a request that is under way for the same file, or with a
// request of its own, which waits for a slot of the image origin.
//
// A caller that no longer wants a file gives it up. Without another caller the request leaves the queue; one that
// was sent is aborted, except at a throttled origin: there the request goes on, can be joined again, and ends in the
// cache. Only a body that is long in coming is broken off, because on a narrow line it takes the room of what is
// wanted now.
//
// A download fails with a ViewerError. Two codes mean something else here than in the public events:
//   timeout                 the body stopped coming, which says something about the client's network and not
//                           about the host; 'image_timeout' is an answer that never began
//   image_route_degraded    nothing was sent, because the breaker of the route is open

import { startTimeout } from '../../shared/abort.ts';
import { ViewerError, isViewerError, viewerError } from '../../shared/errors.ts';
import { isImageHost } from '../../shared/image-host.ts';
import type { DeviceClass, ErrorCode, RequestParameters, TransformRequest } from '../../types/index.ts';
import { originLimiter, pageRecord, requestKey } from '../page.ts';
import type { Breaker, OriginLimiter, PageRequest } from '../page.ts';
import { ORPHAN_TIME, dropBlob, keepBlob, releaseBlobs, useBlob } from './blobcache.ts';
import { admit, breakerOf, settle } from './breaker.ts';
import { pump, record, throttle, tileShare } from './limiter.ts';
import { measure } from './line.ts';
import { isTile } from './queue.ts';
import type { Plan } from './source.ts';

/** Bytes of the blob cache. */
const CACHE_SIZE = { low: 24e6, mid: 48e6, high: 96e6 };

/** A request that fails faster than this was probably refused by the browser. */
const INSTANT = 50;

/** What comes within so many ms of the answer was in the cache of the browser, and says nothing about the line. */
const AT_ONCE = 10;

/** How much longer a body may take that nobody waits for, ms. */
const GRACE = 500;

export interface DownloadOptions {
  /** Name for the breaker and the header times. */
  route: string;
  /** 0 base of the image moved to, or a tile of one just opened, 1 wanted tile, 2 base of a prefetched image, 3 remaining tile. */
  priority: number;
  /** Longest time until the response headers, ms. Who joins a request gets what is left of its time. */
  timeout: number;
  /** Somebody waits for it, and nothing else could be asked. Then the pause of the breaker is short. */
  isLast?: boolean;
}

export interface Download {
  readonly _promise: Promise<Blob>;
  readonly _breaker: Breaker;
  /** Nobody had the file or had asked for it before. */
  readonly _isNew: boolean;
  /** Whether the request still waits for its slot. */
  _waits(): boolean;
  /** Makes the request at least this urgent. */
  _raise(priority: number): void;
  _giveUp(): void;
  /** Takes the file out of the cache, because it turned out to be broken. */
  _forget(): void;
}

/** Where a file comes from. */
export interface Place {
  readonly _parameters: RequestParameters;
  readonly _key: string;
  readonly _limiter: OriginLimiter;
  /** Whether the file is there or on its way, and needs no request of its own. */
  _isKnown(): boolean;
}

/** By the URL that the hook of the host was given. Null where _get() would throw. */
export type Places = Map<string, Place | null>;

export interface Fetcher {
  /**
   * Throws 'invalid_options' for a URL that is not http, https, blob or data. A file that is there or on its way is met
   * again in `places`. The hook may sign each call anew, and would ask for a file once for each tile that is in it.
   */
  _get(url: string, source: Plan, options: DownloadOptions, places?: Places): Download;
  /** See ImageLoader.queue(). Throws as _get(). */
  _queue(url: string, source: Plan, start: (request: RequestParameters) => Promise<unknown> | undefined): void;
  /** Null where _get() would throw. */
  _find(url: string, source: Plan): Place | null;
  _destroy(): void;
}

export const isOnline = (win: Window): boolean => win.navigator?.onLine !== false;

/**
 * Chrome asks before a public page reaches an address of the local network, and a refusal looks like a dead host. A
 * frame of another origin is denied it from the start, which says nothing about the host.
 */
async function isLocalNetworkBlocked(win: Window): Promise<boolean> {
  if (win.parent !== win) return false;
  try {
    const answer = await win.navigator.permissions.query({ name: 'local-network' as PermissionName });
    return answer.state === 'denied';
  } catch {
    return false;
  }
}

export function createFetcher(win: Window, store: { readonly deviceClass: DeviceClass }, transform?: TransformRequest): Fetcher {
  const page = pageRecord(win);
  const { blobs, requests } = page;
  const user = {};
  let isOver = false;
  const now = (): number => win.performance.now();

  /** The files stay for whoever mounts the viewer again. */
  const release = (): void => void win.setTimeout(() => releaseBlobs(blobs, user), ORPHAN_TIME);

  /** Whose requests are counted together. What the page holds itself, such as a file somebody has picked, is no matter of its host. */
  const originOf = (url: string): string => {
    let address: URL | undefined;
    try {
      address = new URL(url, win.document?.baseURI);
    } catch {
      // Falls through to the error.
    }
    const { protocol = '', origin = '' } = address ?? {};
    if (!/^(https?|blob|data):$/.test(protocol)) throw new ViewerError('invalid_options', 'Images are loaded from http, https, blob and data URLs');
    return protocol[0] === 'h' ? origin : protocol;
  };

  const createRequest = (
    key: string,
    { url, credentials = 'omit', headers }: RequestParameters,
    { route, priority, timeout, isLast }: DownloadOptions,
    stall: number,
    limiter: OriginLimiter,
    breaker: Breaker,
  ): PageRequest => {
    const controller = new AbortController();
    let isAborted = false;
    let isRefused = false;
    let responded = false;
    let resolve!: (blob: Blob) => void;
    let reject!: (error: unknown) => void;
    const leave = (): void => {
      if (requests.get(key) === request) requests.delete(key);
    };

    /** Breaks the body off, unless somebody wants it again by then. */
    const endSoon = (): void => {
      win.setTimeout(() => {
        if (!request.callers) controller.abort();
      }, GRACE);
    };

    const load = async (): Promise<Blob> => {
      const startedAt = now();
      let expired = false;
      let healthy: boolean | null = null;
      const timer = startTimeout(timeout, () => {
        expired = true;
        controller.abort();
      }, win);
      try {
        const response = await win.fetch(url, {
          signal: controller.signal,
          mode: 'cors',
          credentials,
          headers,
          priority: (['high', 'auto'] as const)[request.priority] || 'low',
        });
        responded = true;
        const { status } = response;
        healthy = status < 500 && status !== 429;
        record(limiter, route, now() - startedAt, !healthy);
        if (!response.ok) {
          const code = status === 404 || status === 410 ? 'image_unavailable' : status === 429 ? 'rate_limited' : 'network';
          throw viewerError(code, undefined, { status });
        }
        timer.restart(stall);
        if (!request.callers) endSoon();
        const chunks: BlobPart[] = [];
        const reader = response.body!.getReader();
        const answeredAt = now();
        let isMeasured = false;
        let early = 0;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            early += value.length;
            if (now() - answeredAt > AT_ONCE) {
              if (!isMeasured) measure(page.line, answeredAt, 0, 1);
              isMeasured = true;
              measure(page.line, now(), early);
              early = 0;
            }
            timer.restart();
          }
        } finally {
          if (isMeasured) measure(page.line, now(), 0, -1);
        }
        const blob = new Blob(chunks, { type: response.headers.get('content-type') || '' });
        keepBlob(blobs, key, blob, CACHE_SIZE[store.deviceClass], user);
        if (isOver) release();
        return blob;
      } catch (error) {
        if (isAborted) throw new ViewerError('aborted');
        if (isViewerError(error)) throw error;
        let code: ErrorCode = 'network';
        if (expired) code = responded ? 'timeout' : 'image_timeout';
        if (!responded) {
          if (expired) record(limiter, route, timeout, true);
          // Without a connection of our own the failure says nothing about the host, and what the page holds itself has none.
          if (isOnline(win) && !/^(blob|data):/i.test(url)) healthy = false;
          isRefused = !expired && now() - startedAt < INSTANT;
        }
        throw viewerError(code, undefined, { cause: error });
      } finally {
        timer.stop();
        // Closes the connection when the body was not read to its end.
        controller.abort();
        leave();
        // Of the many files that are loaded ahead some may fail. Whether the route is out of order shows where somebody waits.
        settle(breaker, healthy || request.priority !== 2 ? healthy : null, startedAt, now());
        // Before the next tile starts, which may be the one too many.
        if (isTile(request)) tileShare(limiter, route, timeout, now());
      }
    };

    const request: PageRequest = {
      key,
      promise: new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      }),
      priority,
      since: now(),
      callers: 0,
      start() {
        if ((isTile(request) && limiter.tilesAfter.get(route)! > now()) || !admit(breaker, now(), isLast)) {
          leave();
          reject(new ViewerError('image_route_degraded'));
          return undefined;
        }
        const loaded = load();
        loaded
          .catch(async (cause) => {
            // Asked only now: the answer may be long in coming, and nobody else should have to wait for it.
            throw isRefused && (await isLocalNetworkBlocked(win)) ? viewerError('local_network_blocked', undefined, { cause }) : cause;
          })
          .then(resolve, reject);
        return loaded.catch(() => {});
      },
      abort() {
        const place = limiter.waiting.indexOf(request);
        if (place < 0 && limiter.bucket) {
          if (responded) endSoon();
          return;
        }
        isAborted = true;
        leave();
        if (place < 0) controller.abort();
        else {
          limiter.waiting.splice(place, 1);
          reject(new ViewerError('aborted'));
        }
      },
    };
    return request;
  };

  const find = (url: string, { credentials, maxConcurrent, throttled }: Plan, places?: Places): Place => {
    const last = places?.get(url);
    if (last?._isKnown()) return last;
    const wanted = (transform && transform(url, 'image')) || url;
    const parameters: RequestParameters =
      typeof wanted === 'string' ? { url: wanted, credentials } : { ...wanted, credentials: wanted.credentials || credentials };
    const origin = originOf(parameters.url);
    // The hook of a host may have led to the public image host, and a preview may lie there too.
    const isPublic = isImageHost(origin);
    const limiter = originLimiter(page, origin, isPublic ? Math.min(maxConcurrent, 3) : maxConcurrent);
    if (throttled || isPublic) throttle(limiter, now());
    const key = requestKey(parameters);
    const place: Place = { _parameters: parameters, _key: key, _limiter: limiter, _isKnown: () => blobs.entries.has(key) || requests.has(key) };
    places?.set(url, place);
    return place;
  };

  return {
    _get(url, source, options, places) {
      const { _parameters: parameters, _key: key, _limiter: limiter } = find(url, source, places);
      // The hook may have ended the viewer.
      if (isOver) throw new ViewerError('destroyed');
      const breaker = breakerOf(limiter, options.route);
      const blob = useBlob(blobs, key, user);
      let request = blob ? undefined : requests.get(key);
      const isNew = !blob && !request;
      if (request) request.priority = Math.min(request.priority, options.priority);
      else if (!blob) {
        request = createRequest(key, parameters, options, source.timeouts.stall, limiter, breaker);
        requests.set(key, request);
        limiter.waiting.push(request);
        pump(limiter, win);
      }
      if (request) request.callers++;

      let isGivenUp = false;
      const promise = request
        ? request.promise.then((file) => {
            if (!isGivenUp) useBlob(blobs, key, user);
            return file;
          })
        : Promise.resolve(blob!);
      // Who gives it up at once does not wait for it.
      promise.catch(() => {});
      return {
        _promise: promise,
        _breaker: breaker,
        _isNew: isNew,
        _waits: () => limiter.waiting.includes(request!),
        _raise(priority) {
          if (request) request.priority = Math.min(request.priority, priority);
        },
        _giveUp() {
          if (request && !isGivenUp && !--request.callers) request.abort();
          isGivenUp = true;
        },
        _forget: () => dropBlob(blobs, key),
      };
    },
    _queue(url, source, start) {
      const { _parameters: parameters, _limiter: limiter } = find(url, source);
      limiter.waiting.push({
        key: '',
        promise: new Promise(() => {}),
        priority: 0,
        since: now(),
        callers: 1,
        start() {
          const sent = start(parameters);
          return (
            sent &&
            new Promise<void>((resolve) => {
              // The browser sets a picture no time limit, and one that hangs must not keep its slot.
              const timer = startTimeout(source.timeouts.fallback, resolve, win);
              void sent.then(() => {
                timer.stop();
                resolve();
              });
            })
          );
        },
        abort() {},
      });
      pump(limiter, win);
    },
    _find(url, source) {
      try {
        return find(url, source);
      } catch {
        return null;
      }
    },
    _destroy() {
      isOver = true;
      release();
    },
  };
}
