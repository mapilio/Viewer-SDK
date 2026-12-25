import type { CoreEventMap, Emitter } from './events.ts';
import type { ScreenPoint } from './geo.ts';
import type { ImageDescriptor } from './image.ts';
import type { LinkKind } from './nav.ts';
import type { CoreOptions, KeyAction } from './options.ts';
import type { Overlay, OverlayPosition } from './overlay.ts';
import type { AnimationOptions, Unprojected, ViewState, ViewTarget } from './view.ts';

export interface ShowOptions {
  /**
   * Keep what is looked at: bearing and pitch, or the place in the picture from one flat photo to the next and where
   * either image has tier 'none'. A field of view stays where somebody has chosen it, else every picture has its own:
   * a panorama 100, a flat photo what shows all of it. Default false in core.
   */
  keepView?: boolean;
  /** View to end on. */
  view?: ViewTarget;
  /**
   * Walk: direction and metres from the old image to the new one. Taken for steps of 1.5 to 25 m between images of one
   * projection whose directions are known, while the view stays as it is; else a fade, and a cut on a device that
   * could not keep up. Default 'fade'.
   */
  transition?: 'fade' | 'cut' | { walk: { bearing: number; distance: number } };
  /** Aborting cancels the load. */
  signal?: AbortSignal;
}

/** An arrow that can be pressed: on the road, or on the pad at the bottom centre of the view. */
export interface GroundMarker {
  /** Returned in `groundmarkerclick`. */
  id: string;
  /** True-north bearing from the camera to the arrow. */
  bearing: number;
  /**
   * Metres along the ground to the middle of the arrow. Given: it lies on the road there, 1.35 m wide and 56 to 98 CSS
   * px on the screen. Where that place leaves the picture or gets under a control the arrow stays behind at the edge, as
   * long as its bearing is within 74° of the view. While no arrow has a place on the road, all stand on the pad. Omitted:
   * it always stands on the pad, a ring at the bottom centre of the view, in its direction.
   */
  distance?: number;
  /** Bearing the arrow points to; default `bearing`. */
  heading?: number;
  /** Selects the style; default 'next'. */
  kind?: LinkKind;
  /** Name of its mirror button. */
  label: string;
  /** Short text beside it while a fine pointer rests on it, for example the distance to what it leads to. */
  hint?: string;
}

/** The mark that follows the pointer on the ground. */
export interface GroundCursor {
  /** True-north bearing from the camera. */
  bearing: number;
  /** Metres along the ground. */
  distance: number;
  /** 'go': a click here moves; 'none': no image here. */
  state: 'go' | 'none';
  /** Short text drawn beside it, for example a formatted distance. */
  label?: string;
}

export interface SnapshotOptions {
  /** Output width in px; default: the current drawing buffer at full scale. */
  width?: number;
  /**
   * A request above 4096 px on a side, above the context's limit, or above 8 megapixels on device class 'low' is
   * scaled down in proportion.
   */
  height?: number;
  /** Default 'image/jpeg'. */
  type?: 'image/jpeg' | 'image/png';
  /** JPEG quality 0 to 1; default 0.9. */
  quality?: number;
  /**
   * Include the scene layer; default true. Markers that are host DOM elements are never part of the picture.
   */
  overlays?: boolean;
  /** Text drawn into the picture. */
  attribution?: string;
}

export interface CoreViewer {
  readonly container: HTMLElement;
  /**
   * Resolves one task after construction, when the DOM is mounted; never rejects; later callers get a resolved
   * promise.
   */
  readonly ready: Promise<void>;
  /**
   * Resolves when the base image is on screen, or ready to be shown where the viewer is out of sight; latest call
   * wins. Loading waits until the viewer is within one viewport of being visible and the page is not hidden.
   */
  show(image: ImageDescriptor, options?: ShowOptions): Promise<void>;
  /**
   * Fetches and uploads the base only. Aborting ends this call, and the load goes on while another caller waits for
   * the image.
   */
  preload(image: ImageDescriptor, options?: { signal?: AbortSignal }): Promise<void>;
  getImage(): ImageDescriptor | null;
  getView(): ViewState;
  /** Resolves when the view is reached; before the first image it sets the initial view. */
  setView(view: ViewTarget, options?: AnimationOptions): Promise<void>;
  /** One step: fov × 0.7. */
  zoomIn(): void;
  /** One step: fov ÷ 0.7. */
  zoomOut(): void;
  /** Null when behind the view or not placeable at this pose tier. */
  project(position: OverlayPosition): ScreenPoint | null;
  /** Null outside the viewer. */
  unproject(point: ScreenPoint): Unprojected | null;
  /** Core accepts Marker and CustomLayer; Viewer accepts all classes. */
  addOverlay<T extends Overlay>(overlay: T): T;
  removeOverlay(overlay: Overlay | string): void;
  /** Replaces the set; each marker gets a mirror button; [] removes them. */
  setGroundMarkers(markers: readonly GroundMarker[]): void;
  setGroundCursor(cursor: GroundCursor | null): void;
  /** Speaks through the polite live region. */
  announce(message: string): void;
  /** The key map in force. */
  getKeyMap(): Record<KeyAction, string[] | false>;
  /**
   * Draws from the textures on the GPU at the call. Rejects 'not_ready' without an image, 'invalid_options' for a size
   * below 1 or not a number, and 'unsupported' in static mode.
   */
  snapshot(options?: SnapshotOptions): Promise<Blob>;
  /** A number that is not finite is ignored, and the old value stays. */
  setOptions(options: Partial<Omit<CoreOptions, 'container' | 'deviceClass' | 'powerPreference'>>): void;
  /** Only needed when the container changes size without a layout change. */
  resize(): void;
  focus(): void;
  /** Releases the WebGL context, listeners, DOM and caches; idempotent. */
  destroy(): void;
  on: Emitter<CoreEventMap>['on'];
  once: Emitter<CoreEventMap>['once'];
  off: Emitter<CoreEventMap>['off'];
}

export interface CoreViewerConstructor {
  new (options: CoreOptions): CoreViewer;
  readonly prototype: CoreViewer;
}

/** The engine as a host may use it; the navigator owns the rest. */
export type CoreHandle = Omit<
  CoreViewer,
  'show' | 'preload' | 'setGroundMarkers' | 'setGroundCursor' | 'setOptions' | 'destroy'
>;
