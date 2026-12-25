// The default viewer: the engine, the navigator and a provider behind one public class, with the interface on top.

import { hasWebgl2 } from '../core/gl/context.ts';
import { budgetOf } from '../core/gl/governor.ts';
import type { SceneItem } from '../core/internal.ts';
import { CoreViewer, internals } from '../core/viewer.ts';
import { mapilio } from '../data/mapilio/provider.ts';
import { withClientGraph } from '../data/provider.ts';
import type { Scope } from '../data/request.ts';
import { en } from '../locales/en.ts';
import { createNavigator } from '../nav/controller.ts';
import { groundDistance, SIGHT } from '../nav/ground.ts';
import type { DrawnNode, NavHost, Navigator, NavShowOptions } from '../nav/internal.ts';
import { isPlace, readTarget } from '../nav/target.ts';
import { DetectionsLayer } from '../overlays/detections.ts';
import { isAborted, startTimeout } from '../shared/abort.ts';
import type { Timeout } from '../shared/abort.ts';
import { asViewerError, attempt } from '../shared/attempt.ts';
import { Emitter } from '../shared/emitter.ts';
import { watchMedia } from '../shared/env.ts';
import type { ViewerWindow } from '../shared/env.ts';
import { isViewerError, ViewerError, viewerError } from '../shared/errors.ts';
import { createI18n, LANGUAGE_ADDED } from '../shared/i18n.ts';
import type { I18n, I18nOptions, TextKey } from '../shared/i18n.ts';
import { bearingBetween } from '../shared/local.ts';
import type { Room } from '../shared/room.ts';
import type {
  Alternates,
  AnimationOptions,
  Capabilities,
  CoreHandle,
  ImageId,
  ImageNode,
  ImageryProvider,
  KeyAction,
  LinkRequest,
  LngLat,
  MoveOptions,
  MoveTarget,
  NavigateEvent,
  NavLink,
  Overlay,
  OverlayPosition,
  PlaybackState,
  PlayOptions,
  PoseCorrection,
  PoseTier,
  QualityState,
  RequestParameters,
  ScreenPoint,
  SequenceFrames,
  ShareOptions,
  SnapshotOptions,
  StepDirection,
  TransformRequest,
  Unprojected,
  Viewer as ViewerType,
  ViewerError as ViewerErrorType,
  ViewerEventMap,
  ViewerOptions,
  ViewerState,
  ViewerUpdatableOptions,
  ViewEvent,
  ViewState,
  ViewTarget,
} from '../types/index.ts';
import type { Attribution, UiHost } from '../ui/internal.ts';
import { mountUi } from '../ui/ui.ts';
import { attributionOf, isLink } from './attribution.ts';
import { createFrame, createGate, whenNear } from './frame.ts';
import type { Frame, Gate } from './frame.ts';
import { createFullscreen, fullscreenWay } from './fullscreen.ts';
import type { Fullscreen } from './fullscreen.ts';
import { createMotion, motionWay } from './orientation.ts';
import type { Motion } from './orientation.ts';
import { arrowPlace, photoFov, restPitch } from './rest.ts';
import { canOpen, permalink, shareLink, shareWay } from './share.ts';
import { errorText, imageText, moveText } from './texts.ts';
import { createWakeLock } from './wakelock.ts';

type Cause = NavigateEvent['cause'];
type Goal = { target: MoveTarget; options: MoveOptions };
type Subject = Pick<PoseCorrection, 'sequenceId' | 'imageId'>;

/** The options in force, with two that are not public. See HandOverOptions. */
type Options = ViewerOptions & { onFullscreen?: ((active: boolean) => void) | undefined; isFullscreen?: boolean };

/** Options that only count at the start. */
const FIXED = ['container', 'host', 'image', 'target', 'view', 'start', 'deviceClass', 'powerPreference'] as const;

const STEPS: Partial<Record<KeyAction, StepDirection>> = { stepForward: 'forward', stepBack: 'back', next: 'next', prev: 'prev' };

/** One zoom step, as a factor of the field of view. */
const ZOOM_STEP = 0.7;

/** Milliseconds without a reading of the sensor after which the view is at rest. */
const REST = 250;

/** What says that an image is not there. The caller of a method hears of it, and nobody else. */
const UNKNOWN = /^(image_not_found|invalid_id|aborted)$/;

const copies = (corrections: readonly PoseCorrection[] = []): PoseCorrection[] => corrections.map((one) => ({ ...one }));

/** A correction that names an image is about that image, whatever sequence it names. */
const isSame = (a: Subject, b: Subject): boolean =>
  a.imageId ?? b.imageId ? String(a.imageId) === String(b.imageId) : a.sequenceId === b.sequenceId;

const parametersOf = (answer: ReturnType<TransformRequest>, url: string): RequestParameters =>
  typeof answer === 'object' ? answer : { url: answer ?? url };

export interface Viewer extends ViewerType {}

