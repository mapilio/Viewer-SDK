// Contracts between the parts of the engine. Nothing here is exported from a package entry.

import type { Room } from '../shared/room.ts';
import type {
  AnimationOptions,
  CameraModel,
  CoreOptions,
  CoreViewer,
  DeviceClass,
  DrawFrame,
  GroundCursor,
  GroundMarker,
  ImageDescriptor,
  ImageId,
  ImageLevel,
  ImageryProvider,
  KeyAction,
  OverlayPosition,
  RendererEvent,
  RequestParameters,
  ScreenPoint,
  ShowOptions,
  TransformRequest,
  View,
  ViewerError,
  ViewState,
  ViewTarget,
} from '../types/index.ts';

export type Vec3 = readonly [x: number, y: number, z: number];

/** One cell of a tile level. */
export interface TileRef {
  level: number;
  col: number;
  row: number;
}

/** What is on the canvas now. */
export interface FrameEvent {
  view: ViewState;
  /** The rung of dynamic resolution in use, 1 at full scale. */
  scale: number;
  moving: boolean;
  /** The camera is on its way between the places of two images, so that nothing in either of them has a place on screen. */
  walking: boolean;
}

/** How the image in slot 'b' takes the place of the one in slot 'a'. */
export interface Transition {
  /** How much of the second image shows, 0 to 1. */
  mix: number;
  /** From the place of each image to the camera, metres east, up and north. */
  offsetA: Vec3;
  offsetB: Vec3;
  /** Degrees of bearing and pitch between the directions the first image was seen in and the second one will be. */
  turn?: readonly [bearing: number, pitch: number];
  /** Metres above the ground. */
  cameraHeight: number;
  /** Everything that is not on the ground is taken to be this far away, metres. 0: the camera does not move. */
  farRadius: number;
  /** Degrees below the horizon from which the carrier hides the ground; 0 when unknown. */
  hiddenBelowA: number;
  hiddenBelowB: number;
}

export interface Renderer {
  /** A getter: the element is replaced when a context has to be created anew. */
  readonly canvas: HTMLCanvasElement;
  onCanvasChange(cb: (canvas: HTMLCanvasElement) => void): () => void;
  onState(cb: (event: RendererEvent) => void): () => void;
  invalidate(): void;
  onFrame(cb: (frame: FrameEvent) => void): () => void;
  /**
   * `apart`: the image is seen through another view than the current one, by so many degrees of bearing and pitch,
   * and with a field of view so many times as large.
   */
  setImage(slot: 'a' | 'b', image: { key: string; camera: CameraModel; rotation: ArrayLike<number>; apart?: View } | null): void;
  setTransition(state: Transition | null): void;
  /**
   * Draws one frame at full scale into a framebuffer of this size and reads it back. Where there is no memory for that
   * it has half the size, or a quarter. Rejects while there is no picture.
   */
  readPixels(width: number, height: number): Promise<ImageData>;
}

/** GPU textures by image key. The loader fills it. */
export interface TextureStore {
  readonly deviceClass: DeviceClass;
  /** Copies the picture at once, as uploadBase() does. The caller goes on owning the bitmap and closes it. */
  uploadPlaceholder(key: string, bitmap: ImageBitmap): void;
  /** Throws a ViewerError where there is no memory for it, and has closed the bitmap then. */
  uploadBase(key: string, bitmap: ImageBitmap): void;
  hasBase(key: string): boolean;
  configureTiles(key: string, levels: readonly ImageLevel[]): void;
  /**
   * The tiles the view needs, cut to what fits in memory, nearest the view centre first. Empty for every image
   * but the one in slot 'a', or while a transition runs the one in slot 'b', of which none can be uploaded yet.
   * `steady`: the view rests or turns slower than 30 degrees per second, no zoom is under way, and the viewer is near
   * the part of the page that is seen.
   * A view that comes to rest needs no event: while it is not steady the caller asks again.
   */
  wanted(key: string): { tiles: readonly TileRef[]; limited: boolean; steady: boolean };
  onWantedChange(cb: (key: string) => void): () => void;
  /** Without tiles no more of them are wanted, and those that are here stay, but do not show. */
  showTiles(shown: boolean): void;
  /**
   * Takes the bitmap over and closes it, also when it answers false, which means that the tile is no longer
   * wanted. The copy may be made in a later frame.
   */
  uploadTile(key: string, tile: TileRef, bitmap: ImageBitmap): boolean;
  /**
   * Whether a tile is on the GPU or waits for its frame. Where the driver makes no mip levels an accepted tile
   * is known here only a moment later, so the caller remembers what was accepted.
   */
  hasTile(key: string, tile: TileRef): boolean;
  /** Bases of every other image may be evicted. */
  retain(keys: readonly string[]): void;
  onContextRestored(cb: () => void): () => void;
}

