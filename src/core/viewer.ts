import { angleDiff, clamp, RAD, signedDiff } from '../shared/angles.ts';
import { asViewerError } from '../shared/attempt.ts';
import { assumedHeight, cameraFor } from '../shared/camera.ts';
import { Emitter } from '../shared/emitter.ts';
import { findElement, isCalm, windowOf } from '../shared/env.ts';
import type { ViewerWindow } from '../shared/env.ts';
import { ViewerError, viewerError } from '../shared/errors.ts';
import { fromLocal, localFrame, toLocal } from '../shared/local.ts';
import { areFinite, isView } from '../shared/numbers.ts';
import type {
  AnimationOptions,
  CameraModel,
  CoreEventMap,
  CoreOptions,
  CoreViewer as CoreViewerType,
  ErrorCode,
  GroundCursor,
  GroundMarker,
  ImageDescriptor,
  KeyAction,
  LoadEvent,
  Overlay,
  OverlayPosition,
  PoseTier,
  ScreenPoint,
  ShowOptions,
  SnapshotOptions,
  Unprojected,
  View,
  ViewState,
  ViewTarget,
} from '../types/index.ts';
import { createEngine, fill } from './gl/renderer.ts';
import type { Engine } from './gl/renderer.ts';
import { createInput } from './input/input.ts';
import type { AheadOptions, CreateInput, EnterOptions, ImageLoader, InputSink, Internals, Renderer, SceneItem, Stage, StageHit, Transition, Vec3 as Offset } from './internal.ts';
import { createImageLoader } from './load/imageloader.ts';
import { fileSource, imageKey } from './load/source.ts';
import { directionToImage, imagePoint, imageToDirection, pixelDensity, verticalFov } from './math/camera.ts';
import { groundHit } from './math/ground.ts';
import { apply, applyInverse, basis, bearingPitch, direction } from './math/mat3.ts';
import type { Mat3, Vec3 } from './math/mat3.ts';
import { smooth } from './math/projection.ts';
import { screenOf } from './math/screen.ts';
import { createView, fovToFit, rayAt } from './math/view.ts';
import type { ViewModel } from './math/view.ts';
import { createStage } from './scene/stage.ts';
import { takeSnapshot } from './snapshot.ts';

/** One zoom step, as a factor of the field of view. */
const ZOOM_STEP = 0.7;
const ZOOM_TIME = 250;
const FADE_TIME = 200;
/** How long a walk takes: at least, for each metre of it, and at most. */
const WALK_TIME = [380, 12, 650] as const;
/** Metres that a walk can go. Beyond, too little of one picture is left in the other. */
const STEP = [1.5, 25] as const;
/** Least distance of everything that does not lie on the ground, metres, and as a multiple of the step. */
const FAR = [16, 1.3] as const;
/** Degrees that one flat photo may be turned from the other in a walk. */
const BEND = 30;
/** The two images are mixed over this part of the way. */
const MIXED = [0.15, 0.85] as const;
const HERE: Offset = [0, 0, 0];
/** Degrees per key press. */
const TURN = 15;
/** Farthest ground that a point of the screen stands for, metres. */
const GROUND_RANGE = 30;

interface Size {
  width: number;
  height: number;
}

/** An image as the engine shows it. */
interface Scene {
  key: string;
  image: ImageDescriptor;
  camera: CameraModel;
  tier: PoseTier;
  /** Bearing and pitch of the image centre. The bearing is 0 where the direction is unknown. */
  bearing: number;
  pitch: number;
  rotation: Mat3;
  /** Metres above the ground, and the angle below the horizon from which the ground is hidden. */
  height: number;
  hiddenBelow: number;
  /** Nobody has measured that angle. */
  isAssumed: boolean;
  /** Only its preview has come. */
  draft?: boolean;
}

/** A call of show() that is not over. */
interface Move {
  key: string;
  image: ImageDescriptor;
  options: EnterOptions;
  /** The image is the current one already, with its placeholder. */
  entered?: boolean;
  /** The caller knows. */
  told?: boolean;
  /** Nobody stepped here from the image beside it. */
  opened?: boolean;
  end(error?: ViewerError): void;
}

/** One image is taking the place of another. */
interface Change {
  /** The image that leaves, as the renderer has it. */
  from: NonNullable<Parameters<Renderer['setImage']>[1]>;
  /** What waits for the end. */
  done: (() => void)[];
  /** Ends it at once. */
  land(): void;
}

type Input = ReturnType<CreateInput>;

const asError = (error: unknown): ViewerError => asViewerError(error, 'image_unavailable');

const invalid = (what: string): ViewerError => new ViewerError('invalid_options', `Invalid ${what}`);

/** The part of an object that is set. Data from elsewhere often has null for what is not. */
const defined = <T extends object>(values: T | null | undefined): Partial<T> =>
  Object.fromEntries(Object.entries(values ?? {}).filter(([, value]) => value !== undefined && value !== null)) as Partial<T>;

/** `over` wins over `base`; either way of giving the field of view replaces the other. */
function mergeView(base: ViewTarget, over?: ViewTarget): ViewTarget {
  const { fov, hfov, ...rest } = base;
  const set = defined(over);
  return { ...(set.fov === undefined && set.hfov === undefined ? { fov, hfov } : {}), ...rest, ...set };
}


