// Contracts between the providers, the navigation graph and the viewer. Nothing here is exported
// from a package entry.

import type { ViewerWindow } from '../shared/env.ts';
import type { TextKey, TextValues } from '../shared/i18n.ts';
import type {
  Alternate,
  Alternates,
  GroundCursor,
  GroundMarker,
  ImageDescriptor,
  ImageId,
  ImageNode,
  ImageryProvider,
  ImageStub,
  LngLat,
  MoveOptions,
  MoveTarget,
  NavigateEvent,
  NavLink,
  PlaybackState,
  PlayOptions,
  Pose,
  PoseCorrection,
  ProviderNode,
  SceneClickEvent,
  SequenceFrames,
  ShowOptions,
  StepDirection,
  Unprojected,
  ViewerError,
  ViewerEventMap,
  ViewerOptions,
  ViewState,
  ViewTarget,
} from '../types/index.ts';

/** The capture points of one cell, a column per property. */
export interface PointColumns {
  readonly length: number;
  readonly lng: Float64Array;
  readonly lat: Float64Array;
  /** Seconds since 1970; NaN when unknown. */
  readonly time: Float64Array;
  /** The provider's frame number; NaN when it has none. */
  readonly frame: Float64Array;
  readonly pano: Uint8Array;
  /** Index into `sequences`. */
  readonly sequence: Uint32Array;
  readonly sequences: readonly string[];
  /** Index into `creators`; 0 = unknown. */
  readonly creator: Uint32Array;
  readonly creators: readonly string[];
  /** The id alone, for a pass over all points. */
  id(i: number): ImageId;
  stub(i: number): ImageStub;
}

/** Fed by the provider that owns it, read by the navigator. */
export interface ClientGraph {
  /** Adds one zoom-17 cell, or puts it in the place of the one that is there; null = the cell failed to load. */
  addCell(x: number, y: number, points: PointColumns | null): void;
  /** The cell left the provider's tile cache. */
  removeCell(x: number, y: number): void;
  /** Takes an image out, also from cells that are added later. */
  remove(id: ImageId): void;
  /** Puts it back. */
  restore(id: ImageId): void;
  near(lngLat: LngLat, radius: number): ImageStub[];
  /** Loaded public frames in the order of the sequence. */
  frames(sequenceId: string): ImageStub[];
  /**
   * Direction of travel along the track, else the stored heading, unless `azimuth` says that headings tell where the
   * camera points. Null when there is neither, and for an image that is not loaded.
   */
  track(id: ImageId, azimuth?: boolean): number | null;
  /** Cells of the node's neighbourhood that are not loaded yet. */
  missing(id: ImageId): { x: number; y: number }[];
  /** Null while the neighbourhood is not loaded. */
  links(id: ImageId): { links: NavLink[]; alternates: Alternate[] } | null;
  /**
   * Names images whose links or alternates were asked for and in whose neighbourhood something changed. Their
   * links may still be the same. An image is named once, until somebody asks about it again.
   */
  onChange(cb: (ids: readonly ImageId[]) => void): () => void;
  /** Set by a provider that drops cells: keeps those around the place where `owner` stands, until it says null. */
  retain?(owner: object, at: LngLat | null): void;
}

/** Called by the provider that owns the graph. */
export type BindGraph = (provider: ImageryProvider, graph: ClientGraph) => void;

/** Null when the provider has no graph, or when another copy of the SDK made it. */
export type GraphOf = (provider: ImageryProvider) => ClientGraph | null;

/** An image as far as it is known before it is on screen: its size may still be missing. */
export type PosedNode = Omit<ProviderNode, 'pose'> & { pose: Pose };

/** An image as it is drawn. The height is missing where it goes by a projection that is not known yet. */
export type DrawnNode = Omit<PosedNode, 'pose'> & { pose: Omit<Pose, 'cameraHeight'> & { cameraHeight?: number | undefined } };

export interface NavShowOptions extends ShowOptions {
  /**
   * To be read when the image enters, not before: until then the navigator keeps the bearing up to date where the
   * view turns with the road and somebody looks around while the picture loads.
   */
  view?: ViewTarget;
  /**
   * Called once, when the first pixels of the image are on screen: after the `load` event of its preview, or
   * before that of its base where there is no preview. The image becomes the current one here; without the
   * call it does when show() resolves. When the signal aborts before the call, the former image stays on
   * screen; when it aborts after it, the navigator shows the image once more.
   */
  onEnter?(): void;
  /** Nobody stepped to the image from the one beside it, so nobody waits to go on from it either. */
  isOpened?: boolean;
  /** Playback only comes through. */
  isPassing?: boolean;
}

