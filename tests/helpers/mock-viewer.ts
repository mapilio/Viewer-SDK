// A viewer without an engine: every member of the public Viewer, its events and its promises, over the images of
// mock-world.ts. Nothing is drawn and nothing is requested.
//
//   const viewer = new MockViewer({ image: 900000010 });
//   viewer.mock.failNext('image_not_found');            the next move fails
//   viewer.mock.hold('base');                           every move stops before its base image ...
//   viewer.mock.release('base');                        ... and goes on
//   const { Viewer, instances } = mockViewerClass();    for code that constructs its viewer itself
//
// tests/browser/viewer/behaviour.spec.ts runs one script against this viewer and the default one.

import { keyMap } from '../../src/core/input/keyboard.ts';
import { en } from '../../src/locales/en.ts';
import { lerpBearing, signedDiff, wrap360 } from '../../src/shared/angles.ts';
import { isViewerError, viewerError } from '../../src/shared/errors.ts';
import { createI18n } from '../../src/shared/i18n.ts';
import type { I18n, TextKey } from '../../src/shared/i18n.ts';
import { bearingBetween } from '../../src/shared/local.ts';
import type { ViewerErrorDetails } from '../../src/shared/errors.ts';
import type { ViewerWindow } from '../../src/shared/env.ts';
import { readTarget } from '../../src/nav/target.ts';
import { DetectionsLayer } from '../../src/overlays/detections.ts';
import type { Attribution, UiHost } from '../../src/ui/internal.ts';
import { attempt } from '../../src/shared/attempt.ts';
import { attributionOf } from '../../src/viewer/attribution.ts';
import { photoFov, restPitch } from '../../src/viewer/rest.ts';
import { permalink } from '../../src/viewer/share.ts';
import { errorText } from '../../src/viewer/texts.ts';
import type {
  Alternates,
  AnimationOptions,
  Capabilities,
  CoreEventMap,
  CoreHandle,
  ErrorCode,
  ImageId,
  ImageNode,
  ImageryProvider,
  KeyAction,
  LngLat,
  LoadEvent,
  MoveOptions,
  MoveTarget,
  NavigateEvent,
  NavLink,
  Overlay,
  OverlayPosition,
  PlaybackState,
  PlayOptions,
  Pose,
  PoseCorrection,
  PoseTier,
  ProviderNode,
  QualityState,
  ScreenPoint,
  SequenceFrames,
  ShareOptions,
  SharePayload,
  SnapshotOptions,
  StepDirection,
  Unprojected,
  Unsubscribe,
  View,
  Viewer,
  ViewerConstructor,
  ViewerError,
  ViewerEventMap,
  ViewerOptions,
  ViewerState,
  ViewerUpdatableOptions,
  ViewEvent,
  ViewState,
  ViewTarget,
} from '../../src/types/index.ts';
import type { ClockWindow } from './clock.ts';
import { aim, centreOf, confine, fovLimits, fromScreen, openingFov, toImage, toScreen, viewState, yawOf } from './mock-view.ts';
import type { Scene } from './mock-view.ts';
import { mockProvider, townWorld, worldOf } from './mock-world.ts';
import type { MockWorld } from './mock-world.ts';

export type MockStage = 'resolve' | 'preview' | 'links' | 'alternates' | 'sequence' | 'base' | 'sharp';

export type MockWindow = Pick<ClockWindow, 'setTimeout' | 'clearTimeout' | 'performance'> &
  Partial<Pick<ClockWindow, 'requestAnimationFrame' | 'cancelAnimationFrame'>>;

export interface MockSetup {
  /** Default: the world of the provider when `mockProvider` made it, else the whole town. */
  world?: MockWorld;
  /** Default: everything a viewer can have. */
  capabilities?: Partial<Capabilities>;
  /** Milliseconds a stage takes. Default 0. */
  delays?: Partial<Record<MockStage, number>>;
  /** Size in CSS pixels. Default: that of the host element, or 960x540 where it has none. */
  size?: { width: number; height: number };
  pixelRatio?: number;
  /** False: far down the page, so that nothing loads until `mock.appear()` or `start()`. */
  visible?: boolean;
  reducedMotion?: boolean;
  /** Where timers and frames come from. Default: the window of the host element. */
  window?: MockWindow;
}

export interface MockCall {
  /** Name of the method; `core.` stands before one of `viewer.core`. */
  method: string;
  args: readonly unknown[];
}

export type MockEvent = { [K in keyof ViewerEventMap]: { type: K; event: ViewerEventMap[K] } }[keyof ViewerEventMap];

export interface MockFailure extends ViewerErrorDetails {
  /** Default 'resolve': the current image stays. At 'base' the new image is already the current one. */
  stage?: 'resolve' | 'preview' | 'base';
  message?: string;
}

export interface MockControls {
  readonly calls: readonly MockCall[];
  callsTo(method: string): (readonly unknown[])[];
  readonly events: readonly MockEvent[];
  clear(): void;
  readonly options: Readonly<ViewerOptions>;
  readonly overlays: readonly Overlay[];
  readonly announcements: readonly string[];
  readonly shared: readonly SharePayload[];
  readonly destroyed: boolean;
  readonly uiHost: UiHost;

  delay(stage: MockStage, ms: number): void;
  hold(stage: MockStage): void;
  release(stage: MockStage): void;
  /** Several calls make a queue. */
  failNext(code: ErrorCode, failure?: MockFailure): void;
  setCapabilities(capabilities: Partial<Capabilities>): void;
  /** What the visitor answers when motion needs permission. Default: yes. */
  allowMotion(allowed: boolean): void;
  dismissNextShare(): void;

  /** Delivers an event without changing the state of the viewer. */
  emit<K extends keyof ViewerEventMap>(type: K, event: ViewerEventMap[K]): void;
  emitCore<K extends keyof CoreEventMap>(type: K, event: CoreEventMap[K]): void;
  /** A move that something other than the API asks for: a marker, a click, a control. */
  move(target: MoveTarget, cause: NavigateEvent['cause'], options?: MoveOptions): Promise<ImageNode>;
  look(view: ViewTarget, moving?: boolean): void;
  press(action: KeyAction): void;
  setSize(width: number, height: number): void;
  appear(): void;
  setLinks(links: NavLink[]): void;
  /** The connection gets worse or better. */
  setConnection(good: boolean): void;
}

type Listener<T> = (event: T) => void;

interface Move {
  target: Target;
  options: MoveOptions;
  cause: NavigateEvent['cause'];
  from: ImageId | null;
  to: ImageId | null;
  promise: Promise<ImageNode>;
  resolve(image: ImageNode): void;
  reject(error: ViewerError): void;
  over: boolean;
  release(): void;
}

interface Target {
  id: ImageId | null;
  find(world: MockWorld): ImageId | null;
  missing: ErrorCode;
}

const DEFAULT_SIZE = { width: 960, height: 540 };
const TURN_STEP = 15;
const ZOOM_STEP = 0.7;
const PAGE_URL = 'https://host.example.invalid/';

const CAPABILITIES: Omit<Capabilities, 'report' | 'blur' | 'detections'> = { webgl2: true, fullscreen: 'native', motion: 'available', share: 'native', popups: true };

/** Two internal options are for a frame whose host sees to fullscreen. */
type MockOptions = ViewerOptions & { onFullscreen?: ((active: boolean) => void) | undefined; isFullscreen?: boolean };

const FIXED = ['container', 'host', 'image', 'target', 'view', 'start', 'deviceClass', 'powerPreference'] as const;

/** The codes that the `error` event carries. Others only answer a caller. */
const EMITTED: readonly ErrorCode[] = [
  'webgl2_unavailable',
  'renderer_selftest_failed',
  'context_lost',
  'zero_size',
  'image_not_found',
  'image_unavailable',
  'image_timeout',
  'image_decode_failed',
  'image_route_degraded',
  'provider_error',
  'network',
  'timeout',
  'rate_limited',
  'local_network_blocked',
  'no_image_near',
];