export class Viewer {
  readonly ready: Promise<void>;
  readonly core: CoreHandle;
  readonly element: HTMLElement;
  private _frame: Frame;
  private _window: ViewerWindow;
  private _options: Options;
  private _events = new Emitter<ViewerEventMap>();
  private _core: CoreViewer;
  private _parts: ReturnType<typeof internals>;
  private _nav!: Navigator;
  /** As the host gave it, and as it is used. */
  private _given: ImageryProvider | undefined;
  private _provider!: ImageryProvider;
  private _texts!: I18n;
  private _full: Fullscreen;
  private _motion: Motion;
  private _wake: ReturnType<typeof createWakeLock>;
  private _ui: ReturnType<typeof mountUi> | null = null;
  private _pending = new Set<(error: unknown) => void>();
  private _endings: (() => void)[] = [];
  private _over = false;

  /** Somebody wants the viewer to load wherever it is. */
  private _eager = false;
  /** Closed until the viewer is near the visible part of the page. */
  private _asleep: Gate | null = null;
  /** Closed until somebody starts a viewer that shows its preview only. */
  private _curtain: Gate | null = null;
  /** The preview, until there is something to see behind it. */
  private _still: HTMLImageElement | null = null;
  private _stillUrl: string | undefined;
  /** The image it belongs to. */
  private _posed: DrawnNode | null = null;

  /** The latest move that was asked for, for another try and for what is said about it. */
  private _goal: Goal | null = null;
  /** A call that has not led to a move yet. */
  private _asked: Goal | null = null;
  /** The move under way, and whether its image is the current one already. */
  private _move: NavigateEvent | null = null;
  private _entered = false;
  /** The image before the current one. */
  private _former: ImageNode | null = null;
  /** The image of a provider that was replaced, until it is known whether the new one has it too. */
  private _kept: ImageNode | null = null;
  /** What is to become of it, as soon as nothing else is on its way. */
  private _verdict: (() => void) | null = null;
  /** `ready` has been sent. */
  private _begun = false;
  /** What there is no WebGL for, or no longer. */
  private _static = false;
  /** Events that wait for `ready` or for the end of the move. */
  private _early: (() => void)[] = [];

  private _playback!: PlaybackState;
  /** As it was told last. */
  private _quality: QualityState = { quality: 'auto', hd: true };
  /** How much of it the visitor has heard: 1 that HD is off, 2 also that it is on again. */
  private _told = 0;
  /** The pitch a panorama opens with at the present size, and the field of view it is meant for. */
  private _rest = 0;
  private _restFov = 100;
  /** How the photo on screen was fitted: another value of the option counts for the next one. */
  private _fit: ViewerOptions['photoFit'];
  /** What the interface leaves for the arrows on the road. */
  private _room: Room | null = null;
  /** The view follows the device, and the next change of it comes from there. */
  private _swung = false;
  /** Whether a host shows the viewer in fullscreen on its behalf. */
  private _handed = false;
  /** Name of the contributor, as far as the host has given one. */
  private _name: string | null | undefined;
  /** What was sent to be blurred: the interface may come and go. */
  private _blurred: UiHost['blurred'] = new Map();
  /** Tells the interface that the attribution or the poster state has changed. */
  private _changed: () => void = () => {};
  /** Shows a few words for a moment. */
  private _noted: (text: string) => void = () => {};

  constructor(options: ViewerOptions) {
    try {
      const { image, target, start = 'auto', poseCorrections, provider } = options ?? {};
      for (const first of [image, target]) if (first !== undefined) readTarget(first);
      const { host, root, stage, window: win } = (this._frame = createFrame(options ?? {}));
      this._window = win;
      this.element = host;
      this._options = { ...options, poseCorrections: copies(poseCorrections) };
      this._translate();
      const core = (this.core = this._core = new CoreViewer({ ...this._options, container: stage, ...this._coreOptions() }));
      const parts = (this._parts = internals(core));
      let rest: Timeout | undefined;
      const settle = (): void => {
        rest = undefined;
        this._viewed({ ...core.getView(), reason: 'motion', moving: false });
      };
      this._full = createFullscreen(win, host, root, () => this._label(), (active, mode) => this._emit('fullscreen', { active, mode }));
      this._motion = createMotion(
        win,
        () => core.getView(),
        (look) => {
          const { bearing, pitch } = core.getView();
          void core.setView(look);
          const now = core.getView();
          if (now.bearing === bearing && now.pitch === pitch) return;
          this._swung = true;
          // The frames may be farther apart than the readings.
          rest?.restart();
        },
        (active) => this._emit('motion', { active }),
      );
      this._wake = createWakeLock(win);
      parts.loader.onHd(() => this._graded());
      this._use(provider);

      for (const type of ['overlayclick', 'gesturehint', 'resize'] as const) core.on(type, (event) => this._emit(type, event as never));
      core.on('renderer', (event) => {
        this._static = event.state === 'static';
        this._pass('renderer', event, !this._begun);
        this._graded();
      });
      core.on('error', (error) => this._pass('error', error, !this._begun || (error.fatal && !!this._move)));
      core.on('load', (event) => {
        this._unveil();
        // The tiles can be faster than the end of the move.
        this._pass('load', event, event.stage === 'sharp' && this._entered);
      });
      this._endings.push(() => rest?.stop());
      core.on('view', (event) => {
        this._nav.viewChanged();
        rest?.stop();
        const isSwung = this._swung && event.reason === 'api';
        this._swung = false;
        // Nobody says when a device has come to rest.
        rest = isSwung ? startTimeout(REST, settle, win) : undefined;
        this._viewed(isSwung ? { ...event, reason: 'motion', moving: true } : event);
      });
      core.on('resize', () => this._level());
      core.on('sceneclick', (event) => this._nav.press(event));
      core.on('groundmarkerclick', ({ marker, source }) => void this._task(() => this._nav.follow(marker, source === 'pointer' ? 'marker' : 'keyboard')));
      parts.onPair(() => this._nav.dropPress());
      parts.onHover((point) => this._nav.groundHover(point && core.unproject(point)));
      for (const query of ['(prefers-color-scheme: dark)', '(forced-colors: active)']) this._endings.push(watchMedia(win, query, () => this.refreshTheme()));

      this._graded();

      const relabel = (): void => this.setOptions({ locale: this._options.locale });
      win.addEventListener(LANGUAGE_ADDED, relabel);
      this._endings.push(() => win.removeEventListener(LANGUAGE_ADDED, relabel));

      if (start === 'poster') this._curtain = createGate();
      this._dress();
      // After the interface, which closes what it has open first.
      core.on('keyaction', ({ action, originalEvent }) => this._key(action, originalEvent));

      this._eager = start === 'eager';
      if (!this._eager) {
        this._asleep = createGate();
        this._endings.push(whenNear(win, host, () => this._awake()));
      }

      this.ready = core.ready.then(() => {
        if (this._over) return;
        const capabilities = this.getCapabilities();
        this._begun = true;
        this._emit('ready', { renderer: capabilities.webgl2 ? 'webgl2' : 'static', capabilities });
        this._release();
        const first = image ?? target;
        // Unless somebody has asked for another image by now.
        if (first !== undefined && !this._move && !this.getImage()) void this._go(first, {}, 'init');
      });
    } catch (error) {
      this.destroy();
      throw isViewerError(error) && error.code === 'invalid_options' ? error : viewerError('invalid_options', String(error), { cause: error });
    }
  }

