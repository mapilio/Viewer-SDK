// Moves between images. One move runs at a time and the latest one wins. A move that fails or is replaced
// leaves the image that is shown where it is.

import { isAborted, linkAbort, startTimeout, type LinkedAbort, type Timeout } from '../shared/abort.ts';
import { angleDiff, signedDiff, wrap360 } from '../shared/angles.ts';
import { isCalm } from '../shared/env.ts';
import { isViewerError, viewerError } from '../shared/errors.ts';
import { bearingBetween, metresBetween } from '../shared/local.ts';
import { isView } from '../shared/numbers.ts';
import type {
  Alternates,
  GroundCursor,
  GroundMarker,
  ImageId,
  ImageNode,
  ImageryProvider,
  ImageStub,
  LngLat,
  MoveOptions,
  MoveTarget,
  NavigateEvent,
  NavLink,
  PlayOptions,
  PoseCorrection,
  ProviderNode,
  SceneClickEvent,
  SequenceFrames,
  ShowOptions,
  StepDirection,
  Unprojected,
  ViewerError,
  ViewTarget,
} from '../types/index.ts';
import { graphOf } from './graph.ts';
import {
  type Arrow,
  arrowsOf,
  GROUND_REACH,
  groundDistance,
  imageAt,
  linkToward,
  pickNearest,
  placeAt,
  SIGHT,
  SNAP,
  type Stop,
  stopAt,
  stopsOf,
} from './ground.ts';
import type { CreateNavigator, NavShowOptions, PosedNode } from './internal.ts';
import { BURST } from './nav2.ts';
import { createPlayback, type Place, STRIDE } from './playback.ts';
import { canWalk, complete, correctPose, isConnected, isDriven, levelled, type WholeNode, withCarrier } from './pose.ts';
import { createPrefetch, defer, type Deferred, ignore, type Want } from './prefetch.ts';
import { isPlace, readTarget, type Search } from './target.ts';
import { groupAlternates } from './timetravel.ts';

type Cause = NavigateEvent['cause'];

interface Move {
  to: ImageId | null;
  readonly from: ImageId | null;
  readonly cause: Cause;
  readonly options: MoveOptions;
  readonly control: LinkedAbort;
  readonly done: Deferred<ImageNode>;
  /** How many asked for this image and still wait for it. */
  callers: number;
  /** The host was told of it. */
  begun?: boolean;
  /** Where the view has to look when the image enters, for a turn of the road. */
  view?: ViewTarget;
  entered?: boolean;
  /** The host was asked to show the image. */
  showing?: boolean;
  over?: boolean;
}

/** A press on the picture that has not led to a move yet. */
interface Press {
  readonly control: LinkedAbort;
  /** Undefined until the provider has said what is there. */
  id?: ImageId | null;
  /** Runs as long as a second press can make it a double click. */
  timer?: Timeout | null;
}

/** What a picture is drawn with. */
type Look = Pick<ImageNode, 'camera' | 'pose'>;

/** A press waits this long for a second one, in ms: as long as the input layer pairs them. */
const PAIR_TIME = 250;

/** Degrees between the view, a press or an arrow of the former image, and the way that is taken for it. */
const AHEAD_WINDOW = 60;

/** So many other passes through the place of an image are followed, the nearest first. */
const PASSES = 12;

/** Milliseconds without a change after which the view is at rest. */
const REST = 250;

/** Milliseconds until what could not be had around an image is asked for again: twice as many each time, up to a minute. */
const AGAIN = [5000, 60_000] as const;

/** Codes of failures that may pass. */
const PASSING = /^(provider_error|network|timeout|rate_limited)$/;

const SIDES = ['Go.Forward', 'Go.Right', 'Go.Back', 'Go.Left'] as const;
const TURNS = { forward: 0, right: 90, back: 180, left: 270 } as const;

/** How far the view turns where the road goes from one direction to another. A sequence that runs the other way is no turn. */
function bend(from: number, to: number): number {
  const turn = signedDiff(from, to);
  return Math.abs(turn) > 90 ? signedDiff(180, turn) : turn;
}

/** Causes of a move that can lead anywhere. */
const OPENING = /^(api|control|timetravel)$/;

/** Codes that only answer the caller; the others are reported as an event too. */
const PRIVATE = /^(invalid_\w+|superseded|aborted|unsupported|destroyed)$/;

/** Runs a call of the provider. One that throws at once instead of rejecting does no harm. */
const ask = async <T>(call: () => T | Promise<T>): Promise<T> => call();

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function toError(error: unknown, imageId?: ImageId | null): ViewerError {
  if (isViewerError(error)) return error;
  return viewerError(isAborted(error) ? 'aborted' : 'provider_error', (error as Error | null)?.message, {
    cause: error,
    ...(imageId != null && { imageId }),
  });
}

type LinkAnswer = Awaited<ReturnType<NonNullable<ImageryProvider['getLinks']>>>;

