import type { ViewerEventMap } from './events.ts';
import type { LngLat } from './geo.ts';
import type { ViewerOptions } from './options.ts';
import type { ImageryProvider } from './provider.ts';
import type { ViewTarget } from './view.ts';
import type { Viewer } from './viewer.ts';

/** Dispatched on the element; payload in event.detail. */
export type MapilioViewerEventMap = { [K in keyof ViewerEventMap]: CustomEvent<ViewerEventMap[K]> };

export interface MapilioViewerElement extends HTMLElement {
  /** The `Viewer`, null while disconnected. */
  readonly viewer: Viewer | null;
  /** Image id. */
  image: string | null;
  sequence: string | null;
  /** 0-based position among the public frames of `sequence`. */
  position: number | null;
  lngLat: LngLat | null;
  provider: ImageryProvider | null;

  /** Read as the initial view, updated only by the page. */
  bearing: ViewTarget['bearing'];
  /** Read as the initial view, updated only by the page. */
  pitch: ViewTarget['pitch'];
  /** Read as the initial view, updated only by the page. */
  fov: ViewTarget['fov'];
  start: ViewerOptions['start'];
  ui: ViewerOptions['ui'];
  controls: ViewerOptions['controls'];
  theme: ViewerOptions['theme'];
  /** BCP 47 tag; inherited from ancestors as usual. */
  lang: string;
  units: ViewerOptions['units'];
  gesture: ViewerOptions['gesture'];
  quality: ViewerOptions['quality'];
  transition: ViewerOptions['transition'];
  linkMarkers: ViewerOptions['linkMarkers'];
  restPitch: ViewerOptions['restPitch'];
  photoFit: ViewerOptions['photoFit'];
  autoplay: ViewerOptions['autoplay'];
  speed: ViewerOptions['speed'];
  clickToGo: ViewerOptions['clickToGo'];
  timeTravel: ViewerOptions['timeTravel'];
  keyboard: ViewerOptions['keyboard'];
  prefetch: ViewerOptions['prefetch'];
  wheel: ViewerOptions['wheel'];
  inertia: ViewerOptions['inertia'];
  doubleClickZoom: ViewerOptions['doubleClickZoom'];
  reducedMotion: ViewerOptions['reducedMotion'];
  minFov: ViewerOptions['minFov'];
  maxFov: ViewerOptions['maxFov'];
  maxScale: ViewerOptions['maxScale'];
  maxPixelRatio: ViewerOptions['maxPixelRatio'];
  memoryBudget: ViewerOptions['memoryBudget'];
  deviceClass: ViewerOptions['deviceClass'];
  /** Accessible name; default: localised "Street-level photo". */
  label: ViewerOptions['label'];
  strings: ViewerOptions['strings'];
  poseCorrections: ViewerOptions['poseCorrections'];
  contributorName: ViewerOptions['contributorName'];
  describe: ViewerOptions['describe'];
  transformRequest: ViewerOptions['transformRequest'];
  onReport: ViewerOptions['onReport'];
  onBlurRequest: ViewerOptions['onBlurRequest'];
  onShare: ViewerOptions['onShare'];
  onLink: ViewerOptions['onLink'];
  shareUrl: ViewerOptions['shareUrl'];

  /** Resolves after the element is connected and its viewer is ready. */
  whenReady(): Promise<Viewer>;
  addEventListener<K extends keyof MapilioViewerEventMap>(
    type: K,
    listener: (this: MapilioViewerElement, event: MapilioViewerEventMap[K]) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener<K extends keyof MapilioViewerEventMap>(
    type: K,
    listener: (this: MapilioViewerElement, event: MapilioViewerEventMap[K]) => void,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ): void;
}

export interface MapilioViewerElementConstructor {
  new (): MapilioViewerElement;
  readonly prototype: MapilioViewerElement;
}
