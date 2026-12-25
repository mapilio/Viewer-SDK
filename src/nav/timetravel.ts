// The other passes along a street, by the day they were captured.

import type { Alternate, AlternateDay, Alternates, ImageNode } from '../types/index.ts';

const MOST_DAYS = 30;
const MOST_ITEMS = 10;

/** The day as the provider gives it. Whether its clock ran in local time is not known, so nothing is converted. */
const dayOf = (capturedAt: string | null): string | null => capturedAt && capturedAt.slice(0, 10);

/**
 * Days newest first. Within a day the passes that travel the same way come first, then the nearest; the first
 * image stands for the day. Images without a date are left out. `more`: the provider has cut the list already.
 */
export function groupAlternates({ id, capturedAt }: ImageNode, list: readonly Alternate[], more = false): Alternates {
  const groups = new Map<string, Alternate[]>();
  for (const alternate of list) {
    const date = dayOf(alternate.capturedAt);
    if (date) groups.set(date, [...(groups.get(date) ?? []), alternate]);
  }
  let hasMore = more || groups.size > MOST_DAYS;
  const days = [...groups]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .slice(0, MOST_DAYS)
    .map(([date, items]): AlternateDay => {
      items.sort((a, b) => +b.sameDirection - +a.sameDirection || a.distance - b.distance);
      hasMore ||= items.length > MOST_ITEMS;
      return { date, imageId: items[0]!.imageId, items: items.slice(0, MOST_ITEMS) };
    });
  return { imageId: id, current: dayOf(capturedAt), days, hasMore };
}
