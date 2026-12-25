// What lies on the ground around the camera: the arrows for the ways out of an image, and the image that a press on a
// place means.

import { angleDiff, clamp, RAD } from '../shared/angles.ts';
import { fromLocal, localFrame, metresBetween, toLocal } from '../shared/local.ts';
import type { GroundMarker, ImageId, ImageNode, ImageStub, LngLat, NavLink } from '../types/index.ts';
import { BREAK, hiddenRadius, inPhoto, poseFeatures } from './pose.ts';

/** Metres to the farthest ground that can be pointed at. Beyond it, so near to the horizon, a pixel covers many of them. */
export const SIGHT = 100;

/** A press on ground farther out than this follows the road. Where none leads there it counts as one at this distance, in metres. */
export const GROUND_REACH = 30;

/** A press goes to an image within this many metres of the place. */
export const SNAP = 10;

/** The road leads to an image when the way along it is at most this many times as long as the straight line. */
const DETOUR = 1.3;

/** Metres that the camera has to move before they count as way: while it stands still, it seems to wander. */
const STRIDE = 4;

/** Metres east and north of the camera. */
type Spot = readonly [east: number, north: number];

const between = ([x, y]: Spot, [u, v]: Spot): number => Math.hypot(u - x, v - y);

/** The point of the line from `a` to `b` that is nearest to the camera. */
function footOf([x, y]: Spot, b: Spot): Spot {
  const [u, v] = [b[0] - x, b[1] - y];
  const t = clamp(-(x * u + y * v) / (u * u + v * v || 1), 0, 1);
  return [x + t * u, y + t * v];
}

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

/** An image that the road leads to. */
export interface Stop {
  id: ImageId;
  at: Spot;
  /** It is of the pass that the camera is in. */
  own: boolean;
}

/**
 * The images farther out that the road leads to: those of the current pass, and those of the passes that `ways` lead
 * into. An image in the street behind the houses is none of them, for the way there is longer than it looks.
 */
export function stopsOf(
  { id, lngLat, sequence }: ImageNode,
  ways: readonly Pick<NavLink, 'imageId' | 'sequenceId'>[],
  framesOf: (sequenceId: string) => readonly ImageStub[],
): Stop[] {
  const camera = localFrame(lngLat);
  const stops: Stop[] = [];
  const met = new Set<ImageId>();
  for (const { imageId, sequenceId } of [{ imageId: id, sequenceId: sequence?.id }, ...ways]) {
    // What a walk has come by needs no walk of its own. Another part of the same sequence does.
    if (sequenceId == null || met.has(imageId)) continue;
    const frames = framesOf(sequenceId);
    const from = frames.findIndex((frame) => frame.id === imageId);
    for (const by of [1, -1]) {
      let nearest = Infinity;
      let way = 0;
      let corner: Spot | undefined;
      let last: Spot | undefined;
      for (let i = from; frames[i]; i += by) {
        const frame = frames[i]!;
        const at = toLocal(camera, frame.lngLat);
        if (last && between(last, at) > BREAK) break;
        last = at;
        // Another pass is joined where it comes nearest to the camera.
        const foot = footOf(corner ?? at, at);
        const off = Math.hypot(...foot);
        const step = between(corner ?? at, at);
        if (off < nearest) [nearest, way, corner] = [off, off + between(foot, at), at];
        else if (step >= STRIDE) [way, corner] = [way + step, at];
        const straight = Math.hypot(...at);
        if (way > DETOUR * (SIGHT + SNAP)) break;
        if (way > DETOUR * straight) continue;
        met.add(frame.id);
        if (straight >= GROUND_REACH - SNAP) stops.push({ id: frame.id, at, own: imageId === id });
      }
    }
  }
  return stops;
}

/**
 * The stop that a press on a place farther out goes to, and how far from the place it is: the nearest one. Where there
 * is none near the place, that is the last one along the line from 30 m out to it. The current pass comes first.
 */
export function stopAt(stops: readonly Stop[], bearing: number, distance: number): { id: ImageId; off: number } | null {
  const [east, north] = [Math.sin(bearing * RAD), Math.cos(bearing * RAD)];
  let best: { id: ImageId; off: number } | null = null;
  let least = Infinity;
  for (const { id, at: [x, y], own } of stops) {
    const along = x * east + y * north;
    const beside = x * north - y * east;
    const off = Math.hypot(along - distance, beside);
    const cost = own ? off : off + 2 * SNAP;
    if (Math.hypot(along - clamp(along, GROUND_REACH, distance), beside) > SNAP || cost >= least) continue;
    best = { id, off };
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
