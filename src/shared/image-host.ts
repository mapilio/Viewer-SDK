import type { ImageSource } from '../types/index.ts';

/** Where the public pictures are. */
export const IMAGE_HOST = 'cdn.mapilio.com';

/**
 * Whether an address is on the public image host. Whoever loads from there keeps to the rules for throttled sources;
 * another host needs no such care.
 */
export function isImageHost(url: string): boolean {
  try {
    return new URL(url, 'https://host').hostname.replace(/\.$/, '') === IMAGE_HOST;
  } catch {
    return false;
  }
}

/** Whether a manifest leads there. */
export const isFromImageHost = ({ levels, fallback }: ImageSource): boolean => [...levels, fallback].some((file) => file && isImageHost(file.url));

/** Whether the rules for throttled sources hold for an image, also where the manifest does not say so. */
export const isThrottled = (source: ImageSource): boolean => !!source.throttled || isFromImageHost(source);