  get provider(): ImageryProvider {
    return this._provider;
  }

  start(): void {
    this._eager = true;
    this._awake();
    this._curtain?.open();
    this._curtain = null;
    this._parts.hurry();
    this._changed();
  }

  moveTo(target: MoveTarget, options?: MoveOptions): Promise<ImageNode> {
    return this._go(target, options, 'api');
  }

  step(direction: StepDirection, options?: MoveOptions): Promise<ImageNode | null> {
    return this._task(() => this._nav.step(direction, options));
  }

  getImage(): ImageNode | null {
    return this._nav.getImage() ?? this._kept;
  }

  getLinks(): NavLink[] | null {
    return this._nav.getLinks();
  }

  getAlternates(): Alternates | null {
    return this._nav.getAlternates();
  }

  getSequence(): Promise<SequenceFrames | null> {
    return this._task(() => this._nav.getSequence());
  }

  getView(): ViewState {
    return this._core.getView();
  }

  setView(view: ViewTarget, options?: AnimationOptions): Promise<void> {
    return this._core.setView(view, options);
  }

  lookAt(lngLat: LngLat, options?: AnimationOptions): Promise<PoseTier> {
    return this._task(async () => {
      if (!isPlace(lngLat)) throw new ViewerError('invalid_target', 'A place is a longitude and a latitude');
      const image = this.getImage();
      if (!image) throw new ViewerError('not_ready', 'There is no image yet');
      const { tier } = image.pose;
      if (tier === 'none') throw viewerError('pose_insufficient', 'The direction of this image is not known', { imageId: image.id });
      await this._core.setView({ bearing: bearingBetween(image.lngLat, lngLat) }, options);
      return tier;
    });
  }

  zoomIn(): void {
    this._zoom(ZOOM_STEP);
  }

  zoomOut(): void {
    this._zoom(1 / ZOOM_STEP);
  }

  project(position: OverlayPosition): ScreenPoint | null {
    return this._core.project(position);
  }

  unproject(point: ScreenPoint): Unprojected | null {
    return this._core.unproject(point);
  }

  play(options?: PlayOptions): void {
    this._nav.play(options);
  }

  pause(): void {
    this._nav.pause();
  }

  getPlayback(): PlaybackState {
    return { ...this._playback };
  }

  getQuality(): QualityState {
    return { ...this._quality };
  }

  addOverlay<T extends Overlay>(overlay: T): T {
    if (this._over) return overlay;
    this._core.addOverlay(overlay);
    const provider = this._provider;
    (overlay as unknown as SceneItem).attach?.({
      remove: (item) => this.removeOverlay(item.id),
      invalidate: () => this._parts.renderer.invalidate(),
      setView: (view, options) => this.setView(view, options),
      ...(provider.getDetections && {
        getDetections: async (id, options) => {
          try {
            return await provider.getDetections!(id, options);
          } catch (error) {
            if (!isAborted(error)) this._emit('error', asViewerError(error, 'provider_error', { imageId: id }));
            throw error;
          }
        },
      }),
    });
    return overlay;
  }

  removeOverlay(overlay: Overlay | string): void {
    this._core.removeOverlay(overlay);
  }