/** The options that are plain numbers. */
const NUMBERS = ['minFov', 'maxFov', 'maxScale', 'maxPixelRatio', 'memoryBudget'] as const;

const isDescriptor = (image: ImageDescriptor | undefined): boolean => {
  const { source, url, camera, pose } = image ?? {};
  const hfov = camera?.projection === 'perspective' ? camera.hfov : 1;
  return (
    !!(source || url) &&
    areFinite(image, 'bearing') &&
    areFinite(pose, 'bearing', 'pitch', 'roll', 'cameraHeight', 'hiddenBelow') &&
    areFinite(camera, 'k1', 'k2') &&
    (!camera || (camera.width > 0 && camera.height > 0 && hfov > 0 && hfov < 180))
  );
};

/** `size`: that of the file, or of what stands in for it where `image` does not say how large the file is. */
function place(image: ImageDescriptor, size: Size, isStandIn?: boolean): Scene {
  const pose = image.pose ?? {};
  const camera = image.camera ?? cameraFor(image, image.source ?? size);
  const isKnown = image.source || image.camera || !isStandIn;
  const stated = image.bearing ?? pose.bearing;
  const tier = pose.tier ?? (stated === undefined || stated === null ? 'none' : 'approximate');
  const bearing = tier === 'none' ? 0 : (stated ?? 0);
  const pitch = pose.pitch ?? 0;
  return {
    key: imageKey(image),
    image: !isKnown || (image.camera && image.source) ? image : { ...image, camera, source: image.source ?? fileSource(image, isStandIn ? camera : size) },
    camera,
    tier,
    bearing,
    pitch,
    rotation: basis(bearing, pitch, pose.roll),
    height: pose.cameraHeight ?? assumedHeight(camera.projection !== 'perspective'),
    hiddenBelow: pose.hiddenBelow ?? 0,
    isAssumed: pose.hiddenBelowSource === 'assumed',
    draft: isStandIn,
  };
}

/** Without a field of view one can trust, nobody knows where in a photo the ground is. */
const groundIsKnown = ({ tier, camera }: Pick<Scene, 'tier' | 'camera'>): boolean =>
  tier !== 'none' && !(camera.projection === 'perspective' && /stored|default/.test(camera.hfovSource));

/** Nothing of a picture is missing. */
const WHOLE = { complete: true, limited: false };

const parts = new WeakMap<object, ReturnType<Internals>>();

export interface CoreViewer extends CoreViewerType {}

export class CoreViewer {
  readonly container: HTMLElement;
  readonly ready: Promise<void>;
  private _window: ViewerWindow;
  private _options: CoreOptions;
  private _events = new Emitter<CoreEventMap>();
  private _root: HTMLElement;
  private _view: ViewModel;
  private _engine: Engine;
  private _stage: Stage;
  private _loader: ImageLoader;
  private _input: Input;
  /** For the default viewer: see Internals. */
  private _parts = new Emitter<{ hover: ScreenPoint | null; pair: void }>();
  /** Presses on the picture since the last one on something in it. */
  private _presses = 0;
  /** Who gets them in place of everybody else. */
  private _taker: ((point: ScreenPoint) => void) | null = null;
  /** The view the first image opens with, as far as the host has asked for one. Unset once an image was shown. */
  private _opening: ViewTarget | undefined;
  /** The view to go back to. It depends on the size of the viewer. */
  private _home: () => ViewTarget = () => ({});
  /** The field of view the image opened with, and whether that is its own: nobody has asked for another one. */
  private _opened = 0;
  private _isOwn = false;
  /** The bearing somebody asked for, and the one that came of it. It holds until the view is turned. */
  private _faced: [asked: number, reached: number] | null = null;
  /** Where a zoom under way ends. */
  private _aim: View | null = null;
  private _scene: Scene | null = null;
  private _move: Move | null = null;
  /** Loads the image of the move once the viewer is near. */
  private _parked: (() => void) | null = null;
  private _change: Change | null = null;
  /** Calls of preload() that still wait, by image. */
  private _ahead = new Map<string, number>();
  /** Takes the place of the canvas where there is no WebGL. */
  private _poster: HTMLImageElement | null = null;
  /** The image it shows, and those whose plain picture is on its way. */
  private _posted: string | null = null;
  private _loading = new Set<string>();
  private _overlays = new Map<string, SceneItem>();
  private _pending = new Set<(error: ViewerError) => void>();
  private _over = false;

