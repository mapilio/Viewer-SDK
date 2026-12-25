import type { LngLat } from './geo.ts';
import type { PoseTier } from './image.ts';

export interface View {
  /** True-north bearing of the view centre; relative to the image centre when the tier is 'none'. */
  bearing: number;
  /** Degrees above the horizon. */
  pitch: number;
  /** Degrees along the longer side of the viewport. */
  fov: number;
}

export type ViewTarget = Partial<View> & {
  /**
   * Horizontal field of view, as an alternative to `fov`; converted for the viewport of the moment;
   * `fov` wins when both are given.
   */
  hfov?: number;
};

export interface ViewState extends View {
  /** Horizontal field of view of the viewport. */
  hfov: number;
  /** Vertical field of view of the viewport. */
  vfov: number;
  /** View centre relative to the image centre, (−180, 180]. */
  yaw: number;
  /** Zoom limits in force for this image and viewport. */
  minFov: number;
  /** Zoom limits in force for this image and viewport. */
  maxFov: number;
  /** Viewer width, CSS px. */
  width: number;
  /** Viewer height, CSS px. */
  height: number;
  /** Drawing-buffer pixels per CSS px in use now. */
  pixelRatio: number;
  /** True over a flat photo. Its view keeps lines straight however wide it is; that of a panorama bends them from 90° on. */
  flat: boolean;
  /** How far `bearing` can be trusted for a map cone. */
  bearingAccuracy: PoseTier;
}

export interface AnimationOptions {
  /** In ms; 0 applies at once; ignored (0) under reduced motion. */
  duration?: number;
  /** Aborting stops the animation where it is. */
  signal?: AbortSignal;
}

export interface Unprojected {
  /** World direction under the point. */
  bearing: number;
  /** World direction under the point. */
  pitch: number;
  /** The same direction relative to the image. */
  sphere: { yaw: number; pitch: number };
  /** Null outside a flat photo. */
  image: { u: number; v: number } | null;
  /**
   * Ground-plane hit; null above the horizon, beyond 30 m, inside the part of the ground the carrier
   * hides (`pose.hiddenBelow`), and where the pose or the camera model does not allow it.
   */
  ground: { distance: number; lngLat: LngLat | null } | null;
  /** Accuracy class of `bearing` and `ground`. */
  accuracy: PoseTier;
}
