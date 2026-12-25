import type { LngLat } from './geo.ts';
import type { NavLink } from './nav.ts';

export type ImageId = string;
export type Projection = 'equirectangular' | 'perspective';
/** Provider grade. */
export type PoseGrade = 'A' | 'B' | 'C' | 'D';
/** What the viewer does with it. */
export type PoseTier = 'exact' | 'approximate' | 'assumed' | 'none';

export type CameraModel =
  /** Full 360° × 180°. */
  | { projection: 'equirectangular'; width: number; height: number }
  | {
      projection: 'perspective';
      width: number;
      height: number;
      /** Horizontal field of view of the stored frame, degrees. */
      hfov: number;
      /**
       * Calibrated for this image or sequence; from a table of camera models; the value stored with the
       * image; 70° assumed.
       */
      hfovSource: 'measured' | 'table' | 'stored' | 'default';
      /** Radial distortion on normalised coordinates; default 0. */
      k1?: number;
      /** Radial distortion on normalised coordinates; default 0. */
      k2?: number;
    };

export interface Pose {
  /** True-north bearing of the image centre; null = unknown. */
  bearing: number | null;
  /** Measured from the images; stated by the camera or the host; travelBearing − mountOffset; unknown. */
  bearingSource: 'measured' | 'direct' | 'travel' | 'none';
  /** Direction of travel at the image. */
  travelBearing: number | null;
  /** Signed angle from the image centre to the direction of travel, clockwise positive; 0 when unknown. */
  mountOffset: number;
  /** Camera tilt above the horizon; 0 when unknown. */
  pitch: number;
  /** Positive when the right side dips; 0 when unknown. */
  roll: number;
  /** Metres above the ground. */
  cameraHeight: number;
  cameraHeightSource: 'measured' | 'rig' | 'assumed';
  /** Degrees below the horizon from which the carrier hides the ground; 0 when unknown. */
  hiddenBelow: number;
  /**
   * 'assumed': unknown, or estimated by the viewer from how fast the sequence moved. Such a value places the arrows on
   * the road and blends the carrier during a walk, and nothing else goes by it.
   */
  hiddenBelowSource: 'measured' | 'assumed';
  /** From the provider; null when it grades nothing. */
  grade: PoseGrade | null;
  /** What the viewer switches features by; set by the viewer. */
  tier: PoseTier;
}

export interface ImageLevel {
  /** Size of the whole image at this level, px. */
  width: number;
  /** Size of the whole image at this level, px. */
  height: number;
  /** A file, or a template with {z} {col} {row} {x0} {y0} {x1} {y1} {w} {h}. */
  url: string;
  /** Cell size in level px; absent = single file. The last column and row may be smaller. */
  tileWidth?: number;
  /** Cell size in level px; absent = single file. The last column and row may be smaller. */
  tileHeight?: number;
  cols?: number;
  rows?: number;
  /** Name for the circuit breaker, for example 'crop'. */
  route?: string;
  /**
   * The host cuts every rectangle that is asked for, and does not only have the tiles. Tiles side by side then come in
   * one request, up to 3072 px a side, or two tiles where those are larger. The URL needs the corner {x0} {y0} and
   * either {x1} {y1} or {w} {h}, and must not use {col} and {row}.
   */
  anyRect?: boolean;
}

