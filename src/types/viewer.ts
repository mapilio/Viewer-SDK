import type { CoreHandle, SnapshotOptions } from './core.ts';
import type { Emitter, ViewerEventMap } from './events.ts';
import type { LngLat, ScreenPoint } from './geo.ts';
import type { ImageId, ImageNode, PoseTier } from './image.ts';
import type {
  Alternates,
  MoveOptions,
  MoveTarget,
  NavLink,
  PlaybackState,
  PlayOptions,
  PoseCorrection,
  SequenceFrames,
  StepDirection,
} from './nav.ts';
import type { KeyAction, ViewerOptions, ViewerUpdatableOptions } from './options.ts';
import type { Overlay, OverlayPosition } from './overlay.ts';
import type { ImageryProvider } from './provider.ts';
import type { AnimationOptions, Unprojected, ViewState, ViewTarget } from './view.ts';

export interface ViewerState {
  imageId: ImageId | null;
  bearing: number;
  pitch: number;
  fov: number;
  lngLat: LngLat | null;
  sequenceId: string | null;
  /** Place of the image in its sequence list, once the list is known. */
  position: number | null;
  /** Public frames of the sequence, once known. */
  count: number | null;
  playing: boolean;
  fullscreen: boolean;
  /** Device-orientation control is on. */
  motion: boolean;
}

export interface QualityState {
  /** The option. */
  quality: 'auto' | 'high' | 'low';
  /** What comes of it now: whether the sharp parts of a photo are loaded. */
  hd: boolean;
}

export interface Capabilities {
  /** False = static mode. */
  webgl2: boolean;
  fullscreen: 'native' | 'pseudo' | 'none';
  motion: 'available' | 'needs-permission' | 'unavailable';
  /** 'native' also while `onShare` is set. */
  share: 'native' | 'clipboard' | 'none';
  /** A report hook or URL exists. */
  report: boolean;
  /** Somebody takes requests to blur a place, the application or the provider, and there is a renderer to mark it on. */
  blur: boolean;
  /** The provider knows what is in its images, and there is a renderer to draw it. */
  detections: boolean;
  /** Links can open a new browsing context. False in a sandbox without allow-popups, or of which nobody can tell. */
  popups: boolean;
}

export interface ReportContext {
  image: ImageNode;
  view: ViewState;
  permalink: string;
}

export interface ShareOptions {
  /** Default: the label of the viewer, that is the `label` option, else its localised default. */
  title?: string;
  /** Default: the text of the attribution line. */
  text?: string;
  /** Share a picture file where the platform allows. */
  snapshot?: boolean;
}

export interface SharePayload {
  url: string;
  title: string;
  text: string;
}

export interface LinkRequest {
  url: string;
  kind: 'attribution' | 'license' | 'report' | 'permalink';
}

export interface Viewer {
  /** Resolves with the `ready` event; never rejects; later callers get a resolved promise. */
  readonly ready: Promise<void>;
  readonly core: CoreHandle;
  /**
   * Shadow host of the UI: the `host` option, or a div with class 'mapilio-viewer' appended to the container.
   */
  readonly element: HTMLElement;
  /** The provider in use: the object passed in, or its wrapped form. */
  readonly provider: ImageryProvider;
  /** Begin loading now: ends the poster state and overrides the wait for visibility. */
  start(): void;
  /**
   * Resolves when the image is shown; latest call wins; the current image resolves at once and emits nothing.
   */
  moveTo(target: MoveTarget, options?: MoveOptions): Promise<ImageNode>;
  /** Null when no link fits the direction or no image is shown. */
  step(direction: StepDirection, options?: MoveOptions): Promise<ImageNode | null>;
  getImage(): ImageNode | null;
  /** Null while the links of the current image are not computed. */
  getLinks(): NavLink[] | null;
  getAlternates(): Alternates | null;
  /** Frames of the current sequence, from the cache behind the `sequence` event. */
  getSequence(): Promise<SequenceFrames | null>;
  getView(): ViewState;
  /** Before the first image it changes the initial view. */
  setView(view: ViewTarget, options?: AnimationOptions): Promise<void>;
  /**
   * Resolves with the accuracy class; rejects 'pose_insufficient' at tier 'none' and 'not_ready' before the first
   * image.
   */
  lookAt(lngLat: LngLat, options?: AnimationOptions): Promise<PoseTier>;
  zoomIn(): void;
  zoomOut(): void;
  project(position: OverlayPosition): ScreenPoint | null;
  unproject(point: ScreenPoint): Unprojected | null;
  play(options?: PlayOptions): void;
  pause(): void;
  getPlayback(): PlaybackState;
  getQuality(): QualityState;
  addOverlay<T extends Overlay>(overlay: T): T;
  removeOverlay(overlay: Overlay | string): void;
  /**
   * Adds or replaces the entry for that sequence or image; applies at once to the shown image when it matches.
   */
  setPoseCorrection(correction: PoseCorrection): void;
  removePoseCorrection(match: { sequenceId?: string; imageId?: ImageId }): void;
  getPoseCorrections(): PoseCorrection[];
  /**
   * Call inside a user gesture; resolves false when permission is refused or a later call has turned it off;
   * rejects only with 'unsupported'.
   */
  setMotion(active: boolean): Promise<boolean>;
  /** Native where possible, else pseudo-fullscreen; the `fullscreen` event names the mode. */
  setFullscreen(active: boolean): Promise<void>;
  getCapabilities(): Capabilities;
  getKeyMap(): Record<KeyAction, string[] | false>;
  getState(): ViewerState;
  /**
   * The baseUrl (default: the page URL) with image, bearing, pitch and fov merged into its query, less what belongs to
   * this visit of the page; never writes the page URL.
   */
  getPermalink(baseUrl?: string): string;
  /** The attribution line is always drawn. */
  snapshot(options?: Omit<SnapshotOptions, 'attribution'>): Promise<Blob>;
  /** The `onShare` option, else Web Share, else clipboard; a dismissed share sheet resolves 'cancelled'. */
  share(options?: ShareOptions): Promise<'shared' | 'copied' | 'cancelled'>;
  /**
   * Read the custom properties again; also runs on setOptions({ theme }) and on colour-scheme and forced-colours
   * changes.
   */
  refreshTheme(): void;
  setOptions(options: ViewerUpdatableOptions): void;
  resize(): void;
  focus(): void;
  destroy(): void;
  on: Emitter<ViewerEventMap>['on'];
  once: Emitter<ViewerEventMap>['once'];
  off: Emitter<ViewerEventMap>['off'];
}

export interface ViewerConstructor {
  new (options: ViewerOptions): Viewer;
  readonly prototype: Viewer;
}

/** The viewer as the default UI sees it. */
export type ViewerApi = Viewer;
