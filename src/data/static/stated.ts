// What a host or a server states about its pictures, in the terms of the viewer.

import { pickNearest } from '../../nav/ground.ts';
import { wrap360 } from '../../shared/angles.ts';
import { assumedHeight, cameraFor } from '../../shared/camera.ts';
import { viewerError } from '../../shared/errors.ts';
import { metresBetween } from '../../shared/local.ts';
import type { CameraModel, ImageryProvider, ImageStub, LngLat, ProviderNode, ProviderRequestOptions, TransformRequest } from '../../types/index.ts';
import type { withClientGraph } from '../provider.ts';
import type { Scope } from '../request.ts';

/** withClientGraph() for a provider that has been given a window. */
export type Wrap = (...given: [...Parameters<typeof withClientGraph>, Scope]) => ImageryProvider;

/** The options of a factory that cannot do without an address. */
export function withAddress<T>(options: T, name: keyof T): T {
  const address = options?.[name];
  if (!address || typeof address !== 'string') throw viewerError('invalid_options', `No ${String(name)}`);
  return options;
}

export const bearingOf = (value: unknown): number | null => (Number.isFinite(value) ? wrap360(value as number) : null);

/** Times are passed on as they are given; one without a zone can mean any. */
export const basisOf = (time: string | null): ProviderNode['capturedAtBasis'] => (/(Z|[+-]\d\d:?\d\d)$/i.test(time ?? '') ? 'utc' : 'unknown');

export const cameraOf = (panorama: boolean, width: number, height: number, hfov: unknown, hfovSource: 'measured' | 'stored'): CameraModel =>
  cameraFor({ projection: panorama ? 'equirectangular' : 'perspective', hfov: hfov as number }, { width, height }, hfovSource);

/** The pose of a picture whose centre is said to face `bearing`. */
export function poseOf(bearing: number | null, panorama: boolean, height?: number | null): ProviderNode['pose'] {
  return {
    bearing,
    bearingSource: bearing === null ? 'none' : 'direct',
    travelBearing: null,
    mountOffset: 0,
    pitch: 0,
    roll: 0,
    cameraHeight: height || assumedHeight(panorama),
    cameraHeightSource: height ? 'measured' : 'assumed',
    hiddenBelow: 0,
    hiddenBelowSource: 'assumed',
    grade: null,
  };
}

/** The images inside a circle, nearest first. */
export function within(stubs: readonly ImageStub[], center: LngLat, radius: number): ImageStub[] {
  return stubs
    .map((stub) => ({ stub, distance: metresBetween(center, stub.lngLat) }))
    .filter(({ distance }) => distance <= radius)
    .sort((a, b) => a.distance - b.distance)
    .map(({ stub }) => stub);
}

/** findNearest() of a provider that has to look at all images around the place. */
export const nearestOf =
  (provider: Pick<ImageryProvider, 'getNear'>): NonNullable<ImageryProvider['findNearest']> =>
  async (lngLat, { radius = 50, prefer = 'best', ...request } = {}) =>
    pickNearest(await provider.getNear(lngLat, radius, request), prefer);

/**
 * A manifest says which credentials its files need. A picture that is no more than a URL has none, so for the
 * URLs in `files` the hook of the provider says it.
 */
export const hookFor =
  ({ credentials, transformRequest }: ProviderRequestOptions, files: ReadonlySet<string>): TransformRequest =>
  (url, kind) => {
    const changed = transformRequest?.(url, kind);
    return files.has(url) ? { url, credentials, ...(typeof changed === 'string' ? { url: changed } : changed) } : changed;
  };