/** Moves the view. Shared by the input layer and the public methods. */
export interface ViewController {
  getView(): ViewState;
  panBy(dxCss: number, dyCss: number): void;
  zoomAt(factor: number, x: number, y: number): void;
  animateTo(target: ViewTarget, options?: AnimationOptions): Promise<void>;
  fling(vxCssPerMs: number, vyCssPerMs: number): void;
  stop(): void;
  /** The yaw range runs clockwise and is relative to the image centre. */
  setLimits(limits: {
    minFov: number;
    maxFov: number;
    maxScale: number;
    yaw?: [from: number, to: number];
    pitch?: [min: number, max: number];
  }): void;
}

/** What show() of the engine takes from the default Viewer on top of the public options. */
export interface EnterOptions extends ShowOptions {
  /**
   * Called once, when the image becomes the one on screen: after the `load` event of its preview, or, where
   * there is none, before a transition starts and so before the `load` event of its base. From here on the
   * image stays, whatever becomes of the call. getImage() gives it with its camera and its source; a picture of
   * unknown size has them with its base only, so its preview does not count.
   */
  onEnter?(): void;
  /**
   * The view this image opens with and goes back to, as far as it is not the usual one. What the host has asked for
   * wins over it. Called again when the size of the viewer changes.
   */
  home?(camera: CameraModel): ViewTarget;
  /** Loads the image also while the viewer is far from the visible part of the page. */
  eager?: boolean;
  /**
   * Whether somebody opens this image, instead of stepping to it from the one beside it. Then its tiles do not wait
   * for the next step. The first image is always opened, and where nobody says it, one that does not keep the view.
   */
  isOpened?: boolean;
  /** Playback only comes through. Another image follows soon, so this one is not worth the stored file. */
  isPassing?: boolean;
}

/** What preload() of the engine takes from the default Viewer on top of the public options. */
export interface AheadOptions {
  signal?: AbortSignal;
  /** Only its file: the picture is not needed yet, and others need the memory. */
  isFile?: boolean;
}

/** Keys are those of imageKey() in load/source.ts. A stage may be told inside load() and setCurrent(). */
export interface ImageLoader {
  /** Resolves when the base is on the GPU, with the native size. `isPassing`: see EnterOptions. */
  load(image: ImageDescriptor, priority: 0 | 2, isPassing?: boolean): Promise<{ width: number; height: number }>;
  /** Gets the file of a base into the cache of the page, so that a later load() only has to decode it. */
  fetch(image: ImageDescriptor, signal?: AbortSignal): Promise<void>;
  /** How many such files can wait there. More would push each other out before they are decoded. */
  room(): number;
  /** `isOpened`: see EnterOptions. */
  setCurrent(key: string | null, isOpened?: boolean): void;
  /** True while a move is being resolved or playback runs: no tile request starts for the image on screen. */
  holdTiles(hold: boolean): void;
  /** What 'auto' comes to is decided here. The image on screen follows at once. */
  setQuality(quality: CoreOptions['quality']): void;
  /** Whether more than the base of an image is loaded. */
  readonly hd: boolean;
  /** `hd` has changed. */
  onHd(cb: () => void): () => void;
  cancel(key: string): void;
  /**
   * Calls `start` with the request for an `<img>` when it is its turn at the host, since a picture that the browser
   * loads costs the host as much as any other. The promise it returns ends with the picture; undefined: nothing was
   * sent. Throws 'invalid_options'.
   */
  queue(image: ImageDescriptor, start: (request: RequestParameters) => Promise<unknown> | undefined): void;
  onStage(
    cb: (key: string, stage: 'preview' | 'base' | 'sharp', detail: { complete: boolean; limited: boolean }) => void,
  ): () => void;
  onError(cb: (error: ViewerError) => void): () => void;
  destroy(): void;
}

