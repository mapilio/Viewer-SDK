import type { CameraModel, ImageDescriptor } from '../types/index.ts';

/** A flat picture cannot show 180 degrees, and long before that it is all distortion. */
const WIDEST = 170;

/** Full panoramas are 2:1. A small picture of that shape can be anything. */
export const isPanoramic = (width: number, height: number): boolean => width === 2 * height && width >= 4000;

/** Metres above the ground where nobody has measured it: a car roof, and a camera behind a windscreen. */
export const assumedHeight = (panorama: boolean): number => (panorama ? 2 : 1.3);

/** The camera of a picture whose size is known, with what its host or its server says about the rest. */
export function cameraFor(
  { projection, hfov }: Pick<ImageDescriptor, 'projection' | 'hfov'>,
  { width, height }: { width: number; height: number },
  hfovSource: 'measured' | 'stored' = 'measured',
): CameraModel {
  if (projection ? projection === 'equirectangular' : isPanoramic(width, height)) return { projection: 'equirectangular', width, height };
  const isUsable = typeof hfov === 'number' && hfov > 0 && hfov <= WIDEST;
  return { projection: 'perspective', width, height, ...(isUsable ? { hfov, hfovSource } : { hfov: 70, hfovSource: 'default' }) };
}