const destroyedError = (): ViewerError => viewerError('destroyed', 'The viewer was destroyed');

let town: MockWorld | null = null;

class Bus<M> {
  private _entries: { type: keyof M; listener: Listener<never>; once: boolean }[] = [];
  private _closed = false;

  add<K extends keyof M>(type: K, listener: Listener<M[K]>, once: boolean): Unsubscribe {
    const entry = { type, listener: listener as Listener<never>, once };
    if (!this._closed) this._entries = [...this._entries, entry];
    return () => void (this._entries = this._entries.filter((e) => e !== entry));
  }

  remove<K extends keyof M>(type: K, listener: Listener<M[K]>): void {
    const at = this._entries.findIndex((e) => e.type === type && e.listener === (listener as Listener<never>));
    this._entries = this._entries.filter((_, i) => i !== at);
  }

  emit<K extends keyof M>(type: K, event: M[K]): void {
    for (const entry of this._entries) {
      if (this._closed) return;
      if (entry.type !== type) continue;
      if (entry.once) {
        if (!this._entries.includes(entry)) continue;
        this._entries = this._entries.filter((e) => e !== entry);
      }
      try {
        (entry.listener as unknown as Listener<M[K]>)(event);
      } catch (error) {
        console.error(error);
      }
    }
  }

  close(): void {
    this._closed = true;
    this._entries = [];
  }
}

export class MockViewer implements Viewer {
  readonly mock: MockControls;
  readonly core: CoreHandle;
  readonly ready: Promise<void>;
  // Without an initial value there is no such property until a document or a host gives one.
  declare readonly element: HTMLElement;

  readonly on: Viewer['on'] = (type, listener) => this._bus.add(type, listener, false);
  readonly once: Viewer['once'] = (type, listener) => this._bus.add(type, listener, true);
  readonly off: Viewer['off'] = (type, listener) => this._bus.remove(type, listener);

  private _bus = new Bus<ViewerEventMap>();
  private _coreBus = new Bus<CoreEventMap>();
  private _options: MockOptions;
  private _setup: MockSetup;
  private _window: MockWindow;
  private _world: MockWorld;
  private _provider: ImageryProvider;
  private _stage: HTMLElement | null = null;
  private _unmount: () => void = () => undefined;
  private _destroyed = false;
  private _cancels = new Set<() => void>();
  private _rejects = new Set<(error: ViewerError) => void>();

  private _calls: MockCall[] = [];
  private _events: MockEvent[] = [];
  private _overlays: Overlay[] = [];
  private _announcements: string[] = [];
  private _notes = new Set<(text: string) => void>();
  private _changes = new Set<() => void>();
  private _shared: SharePayload[] = [];

  private _capabilities: Partial<Capabilities>;
  private _delays: Partial<Record<MockStage, number>>;
  private _held = new Set<MockStage>();
  private _parked: { stage: MockStage; run(): void }[] = [];
  private _failures: { stage: MockStage; code: ErrorCode; message: string | undefined; details: ViewerErrorDetails }[] = [];
  private _motionAllowed = true;
  private _shareDismissed = false;

  private _started = false;
  private _visible: boolean;
  private _rendering = false;
  private _opened = false;

  private _image: ImageNode | null = null;
  private _links: NavLink[] | null = null;
  private _alternates: Alternates | null = null;
  private _sequence: SequenceFrames | null = null;
  private _sequenceWaits: ((frames: SequenceFrames | null) => void)[] = [];
  private _corrections: PoseCorrection[];
  private _moving: Move | null = null;
  private _tickets = 0;
  private _kept = false;
  private _verdict: (() => void) | null = null;
  /** Counts the images shown, so that late stages of an earlier one can be told apart. */
  private _entry = 0;

  private _size: { width: number; height: number };
  private _initial: ViewTarget;
  private _view: View;
  private _reason: ViewEvent['reason'] = 'api';
  private _cancelFrame: (() => void) | null = null;
  private _viewWaits: (() => void)[] = [];
  private _animation: { stop(error: ViewerError): void } | null = null;

  private _playback: PlaybackState;
  private _good = true;
  private _cancelStep: () => void = () => undefined;
  private _fullscreen = false;
  private _motion = false;
  private _rest = 0;
  private _openedFov = 0;
  private _goal: { target: MoveTarget; options: MoveOptions } | null = null;

  constructor(options: ViewerOptions = {}, setup: MockSetup = {}) {
    try {
      for (const first of [options.image, options.target]) if (first !== undefined) readTarget(first);
    } catch (cause) {
      throw viewerError('invalid_options', 'Invalid image or target', { cause });
    }
    if (!Object.values(options.view ?? {}).every((value) => value === undefined || Number.isFinite(value))) throw viewerError('invalid_options', 'Invalid view');
    const host = this._mount(options);
    this._options = { ...options };
    this._setup = setup;
    this._window = setup.window ?? host?.ownerDocument?.defaultView ?? (globalThis as unknown as MockWindow);
    this._world = setup.world ?? (options.provider && worldOf(options.provider)) ?? (town ??= townWorld());
    this._provider = options.provider ?? mockProvider(this._world);
    this._capabilities = { ...setup.capabilities };
    this._delays = { ...setup.delays };
    this._visible = setup.visible ?? true;
    this._corrections = (options.poseCorrections ?? []).map((correction) => ({ ...correction }));
    this._size = setup.size ?? this._measure();
    this._initial = { ...options.view };
    this._view = confine(this._scene(), aim(this._scene(), { bearing: 0, pitch: 0, fov: 100 }, this._initial));
    this._playback = { state: 'paused', speed: options.speed ?? 1, direction: 'forward', buffering: false };

    this.core = this._createCore();
    this.mock = this._createControls();
    this.ready = new Promise((resolve) => {
      const announce = (): void => {
        const capabilities = this._caps();
        this._emit('ready', { renderer: capabilities.webgl2 ? 'webgl2' : 'static', capabilities });
        resolve();
        const target = this._options.image ?? this._options.target;
        if (!this._destroyed && target !== undefined && !this._moving && !this._image) void this._move(target, {}, 'init');
      };
      const cancel = this._later(announce, 0);
      // It never rejects, and nobody should wait for it for ever.
      this._cancels.delete(cancel);
      this._cancels.add(() => {
        cancel();
        resolve();
      });
    });
  }

  get provider(): ImageryProvider {
    return this._provider;
  }

  start(): void {
    if (!this._called('start')) return;
    this._started = true;
    for (const tell of this._changes) tell();
    this._unpark();
  }

  moveTo(target: MoveTarget, options?: MoveOptions): Promise<ImageNode> {
    this._called('moveTo', target, options);
    return this._move(target, options, 'api');
  }

  step(direction: StepDirection, options?: MoveOptions): Promise<ImageNode | null> {
    this._called('step', direction, options);
    return this._step(direction, options, 'api');
  }

  getImage(): ImageNode | null {
    this._called('getImage');
    return this._image;
  }

  getLinks(): NavLink[] | null {
    this._called('getLinks');
    return structuredClone(this._links);
  }

  getAlternates(): Alternates | null {
    this._called('getAlternates');
    return structuredClone(this._alternates);
  }

  getSequence(): Promise<SequenceFrames | null> {
    this._called('getSequence');
    return this._task((resolve) => {
      if (!this._image?.sequence || this._sequence) resolve(structuredClone(this._sequence));
      else this._sequenceWaits.push(resolve);
    });
  }

  getView(): ViewState {
    this._called('getView');
    return this._viewState();
  }

  setView(view: ViewTarget, options?: AnimationOptions): Promise<void> {
    this._called('setView', view, options);
    return this._setView(view, options);
  }

