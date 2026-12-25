// What lies on the ground around the camera: the arrows for the ways out of an image, and the image that a press on a
// place means.

import { angleDiff, RAD } from '../shared/angles.ts';
import { fromLocal, localFrame, metresBetween } from '../shared/local.ts';
import type { GroundMarker, ImageNode, ImageStub, LngLat, NavLink } from '../types/index.ts';
import { hiddenRadius, inPhoto, poseFeatures } from './pose.ts';

/** A press on ground farther out than this counts as one at this distance, in metres. */
export const GROUND_REACH = 30;

/** A press goes to an image within this many metres of the place. */
export const SNAP = 10;

/** The arrow for a way out. */
export interface Arrow extends Pick<GroundMarker, 'id' | 'bearing' | 'distance' | 'kind'> {
  /** Metres to the image it leads to. */
  reach: number;
}

/** The place on the ground at a distance from the camera. */
export function placeAt({ lngLat }: ImageNode, bearing: number, distance: number): LngLat {
  return fromLocal(localFrame(lngLat), distance * Math.sin(bearing * RAD), distance * Math.cos(bearing * RAD));
}

/**
 * One arrow per link. With a `distance` it lies on the road there and leads to the image of the same pass that a press
 * on that place goes to, or to the target of the link where there is none.
 */
export function arrowsOf(image: ImageNode, links: readonly NavLink[], distance: number | undefined, near: (place: LngLat) => readonly ImageStub[]): Arrow[] {
  return links
    .filter(({ bearing }) => image.pose.tier !== 'none' && inPhoto(image, bearing))
    .map(({ imageId, bearing, kind, sequenceId, distance: reach }) => {
      if (!distance) return { id: imageId, bearing, kind, reach };
      const place = placeAt(image, bearing, distance);
      const pass = /next|prev/.test(kind) ? image.sequence?.id : sequenceId;
      const found = imageAt(image, place, pass ? near(place).filter((stub) => stub.sequenceId === pass) : [], [], new Set());
      return { id: found?.id ?? imageId, bearing, kind, distance, reach: found ? metresBetween(image.lngLat, found.lngLat) : reach };
    });
}

/**
 * Metres to where a look at this pitch meets the ground. Null where it meets none, where the carrier hides it,
 * and where nobody can tell.
 */
export function groundDistance(image: ImageNode, pitch: number): number | null {
  if (pitch >= 0 || !poseFeatures(image).ground) return null;
  const distance = image.pose.cameraHeight / Math.tan(-pitch * RAD);
  return distance < hiddenRadius(image.pose) ? null : distance;
}

/**
 * The image that a press on a place goes to: one near it, and nearer to it than the camera is. Frames of the
 * current sequence come first, then those of the passes that the links lead along, then all others; among
 * equals the nearest wins.
 */
export function imageAt(
  image: ImageNode,
  place: LngLat,
  stubs: readonly ImageStub[],
  links: readonly NavLink[],
  passes: ReadonlySet<string | null>,
): ImageStub | null {
  const rank = ({ id, sequenceId }: ImageStub): number => {
    if (sequenceId !== null && sequenceId === image.sequence?.id) return 0;
    return links.some(({ imageId }) => imageId === id) || (sequenceId !== null && passes.has(sequenceId)) ? 1 : 2;
  };
  const reach = metresBetween(image.lngLat, place);
  let best: ImageStub | null = null;
  let least = Infinity;
  for (const stub of stubs) {
    const distance = metresBetween(stub.lngLat, place);
    // No distance makes up for a worse rank.
    const cost = distance + rank(stub) * 2 * SNAP;
    if (stub.id === image.id || !(distance <= SNAP && distance < reach && cost < least)) continue;
    best = stub;
    least = cost;
  }
  return best;
}

/** The link or the arrow that leads most nearly in a direction, at most `reach` degrees off. */
export function linkToward<T extends { bearing: number }>(ways: readonly T[], bearing: number, reach: number): T | null {
  const off = (way: T): number => angleDiff(way.bearing, bearing);
  return ways.filter((way) => off(way) <= reach).sort((a, b) => off(a) - off(b))[0] ?? null;
}

/** The best of some images, given nearest first: 360° before flat, then the newest, then the nearest. */
export function bestOf(stubs: readonly ImageStub[]): ImageStub | null {
  const rank = ({ projection }: ImageStub): number => (projection === 'equirectangular' ? 1 : 0);
  let best: ImageStub | null = null;
  for (const stub of stubs) {
    const better = best ? rank(stub) - rank(best) : 1;
    if (better > 0 || (!better && (stub.capturedAt ?? '') > (best!.capturedAt ?? ''))) best = stub;
  }
  return best;
}

/** What findNearest() chooses among images that are given nearest first. */
export const pickNearest = (stubs: readonly ImageStub[], prefer: 'best' | 'nearest'): ImageStub | null => (prefer === 'best' ? bestOf(stubs) : (stubs[0] ?? null));