  constructor(options: CoreOptions) {
    const container = findElement(options?.container);
    const win = windowOf(container);
    if (!container || !win) throw invalid('container');
    if (!isView(options.view) || !areFinite(options, ...NUMBERS)) throw invalid('view or number');
    this.container = container;
    this._window = win;
    this._options = { ...options };
    this._opening = options.view ?? {};

    const root = (this._root = win.document.createElement('div'));
    Object.assign(root.style, { position: 'relative', width: '100%', height: '100%', overflow: 'hidden' });
    container.append(root);

    this._view = createView(() => this._engine?.invalidate(), () => this._calm());
    this._engine = createEngine({
      window: win,
      root,
      view: this._view,
      options: this._options,
      viewChanged: (change) => this._emit('view', { ...this.getView(), ...change }),
      resized: () => {
        const { width, height, pixelRatio, fov } = this.getView();
        this._limit();
        // Nobody has zoomed yet: a photo stays whole in a frame of another shape.
        if (fov === this._opened) this._open(this._home(), 'resize');
        this._emit('resize', { width, height, pixelRatio });
      },
      failed: (code, message) => this._goStatic(code, message),
    });
    this._engine.onState((event) => this._emit('renderer', event));
    this._engine.measure();
    this._limit();
    this._view.jump(this._opening!, 'api');

    const { label = '' } = this._options;
    this._stage = createStage(root, this._engine, { label, towards: (position) => this._towards(position) });
    this._loader = createImageLoader(this._engine, {
      window: win,
      transformRequest: (url, kind) => this._options.transformRequest?.(url, kind),
    });
    this._loader.setQuality(options.quality);
    this._input = createInput(this._stage.element, this._view, this._sink(), this._options);
    this._stage.onActivate((hit) => this._hit(hit, hit.point, hit.source ?? 'keyboard'));
    this._loader.onStage((key, stage, detail) => this._staged(key, stage, detail));
    this._loader.onError((error) => this._emit('error', error));
    parts.set(this, {
      renderer: this._engine,
      loader: this._loader,
      stage: this._stage,
      view: this._view,
      onHover: (cb) => this._parts.on('hover', cb),
      onPair: (cb) => this._parts.on('pair', cb),
      seize: (take) => {
        this._taker = take;
        this._presses = 0;
        this._hover(null);
      },
      imagePoint: (point) => {
        const { camera, rotation } = this._scene!;
        return imagePoint(camera, applyInverse(rotation, this._worldAt(point)));
      },
      overlays: () => [...this._overlays.values()],
      hurry: () => this._parked?.(),
      clear: () => this._clear(),
    });

    // One task later the host has had the chance to add its listeners.
    this.ready = new Promise((resolve) => {
      win.setTimeout(() => {
        if (!this._over) this._begin();
        resolve();
      }, 0);
    });
  }

  show(image: ImageDescriptor, asked?: EnterOptions): Promise<void> {
    const options: EnterOptions = defined(asked);
    return this._task((resolve, reject) => {
      if (!isDescriptor(image) || !isView(options.view)) return void reject(invalid('image or view'));
      const move: Move = {
        key: imageKey(image),
        image,
        options,
        end: (error) => {
          if (this._move === move) this._move = null;
          if (error) reject(error);
          else resolve();
        },
      };
      const older = this._move;
      this._move = move;
      if (older) this._drop(older, new ViewerError('superseded'));
      this.ready.then(() => this._load(move)).catch((error) => move.end(asError(error)));
      return () => this._drop(move, new ViewerError('aborted'));
    }, options.signal);
  }

  preload(image: ImageDescriptor, options?: AheadOptions): Promise<void> {
    return this._task((resolve, reject) => {
      if (!isDescriptor(image)) return void reject(invalid('image'));
      const key = imageKey(image);
      const count = (by: number): void => void this._ahead.set(key, (this._ahead.get(key) ?? 0) + by);
      let waits = true;
      const stop = (): void => {
        if (waits) count(-1);
        waits = false;
      };
      const load = (): void => {
        if (!waits || this._over) return;
        this._engine.start();
        (this._poster ? Promise.resolve() : options?.isFile ? this._loader.fetch(image, options.signal) : this._loader.load(image, 2)).then(
          () => {
            stop();
            resolve();
          },
          (error) => {
            // It was joined by a call of show() that another one has replaced. This one still waits.
            if (waits && (error as ViewerError).code === 'superseded') return load();
            stop();
            reject(asError(error));
          },
        );
      };
      count(1);
      void this.ready.then(() => this._engine.whenNear(load));
      return () => {
        stop();
        this._cancel(key);
      };
    }, options?.signal);
  }

  getImage(): ImageDescriptor | null {
    return this._scene && this._scene.image;
  }

  getView(): ViewState {
    return this._view.getView();
  }

  setView(view: ViewTarget, options?: AnimationOptions): Promise<void> {
    return this._task((resolve, reject) => {
      if (!view || !isView(view)) return reject(invalid('view'));
      const target = defined(view);
      this._aim = null;
      if (this._opening) this._opening = mergeView(this._opening, target);
      this._view.animateTo(target, defined(options)).then(resolve, reject);
    });
  }

  zoomIn(): void {
    this._zoom(ZOOM_STEP);
  }

  zoomOut(): void {
    this._zoom(1 / ZOOM_STEP);
  }

  project(position: OverlayPosition): ScreenPoint | null {
    const world = this._towards(position);
    return world && screenOf(this.getView())(world);
  }