/** Receives what the input layer recognised. */
export interface InputSink {
  tap(x: number, y: number, pointerType: string): void;
  /**
   * The second tap of a pair, after its own tap(). Nobody else pairs taps: whoever waits for a second one is told by
   * onPair() of Internals.
   */
  doubleTap(x: number, y: number): void;
  /** A fine pointer rests or moves here with no button down, at most once per frame. */
  hover(x: number, y: number): void;
  /** That pointer left the stage, went over a control or began to drag. */
  leave(): void;
  /** False when nobody had a use for the key, which the page gets then. */
  key(action: KeyAction, event: KeyboardEvent): boolean;
  /** The gesture guard held a gesture back. */
  blocked(kind: 'wheel' | 'touch'): void;
}

/** What an item may ask of the viewer it was added to. */
export interface SceneHost {
  /** Takes the item out again. */
  remove(item: SceneItem): void;
  /** Asks for a new drawing of the items. */
  invalidate(): void;
  setView(view: ViewTarget, options?: AnimationOptions): Promise<void>;
  /** Only where the viewer has a provider that knows detections. */
  getDetections?: ImageryProvider['getDetections'];
  /**
   * Tells the image on screen from every other: its id, or its key where it has none; null without an image. Given
   * by the core; a host that leaves it out keeps that of the host before it.
   */
  getImageId?(): ImageId | null;
  /**
   * Direction from the camera to a position, in the world frame; its length is in metres for a position on the
   * map, so that the way along the ground can be read from it. Null where the position means nothing for this
   * image. Given by the core, as `getImageId`.
   */
  towards?(position: OverlayPosition): [x: number, y: number, z: number] | null;
}

/**
 * What the stage draws. Markers, custom layers and the overlay classes implement it. An item can come from
 * another copy of the library, so the engine uses these members only: no instanceof, no private members.
 */
export interface SceneItem {
  readonly id: string;
  /**
   * Draw order, the highest on top; 1 when absent. 0: on the map, 1: shapes in the image, 2: detections,
   * 3: markers.
   */
  readonly order?: number;
  /** An element of the host that is shown in place of a drawing. The stage takes it in, draw() moves it. */
  readonly element?: HTMLElement;
  /** Size of what hitTest() found last, in square CSS px. Of several hits the smallest counts; 0 when absent. */
  readonly area?: number;
  /**
   * Called when the item is added, and with null when it is removed. The default Viewer calls it again after
   * the core did, with a host that can do more; the last host counts.
   */
  attach?(host: SceneHost | null): void;
  /** The context comes with the overlay colours: stroke, fill, and that of the halo as the colour of the shadow. */
  draw(ctx: CanvasRenderingContext2D, frame: DrawFrame): void;
  /** What is at a point; null when nothing is, undefined when it is something without data. */
  hitTest?(point: ScreenPoint, frame: DrawFrame): unknown | null;
  mirror?(): { label: string; items?: { key: string; label: string }[] } | null;
  /** What an entry of mirror() stands for, and its box on screen when it was drawn: left, top, width, height. */
  locate?(key?: string): SceneSpot | null;
  /** Turns the view to an entry of mirror(). */
  reveal?(key?: string): void;
  /** The pointer is over this item, or over nothing of it. */
  mark?(hit: { detail: unknown } | null): void;
}

export interface SceneSpot {
  detail: unknown;
  box: readonly [x: number, y: number, width: number, height: number] | null;
}

export interface StageHit {
  item: SceneItem | GroundMarker;
  /** What the item's hitTest() returned, or what the activated entry of its mirror() stands for. */
  detail: unknown;
}