  lookAt(lngLat: LngLat, options?: AnimationOptions): Promise<PoseTier> {
    this._called('lookAt', lngLat, options);
    return this._task((resolve, reject) => {
      const image = this._image;
      if (!isLngLat(lngLat)) reject(viewerError('invalid_target', 'lookAt takes [lng, lat]'));
      else if (!image) reject(viewerError('not_ready', 'There is no image yet'));
      else if (image.pose.tier === 'none') reject(viewerError('pose_insufficient', 'The direction of this image is unknown', { imageId: image.id }));
      else this._setView({ bearing: bearingBetween(image.lngLat, lngLat) }, options).then(() => resolve(image.pose.tier), reject);
    });
  }

  zoomIn(): void {
    if (this._called('zoomIn')) this._zoom(ZOOM_STEP);
  }

  zoomOut(): void {
    if (this._called('zoomOut')) this._zoom(1 / ZOOM_STEP);
  }

  project(position: OverlayPosition): ScreenPoint | null {
    this._called('project', position);
    return toScreen(this._scene(), this._view, position);
  }

  unproject(point: ScreenPoint): Unprojected | null {
    this._called('unproject', point);
    return fromScreen(this._scene(), this._view, point);
  }

  play(options?: PlayOptions): void {
    if (this._called('play', options)) this._play(options);
  }

  pause(): void {
    if (this._called('pause') && this._playback.state === 'playing') this._pause();
  }

  getPlayback(): PlaybackState {
    this._called('getPlayback');
    return { ...this._playback };
  }

  getQuality(): QualityState {
    this._called('getQuality');
    return this._quality();
  }

  addOverlay<T extends Overlay>(overlay: T): T {
    if (this._called('addOverlay', overlay)) this._addOverlay(overlay);
    return overlay;
  }

  removeOverlay(overlay: Overlay | string): void {
    if (this._called('removeOverlay', overlay)) this._removeOverlay(overlay);
  }

  setPoseCorrection(correction: PoseCorrection): void {
    if (!this._called('setPoseCorrection', correction)) return;
    const at = this._corrections.findIndex((known) => sameSubject(known, correction));
    if (at < 0) this._corrections.push({ ...correction });
    else this._corrections[at] = { ...correction };
    this._correct();
  }

  removePoseCorrection(match: { sequenceId?: string; imageId?: ImageId }): void {
    if (!this._called('removePoseCorrection', match)) return;
    this._corrections = this._corrections.filter((known) => !sameSubject(known, match));
    this._correct();
  }

  getPoseCorrections(): PoseCorrection[] {
    this._called('getPoseCorrections');
    return this._corrections.map((correction) => ({ ...correction }));
  }

  setMotion(active: boolean): Promise<boolean> {
    this._called('setMotion', active);
    return this._task((resolve, reject) => {
      const { motion } = this._caps();
      if (active && motion === 'unavailable') return reject(viewerError('unsupported', 'There is no motion sensor'));
      if (active && motion === 'needs-permission' && !this._motionAllowed) return resolve(false);
      if (this._motion !== active) {
        this._motion = active;
        this._emit('motion', { active });
      }
      resolve(true);
    });
  }

  setFullscreen(active: boolean): Promise<void> {
    this._called('setFullscreen', active);
    return this._task((resolve) => {
      this._setFullscreen(active);
      resolve();
    });
  }

  getCapabilities(): Capabilities {
    this._called('getCapabilities');
    return this._caps();
  }

  getKeyMap(): Record<KeyAction, string[] | false> {
    this._called('getKeyMap');
    return this._keyMap();
  }

  getState(): ViewerState {
    this._called('getState');
    return this._state();
  }

  getPermalink(baseUrl?: string): string {
    this._called('getPermalink', baseUrl);
    return this._permalink(baseUrl);
  }

  snapshot(options?: Omit<SnapshotOptions, 'attribution'>): Promise<Blob> {
    this._called('snapshot', options);
    return this._snapshot(options);
  }

  share(options?: ShareOptions): Promise<'shared' | 'copied' | 'cancelled'> {
    this._called('share', options);
    return this._task((resolve, reject) => {
      const { share } = this._caps();
      const { onShare, shareUrl } = this._options;
      const link = attempt(() => shareUrl?.(this._state())) ?? this._page() ?? this._permalink();
      const title = options?.title ?? this._options.label ?? this._texts().text('Viewer.Label');
      const payload: SharePayload = { url: link, title, text: options?.text ?? this._attribution().text };
      if (!onShare && share === 'none') return reject(viewerError('unsupported', 'Nothing here can share a link'));
      if (!onShare && share === 'native' && this._shareDismissed) {
        this._shareDismissed = false;
        return resolve('cancelled');
      }
      this._shared.push(payload);
      attempt(() => onShare?.(payload));
      if (!onShare && share === 'clipboard') this._note('Status.Copied');
      resolve(onShare || share === 'native' ? 'shared' : 'copied');
    });
  }

  refreshTheme(): void {
    this._called('refreshTheme');
  }

  setOptions(options: ViewerUpdatableOptions): void {
    if (!this._called('setOptions', options)) return;
    const changes: MockOptions = { ...options };
    for (const name of FIXED) delete changes[name];
    const before = this._options;
    const quality = this._quality();
    this._options = { ...before, ...changes };
    this._compare(quality);
    if ('speed' in changes) this._setPlayback({ speed: changes.speed ?? 1 });
    if ('isFullscreen' in changes) this._setFullscreen(!!changes.isFullscreen, true);
    if ('poseCorrections' in changes) {
      this._corrections = (changes.poseCorrections ?? []).map((correction) => ({ ...correction }));
      this._correct();
    }
    if ('timeTravel' in changes && (changes.timeTravel ?? true) !== (before.timeTravel ?? true)) this._findAlternates();
    if ('provider' in changes) this._replaceProvider(changes.provider ?? mockProvider(this._world));
    if ('minFov' in changes || 'maxFov' in changes || 'maxScale' in changes) this._look({}, 'api');
    if ('restPitch' in changes && this._image?.camera.projection === 'equirectangular' && this._view.pitch === this._rest) {
      this._look({ pitch: (this._rest = this._restPitch()) }, 'api');
    }
  }

  resize(): void {
    if (this._called('resize') && !this._setup.size) this._resize(this._measure());
  }

  focus(): void {
    if (this._called('focus')) this._focus();
  }

  destroy(): void {
    if (!this._called('destroy')) return;
    this._destroyed = true;
    for (const cancel of [...this._cancels]) cancel();
    this._cancels.clear();
    this._moving?.release();
    for (const reject of [...this._rejects]) reject(destroyedError());
    this._events.push({ type: 'destroy', event: {} });
    this._coreBus.emit('destroy', {});
    this._bus.emit('destroy', {});
    this._coreBus.close();
    this._bus.close();
    this._unmount();
  }

  private _move(wanted: MoveTarget, options: MoveOptions = {}, cause: NavigateEvent['cause']): Promise<ImageNode> {
    const begun: { move?: Omit<Move, 'promise'> } = {};
    const promise = this._task<ImageNode>((resolve, reject) => {
      const target = targetOf(wanted);
      const { signal } = options;
      if (signal?.aborted) return reject(viewerError('aborted'));
      const before = this._moving;
      if (before && target.id !== null && before.to === target.id) return before.promise.then(resolve, reject);

      // A listener of the events below may ask for yet another move, which is then the latest one.
      const ticket = ++this._tickets;
      const here = this._kept ? null : this._image;
      const stay = here !== null && here.id === target.id;
      if (cause !== 'playback' && !stay && this._playback.state !== 'paused') this._pause();
      if (before) this._abandon(before, viewerError('superseded'));
      if (this._destroyed) return;
      if (ticket !== this._tickets) return reject(viewerError('superseded'));
      if (stay) {
        if (options.view || options.lookAt) this._look({ ...options.view, ...facing(here, options.lookAt) }, 'api');
        return resolve(here);
      }
      this._goal = { target: wanted, options };
      begun.move = { target, options, cause, from: here?.id ?? null, to: target.id, resolve, reject, over: false, release: () => undefined };
    });
    if (begun.move) this._launch({ ...begun.move, promise });
    return promise;
  }

