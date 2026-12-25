import type { LngLat } from './geo.ts';
import type { ImageId, ImageNode, ImageSource, ImageStub, PoseGrade, Projection, ProviderNode } from './image.ts';
import type { Alternate, LinkKind, NavLink, SequenceFrames } from './nav.ts';
import type { View, ViewState } from './view.ts';

/** Image pixels; map or graph tiles; every other provider request. */
export type RequestKind = 'image' | 'tile' | 'data';

export interface RequestParameters {
  url: string;
  credentials?: 'omit' | 'same-origin' | 'include';
  /** Each header costs a preflight per URL on a cross-origin host. */
  headers?: Record<string, string>;
}

/** Called just before each fetch; undefined leaves the request as it is. */
export type TransformRequest = (url: string, kind: RequestKind) => string | RequestParameters | undefined;

export interface RequestOptions {
  signal?: AbortSignal;
  priority?: 'high' | 'low';
}

export interface ProviderCapabilities {
  /** 'client': the viewer works them out from getNear(). */
  links: 'server' | 'client' | 'none';
  alternates: 'server' | 'client' | 'none';
  /** `findNearest()` exists. */
  nearest: boolean;
  /** `getSequence()` exists. */
  sequences: boolean;
  /** `getDetections()` exists. */
  detections: boolean;
  /** `coverage()` returns vector tiles. */
  coverage: boolean;
  /** Nodes carry pose.grade. */
  poseQuality: boolean;
  /** Sources have tile levels. */
  imageTiles: boolean;
  /** `reportUrl()` exists. */
  report: boolean;
  /** `requestBlur()` exists. */
  blur: boolean;
  /** Most ids per getImages() call; 1 = no batching. */
  batchSize: number;
  /** Largest radius getNear() accepts, metres. */
  maxRadius: number;
  headingSemantics: 'image' | 'travel' | 'mixed' | 'unknown';
}

export interface Detection {
  /** Unique within the image; not stable across re-processing. */
  key: string;
  /** Class code as the provider names it. */
  class: string;
  /**
   * 0 to 1 of the stored image, origin top left; x0 > x1 means the box wraps the seam: it runs from x0 to the
   * right edge and from the left edge to x1.
   */
  box: [x0: number, y0: number, x1: number, y1: number];
  /** Score of this box, 0 to 1. */
  score?: number;
  /** Confidence of the map object, 0 to 1. */
  confidence?: number;
  objectId?: string;
  position?: { lngLat: LngLat; quality: string };
}

/** A face or a number plate that can still be recognised in an image. */
export interface BlurArea {
  kind: 'face' | 'plate';
  /** As in Detection.box: 0 to 1 of the stored image, origin top left; x0 > x1 wraps the seam. */
  box: [x0: number, y0: number, x1: number, y1: number];
}

export interface BlurRequest {
  image: ImageNode;
  /** One to ten. */
  areas: BlurArea[];
  view: ViewState;
  permalink: string;
}

export interface CoverageSource {
  /** Vector tile templates with {x} {y} {z}. */
  tiles: string[];
  minzoom: number;
  maxzoom: number;
  /** Source layer with image points. */
  pointLayer: string;
  pointMinzoom: number;
  /** Feature property that holds the image id; absent = the feature id is the image id. */
  idProperty?: string;
  /** Source layer with sequence lines. */
  lineLayer?: string;
}

/**
 * The built-in factories return providers that already carry their graph. The Viewer wraps any other provider
 * whose `links` is 'client' and that has no getLinks(), so a provider of your own needs getImage() and
 * getNear() only. Call withClientGraph() yourself to share one graph between several viewers.
 */
export interface ImageryProvider {
  readonly name: string;
  readonly capabilities: ProviderCapabilities;
  /** Default text of the attribution line. */
  readonly attribution: string;
  /** Rejects 'image_not_found'. */
  getImage(id: ImageId, options?: RequestOptions): Promise<ProviderNode>;
  /** Every image within radius metres. */
  getNear(center: LngLat, radius: number, options?: RequestOptions): Promise<ImageStub[]>;
  /** Missing ids are left out. */
  getImages?(ids: ImageId[], options?: RequestOptions): Promise<ProviderNode[]>;
  getLinks?(
    id: ImageId,
    options?: RequestOptions,
  ): Promise<{ links: NavLink[]; alternates: Alternate[]; alternatesHasMore?: boolean }>;
  getSequence?(sequenceId: string, options?: RequestOptions): Promise<SequenceFrames>;
  findNearest?(
    lngLat: LngLat,
    options?: RequestOptions & { radius?: number; prefer?: 'best' | 'nearest' },
  ): Promise<ImageStub | null>;
  getDetections?(id: ImageId, options?: RequestOptions): Promise<Detection[]>;
  /** Old links that count positions in an older list. */
  resolve?(ref: { sequenceId: string; legacyIndex: number }, options?: RequestOptions): Promise<ImageId | null>;
  coverage?(): CoverageSource | null;
  /** Https link to a report page; the report control opens it when onReport is not set. */
  reportUrl?(image: ImageNode): string | null;
  /** Asks for places in an image to be blurred. Resolves when the request has arrived, not when it is done. */
  requestBlur?(request: BlurRequest, options?: RequestOptions): Promise<void>;
  /**
   * Canonical https page for this image and view; used by share() and the report context before
   * getPermalink().
   */
  permalink?(image: ImageNode, view: View): string | null;
  /**
   * The provider applies it to its own 'tile' and 'data' requests; the Viewer applies it to 'image' requests
   * of this provider's images.
   */
  transformRequest?: TransformRequest;
  destroy?(): void;
}