  setPoseCorrection(correction: PoseCorrection): void {
    this._correct([...this.getPoseCorrections().filter((one) => !isSame(one, correction)), { ...correction }]);
  }

  removePoseCorrection(match: { sequenceId?: string; imageId?: ImageId }): void {
    this._correct(this.getPoseCorrections().filter((one) => !isSame(one, match)));
  }

  getPoseCorrections(): PoseCorrection[] {
    return copies(this._options.poseCorrections);
  }

  setMotion(active: boolean): Promise<boolean> {
    return this._task(() => this._motion.set(active));
  }

  setFullscreen(active: boolean): Promise<void> {
    return this._task(() => {
      const { onFullscreen } = this._options;
      if (!onFullscreen && !this._handed) return this._full.set(active);
      this._hand(active, onFullscreen);
      return undefined;
    });
  }

  /** The host begins or ends to show the viewer in fullscreen on its behalf: when it is asked to, or by itself. */
  private _hand(active: boolean, ask?: (active: boolean) => void): void {
    if (active === this._handed) return;
    this._handed = active;
    attempt(() => ask?.(active));
    this._emit('fullscreen', { active, mode: 'native' });
  }

  getCapabilities(): Capabilities {
    const { _window: win, _options: options, _provider: provider } = this;
    const webgl2 = !this._static && hasWebgl2(win);
    return {
      webgl2,
      fullscreen: options.onFullscreen ? 'native' : fullscreenWay(win),
      motion: motionWay(win),
      share: options.onShare ? 'native' : shareWay(win),
      report: !!options.onReport || provider.capabilities.report,
      blur: webgl2 && (!!options.onBlurRequest || (provider.capabilities.blur && !!provider.requestBlur)),
      detections: webgl2 && provider.capabilities.detections && !!provider.getDetections,
      popups: canOpen(win),
    };
  }

  getKeyMap(): Record<KeyAction, string[] | false> {
    return this._core.getKeyMap();
  }

  getState(): ViewerState {
    const image = this.getImage();
    const { bearing, pitch, fov } = this.getView();
    const { id = null, position = null, count = null } = image?.sequence ?? {};
    return {
      imageId: image && image.id,
      bearing,
      pitch,
      fov,
      lngLat: image && [...image.lngLat],
      sequenceId: id,
      position,
      count,
      playing: this._playback.state === 'playing',
      fullscreen: this._handed || this._full.active,
      motion: this._motion.active,
    };
  }

  getPermalink(baseUrl?: string): string {
    return permalink(this._window, this.getState(), baseUrl);
  }

  snapshot(options?: Omit<SnapshotOptions, 'attribution'>): Promise<Blob> {
    return this._task(() => this._core.snapshot({ ...options, attribution: this._attribution().text }));
  }

  share(options?: ShareOptions): Promise<'shared' | 'copied' | 'cancelled'> {
    return this._task(async () => {
      const { title = this._label(), text = this._attribution().text, snapshot } = options ?? {};
      const { onShare } = this._options;
      const payload = { url: this._link(), title, text };
      if (onShare) {
        attempt(() => onShare(payload));
        return 'shared';
      }
      const { File } = this._window;
      const picture = snapshot && this.getCapabilities().share === 'native' && (await this.snapshot().catch(() => null));
      const result = await shareLink(this._window, payload, picture ? [new File([picture], 'photo.jpg', { type: picture.type })] : undefined);
      if (result === 'copied') this._note(this._texts.text('Status.Copied'));
      return result;
    });
  }

  refreshTheme(): void {
    if (this._over) return;
    this._parts.stage.restyle();
    this._ui?.restyle();
  }

  setOptions(options: ViewerUpdatableOptions): void {
    if (this._over) return;
    const changed: Options = { ...options };
    for (const name of FIXED) delete changed[name];
    const has = (...names: (keyof ViewerOptions)[]): boolean => names.some((name) => name in changed);
    if (has('poseCorrections')) changed.poseCorrections = copies(changed.poseCorrections);
    Object.assign(this._options, changed);

    if (has('locale', 'lang', 'strings', 'units')) this._translate();
    this._core.setOptions({ ...changed, ...this._coreOptions() });
    if (has('provider') && changed.provider !== this._given) this._replace(changed.provider);
    else this._nav.refresh(changed);
    if (has('poseCorrections')) this._correct(changed.poseCorrections!);
    if (has('restPitch')) this._level();
    if (has('quality')) this._graded();
    if (has('contributorName')) this._credit();
    if ('isFullscreen' in changed) {
      // It may be a full screen of the viewer itself that is over.
      if (!changed.isFullscreen) void this._full.set(false);
      this._hand(!!changed.isFullscreen);
    }
    this._describe();
    // A function of the host or a listener may have ended the viewer.
    if (this._over) return;
    this._dress(changed);
    if (has('theme')) this.refreshTheme();
    this._changed();
  }

  resize(): void {
    this._core.resize();
  }

  focus(): void {
    this._core.focus();
  }