/** What the navigator needs from the viewer it drives. */
export interface NavHost {
  /** The window the viewer lives in, for its timers, its clock and the visibility of its page. */
  readonly window: ViewerWindow;
  /** A promise as long as nobody can see the viewer. A move asks for nothing before it resolves. */
  asleep(): Promise<void> | undefined;
  /** The host sends the `error` event for an image that does not load; the navigator does not repeat it. */
  show(node: DrawnNode, options: NavShowOptions): Promise<void>;
  /** The image on screen, with its camera and its source. */
  getImage(): ImageDescriptor | null;
  /** Aborting calls the load off. `isFile`: only its file, see room(). */
  preload(node: PosedNode, options?: { signal?: AbortSignal; isFile?: boolean }): Promise<void>;
  /** How many images can be ahead of the one on screen, and how many of them decoded. */
  room(): [most: number, decoded: number];
  getView(): ViewState;
  /** Metres from the camera to where the arrows of the image on screen lie on the road, by the view it goes back to. */
  getPlace(image: ImageNode): number;
  setGroundMarkers(markers: readonly GroundMarker[]): void;
  setGroundCursor(cursor: GroundCursor | null): void;
  /** True holds back the tile requests for the image on screen. */
  setBusy(busy: boolean): void;
  /** `distance` comes as a number of metres, which the host turns into text with a unit. */
  format(key: TextKey, values?: TextValues): string;
  /** A number of metres as a text of its own. */
  distance(metres: number): string;
  /** Somebody asked for the image that is on screen. No event tells that. */
  stayed(): void;
  /** Nobody can tell the ways on from the image on screen. They are asked for again. */
  lost(error: ViewerError): void;
  emit<K extends keyof ViewerEventMap>(type: K, event: ViewerEventMap[K]): void;
}

export interface Navigator {
  moveTo(target: MoveTarget, options?: MoveOptions, cause?: NavigateEvent['cause']): Promise<ImageNode>;
  step(
    direction: StepDirection,
    options?: MoveOptions,
    cause?: NavigateEvent['cause'],
  ): Promise<ImageNode | null>;
  /**
   * A press on one of the markers. While the links of the image are on their way the markers are those of the former
   * one: then it goes along the direction of the marker as soon as somebody knows what is there.
   */
  follow(marker: GroundMarker, cause: NavigateEvent['cause']): Promise<ImageNode | null>;
  /** The image a click on this point leads to. */
  groundClick(point: Unprojected): ImageId | null;
  /**
   * A press on the picture, to be called with every `sceneclick` of the core. Sends the event on with the image
   * that was chosen, and moves there once no second press can make it a double click.
   */
  press(event: SceneClickEvent): void;
  /**
   * The last two presses were a double click: neither leads anywhere, and a move that the first one has begun is
   * called off unless its image is on screen or somebody else waits for it.
   */
  dropPress(): void;
  /**
   * Sets the ground cursor for a pointer that hovers there, or takes it away. Goes by what is loaded. The host
   * adds the label, and leaves out pointers that cannot hover.
   */
  groundHover(point: Unprojected | null): void;
  /** To be called with every change of the view. The names of the markers and the prefetch follow once it rests. */
  viewChanged(): void;
  /** To be called after options have been set, with those that were. */
  refresh(changed: Partial<ViewerOptions>): void;
  getImage(): ImageNode | null;
  getLinks(): NavLink[] | null;
  getAlternates(): Alternates | null;
  getSequence(): Promise<SequenceFrames | null>;
  play(options?: PlayOptions): void;
  pause(): void;
  /** Whether playback would go on from the current image. False while its links are not known. */
  canPlay(): boolean;
  getPlayback(): PlaybackState;
  setPoseCorrections(corrections: readonly PoseCorrection[]): void;
  destroy(): void;
}

export type CreateNavigator = (host: NavHost, provider: ImageryProvider, options: ViewerOptions) => Navigator;