  private _launch(move: Move): void {
    this._moving = move;
    const { signal } = move.options;
    if (signal) {
      const abort = (): void => this._abandon(move, viewerError('aborted'));
      signal.addEventListener('abort', abort);
      move.release = () => signal.removeEventListener('abort', abort);
    }
    this._navigate(move, 'start');
    this._after('resolve', move, () => this._resolve(move));
  }

  private _after(stage: MockStage, move: Move, run: () => void): void {
    this._stageOf(stage, () => {
      if (move.over) return;
      const at = this._failures.findIndex((failure) => failure.stage === stage);
      if (at < 0) return run();
      const { code, message, details } = this._failures.splice(at, 1)[0]!;
      this._abandon(move, viewerError(code, message, { ...(move.to === null ? {} : { imageId: move.to }), ...details }));
    });
  }

  private _resolve(move: Move): void {
    const id = move.to ?? move.target.find(this._world);
    const node = id === null ? null : this._world.node(id);
    if (id === null || !node) {
      const code = id === null ? move.target.missing : 'image_not_found';
      const message = code === 'no_image_near' ? 'There is no image near this place' : `There is no image ${id ?? 'at this position'}`;
      this._abandon(move, viewerError(code, message, id === null ? {} : { imageId: id }));
      return;
    }
    move.to = id;
    if (this._image?.id === id && !this._kept) this._finish(move);
    else this._after('preview', move, () => this._enter(move, node));
  }

  private _enter(move: Move, node: ProviderNode): void {
    this._startRenderer();
    const draws = !this._waits('base') || this._held.has('base');
    const first = !this._image && !!node.source!.placeholder;
    if (first && draws) this._emit('load', loaded(node.id, 'preview'));
    if (move.over || this._destroyed) return;

    const previous = this._image;
    const entry = ++this._entry;
    this._animation?.stop(viewerError('superseded'));
    if (this._sequence?.sequenceId !== node.sequence?.id) this._sequence = null;
    const image = this._dress(node);
    const view = this._landing(image, previous, move.options);
    this._image = image;
    this._kept = false;
    this._view = confine(this._scene(), view);
    this._links = null;
    this._alternates = null;
    this._emit('image', { image, previous });
    if (entry === this._entry) this._flushView('image');
    // The image stays the current one even when a listener has asked for the next move by now.
    this._explore(entry);
    this._after('base', move, () => {
      if (first && !draws) this._emit('load', loaded(node.id, 'preview'));
      this._emit('load', loaded(node.id, 'base'));
      if (move.over || this._destroyed) return;
      if (this._cancelFrame) this._flushView();
      this._finish(move);
      this._late('sharp', entry, () => this._emit('load', loaded(node.id, 'sharp')));
    });
  }

  private _explore(entry: number): void {
    this._late('links', entry, () => {
      const imageId = this._image!.id;
      this._links = this._world.links(imageId) ?? [];
      this._emit('links', { imageId, links: structuredClone(this._links) });
    });
    if (this._options.timeTravel !== false) this._late('alternates', entry, () => this._findAlternates());
    if (this._sequence) return;
    this._late('sequence', entry, () => {
      const image = this._image!;
      this._sequence = image.sequence && this._world.sequence(image.sequence.id);
      const waits = this._sequenceWaits;
      this._sequenceWaits = [];
      if (this._sequence) {
        this._image = this._dress(image);
        const { sequenceId, frames } = this._sequence;
        this._emit('sequence', { sequenceId, frames: structuredClone(frames), position: this._image.sequence!.position! });
      }
      for (const resolve of waits) resolve(structuredClone(this._sequence));
    });
  }

  private _findAlternates(): void {
    this._alternates = null;
    if (!this._image || this._options.timeTravel === false) return;
    const imageId = this._image.id;
    this._alternates = this._world.alternates(imageId) ?? { imageId, current: null, days: [], hasMore: false };
    this._emit('alternates', { imageId, alternates: structuredClone(this._alternates) });
  }

  private _finish(move: Move): void {
    this._close(move);
    this._navigate(move, 'end');
    move.resolve(this._image!);
    if (this._destroyed || this._moving) return;
    const first = !this._opened;
    this._opened = true;
    if (first && this._options.autoplay && !this._calm()) this._play();
    else if (this._playback.state === 'playing') this._keepPlaying();
  }

  private _abandon(move: Move, error: ViewerError): void {
    if (move.over) return;
    this._close(move);
    this._navigate(move, 'cancel', error);
    if (EMITTED.includes(error.code)) this._emit('error', error);
    move.reject(error);
    if (this._playback.state === 'playing' && !this._moving) this._pause();
    void Promise.resolve().then(() => this._judge());
  }

  private _close(move: Move): void {
    move.over = true;
    move.release();
    if (this._moving === move) this._moving = null;
  }

  private _navigate({ cause, from, to }: Move, phase: NavigateEvent['phase'], error?: ViewerError): void {
    this._emit('navigate', { phase, cause, from, to, ...(error ? { error } : {}) });
  }

  private _step(direction: StepDirection, options: MoveOptions | undefined, cause: NavigateEvent['cause']): Promise<ImageNode | null> {
    const image = this._kept ? null : this._image;
    const link = image && pick(this._links ?? this._world.links(image.id) ?? [], direction, image.pose.tier === 'none' ? null : this._view.bearing);
    if (link) return this._move(link.imageId, options, cause);
    this._note('Go.None');
    return this._task((resolve) => resolve(null));
  }

  private _replaceProvider(provider: ImageryProvider): void {
    if (provider === this._provider) return;
    this._provider = provider;
    this._world = worldOf(provider) ?? this._world;
    this._verdict = null;
    this._kept = !!this._image;
    if (this._image) this._goal = { target: this._image.id, options: { keepView: true } };
    if (this._playback.state !== 'paused') this._pause();
    if (this._moving) this._abandon(this._moving, viewerError('aborted', 'The provider was replaced'));
    this._links = this._alternates = this._sequence = null;
    if (!this._image) return;
    this._entry++;
    const { id } = this._image;
    const decide = (verdict: () => void): void => {
      if (provider !== this._provider) return;
      this._verdict = verdict;
      this._judge();
    };
    Promise.resolve()
      .then(() => provider.getImage(id))
      .then(
        (node) => decide(() => this._adopt(node)),
        (error) =>
          decide(() => {
            this._image = null;
            this._kept = false;
            this._initial = {};
            this._view = { bearing: 0, pitch: 0, fov: 100 };
            for (const resolve of this._sequenceWaits.splice(0)) resolve(null);
            this._reportView('api');
            const { code } = isViewerError(error) ? error : viewerError('provider_error');
            if (code !== 'image_not_found' && EMITTED.includes(code)) this._emit('error', isViewerError(error) ? error : viewerError(code, String(error)));
          }),
      );
  }

  private _judge(): void {
    const verdict = this._verdict;
    if (this._destroyed || this._moving || !this._kept || !verdict) return;
    this._verdict = null;
    verdict();
  }

  private _adopt(node: ProviderNode): void {
    const { id } = node;
    this._navigateTo(id, 'start');
    const previous = this._image;
    const image = this._dress(node);
    this._kept = false;
    this._show(image);
    const entry = ++this._entry;
    this._emit('image', { image, previous });
    this._explore(entry);
    this._stageOf('base', () => {
      if (entry === this._entry) this._navigateTo(id, 'end');
    });
  }

  private _navigateTo(to: ImageId, phase: NavigateEvent['phase']): void {
    this._emit('navigate', { phase, cause: 'api', from: null, to });
  }

  private _waits(stage: MockStage): boolean {
    if (this._held.has(stage)) return true;
    if (this._started) return false;
    const { start = 'auto' } = this._options;
    return (stage === 'resolve' && !this._visible && start !== 'eager') || (stage === 'base' && start === 'poster');
  }

  private _stageOf(stage: MockStage, run: () => void): void {
    this._later(() => {
      if (this._waits(stage)) this._parked.push({ stage, run });
      else run();
    }, this._delays[stage] ?? 0);
  }