export interface ImageSource {
  /** Changes whenever the pixels change; cache key. */
  key: string;
  /** Native size, px. */
  width: number;
  /** Native size, px. */
  height: number;
  /**
   * Ascending; levels[0] is the base: one file, long side ≤ 2048; the widths of tile levels are related by powers
   * of two, give or take a pixel. Where every level is a single file, levels[0] may have any size, and the base is
   * made from it. A single file above the base is cut into tiles by the viewer; of several such files those are used
   * whose widths are related in the same way to the largest.
   */
  levels: ImageLevel[];
  /** Tiny inline image, base64. */
  placeholder?: { type: string; data: string; width: number; height: number };
  /** Flat preview for static mode, the poster state and before upgrade. */
  poster?: string;
  /** Whole stored file, last resort. */
  fallback?: { url: string; width: number; height: number; route?: string };
  /**
   * For a host that makes each picture on request: after a burst of eight it gets one to four new requests a
   * second, depending on how fast it answers; default false.
   */
  throttled?: boolean;
  /**
   * Concurrent requests to this image origin; default 6, or 3 when `throttled`; never above 6; a page
   * applies the lowest value declared for an origin.
   */
  maxConcurrent?: number;
  /** Default 'omit'. */
  credentials?: 'omit' | 'same-origin' | 'include';
  /**
   * In ms. base, tile, fallback: time until the response headers, defaults 5000, 3000, 10000. stall: longest
   * silence inside a body, default 4000.
   */
  timeouts?: { base?: number; tile?: number; fallback?: number; stall?: number };
}

/** What CoreViewer.show() takes; an ImageNode is a valid descriptor. */
export interface ImageDescriptor {
  id?: ImageId | number;
  /** Full manifest, or `url`. */
  source?: ImageSource;
  /** One image file. */
  url?: string;
  /** Smaller file shown first. */
  previewUrl?: string;
  /** With `url`: default by the size of the file, where 2:1 and at least 4000 px wide is a panorama. */
  projection?: Projection;
  /** With `url`: measured horizontal field of view of a flat photo. */
  hfov?: number;
  /** Default: built from the decoded size, `projection` and `hfov`. */
  camera?: CameraModel;
  /** Bearing of the image centre; default pose.bearing, then 0. */
  bearing?: number;
  /** Without pose.tier the core takes 'approximate' when a bearing is given, else 'none'. */
  pose?: Partial<Pose>;
  /** Needed only for geo overlays and lookAt. */
  lngLat?: LngLat;
  /** Text alternative of the picture, exposed as the accessible description of the stage. */
  description?: string;
}

/** What the graph needs to know about a neighbour. */
export interface ImageStub {
  id: ImageId;
  lngLat: LngLat;
  sequenceId: string | null;
  /**
   * Frame number in the sequence when the provider knows it: increasing, gaps possible; a sort key, never a
   * neighbour test.
   */
  frame?: number;
  capturedAt: string | null;
  /** 'perspective' also where the provider cannot tell. */
  projection: Projection;
  /** Stored heading; null when unknown; semantics in capabilities.headingSemantics. */
  heading: number | null;
  contributorId?: string;
  /** The provider's own record, untouched. */
  raw?: unknown;
}

export interface ImageNode {
  id: ImageId;
  lngLat: LngLat;
  altitude?: number;
  capturedAt: string | null;
  capturedAtBasis: 'utc' | 'local' | 'unknown';
  camera: CameraModel;
  pose: Pose;
  source: ImageSource;
  /** Position and count are filled once the sequence list is known (event `sequence`). */
  sequence: { id: string; frame?: number; position?: number; count?: number } | null;
  contributor?: { id?: string; name?: string };
  device?: { make?: string; model?: string };
  /** Only when the provider states one; the SDK states none on its own. */
  license?: { id?: string; name?: string; url?: string };
  /** Text for the attribution line; default from the provider. */
  attribution?: string;
  /** Text alternative of the picture, when the provider has one. */
  description?: string;
  detectionCount?: number;
  /** Present when capabilities.links is 'server'. */
  links?: NavLink[];
  /** The provider's own record, untouched. */
  raw?: unknown;
}

/**
 * What a provider returns. The viewer adds pose.tier, and `camera` and `source` where the provider knows no more
 * of a picture than its `url`.
 */
export type ProviderNode = Omit<ImageNode, 'pose' | 'camera' | 'source'> &
  Pick<ImageDescriptor, 'camera' | 'source' | 'url' | 'previewUrl' | 'projection' | 'hfov'> & { pose: Omit<Pose, 'tier'> };
