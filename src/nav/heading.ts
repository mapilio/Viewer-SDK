// What the stored heading of an image is worth. It can be the bearing to the next frame, a GPS course or the azimuth
// of the camera. The data does not say which, and the frames of the sequence tell.

import { angleDiff } from '../shared/angles.ts';
import { bearingBetween, metresBetween } from '../shared/local.ts';
import type { LngLat } from '../types/index.ts';
import { median } from './nav2.ts';

/** `travel`: the heading follows the track. `direct`: it is where the camera points. */
export type HeadingClass = 'unknown' | 'travel' | 'direct';

/** Compares headings with the bearing to the next frame, over frames in the order of their sequence. */
export function classifyHeading(frames: readonly { heading?: number | null; lngLat: LngLat }[]): HeadingClass {
  const off: number[] = [];
  frames.forEach(({ heading, lngLat }, i) => {
    const next = frames[i + 1];
    if (!next || !heading) return;
    const step = metresBetween(lngLat, next.lngLat);
    if (step >= 2 && step <= 150) off.push(angleDiff(heading, bearingBetween(lngLat, next.lngLat)));
  });
  if (off.length < 5) return 'unknown';
  return median(off) <= 10 ? 'travel' : 'direct';
}