  unproject(point: ScreenPoint): Unprojected | null {
    const view = this.getView();
    if (!(point.x >= 0 && point.y >= 0 && point.x <= view.width && point.y <= view.height)) return null;
    const world = this._worldAt(point);
    const [bearing, pitch] = bearingPitch(world);
    const scene = this._scene;
    const inside = scene ? applyInverse(scene.rotation, world) : world;
    const [yaw, height] = bearingPitch(inside);
    const uv = scene && directionToImage(scene.camera, inside);
    return {
      bearing,
      pitch,
      sphere: { yaw: yaw > 180 ? yaw - 360 : yaw, pitch: height },
      image: uv && { u: uv[0], v: uv[1] },
      ground: scene && this._ground(scene, world),
      accuracy: scene ? scene.tier : 'none',
    };
  }

  addOverlay<T extends Overlay>(overlay: T): T {
    this._scenery((stage) => {
      this.removeOverlay(overlay.id);
      const item = overlay as unknown as SceneItem;
      this._overlays.set(item.id, item);
      stage.add(item);
      item.attach?.({
        remove: (other) => this.removeOverlay(other.id),
        invalidate: () => this._engine.invalidate(),
        setView: (view, options) => this.setView(view, options),
        getImageId: () => this._scene && (this._id() ?? this._scene.key),
        towards: (position) => this._towards(position),
      });
    });
    return overlay;
  }

  removeOverlay(overlay: Overlay | string): void {
    this._scenery((stage) => {
      const id = typeof overlay === 'string' ? overlay : overlay.id;
      const item = this._overlays.get(id);
      if (!item) return;
      this._overlays.delete(id);
      stage.remove(item);
      item.attach?.(null);
    });
  }

  setGroundMarkers(markers: readonly GroundMarker[]): void {
    this._scenery((stage) => stage.setGroundMarkers(markers));
  }

  setGroundCursor(cursor: GroundCursor | null): void {
    this._scenery((stage) => stage.setCursor(cursor));
  }

  announce(message: string): void {
    this._scenery((stage) => stage.announce(message));
  }

  getKeyMap(): Record<KeyAction, string[] | false> {
    return this._input.getKeyMap();
  }

  snapshot(asked?: SnapshotOptions): Promise<Blob> {
    const options: SnapshotOptions = defined(asked);
    return this._task((resolve, reject) => {
      const take = (): void => {
        if (this._poster) return reject(new ViewerError('unsupported', 'No WebGL'));
        if (!this._scene) return reject(new ViewerError('not_ready', 'No image'));
        takeSnapshot(this._window, this._engine, this._stage, this.getView(), options).then(resolve, (error) => reject(asViewerError(error, 'unsupported')));
      };
      const { width = 1, height = 1 } = options;
      const key = this._scene?.key;
      if (!areFinite(options, 'width', 'height', 'quality') || width < 1 || height < 1) return reject(invalid('size'));
      if (this._poster || !key || this._engine.sizeOf(key)) return take();
      // The context was given up, or is on its way back.
      const off = this._events.on('error', (error) => {
        if (!error.fatal || (error.imageId ?? null) !== this._id()) return;
        off();
        reject(error);
      });
      this._engine.whenDrawable(() => {
        off();
        take();
      });
      this._engine.start(true);
    });
  }

  setOptions(options: Partial<Omit<CoreOptions, 'container' | 'deviceClass' | 'powerPreference'>>): void {
    if (this._over) return;
    // An option that is set to undefined takes its default again, and one that is no number stays as it was.
    const valid = { ...options };
    for (const name of NUMBERS) if (!areFinite(options, name)) delete valid[name];
    Object.assign(this._options, valid);
    if (options.view && this._opening) void this.setView(options.view);
    this._describe();
    this._limit();
    this._engine.measure();
    this._input.setOptions(options);
    if ('quality' in options) this._loader.setQuality(options.quality);
  }

  resize(): void {
    if (!this._over) this._engine.measure();
  }

  focus(): void {
    if (!this._over) this._stage.element.focus();
  }

  destroy(): void {
    if (this._over) return;
    this._over = true;
    this._move?.end(new ViewerError('destroyed'));
    for (const reject of [...this._pending]) reject(new ViewerError('destroyed'));
    this._view.stop();
    this._input.destroy();
    this._loader.destroy();
    this._stage.destroy();
    this._engine.destroy();
    this._root.remove();
    this._events.emit('destroy', {});
    this._events.removeAll();
  }

  on<K extends keyof CoreEventMap>(type: K, listener: (event: CoreEventMap[K]) => void): () => void {
    return this._events.on(type, listener);
  }

  once<K extends keyof CoreEventMap>(type: K, listener: (event: CoreEventMap[K]) => void): () => void {
    return this._events.once(type, listener);
  }

  off<K extends keyof CoreEventMap>(type: K, listener: (event: CoreEventMap[K]) => void): void {
    this._events.off(type, listener);
  }