  private _late(stage: MockStage, entry: number, run: () => void): void {
    this._stageOf(stage, () => {
      if (entry === this._entry) run();
    });
  }

  private _unpark(): void {
    const free = this._parked.filter(({ stage }) => !this._waits(stage));
    this._parked = this._parked.filter(({ stage }) => this._waits(stage));
    for (const { run } of free) this._later(run, 0);
  }

  private _startRenderer(): void {
    if (this._rendering) return;
    this._rendering = true;
    const { deviceClass = 'auto' } = this._options;
    const webgl2 = this._caps().webgl2;
    this._emit('renderer', {
      state: webgl2 ? 'ready' : 'static',
      deviceClass: deviceClass === 'auto' ? 'high' : deviceClass,
      selfTest: webgl2 ? { seam: true, pageTable: true, direction: true, mipBlit: true } : null,
    });
    if (!webgl2) this._emit('error', viewerError('webgl2_unavailable'));
  }

  private _dress(node: ProviderNode): ImageNode {
    const image = corrected(node, this._corrections);
    const { sequence } = image;
    if (!sequence || sequence.id !== this._sequence?.sequenceId) return image;
    const { frames } = this._sequence;
    return { ...image, sequence: { ...sequence, position: frames.findIndex((frame) => frame.id === image.id), count: frames.length } };
  }

  private _show(image: ImageNode): void {
    const yaw = yawOf(this._scene(), this._view.bearing);
    this._animation?.stop(viewerError('superseded'));
    this._image = image;
    this._view = confine(this._scene(), { ...this._view, bearing: centreOf(image) + yaw });
    this._reportView('api');
  }

  private _correct(): void {
    const node = this._image && this._world.node(this._image.id);
    if (!node) return;
    const image = this._dress(node);
    if (JSON.stringify(image) !== JSON.stringify(this._image)) this._show(image);
  }

  private _scene(image = this._image): Scene {
    const { minFov, maxFov, maxScale } = this._options;
    return { image, ...this._size, pixelRatio: this._setup.pixelRatio ?? 1, options: { minFov, maxFov, maxScale } };
  }

  private _viewState(): ViewState {
    return viewState(this._scene(), this._view);
  }

  private _opening(image: ImageNode, asked: ViewTarget = {}): View {
    const scene = this._scene(image);
    const fov = photoFov(scene, image.camera, this._options.photoFit) ?? openingFov(scene);
    if (image.camera.projection === 'perspective') return aim(scene, { bearing: centreOf(image), pitch: 0, fov }, asked);
    const { tier, travelBearing } = image.pose;
    this._rest = this._restPitch(aim(scene, { bearing: 0, pitch: 0, fov }, asked).fov);
    return aim(scene, { bearing: (tier === 'none' ? null : travelBearing) ?? centreOf(image), pitch: this._rest, fov }, asked);
  }

  private _restPitch(fov = 100): number {
    const { restPitch: given = 'auto' } = this._options;
    return given === 'auto' ? restPitch(this._size, fov) : given;
  }

  private _landing(image: ImageNode, previous: ImageNode | null, options: MoveOptions): View {
    const scene = this._scene(image);
    let from: View;
    this._openedFov = 0;
    if (!previous || options.keepView === false) {
      from = this._opening(image, previous ? {} : this._initial);
      this._openedFov = from.fov;
    } else {
      const relative = previous.pose.tier === 'none' || image.pose.tier === 'none';
      const yaw = yawOf(this._scene(previous), this._view.bearing);
      from = { ...this._view, bearing: relative ? centreOf(image) + yaw : this._view.bearing };
    }
    return aim(scene, from, { ...options.view, ...facing(image, options.lookAt) });
  }

  private _setView(target: ViewTarget, options: AnimationOptions = {}): Promise<void> {
    return this._task((resolve, reject) => {
      const { duration = 0, signal } = options;
      if (typeof target !== 'object' || target === null || !Object.values(target).every((v) => v === undefined || Number.isFinite(v))) {
        return reject(viewerError('invalid_options', 'A view is made of numbers'));
      }
      if (signal?.aborted) return reject(viewerError('aborted'));
      if (duration > 0 && this._image && !this._calm()) return this._animate(target, duration, signal, resolve, reject);
      if (this._look(target, 'api')) this._viewWaits.push(resolve);
      else resolve();
    });
  }

  private _zoom(factor: number): void {
    const [min, max] = fovLimits(this._scene());
    this._look({ fov: Math.min(Math.max(this._view.fov * factor, min), max) }, 'api');
  }

  private _look(target: ViewTarget, reason: ViewEvent['reason'], widest?: number): boolean {
    this._animation?.stop(viewerError('superseded'));
    const view = confine(this._scene(), aim(this._scene(), this._view, target), widest);
    if (!this._image) this._remember(view, target);
    const { bearing, pitch, fov } = this._view;
    if (view.bearing === bearing && view.pitch === pitch && view.fov === fov) return false;
    this._view = view;
    this._reportView(reason);
    return true;
  }

  private _remember(view: View, { bearing, pitch, fov, hfov }: ViewTarget): void {
    const { hfov: earlier, ...initial } = this._initial;
    if (bearing !== undefined) initial.bearing = view.bearing;
    if (pitch !== undefined) initial.pitch = view.pitch;
    if (fov !== undefined || hfov !== undefined) initial.fov = view.fov;
    this._initial = initial.fov === undefined && earlier !== undefined ? { ...initial, hfov: earlier } : initial;
  }

  private _reportView(reason: ViewEvent['reason']): void {
    this._reason = reason;
    this._cancelFrame ??= this._nextFrame(() => this._flushView());
  }

  private _flushView(reason = this._reason, moving = false): void {
    this._cancelFrame?.();
    this._cancelFrame = null;
    this._emit('view', { ...this._viewState(), reason, moving, imageId: this._image?.id ?? null, lngLat: this._image ? [...this._image.lngLat] : null });
    for (const resolve of this._viewWaits.splice(0)) resolve();
  }

  private _animate(target: ViewTarget, duration: number, signal: AbortSignal | undefined, resolve: () => void, reject: (error: ViewerError) => void): void {
    this._animation?.stop(viewerError('superseded'));
    if (this._cancelFrame) this._flushView();
    const from = this._view;
    const to = confine(this._scene(), aim(this._scene(), from, target));
    const started = this._window.performance.now();
    let cancel: () => void = () => undefined;
    const end = (): void => {
      cancel();
      signal?.removeEventListener('abort', abort);
      this._animation = null;
    };
    const stop = (error: ViewerError): void => {
      end();
      reject(error);
    };
    const abort = (): void => {
      stop(viewerError('aborted'));
      this._flushView('animation');
    };
    const draw = (): void => {
      const t = Math.min(1, (this._window.performance.now() - started) / duration);
      const eased = t * t * (3 - 2 * t);
      const between = (a: number, b: number): number => a + (b - a) * eased;
      this._view = t < 1 ? { bearing: lerpBearing(from.bearing, to.bearing, eased), pitch: between(from.pitch, to.pitch), fov: between(from.fov, to.fov) } : to;
      if (t === 1) end();
      else cancel = this._nextFrame(draw);
      this._flushView('animation', t < 1);
      if (t === 1) resolve();
    };
    this._animation = { stop };
    signal?.addEventListener('abort', abort);
    cancel = this._nextFrame(draw);
  }

  private _measure(): { width: number; height: number } {
    for (const box of [this._stage, this.element, this.element?.parentElement]) {
      if (box?.clientWidth && box.clientHeight) return { width: box.clientWidth, height: box.clientHeight };
    }
    return DEFAULT_SIZE;
  }