  /** Also ends a viewer that could not be built, with whatever there is of it. */
  destroy(): void {
    if (this._over) return;
    this._over = true;
    for (const end of this._endings) end();
    this._ui?.destroy();
    this._wake?.destroy();
    this._motion?.destroy();
    this._full?.destroy();
    this._nav?.destroy();
    this._core?.destroy();
    this._dispose();
    this._frame?.remove();
    for (const reject of [...this._pending]) reject(new ViewerError('destroyed'));
    this._events.emit('destroy', {});
    this._events.removeAll();
  }

  on<K extends keyof ViewerEventMap>(type: K, listener: (event: ViewerEventMap[K]) => void): () => void {
    return this._events.on(type, listener);
  }

  once<K extends keyof ViewerEventMap>(type: K, listener: (event: ViewerEventMap[K]) => void): () => void {
    return this._events.once(type, listener);
  }

  off<K extends keyof ViewerEventMap>(type: K, listener: (event: ViewerEventMap[K]) => void): void {
    this._events.off(type, listener);
  }

  // ---- Events and promises ----

  /** A promise that destroy() rejects, and that a caller may ignore. The work begins at once. */
  private _task<T>(work: () => T | Promise<T>): Promise<T> {
    const task = new Promise<T>((resolve, reject) => {
      if (this._over) throw new ViewerError('destroyed');
      const fail = (cause: unknown): void => {
        const error = asViewerError(cause, 'provider_error');
        this._pending.delete(fail);
        // Only the navigator of a former provider is gone.
        reject(error.code === 'destroyed' && !this._over ? new ViewerError('aborted', 'The provider was replaced') : error);
      };
      this._pending.add(fail);
      (async () => work())().then((value) => {
        this._pending.delete(fail);
        resolve(value);
      }, fail);
    });
    task.catch(() => {});
    return task;
  }

  private _emit<K extends keyof ViewerEventMap>(type: K, event: ViewerEventMap[K]): void {
    if (!this._over) this._events.emit(type, event);
  }

  /** Hands on an event of the engine, or keeps it if it `isEarly`. */
  private _pass<K extends 'renderer' | 'error' | 'load'>(type: K, event: ViewerEventMap[K], isEarly: boolean): void {
    if (isEarly) this._early.push(() => this._emit(type, event));
    else this._emit(type, event);
  }

  private _release(): void {
    const early = this._early;
    this._early = [];
    for (const send of early) send();
  }

  /** The navigator tells what it does. */
  private _heard<K extends keyof ViewerEventMap>(type: K, event: ViewerEventMap[K]): void {
    if (type === 'navigate') return this._moved(event as NavigateEvent);
    if (type === 'image') {
      const { image, previous } = event as ViewerEventMap['image'];
      this._entered = !!this._move;
      this._former = previous ?? this._kept;
      this._kept = null;
      this._credit();
      return this._emit('image', { image, previous: this._former });
    }
    if (type === 'playback') {
      const next = event as PlaybackState;
      const { state } = this._playback;
      this._playback = next;
      this._wake.want(next.state === 'playing');
      if (state !== next.state) {
        if (next.state === 'ended') this._note(this._texts.text('Status.End'));
        else this._say(this._texts.text(next.state === 'playing' ? 'Status.Playing' : 'Status.Paused'));
      }
    }
    this._emit(type, event);
  }

  private _moved(event: NavigateEvent): void {
    const { phase, cause, error, from, to } = event;
    this._entered = false;
    this._move = phase === 'start' ? event : null;
    if (phase === 'start') {
      if (this._asked) this._goal = this._asked;
      // A press or a step names an image that nobody has asked for by a call.
      else if (to !== null && to !== this._kept?.id) this._goal = { target: to, options: {} };
    }
    this._emit('navigate', event);
    if (phase === 'start') return;
    this._release();
    // Another move may begin at once.
    void Promise.resolve().then(() => this._judge());
    const image = this.getImage();
    if (error) this._say(errorText(this._texts, error, this._goal?.target));
    else if (image && from !== null && from !== image.id && cause !== 'playback') this._say(moveText(this._texts, this._former, image));
  }

  /** Through the live region. */
  private _say(message: string | null): void {
    if (message) this._core.announce(message);
  }

  /** Also for the eyes. */
  private _note(text: string | null): void {
    this._say(text);
    this._noted(text ?? '');
  }

  /** Tells what the option and the connection come to, if that has changed. */
  private _graded(): void {
    const { quality = 'auto' } = this._options;
    const { webgl2 } = this.getCapabilities();
    const hd = webgl2 && this._parts.loader.hd;
    const last = this._quality;
    if (quality === last.quality && hd === last.hd) return;
    this._quality = { quality, hd };
    this._emit('quality', this.getQuality());
    // A choice needs no words, and neither does what the first photo comes with. The button shows the state, so a
    // connection that comes and goes is told of once.
    if (quality !== last.quality || !this.getImage() || this._move?.from === null) this._told = 0;
    else if (webgl2 && this._told === Number(hd)) {
      this._told++;
      this._note(this._texts.text(hd ? 'Hint.HdOn' : 'Hint.HdOff'));
    }
  }

  /** Tells everybody about a failure that no move goes with. */
  private _report(error: ViewerErrorType): void {
    this._emit('error', error);
    this._say(errorText(this._texts, error));
  }

  // ---- Images ----