  /**
   * A promise that destroy() rejects, and that a caller may ignore. `run` returns what to do when the signal aborts,
   * which rejects it as well.
   */
  private _task<T>(run: (resolve: (value: T) => void, reject: (error: ViewerError) => void) => (() => void) | void, signal?: AbortSignal): Promise<T> {
    const task = new Promise<T>((resolve, reject) => {
      if (this._over) return reject(new ViewerError('destroyed'));
      let stop: (() => void) | void;
      const end = (): void => {
        this._pending.delete(fail);
        signal?.removeEventListener('abort', abort);
      };
      const fail = (error: ViewerError): void => {
        end();
        reject(error);
      };
      const abort = (): void => {
        fail(new ViewerError('aborted'));
        stop?.();
      };
      if (signal?.aborted) return abort();
      signal?.addEventListener('abort', abort);
      this._pending.add(fail);
      stop = run((value) => {
        end();
        resolve(value);
      }, fail);
    });
    task.catch(() => {});
    return task;
  }

  private _emit<K extends keyof CoreEventMap>(type: K, event: CoreEventMap[K]): void {
    if (!this._over) this._events.emit(type, event);
  }

  private _calm(): boolean {
    return !!this._poster || isCalm(this._window, this._options);
  }

  private _begin(): void {
    this._engine.probe();
    const { width, height } = this.getView();
    if (!width || !height) this._emit('error', new ViewerError('zero_size', 'The container has no size'));
  }

  // ---- Images ----

  private _load(move: Move): void {
    if (this._move !== move) return;
    const scene = this._scene;
    if (scene?.key === move.key && !scene.draft) {
      const size = scene.image.source!;
      const next = place(move.image, size);
      // The picture stays as it is. Only what is said about it may be different.
      if (JSON.stringify(next.camera) === JSON.stringify(scene.camera)) {
        if (!this._poster) return this._enter(move, size, () => move.end());
        if (this._posted === move.key) {
          this._scene = next;
          this._describe();
          this._tell(move);
          return move.end();
        }
      }
    }
    if (move.options.eager) return this._fetch(move);
    const fetch = (this._parked = (): void => {
      if (this._parked !== fetch) return;
      this._parked = null;
      this._fetch(move);
    });
    this._engine.whenNear(fetch);
  }

  private _fetch(move: Move): void {
    if (this._move !== move) return;
    if (!this._poster) {
      this._engine.start();
      // Without a context the viewer has just become static, and has seen to the move.
      if (this._poster) return;
      this._loader
        .load(move.image, 0, move.options.isPassing)
        .then((size) => {
          if (this._move === move && !this._poster) this._enter(move, size, () => this._arrived(move));
        })
        // The loader has told about it already.
        .catch((error) => move.end(asError(error)));
    } else this._draw(move.image);
  }

  private _drop(move: Move, error: ViewerError): void {
    move.end(error);
    this._cancel(move.key);
  }

  private _cancel(key: string): void {
    if (key !== this._move?.key && !this._ahead.get(key)) this._loader.cancel(key);
  }

  /** Tells the caller of a move that its image is on screen, once that image is complete. */
  private _tell(move: Move): void {
    const scene = this._scene;
    if (move.told || scene?.key !== move.key || !scene.image.source) return;
    move.told = true;
    move.options.onEnter?.();
  }

