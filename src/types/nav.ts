import type { LngLat } from './geo.ts';
import type { ImageId, ImageStub, Projection } from './image.ts';
import type { ViewTarget } from './view.ts';

/** Next and prev: same sequence; continue: another sequence ahead or behind; branch: a crossing pass. */
export type LinkKind = 'next' | 'prev' | 'continue' | 'branch';

export type MoveTarget =
  | ImageId
  | number
  | { imageId: ImageId | number }
  | {
      lngLat: LngLat;
      /** Radius default 50 m. */
      radius?: number;
      /** 'best' = 360° before flat, newest, nearest. */
      prefer?: 'best' | 'nearest';
    }
  | {
      sequenceId: string;
      /** 0-based position among the public frames in capture order; default 0. */
      position?: number;
    }
  | {
      sequenceId: string;
      /** The `photoId` of older Mapilio links, which counts from 1 in a list ordered by id. */
      legacyIndex: number;
    };

export type StepDirection = 'forward' | 'back' | 'left' | 'right' | 'next' | 'prev';
export type PlaybackSpeed = 1 | 2 | 4;

export interface MoveOptions {
  /** Keep what is looked at across the move, as `ShowOptions.keepView` does; default true. */
  keepView?: boolean;
  /** View to end on. */
  view?: ViewTarget;
  /** Face this place after the move. */
  lookAt?: LngLat;
  transition?: 'auto' | 'fade' | 'cut';
  signal?: AbortSignal;
}

/** Calibration a host knows and the data does not carry. */
export interface PoseCorrection {
  /** Applies to a sequence, or with `imageId` to one image. */
  sequenceId?: string;
  /** Applies to one image. */
  imageId?: ImageId;
  /**
   * True-north bearing of the image centre, the same for every matched frame: for rigs that keep their
   * compass orientation while the path bends. Wins over `mountOffset`.
   */
  bearing?: number;
  /**
   * Signed angle from the image centre to the direction of travel, clockwise positive: the yaw at which the
   * road ahead appears in the picture. For rigs that turn with their carrier.
   */
  mountOffset?: number;
  /** Metres above the ground. */
  cameraHeight?: number;
  /** Degrees below the horizon from which the carrier hides the ground (roof, nadir cap). */
  hiddenBelow?: number;
  /** Camera tilt, degrees. */
  pitch?: number;
  roll?: number;
  /** Flat photos: measured horizontal field of view; sets `hfovSource: 'measured'`. */
  hfov?: number;
}

export interface NavLink {
  /** The target. */
  imageId: ImageId;
  kind: LinkKind;
  /** True-north bearing from the current image to the target. */
  bearing: number;
  /** Metres. */
  distance: number;
  /** Of the target; 'perspective' also where the provider cannot tell. */
  projection: Projection;
  /** Of the target. */
  capturedAt: string | null;
  /** Of the target; null = it belongs to none; absent = not known. */
  sequenceId?: string | null;
}

export interface Alternate {
  imageId: ImageId;
  capturedAt: string | null;
  /** Metres from the current image. */
  distance: number;
  /** Travelling the same way as the current image. */
  sameDirection: boolean;
  projection: Projection;
  sequenceId: string | null;
}

export interface AlternateDay {
  /** Date 'YYYY-MM-DD' as given by the provider. */
  date: string;
  /** The image that stands for the day: same direction first, then nearest. */
  imageId: ImageId;
  /** At most 10 items. */
  items: Alternate[];
}

export interface Alternates {
  imageId: ImageId;
  /** Day of the shown image. */
  current: string | null;
  /** Days newest first, at most 30. */
  days: AlternateDay[];
  hasMore: boolean;
}

export interface PlaybackState {
  state: 'playing' | 'paused' | 'ended';
  speed: PlaybackSpeed;
  direction: 'forward' | 'back';
  /** True while playback waits for an image. */
  buffering: boolean;
}

export interface PlayOptions {
  speed?: PlaybackSpeed;
  direction?: 'forward' | 'back';
}

/** Public frames in capture order; a frame's place in `frames` is its `position`. */
export interface SequenceFrames {
  sequenceId: string;
  frames: ImageStub[];
}
