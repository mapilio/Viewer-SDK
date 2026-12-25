// The view an image opens with where nobody has asked for another one.

import { directionToImage, verticalFov } from '../core/math/camera.ts';
import { fovToFit, rayAt } from '../core/math/view.ts';
import { placeInView } from '../core/scene/ground.ts';
import { clamp, RAD } from '../shared/angles.ts';
import type { Room } from '../shared/room.ts';
import type { CameraModel, ImageNode, View, ViewerOptions, ViewState } from '../types/index.ts';

type Frame = Pick<ViewState, 'width' | 'height'>;
type Fit = ViewerOptions['photoFit'];

/** Where the horizon of a panorama lies, from the top of the frame: in portrait, and what is added in landscape. */
const HORIZON = 0.565;
const LOWER = 0.035;

/** A flat photo fills the frame if that cuts off no more than this part of it. */
const CUT = 1 / 8;

/** One that covers less than this part of the frame as a whole is small, on a phone that is held upright for instance. */
const SMALL = 1 / 2;

/** Looks up as far as it takes to have more of the scene than of the road in the frame. */
export function restPitch({ width, height }: Frame, fov: number): number {
  const wide = clamp(2 * (width / height - 0.75) || 0, 0, 1);
  const [, y, z] = rayAt({ width, height, fov }, width / 2, height * (HORIZON + LOWER * wide * wide * (3 - 2 * wide)));
  return Math.atan2(-y, z) / RAD;
}

/** The field of view a flat photo opens with. Undefined where it opens whole. */
export function photoFov(frame: Frame, camera: CameraModel, fit: Fit = 'auto'): number | undefined {
  if (camera.projection !== 'perspective' || fit === 'contain') return undefined;
  const shape = (camera.width * frame.height) / camera.height / frame.width;
  // The part of the frame that the whole photo covers, and the part of the photo that is seen when it fills the frame.
  const share = Math.min(shape, 1 / shape);
  const fills = fit === 'cover' || share >= 1 - CUT;
  if (!(share > 0 && (fills || share < SMALL))) return undefined;
  let low = 1;
  let high = Math.min(180, camera.hfov + verticalFov(camera));
  for (let i = 0; i < 40; i++) {
    const fov = (low + high) / 2;
    // The edge of the photo is bent where the lens bends it, so a corner and the middles of two sides decide.
    const isInside = ([x, y]: readonly [number, number]): unknown => directionToImage(camera, rayAt({ ...frame, fov, flat: true }, x, y));
    if (([[0, 0], [0, frame.height / 2], [frame.width / 2, 0]] as const).every(isInside)) low = fov;
    else high = fov;
  }
  if (fills) return low;
  // Halfway between: it covers as much of the frame as is seen of it.
  const whole = fovToFit({ ...frame, flat: true }, camera.hfov, verticalFov(camera));
  return (2 * Math.atan(Math.sqrt(Math.tan((low * RAD) / 2) * Math.tan((whole * RAD) / 2)))) / RAD;
}

/**
 * Metres from the camera to the arrows on the road of an image: beyond what its carrier hides, and beyond the lower
 * edge of the picture in the view the image goes back to.
 */
export function arrowPlace(frame: ViewState, room: Room | null, { camera, pose }: ImageNode, { pitch = 0, fov = 100 }: Partial<View>, fit?: Fit): number {
  const { cameraHeight, hiddenBelow } = pose;
  const flat = camera.projection === 'perspective';
  let lowest = hiddenBelow;
  if (flat) {
    const down = verticalFov(camera);
    const edge = down / 2 - pitch;
    fov = photoFov(frame, camera, fit) ?? fovToFit({ ...frame, flat }, camera.hfov, down);
    lowest = edge > 1 ? Math.min(edge, hiddenBelow || edge) : hiddenBelow;
  }
  return placeInView({ ...frame, flat, pitch, fov }, room, cameraHeight, lowest && cameraHeight / Math.tan(lowest * RAD));
}