  private _resize(size: { width: number; height: number }): void {
    if (size.width === this._size.width && size.height === this._size.height) return;
    this._size = { ...size };
    this._emit('resize', { ...size, pixelRatio: this._scene().pixelRatio });
    if (this._destroyed) return;
    const image = this._image;
    if (image) {
      const { pitch, fov } = this._view;
      const rested = pitch === this._rest;
      const open = this._opening(image);
      if (rested && image.camera.projection === 'equirectangular') this._view = { ...this._view, pitch: open.pitch };
      if (fov === this._openedFov) this._view = { ...this._view, fov: (this._openedFov = open.fov) };
    }
    this._view = confine(this._scene(), this._view);
    this._reportView('resize');
  }

  private _play(options: PlayOptions = {}): void {
    const { speed, direction } = this._playback;
    this._setPlayback({
      state: 'playing',
      speed: options.speed ?? speed,
      direction: options.direction ?? direction,
      buffering: !this._image || this._moving !== null,
    });
    if (this._playback.state === 'playing' && this._image && !this._moving) this._keepPlaying();
  }

  private _pause(): void {
    this._cancelStep();
    this._setPlayback({ state: 'paused', buffering: false });
  }

  private _keepPlaying(): void {
    this._cancelStep();
    const image = this._image!;
    const { speed, direction } = this._playback;
    const link = onward(this._world.links(image.id) ?? [], direction, image.pose.travelBearing);
    if (!link) {
      this._setPlayback({ state: 'ended', buffering: false });
      return;
    }
    this._setPlayback({ buffering: false });
    // 8 m/s at speed 1, and at most two images a second from a throttled source.
    const walk = Math.min(1500, Math.max(120, (link.distance / (8 * speed)) * 1000));
    this._cancelStep = this._later(
      () => {
        const slow = (['resolve', 'preview', 'base'] as const).some((stage) => this._waits(stage) || (this._delays[stage] ?? 0) > 0);
        if (slow) this._setPlayback({ buffering: true });
        if (this._playback.state === 'playing') void this._move(link.imageId, { transition: 'cut' }, 'playback');
      },
      image.source.throttled ? Math.max(500, walk) : walk,
    );
  }

  private _setPlayback(changes: Partial<PlaybackState>): void {
    const next = { ...this._playback, ...changes };
    if (JSON.stringify(next) === JSON.stringify(this._playback)) return;
    const hasEnded = next.state === 'ended' && this._playback.state !== 'ended';
    this._playback = next;
    if (hasEnded) this._note('Status.End');
    this._emit('playback', { ...next });
  }

  private _quality(): QualityState {
    const { quality = 'auto' } = this._options;
    return { quality, hd: quality === 'high' || (quality === 'auto' && this._good) };
  }

  private _compare(before: QualityState): void {
    const now = this._quality();
    if (JSON.stringify(now) !== JSON.stringify(before)) this._emit('quality', now);
  }

  private _calm(): boolean {
    const { reducedMotion = 'auto' } = this._options;
    return reducedMotion === 'auto' ? this._setup.reducedMotion === true : reducedMotion;
  }

  private _caps(): Capabilities {
    const { onReport, onBlurRequest, onShare, onFullscreen } = this._options;
    return {
      ...CAPABILITIES,
      report: Boolean(onReport) || this._provider.capabilities.report,
      blur: Boolean(onBlurRequest) || (this._provider.capabilities.blur && !!this._provider.requestBlur),
      detections: this._provider.capabilities.detections && !!this._provider.getDetections,
      ...this._capabilities,
      ...(onShare && { share: 'native' }),
      ...(onFullscreen && { fullscreen: 'native' }),
    };
  }

  private _keyMap(): Record<KeyAction, string[] | false> {
    return keyMap(this._options.keyboard);
  }

  private _state(): ViewerState {
    const image = this._image;
    return {
      imageId: image?.id ?? null,
      ...this._view,
      lngLat: image ? [...image.lngLat] : null,
      sequenceId: image?.sequence?.id ?? null,
      position: image?.sequence?.position ?? null,
      count: image?.sequence?.count ?? null,
      playing: this._playback.state === 'playing',
      fullscreen: this._fullscreen,
      motion: this._motion,
    };
  }

  private _texts(): I18n {
    const { locale, lang, strings, units } = this._options;
    return createI18n({ locale: locale ?? lang, catalogues: { en }, strings, units });
  }

  private _note(key: TextKey): void {
    for (const show of this._notes) show(this._texts().text(key));
  }

  private _attribution(): Attribution {
    const image = this._image;
    const name = image && this._options.contributorName?.(image);
    return attributionOf(image, this._provider.attribution, this._page(), this._texts(), typeof name === 'string' ? name : null);
  }

  private _page(): string | null | undefined {
    const image = this._image;
    return image && attempt(() => this._provider.permalink?.(image, { ...this._view }));
  }

  private _permalink(baseUrl?: string): string {
    const own = this._window as Partial<Window>;
    const page = { location: { href: PAGE_URL } };
    const win = own.location ? own : Object.assign(page, { parent: page });
    return permalink(win as ViewerWindow, this._state(), baseUrl);
  }

  private _setFullscreen(active: boolean, isTold = false): void {
    const mode = isTold ? 'native' : this._caps().fullscreen;
    if (mode === 'none' || this._fullscreen === active) return;
    this._fullscreen = active;
    if (!isTold) attempt(() => this._options.onFullscreen?.(active));
    this._emit('fullscreen', { active, mode });
  }

  private _snapshot(options: SnapshotOptions = {}): Promise<Blob> {
    return this._task((resolve, reject) => {
      if (this._caps().webgl2) resolve(new Blob(['mock snapshot'], { type: options.type ?? 'image/jpeg' }));
      else reject(viewerError('unsupported', 'A snapshot needs WebGL 2'));
    });
  }

  private _addOverlay(overlay: Overlay): void {
    this._removeOverlay(overlay.id);
    this._overlays.push(overlay);
  }

  private _removeOverlay(overlay: Overlay | string): void {
    this._overlays = this._overlays.filter((known) => known !== overlay && known.id !== overlay);
  }

  private _called(method: string, ...args: unknown[]): boolean {
    while (args.length > 0 && args[args.length - 1] === undefined) args.pop();
    this._calls.push({ method, args });
    return !this._destroyed;
  }

  /** A promise that rejects when the viewer is destroyed and that nobody has to look after. */
  private _task<T>(run: (resolve: (value: T) => void, reject: (error: ViewerError) => void) => void): Promise<T> {
    const promise = new Promise<T>((resolve, reject) => {
      if (this._destroyed) return reject(destroyedError());
      const drop = (error: ViewerError): void => {
        this._rejects.delete(drop);
        reject(error);
      };
      this._rejects.add(drop);
      try {
        run((value) => {
          this._rejects.delete(drop);
          resolve(value);
        }, drop);
      } catch (error) {
        drop(error as ViewerError);
      }
    });
    promise.catch(() => undefined);
    return promise;
  }

  private _later(run: () => void, ms: number): () => void {
    const id = this._window.setTimeout(() => {
      this._cancels.delete(cancel);
      run();
    }, ms);
    const cancel = (): void => {
      this._cancels.delete(cancel);
      this._window.clearTimeout(id);
    };
    this._cancels.add(cancel);
    return cancel;
  }

  private _nextFrame(run: () => void): () => void {
    if (!this._window.requestAnimationFrame) return this._later(run, 16);
    const id = this._window.requestAnimationFrame(() => {
      this._cancels.delete(cancel);
      run();
    });
    const cancel = (): void => {
      this._cancels.delete(cancel);
      this._window.cancelAnimationFrame?.(id);
    };
    this._cancels.add(cancel);
    return cancel;
  }

  private _emit<K extends keyof ViewerEventMap>(type: K, event: ViewerEventMap[K]): void {
    if (this._destroyed) return;
    const shared = forCore(type, event);
    if (shared) this._coreBus.emit(shared.type, shared.event);
    if (this._destroyed) return;
    this._events.push({ type, event } as MockEvent);
    this._bus.emit(type, event);
  }

