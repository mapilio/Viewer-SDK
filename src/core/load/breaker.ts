// Stops asking a route that keeps failing. Four failures within 20 s open the breaker for 30 s; after that one
// request may probe the route, and its outcome closes the breaker or opens it again. A picture that somebody waits
// for and that no other route can give may be the probe after 5 s: "Try again" finds out soon that the host is back.
//
// The state is kept with the limiter of the origin, so the viewers of a page share it.

import type { Breaker, OriginLimiter } from '../page.ts';

const FAILURES = 4;
const WINDOW = 20_000;
const PAUSE = 30_000;
const SHORT_PAUSE = 5000;

export function breakerOf({ breakers }: OriginLimiter, route: string): Breaker {
  let breaker = breakers.get(route);
  if (!breaker) breakers.set(route, (breaker = { failures: [], until: 0, probing: false }));
  return breaker;
}

export const isBlocked = (breaker: Breaker, now: number): boolean => breaker.until > now || breaker.probing;

/** Asked by a request about to start. The first one after the pause becomes the probe. `isLast`: see DownloadOptions. */
export function admit(breaker: Breaker, now: number, isLast?: boolean): boolean {
  if (isLast && breaker.until > now && now >= breaker.until - PAUSE + SHORT_PAUSE) breaker.until = now;
  if (isBlocked(breaker, now)) return false;
  breaker.probing = breaker.until > 0;
  return true;
}

/**
 * Tells how a request ended that started at `startedAt`. `ok`: whether the route answered; null when that remained
 * unknown.
 */
export function settle(breaker: Breaker, ok: boolean | null, startedAt: number, now: number): void {
  // Before `until` no request starts, so this one is older than the pause and has no say any more. What starts after
  // the pause is the probe.
  if (startedAt < breaker.until) return;
  breaker.probing = false;
  if (ok) breaker.until = 0;
  else if (ok === false) {
    breaker.failures = [...breaker.failures.filter((at) => at > now - WINDOW), now];
    if (breaker.until || breaker.failures.length >= FAILURES) {
      breaker.failures = [];
      breaker.until = now + PAUSE;
    }
  }
}