  /**
   * Makes the image of a move the current one. `done` is called when it is fully on screen. A draft has the
   * size of its placeholder, which says nothing about how far one can zoom in.
   */
  private _enter(move: Move, size: Size, done: () => void, draft?: boolean): void {
    const { image, options } = move;
    const engine = this._engine;
    const old = this._scene;
    const next = place(image, size, draft);
    const { tier, camera } = next;
    /** The image is there already, and may only be turned another way. */
    const again = !!old && !old.draft && old.key === next.key;
    if (!again) this._change?.land();
    const before = this.getView();
    this._scene = next;
    const flat = camera.projection === 'perspective';
    const wasFlat = old?.camera.projection === 'perspective';
    this._view.setImage({ bearing: next.bearing, tier, density: draft ? 0 : pixelDensity(camera), flat });
    this._limit();

    if (!move.entered) {
      move.opened = !old || (options.isOpened ?? !options.keepView);
      const opening = this._opening;
      const keeps = old && (again || options.keepView);
      const own = defined(options.view);
      let asked = own.bearing;
      if (!again) {
        this._home = () => {
          const { camera, bearing, pitch } = this._scene!;
          const centre = { bearing, pitch: camera.projection === 'perspective' ? pitch : 0, fov: this._fit() };
          return mergeView(mergeView(mergeView(centre, options.home?.(camera)), opening), options.view);
        };
      }
      const { fov: wide, hfov: across } = { ...opening, ...own };
      let isOwn = (wide ?? across) === undefined;
      if (keeps) {
        const { yaw, bearing, pitch, fov } = before;
        const faced = this._faced;
        // Nobody has turned the view since it was given a bearing of the world, so it goes on looking that way.
        if (asked === undefined && again && faced && tier !== 'none' && angleDiff(faced[1], bearing) < 1e-6) asked = faced[0];
        // In a flat photo a view is a place in the picture, whichever way the road turns.
        const photos = flat && wasFlat;
        const related = !again && !photos && old.tier !== 'none' && tier !== 'none';
        const kept: ViewTarget = { bearing: related ? bearing : next.bearing + yaw, pitch: photos ? pitch - old.pitch + next.pitch : pitch, fov };
        if (!again) {
          const isChosen = !this._isOwn || fov !== this._opened;
          // A zoom that somebody has chosen stays, where the picture reaches that far. Otherwise each has a view of its own.
          if (isChosen && (!flat || photos || (related && angleDiff(bearing, next.bearing) < camera.hfov / 2))) isOwn = false;
          else if (flat || wasFlat) Object.assign(kept, this._home(), !flat && { bearing: kept.bearing });
        }
        this._view.jump(mergeView(kept, { ...options.view, bearing: asked }), 'image');
        if (!again) this._opened = isOwn ? this.getView().fov : 0;
      } else {
        if (asked === undefined) asked = opening?.bearing;
        this._open(this._home(), 'image');
      }
      if (!again) this._isOwn = isOwn;
      if (asked !== undefined) this._faced = [asked, this.getView().bearing];
      else if (!keeps) this._faced = null;
      if (old && !again) this._stage.turn(signedDiff(before.bearing, this.getView().bearing));
    }
    this._describe();
    move.entered = true;
    if (!draft) this._tell(move);
    // The caller may have ended the viewer.
    if (this._over) return;

    // Where the image goes on being seen that is on screen now, whatever the new view is.
    const now = this.getView();
    const apart = { bearing: before.bearing - now.bearing, pitch: before.pitch - now.pitch, fov: before.fov / now.fov };
    const running = this._change;
    if (running) {
      // The image is on its way in, and goes on from there with what is known about it now.
      const { from } = running;
      const { bearing, pitch, fov } = from.apart!;
      from.apart = { bearing: bearing + apart.bearing, pitch: pitch + apart.pitch, fov: fov * apart.fov };
      running.done.push(done);
      engine.setImage('a', from);
      engine.setImage('b', next);
      return;
    }
    this._stage.setPace(this._calm() ? 1 : FADE_TIME);
    const change: Change = {
      from: { ...old!, apart },
      done: [done],
      land: () => {
        this._change = null;
        engine.setTransition(null);
        engine.setImage('a', this._scene);
        engine.setImage('b', null);
        // Once the viewer is static its plain picture counts.
        for (const run of change.done) engine.afterFrame(() => this._poster || run());
        // Tiles can wait until this is on screen.
        if (!draft) engine.afterFrame(() => this._scene?.key === next.key && this._loader.setCurrent(next.key, move.opened));
      },
    };
    // Somebody goes from one image to the next here.
    if (old && old.key !== next.key) engine.touch();
    const { transition } = options;
    const way = typeof transition === 'object' && transition.walk;
    if (!old || old.key === next.key || transition === 'cut' || engine.strained || !engine.hasBase(old.key)) return change.land();
    this._change = change;
    const [bend, tilt] = flat ? [signedDiff(old.bearing, next.bearing), next.pitch - old.pitch] : [0, 0];
    const walk =
      way &&
      !this._calm() &&
      Number.isFinite(way.bearing) &&
      way.distance >= STEP[0] &&
      way.distance <= STEP[1] &&
      old.camera.projection === next.camera.projection &&
      old.tier !== 'none' &&
      tier !== 'none' &&
      // With the view turned or zoomed on the way the ground would swim. Between flat photos it turns as the road does.
      Math.abs(bend) < BEND &&
      Math.hypot(signedDiff(before.bearing, now.bearing) - bend, apart.pitch + tilt, 50 * Math.log(apart.fov)) < 1 &&
      way;
    const at = (time: number): Transition => {
      const fade = { mix: smooth(time), offsetA: HERE, offsetB: HERE, cameraHeight: next.height, farRadius: 0, hiddenBelowA: old.hiddenBelow, hiddenBelowB: next.hiddenBelow };
      if (!walk) return fade;
      const { bearing, distance } = walk;
      const gone = fade.mix;
      const mixed = clamp((gone - MIXED[0]) / (MIXED[1] - MIXED[0]), 0, 1);
      const offset = (part: number): Offset => [Math.sin(bearing * RAD) * distance * part, 0, Math.cos(bearing * RAD) * distance * part];
      return {
        ...fade,
        mix: mixed ** 3 * (mixed * (6 * mixed - 15) + 10),
        offsetA: offset(gone),
        offsetB: offset(gone - 1),
        turn: [bend, tilt],
        farRadius: Math.max(FAR[0], FAR[1] * distance),
      };
    };
    engine.setImage('a', change.from);
    engine.setImage('b', next);
    engine.setTransition(at(0));
    const [least, perMetre, most] = WALK_TIME;
    const length = walk ? Math.min(least + perMetre * walk.distance, most) : FADE_TIME;
    if (walk) this._stage.setPace(length);
    let time = 0;
    engine.animate((dt) => {
      // Another image came in between.
      if (this._change !== change) return false;
      // A frame that took longer must not swallow the transition.
      time += dt < Infinity ? Math.min(dt, 34) : dt;
      const part = time / length;
      if (part < 1) engine.setTransition(at(part));
      else change.land();
      return part < 1;
    });
  }

  private _clear(): void {
    if (this._move) this._drop(this._move, new ViewerError('aborted'));
    this._change?.land();
    this._scene = this._faced = null;
    this._opening = {};
    this._home = () => ({});
    this._engine.setImage('a', null);
    this._loader.setCurrent(null);
    this._poster?.removeAttribute('src');
    this._posted = null;
    this._view.setImage({ bearing: 0, tier: 'none', density: 0, flat: false });
    this._limit();
    this._view.jump({ bearing: 0, pitch: 0, fov: 100 }, 'api');
    this._describe();
  }