/**
 * The options are read when they are needed, so the viewer keeps one object up to date. `poseCorrections` is
 * the exception: later values come through setPoseCorrections().
 *
 * The host tells about an image that show() could not load, as it does for all pictures; the navigator sends
 * the `error` event for everything else.
 */
export const createNavigator: CreateNavigator = (host, provider, options) => {
  const { capabilities } = provider;
  const { window: win } = host;
  const graph = graphOf(provider);
  // Where the provider has links of its own, the graph only knows the images.
  const linked = capabilities.links === 'client' ? graph : null;

  let corrections: readonly PoseCorrection[] = options.poseCorrections ?? [];
  /** The current image as the provider gave it, and as it is handed out. */
  let node: WholeNode | null = null;
  let image: ImageNode | null = null;
  /** What it was last drawn with; null when it did not get beyond its preview. */
  let drawn: Look | null = null;
  let drawing: Promise<void> = Promise.resolve();
  let links: NavLink[] | null = null;
  let arrows: Arrow[] = [];
  /** Until the provider has said all it knows about the links. */
  let linksKnown: Promise<void> | null = null;
  /** The sequences the links lead into, once somebody asked. */
  let passes: Set<string | null> | null = null;
  /** The images farther out that the road leads to, once somebody asked. */
  let stops: Stop[] | null = null;
  /** The image in the direction of the view, as of its last rest. */
  let faced: ImageId | undefined;
  let answer: LinkAnswer | null = null;
  let alternates: Alternates | null = null;
  /** Requests about the current image. */
  let around = linkAbort();
  let sequence: { id: string; control: LinkedAbort; frames: Promise<SequenceFrames | null>; list?: SequenceFrames } | null = null;
  let move: Move | null = null;
  /** Counts what was asked for, so that a late answer can tell whether it is still wanted. */
  let calls = 0;
  let steps = 0;
  let waiting: Press | null = null;
  /** Lets the last press out of the move it began. */
  let walk: LinkedAbort | undefined;
  let rest: Timeout | undefined;
  let again: Timeout | undefined;
  let pause: number = AGAIN[0];
  let pointed = false;
  /** Playback may start by itself with the first image, unless somebody was faster. */
  let fresh = true;
  /** The direction of the road that playback has come to, and how far the view has still to turn for it. */
  let road: number | null = null;
  let owed = 0;
  /** Where playback has turned the view to. */
  let turned = NaN;
  let destroyed = false;
  /** Lasts as long as the navigator. */
  const life = linkAbort();

  /** The promise for a caller. destroy() and the signal of the caller end it, whatever the provider does. */
  function task<T>(work: (end: AbortSignal) => T | Promise<T>, signal?: AbortSignal): Promise<T> {
    const { promise, resolve, reject } = defer<T>();
    const end = linkAbort(life.signal, signal);
    const leave = (): void => reject(viewerError(destroyed ? 'destroyed' : 'aborted'));
    if (end.signal.aborted) leave();
    else {
      end.signal.addEventListener('abort', leave);
      ask(() => work(end.signal)).then(resolve, (error) => reject(toError(error))).then(end.release);
    }
    return promise;
  }

  /** Looks up the image that a target means. */
  async function find({ lngLat, radius, prefer, sequenceId, position, legacyIndex }: Search, signal: AbortSignal): Promise<ImageId> {
    let id: ImageId | null | undefined;
    if (lngLat) {
      id = (provider.findNearest ? await provider.findNearest(lngLat, { radius, prefer, signal }) : pickNearest(await nearby(lngLat, radius, signal), prefer))?.id;
    } else {
      const answer =
        legacyIndex === undefined
          ? provider.getSequence?.(sequenceId, { signal }).then(({ frames }) => frames[position]?.id)
          : provider.resolve?.({ sequenceId, legacyIndex }, { signal });
      if (!answer) throw viewerError('unsupported', 'The provider cannot look up sequences');
      id = await answer;
    }
    if (!id) throw viewerError(lngLat ? 'no_image_near' : 'image_not_found', 'There is no image at the target');
    return id;
  }

  /** The images around a place, nearest first. */
  async function nearby(lngLat: LngLat, radius: number, signal?: AbortSignal): Promise<ImageStub[]> {
    const stubs = await provider.getNear(lngLat, Math.min(radius, capabilities.maxRadius), { signal });
    const distance = (stub: ImageStub): number => metresBetween(lngLat, stub.lngLat);
    return stubs.sort((a, b) => distance(a) - distance(b));
  }

  // Moves

  const navigate = ({ cause, from, to }: Move, phase: NavigateEvent['phase'], error?: ViewerError): void =>
    host.emit('navigate', { phase, cause, from, to, ...(error && { error }) });

  function report(error: ViewerError): void {
    if (!destroyed && !PRIVATE.test(error.code)) host.emit('error', error);
  }

  function start(target: MoveTarget, moveOptions: MoveOptions, cause: Cause, end: AbortSignal): Promise<ImageNode> {
    const search = readTarget(target);
    const id = typeof search === 'string' ? search : null;
    const { lookAt, view } = moveOptions;
    if (lookAt && !isPlace(lookAt)) throw viewerError('invalid_options', 'lookAt is a longitude and a latitude');
    if (!isView(view)) throw viewerError('invalid_options', 'A view is made of numbers');

    const call = ++calls;
    const joins = move && id !== null && move.to === id;
    if (!joins) {
      const stays = !!image && image.id === id;
      // A host that sets the image it was just told about does not hold playback up.
      if (move && !(stays && move.cause === 'playback')) stop(move, viewerError('superseded'), true);
      // A listener may have destroyed the viewer or asked for yet another image.
      if (destroyed) throw viewerError('destroyed');
      if (call !== calls) throw viewerError('superseded');
      if (stays) {
        host.stayed();
        recover();
        hold();
        aim();
        return draw(moveOptions).then(() => image!);
      }
      move = { to: id, from: image && image.id, cause, options: moveOptions, control: linkAbort(), done: defer(), callers: 0 };
    }
    const own = move!;
    own.callers++;
    // The others still wait for the image.
    end.addEventListener('abort', () => --own.callers || stop(own, viewerError('aborted')));
    if (!joins) {
      host.setBusy(true);
      setCursor(null);
      if (cause !== 'playback') {
        release();
        // Playback without an image waits for the first one, whoever asks for it.
        if (image && (id === null || !playback.takes(id))) playback.pause();
      }
      if (!own.over) {
        own.begun = true;
        navigate(own, 'start');
        void run(own, search);
      }
    }
    return own.done.promise;
  }

  async function run(own: Move, search: ImageId | Search): Promise<void> {
    const { cause, options: wishes } = own;
    const { signal } = own.control;
    try {
      // Also where nothing holds it up: a later call of the same task may take its place.
      await host.asleep();
      if (own.over) return;
      const id = typeof search === 'string' ? search : await find(search, signal);
      if (own.over) return;
      own.to = id;
      if (image && image.id === id) {
        own.showing = true;
        await draw(wishes);
      } else {
        // An image that was gone may be there again. Its pose and its links need its place in the graph.
        graph?.restore(id);
        const arrived = await provider.getImage(id, { signal, priority: 'high' });
        if (own.over) return;
        const used = corrections;
        const target = posed(arrived);
        // The pose is as good as what is loaded by now.
        const settled = !!linked?.links(id);
        const { tier, travelBearing } = target.pose;
        const show: NavShowOptions = {
          ...arrival(target, wishes),
          transition: transitionTo(target, wishes),
          isOpened: !image || (OPENING.test(cause) && !links?.some(({ imageId }) => imageId === id)),
          isPassing: cause === 'playback',
          signal,
          onEnter: () => enter(own, arrived, target, settled),
        };
        if (cause === 'playback' && road !== null && travelBearing !== null) {
          owed += bend(road, travelBearing);
          road = travelBearing;
          // An image without a direction keeps the view as it is in the picture, as a flat photo does.
          if (owed && tier !== 'none' && (target.camera ?? target).projection !== 'perspective') {
            show.view = own.view = {};
            face();
          }
        }
        own.showing = true;
        await host.show(levelled(target, used), show);
        if (own.over) return;
        show.onEnter!();
      }
      // A listener of the image event may have asked for another move.
      if (own.over) return;
      own.over = true;
      move = null;
      hold();
      navigate(own, 'end');
      own.done.resolve(image!);
      if (destroyed) return;
      playback.arrived(image!);
      if (fresh && options.autoplay && !isCalm(win, options)) play();
      fresh = false;
      redraw();
      aim();
    } catch (error) {
      let failure = toError(error, own.to);
      if (failure.code === 'invalid_options') {
        // What the caller gave has been checked by now: it is the provider that is wrong. The engine keeps that to itself.
        const { message } = failure;
        failure = own.to === null ? viewerError('provider_error', message, { cause: error }) : viewerError('image_unavailable', message, { cause: error, imageId: own.to });
        own.showing = false;
      }
      stop(own, failure);
    }
  }

  /** Ends a move before it is through. When another one takes its place the loader stays held back. */
  function stop(own: Move, error: ViewerError, replaced = false): void {
    if (own.over) return;
    own.over = true;
    move = null;
    if (!replaced) hold();
    own.control.abort(error);
    if (!destroyed && own.begun) navigate(own, 'cancel', error);
    if (!own.showing) report(error);
    own.done.reject(error);
    // An image that is gone leaves the graph, and with it the links that lead there.
    if (own.to !== null && own.to !== image?.id) forget(own.to, error);
    // The image has come as far as its preview and stays. It is drawn in full, unless that is what just failed.
    if (own.entered) drawn = null;
    if (replaced) return;
    if (own.to !== image?.id || error.code === 'aborted') redraw();
    // The same image is tried once more only where it was not its own fault: everybody has left, or the engine took another one.
    playback.missed(!own.callers || error.code === 'superseded' ? undefined : own.to);
    aim();
  }

  /** Whether it was gone. */
  function forget(id: ImageId, { code }: ViewerError): boolean {
    const isGone = code === 'image_not_found' || code === 'image_unavailable';
    if (isGone) graph?.remove(id);
    return isGone;
  }

  /** The view turns with the road. While the picture loads the user may look around: the turn is made from there. */
  function face(): void {
    if (move?.view && !move.entered) move.view.bearing = wrap360(host.getView().bearing + owed);
  }

  /** The image on screen gets no new tiles while a move or playback runs. */
  const hold = (): void => host.setBusy(!!move || playback.state().state === 'playing');

  /** The view a move ends on. */
  function arrival({ lngLat, pose }: PosedNode, { keepView, view, lookAt }: MoveOptions): ShowOptions {
    const facing = lookAt && pose.tier !== 'none' && { bearing: bearingBetween(lngLat, lookAt) };
    return { keepView: keepView ?? image !== null, ...((view || facing) && { view: { ...view, ...facing } }) };
  }

  function transitionTo(target: PosedNode, { transition = options.transition ?? 'auto' }: MoveOptions): ShowOptions['transition'] {
    if (transition !== 'auto') return transition;
    if (!image) return 'fade';
    const { id, lngLat, sequence: own } = image;
    const isNext = links?.some(({ imageId, kind }) => imageId === target.id && /next|prev/.test(kind));
    const walk = { bearing: bearingBetween(lngLat, target.lngLat), distance: metresBetween(lngLat, target.lngLat) };
    return canWalk(image, target, walk.distance) && (isNext || (own && own.id === target.sequence?.id && isConnected(framesOf(own.id), id, target.id)))
      ? { walk }
      : 'fade';
  }

  // The current image

  /** The frames of a sequence that are loaded. */
  const framesOf = (id: string): readonly ImageStub[] => (sequence?.id === id && sequence.list?.frames) || (graph?.frames(id) ?? []);

  /** Whether a sequence was taken from a vehicle. An answer stands until there are more frames to go by. */
  const carriers = new Map<string, { count: number; driven: boolean | null }>();
  function carrierOf(id: string): boolean | null {
    const frames = framesOf(id);
    const { length: count } = frames;
    let known = carriers.get(id);
    if (!known || count > known.count) carriers.set(id, (known = { count, driven: isDriven(frames) }));
    return known.driven;
  }

  /** With the corrections of the host, and an estimate of what the carrier hides. */
  const posed = <N extends ProviderNode>(from: N) => withCarrier(correctPose(from, corrections), from.sequence && carrierOf(from.sequence.id));

  /** The current image with its place in the sequence. */
  function dress(from: WholeNode): ImageNode {
    const dressed = posed(from);
    const list = sequence?.list;
    const position = list ? list.frames.findIndex(({ id }) => id === from.id) : -1;
    return position < 0 ? dressed : { ...dressed, sequence: { ...from.sequence!, position, count: list!.frames.length } };
  }

  /** `target`: the node as it was given to the host. */
  function enter(own: Move, arrived: ProviderNode, target: PosedNode, settled: boolean): void {
    if (own.over || own.entered) return;
    own.entered = true;
    owed = 0;
    turned = own.view?.bearing ?? turned;
    const previous = image;
    around.abort();
    around = linkAbort();
    again?.stop();
    pause = AGAIN[0];
    if (sequence && sequence.id !== arrived.sequence?.id) {
      sequence.control.abort();
      sequence = null;
    }
    // The host knows the size of every picture by now.
    const { source } = host.getImage()!;
    node = complete(arrived, source!);
    const { camera, pose } = complete(target, source!);
    drawn = { camera, pose: { ...target.pose, cameraHeight: pose.cameraHeight } };
    drawing = Promise.resolve();
    image = dress(node);
    links = answer = alternates = null;
    graph?.retain?.(life, image.lngLat);
    host.emit('image', { image, previous });
    if (destroyed) return;
    findLinks(image, settled);
    if (!sequence && !destroyed) void loadSequence();
  }

  /** `quiet`: that it fails has been told. */
  function findLinks({ id, links: own }: ImageNode, settled: boolean, quiet?: boolean): void {
    const { signal } = around;
    const linkable = !own && capabilities.links !== 'none' && !!provider.getLinks;
    const known = own ? null : linked?.links(id);
    linksKnown = null;
    if (known) learn(known, signal);
    else if (!linkable) setLinks(own ?? []);
    // A listener of these events may have moved on.
    if (signal.aborted || !provider.getLinks || !(linkable || hasAlternates())) return;
    // Also when the graph has an answer: beside a cell that failed only the provider knows how to go on, and it
    // learns that the image is in use.
    const told = ask(() => provider.getLinks!(id, { signal }))
      .then((all) => {
        learn(linkable ? all : { ...all, links: links! }, signal);
        if (!settled) repose();
      })
      .catch((error) => {
        if (signal.aborted) return;
        const failure = toError(error, id);
        failed(failure, quiet);
        if (!links && !quiet) host.lost(failure);
      });
    if (!linkable) return;
    const { promise, resolve } = defer<void>();
    const done = (): void => {
      linksKnown = null;
      resolve();
    };
    linksKnown = promise;
    signal.addEventListener('abort', done);
    void told.then(() => {
      if (signal.aborted) return;
      done();
      // Nobody knows the ways out, and those of the former image mean nothing any more.
      if (!links) mark();
    });
  }

  /** Something around the current image could not be had. */
  function failed(error: ViewerError, quiet?: boolean): void {
    if (!quiet) report(error);
    if (destroyed || !PASSING.test(error.code)) return;
    again?.stop();
    again = startTimeout(pause, () => {
      pause = Math.min(2 * pause, AGAIN[1]);
      if (win.document.hidden) again!.restart(pause);
      else recover();
    }, win);
  }

  /** Asks again for what could not be had: after a while, when the connection is back, and when somebody wants to go on. */
  function recover(): void {
    if (!image || destroyed) return;
    if (!links && !linksKnown) findLinks(image, false, true);
    if (!sequence) void loadSequence(true);
  }

  function setLinks(value: NavLink[]): void {
    passes = stops = null;
    if (links && same(value, links)) return;
    links = value;
    mark();
    host.emit('links', { imageId: image!.id, links: value });
    aim();
  }

  const hasAlternates = (): boolean => options.timeTravel !== false && capabilities.alternates !== 'none';

  /** Takes in what is known around the current image. A listener of the first event may move on before the second. */
  function learn(all: LinkAnswer, signal: AbortSignal): void {
    if (signal.aborted) return;
    answer = all;
    setLinks(all.links);
    if (!signal.aborted) tellAlternates();
  }

  function tellAlternates(): void {
    const next = answer && hasAlternates() ? groupAlternates(image!, answer.alternates, answer.alternatesHasMore) : null;
    if (same(next, alternates)) return;
    alternates = next;
    if (next) host.emit('alternates', { imageId: next.imageId, alternates: next });
  }

  const unwatch = linked?.onChange((ids) => {
    if (!image || !ids.includes(image.id)) return;
    const all = linked.links(image.id);
    // Not before the first answer: it holds the change already.
    if (!all || !links) return;
    learn(all, around.signal);
    // There may be more to mark along the same links.
    mark();
    repose();
  });

  /**
   * Asks for the pose of the current image again, now that more is known around it. A provider that makes links
   * in the browser takes the direction of travel from the images nearby.
   */
  function repose(): void {
    const { signal } = around;
    if (!linked || signal.aborted) return;
    ask(() => provider.getImage(node!.id, { signal, priority: 'low' })).then((again) => {
      if (signal.aborted) return;
      node = complete(again, node!.source);
      dressAgain();
    }, ignore);
  }

  function dressAgain(): void {
    const next = dress(node!);
    if (same(next, image)) return;
    image = next;
    mark();
    redraw();
  }

  function loadSequence(quiet?: boolean): Promise<SequenceFrames | null> {
    const id = image?.sequence?.id;
    if (id === undefined || !provider.getSequence) return Promise.resolve(null);
    const control = linkAbort();
    const frames = ask(() => provider.getSequence!(id, { signal: control.signal, priority: 'low' })).then(
      (list) => {
        if (control.signal.aborted) return null;
        own.list = list;
        stops = null;
        dressAgain();
        host.emit('sequence', { sequenceId: id, frames: list.frames, position: image!.sequence!.position ?? -1 });
        repose();
        return list;
      },
      (error) => {
        if (control.signal.aborted) return null;
        // The next call tries again.
        sequence = null;
        failed(toError(error), quiet);
        return null;
      },
    );
    const own: NonNullable<typeof sequence> = (sequence = { id, control, frames });
    return frames;
  }

  /**
   * Shows the current image again where a view is asked for, where its pose is not the one it was drawn with, and
   * where it never got beyond its preview. Which way the view looks after a change of the pose is up to the host.
   */
  function draw(moveOptions: MoveOptions = {}): Promise<void> {
    const { camera, pose } = image!;
    const look: Look = { camera, pose };
    let { view } = arrival(image!, moveOptions);
    if (same(look, drawn) && !view) return drawing;
    const { bearing } = host.getView();
    // Nobody asked for the bearing that playback has turned to, so it goes with the picture.
    if (!view && drawn && pose.bearing !== null && angleDiff(turned, bearing) < 1e-6) {
      view = { bearing: (turned = wrap360(bearing + pose.bearing - (drawn.pose.bearing ?? 0))) };
    }
    const known = drawn?.pose.travelBearing;
    drawn = look;
    const own = (drawing = host.show(levelled(image!, corrections), { keepView: true, ...(view && { view }), transition: 'cut' }));
    own.then(
      () => {
        // Where the picture kept its place, the view has followed what is known better of the road by now.
        const { travelBearing } = pose;
        if (known != null && travelBearing !== null && angleDiff(bearing, host.getView().bearing) > 1e-6) owed -= signedDiff(known, travelBearing);
      },
      () => {
        if (own === drawing) drawn = null;
      },
    );
    return own;
  }

  function redraw(): void {
    if (image && !move && !destroyed) draw().catch(ignore);
  }

  // The ground

  /** Shows the arrows. Those of the former image stay as long as nobody knows the ways out of this one. */
  function mark(): void {
    if (destroyed || (image && !links && linksKnown)) return;
    const { linkMarkers = 'road' } = options;
    const own = sequence?.list?.frames ?? [];
    arrows =
      image && links?.length && linkMarkers !== 'none'
        ? arrowsOf(image, links, linkMarkers === 'road' ? host.getPlace(image) : undefined, (place) => graph?.near(place, SNAP) ?? own)
        : [];
    const ahead = arrows.length ? host.getView().bearing : 0;
    host.setGroundMarkers(
      arrows.map(({ reach, ...arrow }) => {
        const side = SIDES[Math.round(wrap360(arrow.bearing - ahead) / 90) % 4]!;
        return { ...arrow, label: host.format(side, { distance: reach }), hint: host.distance(reach) };
      }),
    );
  }

  /** Where on the ground a press counts; null where only its direction does. */
  function spotOf(from: ImageNode, { bearing, pitch }: Unprojected): LngLat | null {
    const distance = groundDistance(from, pitch);
    return distance === null ? null : placeAt(from, bearing, Math.min(distance, GROUND_REACH));
  }

  function passesOf(from: ImageNode, known: readonly NavLink[], stubs?: readonly ImageStub[]): Set<string | null> {
    const collect = (): Set<string | null> =>
      new Set(
        known.map(({ imageId, bearing, distance, sequenceId }) => {
          if (sequenceId !== undefined) return sequenceId;
          const near = stubs ?? graph!.near(placeAt(from, bearing, distance), 1);
          return near.find(({ id }) => id === imageId)?.sequenceId ?? prefetch.known(imageId)?.node?.sequence?.id ?? null;
        }),
      );
    return stubs ? collect() : (passes ??= collect());
  }

  /** The images farther out that a press can go to. Those around the current image are kept. */
  function stopsFrom(from: ImageNode, known: readonly NavLink[]): Stop[] {
    const current = known === links && from.id === image?.id;
    if (current && stops) return stops;
    const passing = (current && answer?.alternates.slice(0, PASSES)) || [];
    // An image that is gone is in the list of the sequence, but no longer in the graph.
    const found = stopsOf(from, [...known, ...passing], (id) => graph?.frames(id) ?? framesOf(id));
    if (current) stops = found;
    return found;
  }

  /**
   * The image a press goes to, by what is loaded, or by the images around the place where there is no graph.
   * `early`: the links are still on their way. Then only the own sequence is sure to come first.
   */
  function choose(
    point: Unprojected,
    from: ImageNode | null,
    links: readonly NavLink[] | null,
    stubs?: readonly ImageStub[],
    early = false,
  ): ImageId | null {
    const { clickToGo = true } = options;
    if (!from || !clickToGo || from.pose.tier === 'none') return null;
    const known = links ?? [];
    const distance = groundDistance(from, point.pitch) ?? 0;
    if (distance > GROUND_REACH && distance <= SIGHT) {
      const stop = stopAt(stopsFrom(from, known), point.bearing, distance);
      // Where the own sequence ends before the place, another pass may go on.
      if (early && !links && !(stop && stop.off <= SNAP)) return null;
      if (stop) return stop.id;
    }
    const spot = spotOf(from, point);
    if (spot) {
      const near = stubs ?? graph?.near(spot, SNAP);
      // Only the provider can tell what is there.
      if (!near) return null;
      const hit = imageAt(from, spot, near, known, passesOf(from, known, stubs));
      if (hit && (links || !early || hit.sequenceId === from.sequence?.id)) return hit.id;
    }
    return clickToGo === true ? linkToward(known, point.bearing, AHEAD_WINDOW)?.imageId ?? null : null;
  }

  const groundClick = (point: Unprojected): ImageId | null => choose(point, image, links);

  function press(event: SceneClickEvent): void {
    if (destroyed) return;
    const tell = (id: ImageId | null): void => host.emit('sceneclick', { ...event, targetImageId: id });
    release();
    const own: Press = (waiting = { control: linkAbort() });
    const go = (): void => {
      if (waiting !== own || own.timer || own.id === undefined) return;
      waiting = null;
      if (own.id === null) return;
      walk = linkAbort();
      void moveTo(own.id, { signal: walk.signal }, 'click');
    };
    if (options.doubleClickZoom !== false) {
      own.timer = startTimeout(PAIR_TIME, () => {
        own.timer = null;
        go();
      }, win);
    }
    const found = (id: ImageId | null): void => {
      if (destroyed) return;
      own.id = id;
      tell(waiting === own ? id : null);
      prefetch.update();
      go();
    };
    // Playback may be at the next image by the time of the answer. The press was made on this one.
    const { signal: here } = around;
    let from = image;
    let known = links;
    const pick = (stubs?: readonly ImageStub[]): ImageId | null => {
      if (!here.aborted) [from, known] = [image, links];
      return choose(event, from, known, stubs, !here.aborted && !!linksKnown);
    };
    const id = pick();
    const spot = graph || !image ? null : spotOf(image, event);
    if (id !== null || !image || options.clickToGo === false || !(spot || linksKnown)) return found(id);
    // The answer takes a request, or the one for the links that is under way.
    const { signal } = own.control;
    void task(async () => {
      const stubs =
        spot &&
        (await nearby(spot, SNAP, signal).catch((error: unknown) => {
          report(toError(error));
          return [];
        }));
      return among(() => pick(stubs ?? undefined), () => !here.aborted);
    }, signal).then((late) => found(late ?? null), () => found(null));
  }

  /** Ends the wait of a press. */
  function release(): void {
    waiting?.timer?.stop();
    waiting?.control.abort();
    waiting = null;
  }

  function dropPress(): void {
    release();
    if (!move?.entered) walk?.abort();
    prefetch.update();
  }

  function setCursor(cursor: GroundCursor | null): void {
    if (cursor || pointed) host.setGroundCursor(cursor);
    pointed = !!cursor;
  }

  function groundHover(point: Unprojected | null): void {
    if (destroyed) return;
    const distance = point && image && !move && options.clickToGo !== false ? groundDistance(image, point.pitch) : null;
    if (distance === null || distance > SIGHT) return setCursor(null);
    // Without a graph the press itself has to ask.
    setCursor({ bearing: point!.bearing, distance, state: !graph || groundClick(point!) !== null ? 'go' : 'none' });
  }

  // What comes next

  const prefetch = createPrefetch({
    rank() {
      if (destroyed) return [];
      const id = waiting?.timer && waiting.id;
      const pressed: Want[] = id ? [{ id, base: true, now: true }] : [];
      if (win.document.hidden || !image || (move ? move.cause !== 'playback' : !links)) return id ? pressed : null;
      if (playback.state().state === 'playing') return [...pressed, ...playback.ahead()];
      if (move || !links || options.prefetch === false) return pressed;
      const next = (list?: readonly NavLink[]): ImageId | undefined => list?.find(({ kind }) => kind === 'next')?.imageId;
      const first = next(links);
      const second = first && next(prefetch.known(first)?.links);
      return [
        ...pressed,
        ...(first ? [{ id: first, base: true, onward: true }] : []),
        ...(faced ? [{ id: faced, base: true }] : []),
        ...(second ? [{ id: second }] : []),
      ];
    },
    node: (id, signal) => ask(() => provider.getImage(id, { signal, priority: 'low' })),
    async links({ id, links: own }, signal) {
      const known = own ?? linked?.links(id)?.links;
      if (known || capabilities.links === 'none' || !provider.getLinks) return known ?? [];
      return (await provider.getLinks(id, { signal, priority: 'low' })).links;
    },
    draw: (found, signal, isFile) => host.preload(correctPose(found, corrections), { signal, isFile }),
    failed(id, error) {
      if (forget(id, toError(error))) playback.gone(id);
    },
  });

  /** What is known about an image that playback may come through, on the side that it goes on to. */
  function about(id: ImageId, side: 'next' | 'prev'): Place | null {
    if (id === image?.id) return links && { links, travel: image.pose.travelBearing };
    const known = prefetch.known(id);
    const found = linked?.links(id)?.links ?? known?.links;
    if (found) return { links: found, travel: graph?.track(id) ?? known?.node?.pose.travelBearing ?? null };
    return linked ? null : listed(id, side);
  }

  /** The same from the list of the sequence. Beyond its ends and its gaps only the provider knows how to go on. */
  function listed(id: ImageId, side: 'next' | 'prev'): Place | null {
    const frames = sequence?.list?.frames ?? [];
    const at = frames.findIndex((frame) => frame.id === id);
    const by = side === 'next' ? 1 : -1;
    const here = frames[at];
    for (let i = at + by, last = here, to; last && (to = frames[i]) && metresBetween(last.lngLat, to.lngLat) <= STRIDE; i += by) {
      const distance = metresBetween(here!.lngLat, to.lngLat);
      const { id: imageId, projection, capturedAt } = (last = to);
      if (distance >= BURST) return { links: [{ imageId, kind: side, bearing: bearingBetween(here!.lngLat, to.lngLat), distance, projection, capturedAt }], travel: null };
    }
    return null;
  }

  /** Prefetches for the direction the view has now. */
  function aim(): void {
    faced = links ? (linkToward(arrows, host.getView().bearing, AHEAD_WINDOW)?.id ?? linkFor('forward')?.imageId) : undefined;
    prefetch.update();
  }

  /** Lets playback out of the move it began. */
  let going: LinkedAbort | undefined;

  const playback = createPlayback(
    {
      window: win,
      image: () => image,
      isReady: () => !!image && !move,
      about,
      among,
      room: () => (options.prefetch === false ? [1, 1] : host.room()),
      isAsked: (id) => move?.to === id || !!prefetch.known(id)?.drawn,
      isThere: (id) => !!prefetch.known(id)?.there,
      ready(id) {
        prefetch.update();
        return prefetch.ready(id);
      },
      go(id) {
        const { tier, travelBearing } = image!.pose;
        if (tier === 'none') road = null;
        else if (road === null) {
          road = travelBearing;
          owed = 0;
        }
        going = linkAbort();
        void moveTo(id, { transition: 'cut', signal: going.signal }, 'playback');
      },
      stop() {
        if (!move?.entered) going?.abort();
      },
      changed(state) {
        if (state.state !== 'playing') road = null;
        hold();
        host.emit('playback', { ...state });
        prefetch.update();
      },
    },
    options.speed,
  );

  function play(playOptions?: PlayOptions): void {
    fresh = false;
    if (!destroyed) playback.play(playOptions);
  }

  const onVisibility = (): void => {
    playback.visibility();
    prefetch.update();
  };
  win.document.addEventListener('visibilitychange', onVisibility);
  win.addEventListener?.('online', recover);

  // Asking

  const moveTo = (target: MoveTarget, moveOptions?: MoveOptions, cause: Cause = 'api'): Promise<ImageNode> =>
    task((end) => start(target, moveOptions ?? {}, cause, end), moveOptions?.signal);

  function linkFor(direction: StepDirection): NavLink | null {
    if (direction === 'next' || direction === 'prev') return links?.find(({ kind }) => kind === direction) ?? null;
    if (!links || image!.pose.tier === 'none') return null;
    return linkToward(links, host.getView().bearing + TURNS[direction], direction === 'forward' || direction === 'back' ? AHEAD_WINDOW : 30);
  }

  /**
   * Looks for something among the links, and again once the provider has said all it knows. Undefined when it is
   * no longer wanted by then.
   */
  async function among<T>(pick: () => T | null, wanted: () => boolean): Promise<T | null | undefined> {
    // For a listener of the image event, which comes before the links are asked for.
    if (!links) await null;
    if (!links && !move) recover();
    let found = pick();
    while (!found && linksKnown) {
      await linksKnown;
      if (!wanted()) return undefined;
      found = pick();
    }
    return found;
  }

  const step = (direction: StepDirection, moveOptions?: MoveOptions, cause?: Cause): Promise<ImageNode | null> =>
    task(async () => {
      const call = calls;
      const turn = ++steps;
      // Until a link is found this is no move, and a running one goes on.
      const link = await among(() => linkFor(direction), () => call === calls && turn === steps);
      if (link === undefined) throw viewerError('superseded');
      return link && moveTo(link.imageId, moveOptions, cause);
    }, moveOptions?.signal);

  const follow = ({ id, bearing }: GroundMarker, cause: Cause): Promise<ImageNode | null> =>
    task(async () => {
      const call = calls;
      // What was drawn last can still be the way to the image one is at by now.
      const found = links && arrows.some((arrow) => arrow.id === id) ? { id } : await among(() => links && linkToward(arrows, bearing, AHEAD_WINDOW), () => call === calls);
      if (found === undefined) throw viewerError('superseded');
      return found && moveTo(found.id, {}, cause);
    });

  return {
    moveTo,
    step,
    follow,
    groundClick,
    press,
    dropPress,
    groundHover,
    viewChanged() {
      if (destroyed) return;
      face();
      setCursor(null);
      rest?.stop();
      rest = startTimeout(REST, () => {
        mark();
        aim();
      }, win);
    },
    refresh(changed) {
      if (destroyed) return;
      if ('speed' in changed) playback.setSpeed(options.speed ?? 1);
      mark();
      if (image && !answer && !linksKnown && hasAlternates()) findLinks(image, true);
      else tellAlternates();
      aim();
    },
    getImage: () => image,
    getLinks: () => links,
    getAlternates: () => alternates,
    getSequence: () => task(() => (sequence ? sequence.frames : loadSequence())),
    play,
    pause() {
      fresh = false;
      playback.pause();
    },
    canPlay: () => playback.canGo(),
    getPlayback: () => ({ ...playback.state() }),
    setPoseCorrections(value) {
      if (destroyed) return;
      corrections = value;
      if (node) dressAgain();
    },
    destroy() {
      if (destroyed) return;
      setCursor(null);
      destroyed = true;
      life.abort();
      win.document.removeEventListener('visibilitychange', onVisibility);
      win.removeEventListener?.('online', recover);
      rest?.stop();
      again?.stop();
      release();
      playback.destroy();
      prefetch.update();
      unwatch?.();
      graph?.retain?.(life, null);
      around.abort();
      sequence?.control.abort();
      if (move) stop(move, viewerError('destroyed'));
    },
  };
};