export interface ProviderRequestOptions {
  /**
   * For data, tile and image requests; 'include' needs an explicit Access-Control-Allow-Origin on the host.
   */
  credentials?: 'omit' | 'same-origin' | 'include';
  /** Becomes the provider's transformRequest. */
  transformRequest?: TransformRequest;
}

/** Credentials default 'omit'. */
export interface MapilioOptions extends ProviderRequestOptions {
  /** Default 'https://geo.mapilio.com/map/{x}/{y}/{z}'. */
  tileUrl?: string;
  /** Default 17. */
  tileZoom?: number;
  /** Default 'https://geo.mapilio.com/mapilio/ows'. */
  wfsUrl?: string;
  /**
   * Default 'https://cdn.mapilio.com', which never gets more than three image requests at once. Name a cache of
   * your own here if you put one in front.
   */
  imageHost?: string;
  /** Default 'https://end.mapilio.com'; used only to resolve legacy sequence links and to send requestBlur(). */
  legacyApiUrl?: string;
  /** Https template with {id}; default none: the report control then needs onReport. */
  reportUrl?: string;
  /** Default 'Mapilio'; the SDK states no licence on its own. */
  attribution?: string;
}

/**
 * `raw` of nodes and stubs from mapilio(): one shape, whether the record came from a point tile or from WFS.
 */
export interface MapilioRecord {
  id: number;
  sequence_uuid: string;
  heading: number | null;
  fov: number | null;
  /** 'WIDTHxHEIGHT' as stored. */
  resolution: string | null;
  capture_time: string | null;
  filename: string;
  uploaded_hash: string;
  created_by_id: number | null;
  device_make: string | null;
  device_model: string | null;
  /** Further properties of the layer, passed through. */
  [property: string]: unknown;
}

/** Credentials default 'omit'. */
export interface MapilioApiOptions extends ProviderRequestOptions {
  /** For example 'https://api.example/api/v1'; the provider appends '/imagery/…'. */
  baseUrl: string;
  /** Sent as ?key=; never in a header. */
  key?: string;
  /** The optional graph tile endpoint exists; enables coverage(); default false. */
  graphTiles?: boolean;
  attribution?: string;
}

export interface StaticItem {
  id: ImageId | number;
  lngLat: LngLat;
  /** One image file, or `source`. */
  url?: string;
  source?: ImageSource;
  previewUrl?: string;
  /**
   * Default: by the size rule (2:1 and ≥ 4000 px wide = equirectangular). Links and lists follow `width` and `height`
   * or `source`, and take an image that states none of them for a flat photo.
   */
  projection?: Projection;
  width?: number;
  height?: number;
  hfov?: number;
  /** Bearing of the image centre. */
  bearing?: number;
  /** Camera tilt above the horizon; used where `grade` is 'A' or 'B'. */
  pitch?: number;
  /** Positive when the right side dips; used where `grade` is 'A' or 'B'. */
  roll?: number;
  /**
   * How far the pose can be trusted. 'A' and 'B': it was measured, so overlays at coordinates show without a lower
   * `minPoseTier`; 'C': stated by the camera; 'D': a guess. Default 'C' where there is a bearing.
   */
  grade?: PoseGrade;
  cameraHeight?: number;
  capturedAt?: string;
  /** Items of one sequence keep the order of the list, or of `frame` when every item has one. */
  sequenceId?: string;
  frame?: number;
  links?: Array<{ imageId: ImageId | number; kind?: LinkKind }>;
  attribution?: string;
  license?: { id?: string; name?: string; url?: string };
  description?: string;
}

export interface GeoJsonFeature {
  type: 'Feature';
  id?: string | number;
  geometry: { type: string; coordinates: unknown } | null;
  properties: Record<string, unknown> | null;
}

export interface GeoJsonObject {
  type: string;
  features?: GeoJsonFeature[];
  [key: string]: unknown;
}

/** Credentials default 'same-origin'. */
export interface StaticOptions extends ProviderRequestOptions {
  /** Array, FeatureCollection of points (properties as StaticItem), or the URL of either. */
  items: StaticItem[] | GeoJsonObject | string;
  /** 'auto': those of the item where it has any, else worked out from the positions; default 'auto'. */
  links?: 'auto' | 'items' | 'none';
  attribution?: string;
}

/** Credentials default 'same-origin'. */
export interface StacOptions extends ProviderRequestOptions {
  /** STAC API landing page; needs stac_version 1.x and a search link. */
  url: string;
  /** Limit searches to these collections. */
  collections?: string[];
  attribution?: string;
}