  private _arrived(move: Move): void {
    if (this._scene?.key === move.key) this._opening = undefined;
    // First of all: a listener that calls show() must not take this one back.
    move.end();
    this._loaded(move.key, 'base', WHOLE);
  }

  private _staged(key: string, stage: LoadEvent['stage'], detail: Pick<LoadEvent, 'complete' | 'limited'>): void {
    const move = this._move;
    if (stage === 'preview' && !this._scene && move?.key === key) {
      // Something to look at while the first image loads. Between two images the old one stays instead.
      const size = this._engine.sizeOf(key);
      const seen = (): void => {
        // The base may have been faster than the frame.
        if (!this._scene?.draft) return;
        this._loaded(key, stage, detail);
        this._tell(move);
      };
      if (size) this._enter(move, size, seen, true);
    }
    if (stage === 'sharp') this._engine.afterFrame(() => this._poster || this._loaded(key, stage, detail));
  }

  private _loaded(key: string, stage: LoadEvent['stage'], detail: Pick<LoadEvent, 'complete' | 'limited'>): void {
    const scene = this._scene;
    if (scene?.key !== key) return;
    this._emit('load', { imageId: this._id(), stage, ...detail });
  }

  private _id(): string | null {
    const id = this._scene?.image.id;
    return id === undefined ? null : String(id);
  }

  private _describe(): void {
    const scene = this._scene;
    this._stage.setLabel(this._options.label ?? '', scene?.image.description);
    this._stage.setImage(
      scene
        ? {
            id: this._id(),
            cameraHeight: scene.height,
            hiddenBelow: scene.hiddenBelow,
            isAssumed: scene.isAssumed,
            ground: groundIsKnown(scene),
          }
        : null,
    );
  }

  // ---- Without WebGL ----

  private _goStatic(code: ErrorCode, message?: string): void {
    this._poster = this._picture();
    this._root.prepend(this._poster);
    // There are no more frames: what is moving ends here.
    this._view.tick(Infinity);
    this._emit('error', viewerError(code, message));
    if (this._over) return;
    if (this._scene) this._draw(this._scene.image);
    if (this._move) this._load(this._move);
  }

  private _picture(): HTMLImageElement {
    const picture = fill(this._window.document.createElement('img'));
    // The stage has the text alternative.
    picture.alt = '';
    picture.style.objectFit = 'contain';
    return picture;
  }

  /** Loads the plain picture of an image and puts it on screen, if it is the current one then or that of the open move. */
  private _draw(image: ImageDescriptor): void {
    const { id } = image;
    const key = imageKey(image);
    if (this._loading.has(key)) return;
    const over = (error?: ViewerError): void => {
      this._loading.delete(key);
      const move = this._move?.key === key ? this._move : null;
      if (!move && this._scene?.key !== key) return;
      if (error) {
        // As in the loader: a wrong description is a matter between the caller and the engine.
        if (error.code !== 'invalid_options') this._emit('error', error);
        return move?.end(error);
      }
      this._poster!.replaceWith(picture);
      this._poster = picture;
      this._posted = key;
      if (!move) return this._loaded(key, 'base', WHOLE);
      const { naturalWidth: width, naturalHeight: height } = picture;
      this._scene = place(move.image, move.image.camera ?? { width, height });
      this._describe();
      this._tell(move);
      this._arrived(move);
    };
    const picture = this._picture();
    this._loading.add(key);
    try {
      this._loader.queue(image, ({ url, credentials }) => {
        // Nobody may want it any more by the time it is its turn.
        if (this._over || (this._move?.key !== key && this._scene?.key !== key)) return void this._loading.delete(key);
        return new Promise<void>((resolve) => {
          const settle = (error?: ViewerError): void => {
            over(error);
            resolve();
          };
          picture.crossOrigin = credentials === 'include' ? 'use-credentials' : 'anonymous';
          picture.onload = () => settle();
          picture.onerror = () => settle(viewerError('image_unavailable', 'The picture does not load', id === undefined ? {} : { imageId: String(id) }));
          picture.src = url;
        });
      });
    } catch (error) {
      over(asError(error));
    }
  }

  // ---- View ----

  /** The field of view that shows all of a flat photo, or the usual one. */
  private _fit(): number {
    const camera = this._scene?.camera;
    return camera?.projection === 'perspective' ? fovToFit(this.getView(), camera.hfov, verticalFov(camera)) : 100;
  }

  /** Goes to the view an image opens with. A new size changes how wide that is, and nothing else. */
  private _open(target: ViewTarget, reason: 'image' | 'resize'): void {
    const { fov, hfov } = target;
    this._view.jump(reason === 'resize' ? { fov, hfov } : target, reason);
    this._opened = this.getView().fov;
  }

