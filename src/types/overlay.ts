import type { LngLat, ScreenPoint } from './geo.ts';
import type { ImageId } from './image.ts';
import type { Detection, GeoJsonFeature, GeoJsonObject } from './provider.ts';
import type { Unprojected, ViewState } from './view.ts';

export type OverlayPosition =
  | { space: 'image'; u: number; v: number }
  /** Relative to the image centre and the image horizon. */
  | { space: 'sphere'; yaw: number; pitch: number }
  | {
      space: 'geo';
      lngLat: LngLat;
      /** Alt in metres above the ground at the camera; default 0. */
      alt?: number;
    };

export type OverlayPath =
  | { space: 'image'; points: Array<[u: number, v: number]> }
  | { space: 'sphere'; points: Array<[yaw: number, pitch: number]> }
  | { space: 'geo'; points: Array<[lng: number, lat: number, alt?: number]> };

export interface OverlayStyle {
  /** CSS colour; default --mv-overlay-stroke. */
  stroke?: string;
  /** CSS px; default 2. */
  strokeWidth?: number;
  /** CSS colour; default none. */
  fill?: string;
  /** Colour drawn under strokes and text for contrast; default --mv-overlay-halo. */
  halo?: string;
  /** Marker dot radius, CSS px; default 6. */
  radius?: number;
}

export interface OverlayOptions {
  /** Default: generated. */
  id?: string;
  /** Image and sphere overlays show only on this image; default: the image shown when added. */
  imageId?: ImageId;
  /** Visible label and the name of the mirror button. */
  label?: string;
  /** Hit-tested, focusable, emits overlayclick; default true. */
  interactive?: boolean;
  /** Default true. */
  visible?: boolean;
  /** Geo overlays are hidden below this tier; default 'exact'. */
  minPoseTier?: 'exact' | 'approximate' | 'assumed';
  style?: OverlayStyle;
  /** Returned with overlayclick. */
  data?: unknown;
}

export interface Overlay {
  readonly id: string;
  setVisible(visible: boolean): this;
  setStyle(style: OverlayStyle): this;
  /** Same as viewer.removeOverlay(this). */
  remove(): void;
}

export type OverlayConstructor = abstract new () => Overlay;

/**
 * A point; a dot, or a host element positioned by the viewer (a host element is not part of a snapshot).
 */
export interface Marker extends Overlay {
  setPosition(position: OverlayPosition): this;
}

export interface MarkerConstructor {
  new (
    options: OverlayOptions & { position: OverlayPosition; element?: HTMLElement; anchor?: 'center' | 'bottom' },
  ): Marker;
  readonly prototype: Marker;
}

/**
 * An axis-aligned box in image space; follows meridians and parallels on panoramas; u0 > u1 wraps the seam, as
 * in Detection.box.
 */
export interface Box extends Overlay {}

export interface BoxConstructor {
  new (options: OverlayOptions & { box: [u0: number, v0: number, u1: number, v1: number] }): Box;
  readonly prototype: Box;
}

/**
 * Edges: 'image' = straight in the stored image (default in image space), 'geodesic' = great circles (default
 * otherwise).
 */
export interface Polygon extends Overlay {
  setPath(path: OverlayPath): this;
}

export interface PolygonConstructor {
  new (options: OverlayOptions & { path: OverlayPath; edges?: 'image' | 'geodesic' }): Polygon;
  readonly prototype: Polygon;
}

export interface Polyline extends Overlay {
  setPath(path: OverlayPath): this;
}

export interface PolylineConstructor {
  new (options: OverlayOptions & { path: OverlayPath; edges?: 'image' | 'geodesic' }): Polyline;
  readonly prototype: Polyline;
}

/** Points, lines and polygons in geo space. */
export interface GeoJsonLayer extends Overlay {
  setData(geojson: GeoJsonObject): this;
}

export interface GeoJsonLayerConstructor {
  new (
    options: Omit<OverlayOptions, 'style'> & {
      geojson: GeoJsonObject;
      /** Metres from the camera; default 60. */
      maxDistance?: number;
      style?: OverlayStyle | ((feature: GeoJsonFeature) => OverlayStyle);
      featureLabel?: (feature: GeoJsonFeature) => string | null;
    },
  ): GeoJsonLayer;
  readonly prototype: GeoJsonLayer;
}

export interface DetectionsOptions {
  /** 'provider' calls provider.getDetections for each image when it exists; default 'provider'. */
  source?: 'provider' | 'manual';
  /** Default 0. */
  minScore?: number;
  filter?: (detection: Detection) => boolean;
  /** Readable class names; default: the class code. */
  labels?: Record<string, string> | ((cls: string) => string);
  /** The SDK ships no icons. */
  icon?: (cls: string) => CanvasImageSource | null;
  /** One for all, or one for each, for example by its class. */
  style?: OverlayStyle | ((detection: Detection) => OverlayStyle);
}

/** Boxes with labels; dot, icon or outline by size on screen. */
export interface DetectionsLayer extends Overlay {
  /** Supply detections yourself. */
  setData(imageId: ImageId, detections: Detection[]): this;
  /** Emphasise one detection and turn the view to it. */
  highlight(key: string | null): this;
}

export interface DetectionsLayerConstructor {
  new (options?: Omit<OverlayOptions, 'style'> & DetectionsOptions): DetectionsLayer;
  readonly prototype: DetectionsLayer;
}

export interface DrawFrame {
  view: ViewState;
  imageId: ImageId | null;
  pixelRatio: number;
  /** True while the view moves: draw less. */
  moving: boolean;
  project(position: OverlayPosition): ScreenPoint | null;
}

/** Custom draw hook on the 2D scene layer. */
export interface CustomLayer extends Overlay {
  /** Request a redraw. */
  invalidate(): void;
}

export interface CustomLayerConstructor {
  new (
    options: OverlayOptions & {
      draw: (ctx: CanvasRenderingContext2D, frame: DrawFrame) => void;
      /** Return a value other than null or undefined to claim the click. */
      hitTest?: (point: ScreenPoint, frame: DrawFrame) => unknown;
    },
  ): CustomLayer;
  readonly prototype: CustomLayer;
}

export interface OverlayClickEvent {
  overlay: Overlay;
  overlayId: string;
  /** The Detection, GeoJSON feature, hitTest result, or options.data. */
  item: unknown;
  point: ScreenPoint;
  position: Unprojected;
  /** 'keyboard' = activated through the mirror button. */
  source: 'pointer' | 'keyboard';
}
