// How many requests an image origin gets, and how fast. All viewers of a page share one limiter per origin.
//
// An origin is throttled when a source said that its host makes each picture on request. A request to such an origin
// keeps its slot until it is answered or has timed out, also when nobody wants it any more, and a token bucket bounds
// how many requests are started at all. The last slot and the last token are for the base of an image: who walks on
// waits for it, and a tile only makes sharp what can be seen already.

import { clamp } from '../../shared/angles.ts';
import type { OriginLimiter } from '../page.ts';
import { isTile, mostUrgent, takeNext } from './queue.ts';

const BURST = 8;
/** Tokens per second: least, most, and while too few answers are known. */
const REFILL = [1, 4, 2] as const;
/** So many requests under way, on average, are easy for a host: tokens per second times its seconds to an answer. */
const LOAD = 1.6;
const HISTORY = 12;
/** What is answered within so many ms came out of a cache of the browser, and says nothing about the host. */
const FROM_CACHE = 20;
/** So many answers in a row, each faster than SLOW ms, are worth one more slot. */
const STREAK = 8;
const SLOW = 1500;
/** With fewer answers than this a route counts as neither slow nor fast. */
const ENOUGH = 3;
/** Stands for all routes of a host together. */
const ANY = '';
/** How long a route that hardly answers is asked for no tile. */
const PAUSE = 30_000;
/** Longest wait for a lock: a little more than a base that hangs keeps it. */
const LOCK_TIME = 6000;
/** How long a tile lets the bases that are loaded ahead have the last token, ms. Somebody looks at a soft picture meanwhile. */
const PATIENCE = 2000;

export function throttle(limiter: OriginLimiter, now: number): void {
  if (!limiter.bucket) limiter.bucket = { tokens: BURST, filledAt: now };
}

/** The timers of the limiters that wait for a token. */
const refilling = new WeakMap<OriginLimiter, number>();

/** Limiters with a lock that is overdue. They go on without locks until it comes. */
const overdue = new WeakSet<OriginLimiter>();

/** Whether tiles have all the slots they may have. */
const isFull = ({ tiles, concurrency }: OriginLimiter): boolean => tiles > 0 && tiles >= concurrency - 1;

/**
 * Takes a slot, and then the request that is the most urgent by the time the slot is there. Frames and tabs of one
 * origin share the slots of a throttled host: a slot is also a lock of the browser. A page that has stopped, in an
 * alert() for instance, keeps its locks, so nobody waits for one for ever.
 */
function take(limiter: OriginLimiter, win: Window): void {
  const { bucket, slots, waiting } = limiter;
  const locks = bucket && !overdue.has(limiter) && win.navigator?.locks;
  let slot = 0;
  while (slots.has(slot)) slot++;
  slots.add(slot);
  // Whether one is left when this one is gone. Others may go as well until the slot is there.
  const isLast = !!bucket && --bucket.tokens < 1;
  let sent: Promise<unknown> | undefined;
  let tile = 0;
  const done = new Promise<unknown>((resolve) => {
    const start = (): Promise<unknown> => {
      if (!sent) {
        const next = takeNext(waiting, !!bucket && (isLast || isFull(limiter)));
        const request = next?.start();
        if (request) limiter.tiles += tile = +isTile(next!);
        else if (bucket) bucket.tokens++;
        resolve((sent = request || Promise.resolve()));
      }
      return sent;
    };
    if (!locks) {
      start();
      return;
    }
    const timer = win.setTimeout(() => {
      overdue.add(limiter);
      start();
    }, LOCK_TIME);
    locks
      .request(`mapilio.viewer.${limiter.origin}.${slot}`, () => {
        win.clearTimeout(timer);
        overdue.delete(limiter);
        return start();
      })
      // A sandboxed frame has the locks, but may not use them.
      .catch(start);
  });
  void done.then(() => {
    slots.delete(slot);
    limiter.tiles -= tile;
    pump(limiter, win);
  });
}

/** Starts what may start now. */
export function pump(limiter: OriginLimiter, win: Window): void {
  const { bucket, slots, waiting } = limiter;
  while (waiting.length && slots.size < limiter.concurrency) {
    if (bucket) {
      const next = mostUrgent(waiting, isFull(limiter));
      if (!next) return;
      const now = win.performance.now();
      const refill = refillOf(limiter);
      bucket.tokens = Math.min(BURST, bucket.tokens + (now - bucket.filledAt) * refill);
      bucket.filledAt = now;
      // Without the second token a base may go before the tile, but not again and again.
      const missing = (isTile(next) && (now - next.since > PATIENCE || waiting.every(isTile)) ? 2 : 1) - bucket.tokens;
      if (missing > 0) {
        // A base does not wait for as long as the tile before it had to.
        win.clearTimeout(refilling.get(limiter));
        refilling.set(limiter, win.setTimeout(() => pump(limiter, win), Math.ceil(missing / refill)));
        return;
      }
    }
    take(limiter, win);
  }
}

/** Median header time of a route in ms; 0 while there are too few answers to tell. */
export function routeTime({ times }: OriginLimiter, route: string): number {
  const list = times.get(route) || [];
  return list.length < ENOUGH ? 0 : [...list].sort((a, b) => a - b)[(list.length - 1) >> 1]!;
}

/** Tokens per ms. A host that takes longer to answer is asked for less. */
function refillOf(limiter: OriginLimiter): number {
  const [least, most, usual] = REFILL;
  const ms = routeTime(limiter, ANY);
  return (ms ? clamp((LOAD * 1000) / ms, least, most) : usual) / 1000;
}

/**
 * The part of the wanted tiles that the origin may be asked for: all of them, the half nearest the middle of the
 * view while the route is slow, or none. A route whose answers take as long as a tile may, `timeout`, gets a pause.
 * Only the latest time is kept then, so that a few answers after the pause show whether it was enough.
 */
export function tileShare(limiter: OriginLimiter, route: string, timeout: number, now: number): number {
  const ms = routeTime(limiter, route);
  if (ms >= timeout) {
    limiter.tilesAfter.set(route, now + PAUSE);
    limiter.times.set(route, limiter.times.get(route)!.slice(-1));
  }
  return limiter.tilesAfter.get(route)! > now ? 0 : ms > SLOW ? 0.5 : 1;
}

/** Notes a header time and adapts the number of slots. `failed`: a timeout, or an answer that says "too much". */
export function record(limiter: OriginLimiter, route: string, ms: number, failed: boolean): void {
  for (const key of ms > FROM_CACHE ? [route, ANY] : [route]) limiter.times.set(key, [...(limiter.times.get(key) || []), ms].slice(-HISTORY));
  limiter.streak = failed || ms >= SLOW ? 0 : limiter.streak + 1;
  if (failed) limiter.concurrency = Math.max(1, limiter.concurrency - 1);
  else if (limiter.streak >= STREAK) {
    limiter.streak = 0;
    limiter.concurrency = Math.min(limiter.limit, limiter.concurrency + 1);
  }
}