  private _limit(): void {
    const { minFov = 10, maxFov = 120, maxScale = 3 } = this._options;
    const { camera, pitch = 0 } = this._scene ?? {};
    if (camera?.projection === 'perspective') {
      const across = camera.hfov / 2;
      const down = verticalFov(camera) / 2;
      // All of the photo can be seen, also in a frame of another shape.
      const most = Math.max(Math.min(maxFov, 2.4 * Math.max(across, down)), this._fit());
      this._view.setLimits({
        minFov,
        maxFov: most,
        maxScale,
        yaw: [-across, across],
        pitch: [clamp(pitch - down, -90, 90), clamp(pitch + down, -90, 90)],
      });
    } else this._view.setLimits({ minFov, maxFov, maxScale });
  }

  private _zoom(factor: number, x = this.getView().width / 2, y = this.getView().height / 2): void {
    if (this._over) return;
    const view = this._view;
    const from = this.getView();
    // A step on top of one that is not over yet.
    if (this._aim) view.jump(this._aim, 'api');
    view.zoomAt(factor, x, y);
    const { bearing, pitch, fov } = this.getView();
    const aim = (this._aim = { bearing, pitch, fov });
    const over = (): void => {
      if (this._aim === aim) this._aim = null;
    };
    view.jump(from, 'api');
    view.animateTo(aim, { duration: ZOOM_TIME }).then(over, over);
  }

  // ---- Positions ----

  /** World direction through a point of the screen. */
  private _worldAt({ x, y }: ScreenPoint): Vec3 {
    const view = this.getView();
    return apply(basis(view.bearing, view.pitch), rayAt(view, x, y));
  }

  /** World direction from the camera to a position. */
  private _towards(position: OverlayPosition): Vec3 | null {
    const scene = this._scene;
    if (!scene) return null;
    if (position.space === 'image') return apply(scene.rotation, imageToDirection(scene.camera, position.u, position.v));
    if (position.space === 'sphere') return apply(scene.rotation, direction(position.yaw, position.pitch));
    const { lngLat } = scene.image;
    if (!lngLat || scene.tier === 'none') return null;
    const [east, north] = toLocal(localFrame(lngLat), position.lngLat);
    return [east, (position.alt ?? 0) - scene.height, north];
  }

  private _ground({ camera, tier, height, hiddenBelow, isAssumed, image: { lngLat } }: Scene, world: Vec3): Unprojected['ground'] {
    if (!groundIsKnown({ tier, camera })) return null;
    const hit = groundHit(world, height);
    if (!hit) return null;
    const distance = Math.hypot(...hit);
    if (distance > GROUND_RANGE || (!isAssumed && hiddenBelow && distance < height / Math.tan(hiddenBelow * RAD))) return null;
    return { distance, lngLat: lngLat ? fromLocal(localFrame(lngLat), ...hit) : null };
  }

  // ---- Input and stage ----

  private _scenery(use: (stage: Stage) => void): void {
    if (!this._over) use(this._stage);
  }

  private _sink(): InputSink {
    return {
      tap: (x, y, pointerType) => {
        const point = { x, y };
        if (this._taker) return this._taker(point);
        const hit = this._stage.hitTest(x, y);
        this._presses = hit ? 0 : this._presses + 1;
        if (hit) return this._hit(hit, point, 'pointer');
        const position = this.unproject(point);
        if (position) this._emit('sceneclick', { ...position, point, pointerType });
      },
      doubleTap: (x, y) => {
        // Two quick presses on markers or overlays are what they are.
        if (this._presses < 2) return;
        this._zoom(ZOOM_STEP, x, y);
        this._parts.emit('pair', undefined);
      },
      hover: (x, y) => this._hover(this._taker ? null : { x, y }),
      leave: () => this._hover(null),
      key: (action, originalEvent) => {
        const { bearing, pitch } = this.getView();
        const turn: Partial<Record<KeyAction, () => ViewTarget>> = {
          rotateLeft: () => ({ bearing: bearing - TURN }),
          rotateRight: () => ({ bearing: bearing + TURN }),
          tiltUp: () => ({ pitch: pitch + TURN }),
          tiltDown: () => ({ pitch: pitch - TURN }),
          reset: this._home,
        };
        const target = turn[action]?.();
        if (target) void this._view.animateTo(target, { duration: ZOOM_TIME });
        else if (action === 'zoomIn') this.zoomIn();
        else if (action === 'zoomOut') this.zoomOut();
        else {
          this._emit('keyaction', { action, originalEvent });
          return originalEvent.defaultPrevented;
        }
        return true;
      },
      blocked: (kind) => this._emit('gesturehint', { kind }),
    };
  }

  private _hover(point: ScreenPoint | null): void {
    const over = this._stage.setHover(point);
    this._parts.emit('hover', over ? null : point);
  }

  private _hit({ item, detail }: StageHit, point: ScreenPoint, source: 'pointer' | 'keyboard'): void {
    if (!('draw' in item)) return this._emit('groundmarkerclick', { marker: item, source });
    const position = this.unproject(point);
    // A mirror button can stand for something beside the screen.
    if (position) this._emit('overlayclick', { overlay: item as unknown as Overlay, overlayId: item.id, item: detail, point, position, source });
  }
}

export const internals: Internals = (core) => parts.get(core)!;
