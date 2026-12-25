import type { LoadEvent, NavigateEvent, Unsubscribe, ViewerEventMap } from './events.ts';
import type { LngLat } from './geo.ts';
import type { ImageId, PoseTier, Projection } from './image.ts';
import type { Alternates, MoveOptions, MoveTarget, NavLink, PlaybackState, PlayOptions, StepDirection } from './nav.ts';
import type { ViewerOptions } from './options.ts';
import type { UrlState } from './urlstate.ts';
import type { ViewState, ViewTarget } from './view.ts';
import type { Capabilities, LinkRequest, QualityState, SharePayload, ViewerState } from './viewer.ts';

export interface EmbedEnvelope {
  mapilio: 'viewer';
  /** Protocol major, 1 here. */
  v: number;
  /** Channel id chosen by the host, echoed by the frame. */
  cid: string;
}

export type EmbedMessage =
  /** Host → frame; carries nothing else; repeated every 250 ms until 'ready'. */
  | (EmbedEnvelope & { type: 'hello' })
  /** Frame → host: as soon as the endpoint listens, and in answer to every hello. */
  | (EmbedEnvelope & { type: 'ready'; data: EmbedReady })
  /** Host → frame. */
  | (EmbedEnvelope & { type: 'call'; seq: number; name: EmbedMethod; data?: unknown })
  /** Frame → host. */
  | (EmbedEnvelope & { type: 'result'; seq: number; ok: true; data?: unknown })
  | (EmbedEnvelope & { type: 'result'; seq: number; ok: false; error: { code: string; message: string } })
  /** Frame → host. */
  | (EmbedEnvelope & { type: 'event'; name: EmbedEvent; data: unknown });

export interface EmbedReady {
  /** SDK version. */
  sdk: string;
  /** Protocol majors this frame speaks. */
  versions: number[];
  /** Changes whenever the frame document is loaded again. */
  session: string;
  methods: EmbedMethod[];
  events: EmbedEvent[];
  /** What the frame can do where it runs: a sandbox or a missing `allow` shows here. */
  caps: Capabilities;
  /** State at the moment of the answer. */
  state: ViewerState;
}

/** An ImageNode without source, links and raw. */
export interface ImageSummary {
  id: ImageId;
  lngLat: LngLat;
  capturedAt: string | null;
  projection: Projection;
  bearing: number | null;
  poseTier: PoseTier;
  sequence: { id: string; frame?: number; position?: number; count?: number } | null;
  contributor?: string;
  attribution?: string;
}

export type EmbedOptions = Pick<
  ViewerOptions,
  | 'ui'
  | 'controls'
  | 'theme'
  | 'locale'
  | 'units'
  | 'linkMarkers'
  | 'photoFit'
  | 'clickToGo'
  | 'transition'
  | 'quality'
  | 'timeTravel'
  | 'speed'
  | 'gesture'
>;

export interface EmbedMethodMap {
  moveTo: { params: { target: MoveTarget; options?: Omit<MoveOptions, 'signal'> }; result: ImageSummary };
  step: { params: { direction: StepDirection }; result: ImageSummary | null };
  start: { params: undefined; result: void };
  getImage: { params: undefined; result: ImageSummary | null };
  getLinks: { params: undefined; result: NavLink[] | null };
  getAlternates: { params: undefined; result: Alternates | null };
  getView: { params: undefined; result: ViewState };
  setView: { params: { view: ViewTarget; duration?: number }; result: void };
  lookAt: { params: { lngLat: LngLat; duration?: number }; result: PoseTier };
  zoomIn: { params: undefined; result: void };
  zoomOut: { params: undefined; result: void };
  play: { params: PlayOptions | undefined; result: void };
  pause: { params: undefined; result: void };
  getPlayback: { params: undefined; result: PlaybackState };
  getQuality: { params: undefined; result: QualityState };
  getState: { params: undefined; result: ViewerState };
  getPermalink: { params: undefined; result: string };
  setOptions: { params: EmbedOptions; result: void };
  /** For a host that shows the frame in fullscreen on its behalf and changes that by itself, as with the back button of a phone. */
  setFullscreen: { params: { active: boolean }; result: void };
  subscribe: { params: { events: EmbedEvent[] }; result: void };
  unsubscribe: { params: { events: EmbedEvent[] }; result: void };
}

export type EmbedMethod = keyof EmbedMethodMap;

export interface EmbedEventMap {
  /** Sent without subscription. */
  image: { image: ImageSummary; previousImageId: ImageId | null };
  /** Sent without subscription. */
  error: { code: string; message: string; fatal: boolean; imageId?: ImageId };
  load: LoadEvent;
  /** At most 10 per second; the last state of a movement is always sent. */
  view: ViewerEventMap['view'];
  links: ViewerEventMap['links'];
  alternates: ViewerEventMap['alternates'];
  sequence: { sequenceId: string; position: number; count: number };
  navigate: Omit<NavigateEvent, 'error'> & { error?: { code: string; message: string } };
  playback: PlaybackState;
  quality: QualityState;
  sceneclick: ViewerEventMap['sceneclick'];
  fullscreen: ViewerEventMap['fullscreen'];
  /** Host services: while the host is subscribed, the frame hands these over and does not act itself. */
  link: LinkRequest;
  /** Host services: while the host is subscribed, the frame hands these over and does not act itself. */
  share: SharePayload;
  /** Host services: while the host is subscribed, the frame hands these over and does not act itself. */
  fullscreenrequest: { active: boolean };
}

export type EmbedEvent = keyof EmbedEventMap;

/** Methods without parameters take none. */
export type EmbedArgs<K extends EmbedMethod> = undefined extends EmbedMethodMap[K]['params']
  ? [params?: EmbedMethodMap[K]['params']]
  : [params: EmbedMethodMap[K]['params']];

/** Reconnect: the frame was loaded again; subscriptions are restored. */
export type EmbedClientEventMap = EmbedEventMap & { reconnect: EmbedReady };

export interface EmbedClient {
  readonly iframe: HTMLIFrameElement;
  /** The latest one. */
  readonly ready: EmbedReady;
  /** Rejects with a ViewerError, also with 'timeout' while a frame that was loaded again does not answer. */
  call<K extends EmbedMethod>(name: K, ...args: EmbedArgs<K>): Promise<EmbedMethodMap[K]['result']>;
  /** Subscribes on first use. */
  on<K extends keyof EmbedClientEventMap>(name: K, listener: (data: EmbedClientEventMap[K]) => void): Unsubscribe;
  destroy(): void;
}

export interface EmbedConnectOptions {
  /** In ms from the iframe's `load` event; default 10000; rejects 'timeout'. */
  timeout?: number;
  signal?: AbortSignal;
  /**
   * Answer `fullscreenrequest` by putting the iframe element into fullscreen, or into a fixed full-window box
   * where that is not possible; default true.
   */
  fullscreen?: boolean;
}

export interface EmbedCreateOptions extends EmbedConnectOptions {
  /** Default 'https://mapilio.com/embed/v1/'. */
  src?: string;
  /** Target, view and options, written as URL parameters; api, origin and cid are added. */
  state?: UrlState;
  /** Iframe title; default 'Street-level photo'. */
  title?: string;
}