  private _mount({ container, host }: ViewerOptions): HTMLElement | null {
    if (container !== undefined && host !== undefined) throw viewerError('invalid_options', 'Pass either `container` or `host`');
    const parent = typeof container === 'string' ? globalThis.document?.getElementById(container) : container;
    if (!parent && !host) {
      if (globalThis.document) throw viewerError('invalid_options', 'There is no such container');
      return null;
    }
    const document = (host ?? parent)!.ownerDocument;
    const element = host ?? document.createElement('div');
    if (parent) {
      element.className = 'mapilio-viewer';
      parent.append(element);
    }
    (this as { element: HTMLElement }).element = element;
    this._unmount = () => element.remove();
    if (typeof element.attachShadow !== 'function') {
      this._unmount = () => undefined;
      return element;
    }
    const root = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
    const stage = document.createElement('div');
    stage.setAttribute('part', 'stage');
    const picture = document.createElement('div');
    picture.setAttribute('role', 'region');
    picture.tabIndex = 0;
    stage.append(picture);
    root.append(stage);
    this._stage = stage;
    if (host) this._unmount = () => root.replaceChildren();
    return element;
  }

  private _focus(): void {
    (this._stage?.firstElementChild as HTMLElement | undefined)?.focus();
  }

  private _createCore(): CoreHandle {
    const log = (method: string, ...args: unknown[]): boolean => this._called(`core.${method}`, ...args);
    const core: Omit<CoreHandle, 'container' | 'ready'> = {
      getImage: () => (log('getImage'), this._image),
      getView: () => (log('getView'), this._viewState()),
      setView: (view, options) => (log('setView', view, options), this._setView(view, options)),
      zoomIn: () => void (log('zoomIn') && this._zoom(ZOOM_STEP)),
      zoomOut: () => void (log('zoomOut') && this._zoom(1 / ZOOM_STEP)),
      project: (position) => (log('project', position), toScreen(this._scene(), this._view, position)),
      unproject: (point) => (log('unproject', point), fromScreen(this._scene(), this._view, point)),
      addOverlay: (overlay) => {
        if (log('addOverlay', overlay)) this._addOverlay(overlay);
        return overlay;
      },
      removeOverlay: (overlay) => void (log('removeOverlay', overlay) && this._removeOverlay(overlay)),
      announce: (message) => void (log('announce', message) && this._announcements.push(message)),
      getKeyMap: () => (log('getKeyMap'), this._keyMap()),
      snapshot: (options) => (log('snapshot', options), this._snapshot(options)),
      resize: () => void (log('resize') && !this._setup.size && this._resize(this._measure())),
      focus: () => void (log('focus') && this._focus()),
      on: (type, listener) => this._coreBus.add(type, listener, false),
      once: (type, listener) => this._coreBus.add(type, listener, true),
      off: (type, listener) => this._coreBus.remove(type, listener),
    };
    Object.defineProperty(core, 'ready', { get: () => this.ready, enumerable: true });
    if (this._stage) Object.defineProperty(core, 'container', { value: this._stage, enumerable: true });
    return core as CoreHandle;
  }

  private _createUiHost(): UiHost {
    const open: UiHost['open'] = (link) => void (this._called('uiHost.open', link) && this._options.onLink?.(link));
    return {
      texts: () => this._texts(),
      waiting: () => !this._started && this._options.start === 'poster',
      attribution: () => this._attribution(),
      canPlay: () => !!onward(this._links ?? [], this._playback.direction, this._image?.pose.travelBearing ?? null),
      onChange: (cb) => {
        const stop = this._bus.add('image', cb, false);
        this._changes.add(cb);
        return () => {
          stop();
          this._changes.delete(cb);
        };
      },
      onNote: (cb) => {
        this._notes.add(cb);
        return () => this._notes.delete(cb);
      },
      onGround: (pitch) => pitch < -1,
      createDetections: () => (this._called('uiHost.createDetections'), new DetectionsLayer()),
      errorText: (error) => errorText(this._texts(), error, this._goal?.target),
      retry: () => {
        if (this._called('uiHost.retry') && this._goal) void this._move(this._goal.target, this._goal.options, 'control');
      },
      moveTo: (target, options, cause) => (this._called('uiHost.moveTo', target, options, cause), this._move(target, options, cause)),
      step: (direction, options, cause) => (this._called('uiHost.step', direction, options, cause), this._step(direction, options, cause)),
      setRoom: (room) => void this._called('uiHost.setRoom', room),
      open,
      report: () => {
        const image = this._image;
        if (!this._called('uiHost.report') || !image) return;
        const url = this._provider.reportUrl?.(image);
        if (this._options.onReport) this._options.onReport({ image, view: this._viewState(), permalink: this._permalink() });
        else if (url) open({ url, kind: 'report' });
      },
      seize: (take) => void this._called('uiHost.seize', take),
      imagePoint: (point) => toImage(this._scene(), this._view, point),
      readPixels: () => Promise.reject(viewerError('not_ready', 'No picture')),
      blurred: new Map(),
      requestBlur: async (areas) => {
        this._called('uiHost.requestBlur', areas);
        const request = { image: this._image!, areas, view: this._viewState(), permalink: this._permalink() };
        const { onBlurRequest } = this._options;
        await (onBlurRequest ? onBlurRequest(request) : this._provider.requestBlur!(request));
      },
    };
  }

  private _createControls(): MockControls {
    const viewer = this;
    return {
      get calls() {
        return viewer._calls;
      },
      get events() {
        return viewer._events;
      },
      get options() {
        return viewer._options;
      },
      get overlays() {
        return viewer._overlays;
      },
      get announcements() {
        return viewer._announcements;
      },
      get shared() {
        return viewer._shared;
      },
      get destroyed() {
        return viewer._destroyed;
      },
      uiHost: this._createUiHost(),
      callsTo: (method) => this._calls.filter((call) => call.method === method).map((call) => call.args),
      clear: () => {
        this._calls = [];
        this._events = [];
      },
      delay: (stage, ms) => void (this._delays[stage] = ms),
      hold: (stage) => void this._held.add(stage),
      release: (stage) => {
        this._held.delete(stage);
        this._unpark();
      },
      failNext: (code, { stage = 'resolve', message, ...details } = {}) =>
        void this._failures.push({ stage, code, message, details }),
      setCapabilities: (capabilities) => void Object.assign(this._capabilities, capabilities),
      allowMotion: (allowed) => void (this._motionAllowed = allowed),
      dismissNextShare: () => void (this._shareDismissed = true),
      emit: (type, event) => this._emit(type, event),
      emitCore: (type, event) => {
        if (!this._destroyed) this._coreBus.emit(type, event);
      },
      move: (target, cause, options) => this._move(target, options, cause),
      look: (view, moving = false) => {
        if (!this._destroyed && this._look(view, 'user', fovLimits(this._scene())[1])) this._flushView('user', moving);
      },
      press: (action) => this._press(action),
      setSize: (width, height) => this._destroyed || this._resize({ width, height }),
      appear: () => {
        this._visible = true;
        this._unpark();
      },
      setConnection: (good) => {
        const before = this._quality();
        this._good = good;
        if (before.hd !== this._quality().hd) this._note(good ? 'Hint.HdOn' : 'Hint.HdOff');
        this._compare(before);
      },
      setLinks: (links) => {
        if (!this._image || this._destroyed) return;
        this._links = structuredClone(links);
        this._emit('links', { imageId: this._image.id, links: structuredClone(links) });
      },
    };
  }