/** What the stage needs to know about the image on screen. */
export interface StageImage {
  id: ImageId | null;
  /** Metres above the ground. */
  cameraHeight: number;
  /** Degrees below the horizon from which the carrier hides the ground; 0 when unknown. */
  hiddenBelow: number;
  /** Nobody has measured that angle. It is good enough for the arrows on the road only. */
  isAssumed?: boolean;
  /** Whether places on the ground can be located in this picture. */
  ground: boolean;
}

export interface Stage {
  /** Listeners, focus, mirror and live region live here, never on the canvas. */
  readonly element: HTMLElement;
  /** Accessible name, and the text alternative of the picture. */
  setLabel(label: string, description?: string): void;
  setImage(image: StageImage | null): void;
  add(item: SceneItem): void;
  remove(item: SceneItem): void;
  setGroundMarkers(markers: readonly GroundMarker[]): void;
  /** Null: nothing covers the picture, and a margin of its own is kept. */
  setRoom(room: Room | null): void;
  /** Time in which the arrows turn over to the ways of the next image, ms. */
  setPace(time: number): void;
  /** The view has jumped by so many degrees with another image. The arrows stay where they are on the screen. */
  turn(by: number): void;
  setCursor(cursor: GroundCursor | null): void;
  hitTest(x: number, y: number): StageHit | null;
  /** Where a fine pointer rests. True when it is over something that can be clicked, which is then drawn as hovered. */
  setHover(point: ScreenPoint | null): boolean;
  /** A mirror button or an element of the host was pressed. `point` is the place of the item on screen. */
  onActivate(cb: (hit: StageHit & { point: ScreenPoint; source?: 'pointer' | 'keyboard' }) => void): () => void;
  setFocusRing(target: SceneItem | GroundMarker | null): void;
  announce(message: string): void;
  /** Reads the custom properties of the element again. */
  restyle(): void;
  /**
   * Draws the scene for a picture of the size of this canvas: overlays and ground markers, without what belongs
   * to the pointer and the focus. `view`: another view than that of the latest frame.
   */
  paint(ctx: CanvasRenderingContext2D, view?: ViewState): void;
  destroy(): void;
}

export type CreateImageLoader = (
  store: TextureStore,
  options: { window: Window; transformRequest?: TransformRequest },
) => ImageLoader;

export type CreateInput = (
  stage: HTMLElement,
  view: ViewController,
  sink: InputSink,
  options: CoreOptions,
) => {
  setOptions(options: Partial<CoreOptions>): void;
  /** The keys in force, with the defaults filled in. */
  getKeyMap(): Record<KeyAction, string[] | false>;
  destroy(): void;
};

export type CreateStage = (
  root: HTMLElement,
  renderer: Renderer,
  options: { label: string } & Required<Pick<SceneHost, 'towards'>>,
) => Stage;

/** Reaches the parts behind a CoreViewer. For the default Viewer only. */
export type Internals = (core: CoreViewer) => {
  renderer: Renderer & Pick<TextureStore, 'deviceClass'>;
  loader: ImageLoader;
  stage: Stage;
  view: ViewController;
  /** Where a fine pointer rests on the picture itself; null when it left, drags or is over an item. */
  onHover(cb: (point: ScreenPoint | null) => void): () => void;
  /**
   * Two presses on the picture were a double click, and the view zooms. Both have been told as `sceneclick` before;
   * neither is to lead anywhere.
   */
  onPair(cb: () => void): () => void;
  /** Hands every press on the picture to `take`: nothing on it answers a pointer until this is called with null. */
  seize(take: ((point: ScreenPoint) => void) | null): void;
  /** Where a point of the screen is in the stored image, also beyond the edges of either. Null behind a flat photo. */
  imagePoint(point: ScreenPoint): [u: number, v: number] | null;
  /** What is on the scene layer, with what came through the public handle of the core. */
  overlays(): SceneItem[];
  /** Lets a call of show() go on that waits for the viewer to come near the visible part of the page. */
  hurry(): void;
  /** Takes the image off the screen. The viewer is as empty as at its start. */
  clear(): void;
};
