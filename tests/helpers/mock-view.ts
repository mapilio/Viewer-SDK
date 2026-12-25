// The view geometry of the mock viewer, with the projection the engine uses. Pitch and roll of a photo are left out.

import { directionToImage, imagePoint, imageToDirection, verticalFov } from '../../src/core/math/camera.ts';
import { groundHit } from '../../src/core/math/ground.ts';
import { apply, applyInverse, basis, bearingPitch, direction } from '../../src/core/math/mat3.ts';
import type { Vec3 } from '../../src/core/math/mat3.ts';
import { fieldOfView, lens, planetAt, project, unproject } from '../../src/core/math/projection.ts';
import type { Lens } from '../../src/core/math/projection.ts';
import { RAD, clamp, signedDiff, wrap360 } from '../../src/shared/angles.ts';
import { bearingBetween, fromLocal, localFrame, metresBetween } from '../../src/shared/local.ts';
import type { ImageNode, OverlayPosition, ScreenPoint, Unprojected, View, ViewState, ViewTarget } from '../../src/types/index.ts';

export interface Scene {
  image: ImageNode | null;
  width: number;
  height: number;
  pixelRatio: number;
  options: { minFov?: number | undefined; maxFov?: number | undefined; maxScale?: number | undefined };
}

/** What a gesture can reach, and what a method can on a panorama. */
const GESTURE_FOV = 120;
export const WIDEST_FOV = 320;

const GROUND_RANGE = 30;

const isFlat = ({ image }: Scene): boolean => image?.camera.projection === 'perspective';

const lensOf = (scene: Scene, fov: number): Lens => lens(fov, scene.width, scene.height, isFlat(scene) ? 0 : planetAt(fov));

/** 0 where the direction is unknown. */
export const centreOf = (image: ImageNode | null): number => (image && image.pose.tier !== 'none' ? (image.pose.bearing ?? 0) : 0);

export function yawOf(scene: Scene, bearing: number): number {
  const yaw = signedDiff(centreOf(scene.image), bearing);
  return yaw === -180 ? 180 : yaw;
}

export function fovLimits(scene: Scene): [min: number, max: number] {
  const { image, width, height, pixelRatio, options } = scene;
  let max = options.maxFov ?? GESTURE_FOV;
  let min = options.minFov ?? 10;
  if (image) {
    const { camera } = image;
    const flat = camera.projection === 'perspective';
    // All of the photo can be seen, also in a frame of another shape.
    if (flat) max = Math.max(Math.min(max, 1.2 * Math.max(camera.hfov, verticalFov(camera))), openingFov(scene));
    const source = flat ? camera.width / 2 / Math.tan((camera.hfov * RAD) / 2) : camera.width / (2 * Math.PI);
    const half = (Math.max(width, height) * pixelRatio) / 2;
    min = Math.max(min, (2 * Math.atan(half / ((options.maxScale ?? 3) * source))) / RAD);
  }
  return [Math.min(min, max), max];
}

export function openingFov(scene: Scene): number {
  const camera = scene.image?.camera;
  if (camera?.projection !== 'perspective') return 100;
  const across = Math.tan((camera.hfov * RAD) / 2);
  const down = Math.tan((verticalFov(camera) * RAD) / 2);
  const { width, height } = scene;
  const longer = Math.max(width, height);
  return (2 * Math.atan(Math.max((across * longer) / width, (down * longer) / height))) / RAD;
}

export function aim(scene: Scene, from: View, target: ViewTarget): View {
  let fov = target.fov;
  if (fov === undefined && target.hfov !== undefined) fov = fovFromHorizontal(scene, target.hfov);
  return { bearing: target.bearing ?? from.bearing, pitch: target.pitch ?? from.pitch, fov: fov ?? from.fov };
}

const wrapped = (bearing: number): number => (bearing >= 0 && bearing < 360 ? bearing : wrap360(bearing));

/** `widest` is the upper limit for the field of view on a panorama. */
export function confine(scene: Scene, view: View, widest = WIDEST_FOV): View {
  const [min, max] = fovLimits(scene);
  const camera = scene.image?.camera;
  if (camera?.projection === 'perspective') {
    const across = camera.hfov / 2;
    const down = verticalFov(camera) / 2;
    return {
      bearing: wrap360(centreOf(scene.image) + clamp(yawOf(scene, view.bearing), -across, across)),
      pitch: clamp(view.pitch, -down, down),
      fov: clamp(view.fov, min, max),
    };
  }
  return { bearing: wrapped(view.bearing), pitch: clamp(view.pitch, -90, 90), fov: clamp(view.fov, min, Math.max(widest, max)) };
}

