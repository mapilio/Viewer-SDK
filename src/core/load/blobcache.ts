// The compressed files of bases and tiles, kept so that a step back and the rebuild of a context need no request.
// The data is in the page record and shared by all viewers.

import type { BlobCache } from '../page.ts';

/** How long the files of a destroyed viewer stay, so that mounting it again is cheap. */
export const ORPHAN_TIME = 30_000;

export function dropBlob(cache: BlobCache, key: string): void {
  const entry = cache.entries.get(key);
  if (entry) cache.bytes -= entry.blob.size;
  cache.entries.delete(key);
}

/** Returns a file and marks it as just used by `user`. */
export function useBlob({ entries }: BlobCache, key: string, user: object): Blob | undefined {
  const entry = entries.get(key);
  if (!entry) return undefined;
  entries.delete(key);
  entries.set(key, entry);
  entry.users.add(user);
  return entry.blob;
}

/**
 * Adds the file `user` asked for and drops the least recently used ones over the limit. The file itself stays even if it
 * is larger than that: tiles are cut from it each time the view changes.
 */
export function keepBlob(cache: BlobCache, key: string, blob: Blob, limit: number, user: object): void {
  cache.limit = limit;
  dropBlob(cache, key);
  cache.entries.set(key, { blob, users: new Set([user]) });
  cache.bytes += blob.size;
  for (const old of cache.entries.keys()) if (cache.bytes > limit && old !== key) dropBlob(cache, old);
}

/** Ends the use of all files by a viewer, and drops those that nobody else has used. */
export function releaseBlobs(cache: BlobCache, user: object): void {
  for (const [key, { users }] of cache.entries) if (users.delete(user) && !users.size) dropBlob(cache, key);
}