  private _go(target: MoveTarget, options: MoveOptions | undefined, cause: Cause): Promise<ImageNode> {
    return this._task(() => {
      this._asked = { target, options: options ?? {} };
      try {
        return this._nav.moveTo(target, options, cause);
      } finally {
        this._asked = null;
      }
    });
  }

  private _step(direction: StepDirection, options: MoveOptions, cause: Cause): Promise<ImageNode | null> {
    const step = this._task(() => this._nav.step(direction, options, cause));
    // Nothing else tells somebody who cannot see that the way ends here.
    step.then((image) => image || this._note(this._texts.text(this.getImage() && !this.getLinks() ? 'Error.Network' : 'Go.None')), () => {});
    return step;
  }

  private _awake(): void {
    this._asleep?.open();
    this._asleep = null;
  }

  private _navHost(): NavHost {
    const core = this._core;
    return {
      window: this._window,
      asleep: () => this._asleep?.promise,
      show: (node, options) => this._show(node, options),
      getImage: () => core.getImage() ?? this._posed,
      preload: (node, options) => this._behind(() => core.preload(node, options), options?.signal),
      room: () => {
        const { renderer, loader } = this._parts;
        const decoded = budgetOf(renderer.deviceClass).bases - 1;
        return [Math.max(decoded, loader.room()), decoded];
      },
      getView: () => core.getView(),
      getPlace: (image) => {
        const view = image.camera.projection === 'perspective' ? { pitch: core.getImage()?.pose?.pitch } : { pitch: this._rest, fov: this._restFov };
        return arrowPlace(core.getView(), this._room, image, view, this._fit);
      },
      setGroundMarkers: (markers) => core.setGroundMarkers(markers),
      setGroundCursor: (cursor) => core.setGroundCursor(cursor && { ...cursor, label: this._texts.distance(cursor.distance) }),
      setBusy: (busy) => this._parts.loader.holdTiles(busy),
      format: (key, values) => this._format(key, values),
      distance: (metres) => this._texts.distance(metres),
      stayed: () => this._ui?.forgive(),
      lost: (error) => this._note(errorText(this._texts, error)),
      emit: (type, event) => this._heard(type, event),
    };
  }

  private _show(node: DrawnNode, options: NavShowOptions): Promise<void> {
    if (this._curtain) {
      this._preview(node);
      if (node.camera && node.source) options.onEnter?.();
    }
    return this._behind(() => this._draw(node, options), options.signal);
  }

  /** Runs what needs more than a preview, once somebody has started the viewer. */
  private _behind(run: () => Promise<void>, signal?: AbortSignal): Promise<void> {
    const { _curtain: curtain, _nav: nav } = this;
    if (!curtain) return run();
    return new Promise<void>((resolve, reject) => {
      void curtain.promise.then(resolve);
      signal?.addEventListener('abort', () => reject(new ViewerError('aborted')));
    }).then(() => {
      if (nav !== this._nav) throw new ViewerError('aborted');
      return run();
    });
  }

  private _draw(node: DrawnNode, { onEnter, ...options }: NavShowOptions): Promise<void> {
    const core = this._core;
    // What was asked for before the first image counts for that one.
    if (!core.getImage()) this._restFov = core.getView().fov;
    else if (options.keepView === false) this._restFov = 100;
    this._rest = this._restPitch();
    const fit = core.getImage()?.id === node.id ? this._fit : this._options.photoFit;
    // On the way to another photo a blurred place would show again.
    const isBlurred = [node, this.getImage()].some((image) => this._blurred.has(image?.id));
    return core.show({ ...node, description: this._text(node) }, {
      ...options,
      ...(isBlurred && { transition: 'cut' }),
      onEnter: () => {
        this._fit = fit;
        onEnter?.();
      },
      eager: this._eager,
      home: (camera) => {
        if (camera.projection === 'perspective') return { fov: photoFov(core.getView(), camera, fit) };
        // More may be known about it by now.
        const image = this.getImage();
        const { tier, travelBearing } = (image?.id === node.id ? image : node).pose;
        return { pitch: this._rest, ...(tier !== 'none' && travelBearing !== null && { bearing: travelBearing }) };
      },
    } as Parameters<CoreViewer['show']>[1]);
  }

