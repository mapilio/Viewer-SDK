import type { ImageId, ImageNode } from './image.ts';
import type { MoveTarget, PlaybackSpeed, PoseCorrection } from './nav.ts';
import type { BlurRequest, ImageryProvider, TransformRequest } from './provider.ts';
import type { Strings } from './strings.ts';
import type { ViewTarget } from './view.ts';
import type { LinkRequest, ReportContext, SharePayload, ViewerState } from './viewer.ts';

/** Memory class. */
export type DeviceClass = 'low' | 'mid' | 'high';

export interface CoreOptions {
  /**
   * Element, or the id of one, to mount into; the viewer appends one child and writes no style on the container
   * itself.
   */
  container: HTMLElement | string;
  /** Initial view; default: image centre, pitch 0, fov 100. */
  view?: ViewTarget;
  /** Lower zoom limit; default 10. */
  minFov?: number;
  /** Zoom also stops where one stored pixel covers this many screen pixels; default 3. */
  maxScale?: number;
  /** Upper limit for gestures; default 120 (setView accepts up to 320). */
  maxFov?: number;
  /** Cap for the drawing buffer; default 2; the buffer is also capped by pixel count. */
  maxPixelRatio?: number;
  /**
   * HD means the sharp parts of a photo, in its full resolution; without them its base shows, at most 2048 px wide.
   * 'auto': HD while the connection is good; 'high': always, also with the data saver on; 'low': never. A change takes
   * effect at once; default 'auto'.
   */
  quality?: 'auto' | 'high' | 'low';
  /** GPU texture memory in MiB (tile array and base textures); default by device class: 46, 96 or 171. */
  memoryBudget?: number;
  /** 'auto' detects; a fixed class is for tests and for hosts that know their devices; default 'auto'. */
  deviceClass?: 'auto' | DeviceClass;
  /** WebGL context hint; default 'default'. */
  powerPreference?: 'default' | 'high-performance' | 'low-power';
  /** Wheel and one-finger guard; default 'auto'. */
  gesture?: 'auto' | 'greedy' | 'cooperative';
  /** Wheel zoom; default true. */
  wheel?: boolean;
  /** Double click or double tap zooms; default true. */
  doubleClickZoom?: boolean;
  /** Keep turning after release; default true. */
  inertia?: boolean;
  /** Focus-scoped keys; false disables, a map rebinds; default true. */
  keyboard?: boolean | KeyMap;
  /** 'auto' follows prefers-reduced-motion; default 'auto'. */
  reducedMotion?: boolean | 'auto';
  /** Accessible name of the viewer region; default '' in core. */
  label?: string;
  /**
   * Applied to every image request (kind 'image'), also to the plain picture of static mode and of the poster state,
   * where url and credentials count and headers cannot be sent.
   */
  transformRequest?: TransformRequest;
}

export type KeyAction =
  | 'rotateLeft'
  | 'rotateRight'
  | 'tiltUp'
  | 'tiltDown'
  | 'zoomIn'
  | 'zoomOut'
  | 'reset'
  | 'stepForward'
  | 'stepBack'
  | 'next'
  | 'prev'
  | 'togglePlay'
  | 'help'
  | 'escape';

/** KeyboardEvent.key values, with 'Shift+' prefix where needed. */
export type KeyMap = Partial<Record<KeyAction, string[] | false>>;

/**
 * 'look': four buttons that turn and tilt the view by 15°, the single-click alternative to dragging. 'detections': the
 * switch for the objects that the provider has found. 'quality': the HD button and the choice of the photo quality.
 * 'dateRail': the list of other days. 'blur': marks faces and number plates that can still be recognised.
 */
export type ControlName =
  | 'compass'
  | 'zoom'
  | 'look'
  | 'step'
  | 'play'
  | 'scrubber'
  | 'dateRail'
  | 'detections'
  | 'quality'
  | 'fullscreen'
  | 'motion'
  | 'share'
  | 'report'
  | 'blur'
  | 'help';