export function viewState(scene: Scene, view: View): ViewState {
  const [minFov, maxFov] = fovLimits(scene);
  const [hfov, vfov] = fieldOfView(lensOf(scene, view.fov));
  const { width, height, pixelRatio, image } = scene;
  return {
    ...view,
    hfov,
    vfov,
    yaw: yawOf(scene, view.bearing),
    minFov,
    maxFov,
    width,
    height,
    pixelRatio,
    flat: isFlat(scene),
    bearingAccuracy: image ? image.pose.tier : 'none',
  };
}

function fovFromHorizontal(scene: Scene, hfov: number): number {
  let low = 1;
  let high = WIDEST_FOV;
  for (let i = 0; i < 50; i++) {
    const middle = (low + high) / 2;
    if (fieldOfView(lensOf(scene, middle))[0] < hfov) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

function towards(scene: Scene, position: OverlayPosition): Vec3 | null {
  const { image } = scene;
  if (!image) return null;
  if (position.space === 'sphere') return direction(centreOf(image) + position.yaw, position.pitch);
  if (position.space === 'image') return apply(basis(centreOf(image)), imageToDirection(image.camera, position.u, position.v));
  if (image.pose.tier === 'none') return null;
  const bearing = bearingBetween(image.lngLat, position.lngLat) * RAD;
  const distance = metresBetween(image.lngLat, position.lngLat);
  return [Math.sin(bearing) * distance, (position.alt ?? 0) - image.pose.cameraHeight, Math.cos(bearing) * distance];
}

export function toScreen(scene: Scene, view: View, position: OverlayPosition): ScreenPoint | null {
  const world = towards(scene, position);
  const seen = world && applyInverse(basis(view.bearing, view.pitch), world);
  const at = seen && seen[2] > 0 ? project(lensOf(scene, view.fov), seen) : null;
  return at && { x: ((at[0] + 1) / 2) * scene.width, y: ((1 - at[1]) / 2) * scene.height };
}

function worldAt(scene: Scene, view: View, { x, y }: ScreenPoint): Vec3 {
  return apply(basis(view.bearing, view.pitch), unproject(lensOf(scene, view.fov), (2 * x) / scene.width - 1, 1 - (2 * y) / scene.height));
}

/** Also beyond the edges of the screen and of a flat photo. */
export function toImage(scene: Scene, view: View, point: ScreenPoint): [u: number, v: number] | null {
  return imagePoint(scene.image!.camera, applyInverse(basis(centreOf(scene.image)), worldAt(scene, view, point)));
}

export function fromScreen(scene: Scene, view: View, { x, y }: ScreenPoint): Unprojected | null {
  const { image, width, height } = scene;
  if (!(x >= 0 && y >= 0 && x <= width && y <= height)) return null;
  const world = worldAt(scene, view, { x, y });
  const [bearing, pitch] = bearingPitch(world);
  const uv = image && directionToImage(image.camera, applyInverse(basis(centreOf(image)), world));
  return {
    bearing,
    pitch,
    sphere: { yaw: yawOf(scene, bearing), pitch },
    image: uv && { u: uv[0], v: uv[1] },
    ground: image && groundAt(image, world),
    accuracy: image ? image.pose.tier : 'none',
  };
}

function groundAt(image: ImageNode, world: Vec3): Unprojected['ground'] {
  const { camera, pose } = image;
  if (pose.tier === 'none' || (camera.projection === 'perspective' && /stored|default/.test(camera.hfovSource))) return null;
  const hit = groundHit(world, pose.cameraHeight);
  if (!hit) return null;
  const distance = Math.hypot(hit[0], hit[1]);
  const hidden = pose.hiddenBelow > 0 && pose.hiddenBelowSource !== 'assumed' ? pose.cameraHeight / Math.tan(pose.hiddenBelow * RAD) : 0;
  if (distance > GROUND_RANGE || distance < hidden) return null;
  return { distance, lngLat: fromLocal(localFrame(image.lngLat), hit[0], hit[1]) };
}