  /** A flat picture that stands for an image nobody has started yet. */
  private _preview(node: DrawnNode): void {
    this._posed = node;
    const { source, previewUrl } = node;
    const url = source?.poster ?? previewUrl;
    const still = (this._still ??= this._window.document.createElement('img'));
    still.setAttribute('part', 'poster');
    still.alt = this._text(node);
    Object.assign(still.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', objectFit: 'cover' });
    // The image may only be known better by now.
    if (url && url === this._stillUrl) return;
    this._stillUrl = url;
    const show = (): void => this._frame.stage.append(still);
    const fail = (): void => {
      if (this._still !== still) return;
      this._unveil();
      if (this._curtain) this._report(viewerError('image_unavailable', 'The preview does not load', { imageId: node.id }));
    };
    if (!url) {
      still.removeAttribute('src');
      return show();
    }
    try {
      this._parts.loader.queue(source ? node : { url }, (request) => {
        // Nobody may want it any more by the time it is its turn.
        if (this._over || this._still !== still || this._stillUrl !== url) return;
        still.crossOrigin = request.credentials === 'include' ? 'use-credentials' : 'anonymous';
        still.src = request.url;
        // Without a picture it would show its text.
        show();
        return new Promise((resolve) => {
          still.addEventListener('load', resolve);
          still.addEventListener('error', resolve);
        });
      });
      still.onerror = fail;
    } catch {
      fail();
    }
  }

  /** Takes the preview away. */
  private _unveil(): void {
    this._still?.remove();
    this._still = null;
    this._stillUrl = undefined;
  }

  // ---- The provider ----

  private _use(provider: ImageryProvider | undefined): void {
    this._given = provider;
    // Its timers and its requests belong to the window of the viewer.
    const create = mapilio as (options: object, scope: Scope) => ImageryProvider;
    const wrap = withClientGraph as (provider: ImageryProvider, scope: Scope) => ImageryProvider;
    const used = provider ?? create({}, this._window);
    this._provider = used.capabilities.links === 'client' && !used.getLinks ? wrap(used, this._window) : used;
    this._nav = createNavigator(this._navHost(), this._provider, this._options);
    this._playback = this._nav.getPlayback();
  }

  /** Ends the provider if it is one of our own. */
  private _dispose(): void {
    if (!this._given) this._provider?.destroy?.();
  }

  private _replace(provider: ImageryProvider | undefined): void {
    const image = this.getImage();
    const former = this._nav;
    former.pause();
    if (this._over || former !== this._nav) return;
    former.destroy();
    this._dispose();
    this._core.setGroundMarkers([]);
    this._kept = image;
    this._verdict = null;
    if (image) this._goal = { target: image.id, options: { keepView: true } };
    this._use(provider);
    if (this._move) this._moved({ ...this._move, phase: 'cancel', error: new ViewerError('aborted', 'The provider was replaced') });
    // Detections come from the provider.
    for (const item of this._parts.overlays()) if (item.order === 2) this.addOverlay(item as unknown as Overlay);
    if (!image) return;

    const nav = this._nav;
    const decide = (verdict: () => void): void => {
      if (nav !== this._nav) return;
      this._verdict = verdict;
      this._judge();
    };
    const keep = (): void => {
      const move = this._task(() => nav.moveTo(image.id, { keepView: true }));
      // The navigator tells why, unless somebody was faster. That move may fail as well.
      move.catch((error) => decide(isAborted(error) ? keep : drop));
    };
    const drop = (): void => {
      this._kept = this._posed = null;
      this._unveil();
      this._parts.clear();
      this._credit();
    };
    this._task(() => this._provider.getImage(image.id)).then(
      () => decide(keep),
      (error: ViewerErrorType) =>
        decide(() => {
          drop();
          if (!UNKNOWN.test(error.code)) this._report(error);
        }),
    );
  }

  /** Decides about the image of a former provider, unless a move is about to replace it. */
  private _judge(): void {
    const verdict = this._verdict;
    if (this._over || this._move || !this._kept || !verdict) return;
    this._verdict = null;
    verdict();
  }

  private _request(url: string, kind: Parameters<TransformRequest>[1]): RequestParameters {
    const own = parametersOf(this._provider.transformRequest?.(url, kind), url);
    return { ...own, ...parametersOf(this._options.transformRequest?.(own.url, kind), own.url) };
  }

  // ---- The view ----

  private _zoom(factor: number): void {
    const core = this._core;
    // The view the first image will open with.
    if (!core.getImage()) void this.setView({ fov: core.getView().fov * factor });
    else if (factor < 1) core.zoomIn();
    else core.zoomOut();
  }

  private _restPitch(): number {
    const { restPitch: given } = this._options;
    return Number.isFinite(given) ? (given as number) : restPitch(this._core.getView(), this._restFov);
  }

  /** Brings a panorama back to its resting pitch in a frame of another shape, unless somebody has tilted it. */
  private _level(): void {
    const { pitch } = this._core.getView();
    const former = this._rest;
    const next = (this._rest = this._restPitch());
    if (pitch === former && next !== former && this._core.getImage()?.camera?.projection === 'equirectangular') void this._core.setView({ pitch: next });
  }

  private _correct(corrections: PoseCorrection[]): void {
    if (this._over) return;
    this._options.poseCorrections = corrections;
    this._nav.setPoseCorrections(corrections);
  }

  private _key(action: KeyAction, event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    const direction = STEPS[action];
    if (direction) void this._step(direction, {}, 'keyboard');
    else if (action === 'togglePlay') this._playback.state === 'playing' ? this.pause() : this.play();
    else if (action === 'escape' && this.getState().fullscreen) void this.setFullscreen(false);
    else return;
    event.preventDefault();
  }

  // ---- Texts ----

  private _translate(): void {
    const { locale, lang, strings, units } = this._options;
    const { element } = this;
    const page = (element.closest('[lang]') ?? element.ownerDocument.documentElement).getAttribute('lang');
    // The language scripts of the page leave their tables there.
    const { mapilio: shared } = this._window as { mapilio?: { locales?: I18nOptions['catalogues'] } };
    this._texts = createI18n({ locale: locale ?? lang ?? page, catalogues: { ...shared?.locales, en }, strings, units });
    this._frame.stage.lang = this._texts.lang;
  }

  private _format(key: TextKey, { distance, ...values }: Record<string, string | number> = {}): string {
    return this._texts.text(key, { ...values, ...(distance !== undefined && { distance: this._texts.distance(+distance) }) });
  }

  private _label(): string {
    return this._options.label ?? this._texts.text('Viewer.Label');
  }

  /** What the engine is given in place of the option of that name. */
  private _coreOptions(): { label: string; transformRequest: TransformRequest } {
    return { label: this._label(), transformRequest: (url, kind) => this._request(url, kind) };
  }

  /** The text alternative of an image. The host is asked about those that are known in full. */
  private _text(image: DrawnNode | ImageNode, bearing = image.pose.bearing ?? 0): string {
    const own = image.camera && image.source && attempt(() => this._options.describe?.(image as ImageNode));
    return own ?? image.description ?? imageText(this._texts, image, bearing);
  }

  private _viewed(event: ViewEvent): void {
    if (!event.moving) this._describe();
    const image = this.getImage();
    this._emit('view', { ...event, imageId: image && image.id, lngLat: image && [...image.lngLat] });
  }

  private _describe(): void {
    const image = this.getImage();
    if (image) this._parts.stage.setLabel(this._label(), this._text(image, this._core.getView().bearing));
  }

  private _attribution(): Attribution {
    return attributionOf(this.getImage(), this._provider.attribution, this._page(), this._texts, this._name);
  }

  /** Asks the host who made the image, where the image does not say so. */
  private _credit(): void {
    if (this._over) return;
    const image = this.getImage();
    const { contributorName } = this._options;
    this._name = null;
    this._changed();
    if (!image || image.contributor?.name || !contributorName) return;
    Promise.resolve(attempt(() => contributorName(image))).then((name) => {
      if (this._over || this.getImage()?.id !== image.id || contributorName !== this._options.contributorName) return;
      this._name = name;
      this._changed();
    }, console.error);
  }

  /** The page that the provider has for the image. */
  private _page(): string | null | undefined {
    const image = this.getImage();
    return image && attempt(() => this._provider.permalink?.(image, this.getView()));
  }

  /** The address that is shared. */
  private _link(): string {
    return attempt(() => this._options.shareUrl?.(this.getState())) ?? this._page() ?? this.getPermalink();
  }

  // ---- The interface ----

  /** Mounts the interface, tells it what has changed, or takes it away. */
  private _dress(changed?: ViewerUpdatableOptions): void {
    if (this._options.ui === 'none') {
      this._ui?.destroy();
      this._ui = null;
    } else if (this._ui) this._ui.update(changed!);
    else this._ui = mountUi(this, this._frame.root, this._options, this._uiHost());
  }

  private _uiHost(): UiHost {
    return {
      texts: () => this._texts,
      waiting: () => !!this._curtain,
      attribution: () => this._attribution(),
      canPlay: () => this._nav.canPlay(),
      onChange: (cb) => {
        this._changed = cb;
        return () => void (this._changed = () => {});
      },
      onNote: (cb) => {
        this._noted = cb;
        return () => void (this._noted = () => {});
      },
      onGround: (pitch) => {
        const image = this.getImage();
        return !!image && (groundDistance(image, pitch) ?? Infinity) <= SIGHT;
      },
      createDetections: () => new DetectionsLayer(),
      errorText: (error) => errorText(this._texts, error, this._goal?.target),
      retry: () => {
        if (this._goal) void this._go(this._goal.target, this._goal.options, 'control');
      },
      moveTo: (target, options, cause) => this._go(target, options, cause),
      step: (direction, options, cause) => this._step(direction, options, cause),
      setRoom: (room) => {
        this._room = room;
        this._parts.stage.setRoom(room);
        // It has a say in where the arrows lie, and so in where they lead.
        this._nav.viewChanged();
      },
      open: (link) => this._open(link),
      report: () => {
        const image = this.getImage();
        const { onReport } = this._options;
        if (!image) return;
        if (onReport) attempt(() => onReport({ image, view: this.getView(), permalink: this._link() }));
        else this._open({ url: this._provider.reportUrl?.(image) ?? '', kind: 'report' });
      },
      seize: (take) => this._parts.seize(take),
      imagePoint: (point) => this._parts.imagePoint(point),
      readPixels: (width, height) => this._parts.renderer.readPixels(width, height),
      blurred: this._blurred,
      requestBlur: async (areas) => {
        const image = this.getImage()!;
        const request = { image, areas, view: this.getView(), permalink: this._link() };
        const { onBlurRequest } = this._options;
        try {
          await (onBlurRequest ? onBlurRequest(request) : this._provider.requestBlur!(request));
        } catch (error) {
          this._emit('error', asViewerError(error, 'provider_error', { imageId: image.id }));
          throw error;
        }
      },
    };
  }

  private _open(link: LinkRequest): void {
    const { onLink } = this._options;
    if (!isLink(link.url)) return;
    if (onLink) attempt(() => onLink(link));
    else this._window.open(link.url, '_blank', 'noopener');
  }
}