export interface ViewerOptions extends Omit<CoreOptions, 'container'> {
  /**
   * Mount inside this element: the viewer appends its own host element. Exactly one of `container` and `host`.
   */
  container?: HTMLElement | string;
  /**
   * Or: use this element itself as the shadow host. An open shadow root already on it is reused; destroy()
   * empties the root and leaves the element in place.
   */
  host?: HTMLElement;
  /** Default: mapilio(), the public images of Mapilio. */
  provider?: ImageryProvider;
  /** First image; shorthand for `target`. A value that can never be an id or a target throws 'invalid_options'. */
  image?: ImageId | number;
  /** First image by coordinate or sequence position. */
  target?: MoveTarget;
  /**
   * 'auto': nothing is requested until the viewer is within one viewport of being visible; 'eager': at
   * construction; 'poster': a flat preview with a start button, the rest on activation or start(); default
   * 'auto'.
   */
  start?: 'auto' | 'eager' | 'poster';
  /** 'minimal' = attribution, status, step controls; 'none' = headless; default 'full'. */
  ui?: 'full' | 'minimal' | 'none';
  /** Switch single controls on or off. With 'full' all are on that the viewer has a use for, except 'scrubber'. */
  controls?: Partial<Record<ControlName, boolean>>;
  /** Colour scheme of the default UI; default 'auto'. */
  theme?: 'auto' | 'light' | 'dark';
  /**
   * BCP 47 tag; default: the language of the host element, then 'en'. English is built in; other languages come with
   * `strings` or from the language scripts of the page. Fallback chain 'tr-TR', 'tr', 'en'.
   */
  locale?: string;
  /** Alias of `locale`; `locale` wins. */
  lang?: string;
  /** Overrides, or a catalogue from `@mapilio/viewer/locales/*`, which counts as the language named by `locale`. */
  strings?: Partial<Strings>;
  /** Distances in labels and announcements; default 'metric'. */
  units?: 'metric' | 'imperial';
  /**
   * The arrows for the ways out of an image: lying on the road, on the pad at the bottom centre, or none. While no road
   * is in the picture those of the road stand on the pad as well; default 'road'.
   */
  linkMarkers?: 'road' | 'pad' | 'none';
  /**
   * What a press on the picture does. true: on the ground it moves to the image nearest that spot, anywhere else
   * one step in that direction; 'ground': only presses on the ground move; default true.
   */
  clickToGo?: boolean | 'ground';
  /**
   * Pitch a panorama opens with: 'auto' looks slightly up, a number fixes it, 0 is level; an explicit
   * `view.pitch` wins; default 'auto'.
   */
  restPitch?: 'auto' | number;
  /**
   * How a flat photo opens: 'contain' shows all of it, 'cover' fills the frame. 'auto' fills the frame where that cuts
   * off little, shows all of it elsewhere, and goes halfway where that would leave it small, as on a phone held
   * upright. The visitor can zoom out to all of it either way, and none of them zooms in farther than `minFov` and
   * `maxScale` allow. A change takes effect with the next image; default 'auto'.
   */
  photoFit?: 'auto' | 'contain' | 'cover';
  /** 'auto' = walk where allowed, else fade; default 'auto'. */
  transition?: 'auto' | 'fade' | 'cut';
  /** Graph-aware prefetch; default true. */
  prefetch?: boolean;
  /** Compute alternates and offer the date rail; default true. */
  timeTravel?: boolean;
  /** Start playback after the first image; ignored under reduced motion; default false. */
  autoplay?: boolean;
  /** Default 1. */
  speed?: PlaybackSpeed;
  /** Per-sequence or per-image calibration. */
  poseCorrections?: PoseCorrection[];
  /** Name for the attribution line when the provider gives none. */
  contributorName?: (image: ImageNode) => string | null | undefined | Promise<string | null | undefined>;
  /**
   * Text alternative of the shown image; default `image.description`, then a sentence built from place, date and
   * direction.
   */
  describe?: (image: ImageNode) => string | null | undefined;
  /** Enables the report control and receives its clicks. */
  onReport?: (context: ReportContext) => void;
  /**
   * Takes what visitors ask to have blurred, in place of requestBlur() of the provider. A promise that rejects tells the
   * visitor that it could not be sent.
   */
  onBlurRequest?: (request: BlurRequest) => void | Promise<void>;
  /** When set, the share control and share() hand the data over instead of opening a share sheet. */
  onShare?: (payload: SharePayload) => void;
  /** When set, links of the UI are handed over instead of being opened. */
  onLink?: (link: LinkRequest) => void;
  /** Builds the link that share() uses; default: the provider's permalink, then getPermalink(). */
  shareUrl?: (state: ViewerState) => string;
}

export type ViewerUpdatableOptions = Partial<
  Omit<
    ViewerOptions,
    'container' | 'host' | 'image' | 'target' | 'view' | 'start' | 'deviceClass' | 'powerPreference'
  >
>;