  private _press(action: KeyAction): void {
    const keys = this._keyMap()[action];
    if (this._destroyed || !keys) return;
    const { bearing, pitch } = this._view;
    const image = this._image;
    switch (action) {
      case 'rotateLeft':
        return void this._look({ bearing: bearing - TURN_STEP }, 'user');
      case 'rotateRight':
        return void this._look({ bearing: bearing + TURN_STEP }, 'user');
      case 'tiltUp':
        return void this._look({ pitch: pitch + TURN_STEP }, 'user');
      case 'tiltDown':
        return void this._look({ pitch: pitch - TURN_STEP }, 'user');
      case 'zoomIn':
        return this._zoom(ZOOM_STEP);
      case 'zoomOut':
        return this._zoom(1 / ZOOM_STEP);
      case 'reset':
        return void (image && this._look(this._opening(image), 'user'));
    }
    const [key = ''] = keys;
    const originalEvent = { type: 'keydown', key: key.replace('Shift+', ''), shiftKey: key.startsWith('Shift+') } as KeyboardEvent;
    this._coreBus.emit('keyaction', { action, originalEvent });
    if (this._destroyed) return;
    if (action === 'togglePlay') {
      if (this._playback.state === 'playing') this._pause();
      else this._play();
    } else if (action === 'escape') this._setFullscreen(false);
    else if (action !== 'help') {
      const direction = ({ stepForward: 'forward', stepBack: 'back', next: 'next', prev: 'prev' } as const)[action];
      void this._step(direction, undefined, 'keyboard');
    }
  }
}

export function mockViewerClass(setup: MockSetup = {}): { Viewer: ViewerConstructor; instances: MockViewer[] } {
  const instances: MockViewer[] = [];
  class ScriptedViewer extends MockViewer {
    constructor(options: ViewerOptions) {
      super(options, setup);
      instances.push(this);
    }
  }
  return { Viewer: ScriptedViewer, instances };
}

const loaded = (imageId: ImageId, stage: LoadEvent['stage']): LoadEvent => ({ imageId, stage, complete: true, limited: false });

const isLngLat = (value: unknown): value is LngLat =>
  Array.isArray(value) && value.length === 2 && value.every(Number.isFinite) && Math.abs(value[1] as number) <= 90;

const isCount = (value: unknown, from: number): boolean => Number.isSafeInteger(value) && (value as number) >= from;

function idOf(value: unknown): ImageId {
  if (typeof value === 'string' && value !== '') return value;
  if (Number.isSafeInteger(value)) return String(value);
  throw viewerError('invalid_id', 'An image id is a string or a whole number');
}

function targetOf(target: MoveTarget): Target {
  if (typeof target !== 'object') return known(idOf(target));
  if (target !== null) {
    if ('imageId' in target) return known(idOf(target.imageId));
    if ('lngLat' in target) {
      const { lngLat, radius = 50, prefer } = target;
      if (isLngLat(lngLat) && radius > 0) return { id: null, missing: 'no_image_near', find: (world) => world.nearest(lngLat, radius, prefer) };
    } else if (typeof target.sequenceId === 'string' && target.sequenceId !== '') {
      const { sequenceId } = target;
      if ('legacyIndex' in target) {
        const { legacyIndex } = target;
        if (isCount(legacyIndex, 1)) return { id: null, missing: 'image_not_found', find: (world) => world.legacy(sequenceId, legacyIndex) };
      } else {
        const { position = 0 } = target;
        if (isCount(position, 0)) return { id: null, missing: 'image_not_found', find: (world) => world.sequence(sequenceId)?.frames[position]?.id ?? null };
      }
    }
  }
  throw viewerError('invalid_target', 'A target is an id, a place or a position in a sequence');
}

const known = (id: ImageId): Target => ({ id, missing: 'image_not_found', find: () => id });

const facing = (image: ImageNode, lngLat: LngLat | undefined): ViewTarget =>
  isLngLat(lngLat) && image.pose.tier !== 'none' ? { bearing: bearingBetween(image.lngLat, lngLat) } : {};

/** Without a bearing only next and prev can be told. */
function pick(links: readonly NavLink[], direction: StepDirection, bearing: number | null): NavLink | null {
  if (direction === 'next' || direction === 'prev') return links.find((link) => link.kind === direction) ?? null;
  if (bearing === null) return null;
  const axis = { forward: 0, right: 90, back: 180, left: -90 }[direction];
  const reach = direction === 'forward' || direction === 'back' ? 60 : 30;
  const off = (link: NavLink): number => Math.abs(signedDiff(bearing + axis, link.bearing));
  const fitting = links.filter((link) => off(link) <= reach).sort((a, b) => off(a) - off(b));
  return fitting[0] ?? null;
}

function onward(links: readonly NavLink[], direction: PlaybackState['direction'], travel: number | null): NavLink | null {
  const along = links.find((link) => link.kind === (direction === 'forward' ? 'next' : 'prev'));
  if (along || travel === null) return along ?? null;
  const axis = direction === 'forward' ? travel : travel + 180;
  return links.find((link) => link.kind === 'continue' && Math.abs(signedDiff(axis, link.bearing)) < 90) ?? null;
}

type Subject = Pick<PoseCorrection, 'sequenceId' | 'imageId'>;

const sameSubject = (a: Subject, b: Subject): boolean =>
  a.imageId !== undefined || b.imageId !== undefined ? a.imageId === b.imageId : a.sequenceId === b.sequenceId;

function corrected(node: ProviderNode, corrections: readonly PoseCorrection[]): ImageNode {
  const forImage = corrections.find((c) => c.imageId === node.id);
  const forSequence = corrections.find((c) => c.imageId === undefined && c.sequenceId !== undefined && c.sequenceId === node.sequence?.id);
  const merged: PoseCorrection = { ...forSequence, ...forImage };
  if (forImage?.mountOffset !== undefined && forImage.bearing === undefined) delete merged.bearing;

  const pose: Omit<Pose, 'tier'> = { ...node.pose };
  if (merged.mountOffset !== undefined) {
    pose.mountOffset = merged.mountOffset;
    if (pose.travelBearing !== null) {
      pose.bearing = wrap360(pose.travelBearing - merged.mountOffset);
      pose.bearingSource = 'travel';
    }
  }
  if (merged.bearing !== undefined) {
    pose.bearing = wrap360(merged.bearing);
    pose.bearingSource = 'direct';
  }
  if (merged.cameraHeight !== undefined) {
    pose.cameraHeight = merged.cameraHeight;
    pose.cameraHeightSource = 'measured';
  }
  pose.hiddenBelow = merged.hiddenBelow ?? pose.hiddenBelow;
  if (merged.hiddenBelow !== undefined) pose.hiddenBelowSource = 'measured';
  pose.pitch = merged.pitch ?? pose.pitch;
  pose.roll = merged.roll ?? pose.roll;
  const camera = node.camera!;
  return {
    ...node,
    source: node.source!,
    camera: camera.projection === 'perspective' && merged.hfov !== undefined ? { ...camera, hfov: merged.hfov, hfovSource: 'measured' } : camera,
    pose: { ...pose, tier: tierOf(pose, merged.bearing !== undefined || merged.mountOffset !== undefined) },
  };
}

function tierOf(pose: Omit<Pose, 'tier'>, stated: boolean): PoseTier {
  if (pose.bearing === null) return 'none';
  if (stated) return 'approximate';
  if (pose.grade) return ({ A: 'exact', B: 'exact', C: 'approximate', D: 'assumed' } as const)[pose.grade];
  return ({ measured: 'exact', direct: 'approximate', travel: 'assumed', none: 'none' } as const)[pose.bearingSource];
}

type CoreEvent = { [K in keyof CoreEventMap]: { type: K; event: CoreEventMap[K] } }[keyof CoreEventMap];

function forCore<K extends keyof ViewerEventMap>(type: K, event: ViewerEventMap[K]): CoreEvent | null {
  switch (type) {
    case 'view': {
      const { imageId: _id, lngLat: _lngLat, ...rest } = event as ViewerEventMap['view'];
      return { type: 'view', event: rest };
    }
    case 'sceneclick': {
      const { targetImageId: _target, ...rest } = event as ViewerEventMap['sceneclick'];
      return { type: 'sceneclick', event: rest };
    }
    case 'load':
    case 'overlayclick':
    case 'gesturehint':
    case 'resize':
    case 'renderer':
      return { type, event } as unknown as CoreEvent;
  }
  return null;
}
