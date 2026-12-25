// The order in which image requests get a free slot. The list itself belongs to the page record, so that
// one viewer can start the request of another.

import type { PageRequest } from '../page.ts';

/** An odd priority is a tile, an even one the base of an image. */
export const isTile = ({ priority }: PageRequest): boolean => priority % 2 > 0;

/** The most urgent request, 0 before 1, and among equals the one that has waited longest. */
export function mostUrgent(waiting: readonly PageRequest[], noTile?: boolean): PageRequest | undefined {
  let next: PageRequest | undefined;
  for (const request of waiting) {
    if (!(noTile && isTile(request)) && (!next || request.priority < next.priority)) next = request;
  }
  return next;
}

/** Takes it out. */
export function takeNext(waiting: PageRequest[], noTile?: boolean): PageRequest | undefined {
  const next = mostUrgent(waiting, noTile);
  if (next) waiting.splice(waiting.indexOf(next), 1);
  return next;
}
