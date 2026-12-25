// Moves along the sequence at a steady speed over the ground. Where the images lie closer together than they can be
// loaded, it leaves some of them out.

import { startTimeout, type Timeout } from '../shared/abort.ts';
import { angleDiff, clamp } from '../shared/angles.ts';
import type { ViewerWindow } from '../shared/env.ts';
import { isThrottled } from '../shared/image-host.ts';
import type { ImageId, ImageNode, NavLink, PlaybackSpeed, PlaybackState, PlayOptions } from '../types/index.ts';
import { linkToward } from './ground.ts';
import type { Want } from './prefetch.ts';

/** Metres per second at speed 1. */
const PACE = 8;
/** An image stays at least and at most this long, in ms. */
const SHORTEST = 120;
const LONGEST = 1500;
const SPEEDS: readonly unknown[] = [1, 2, 4];
/** Milliseconds an image may be late before that counts as waiting. */
const GRACE = 150;
/** Milliseconds between two images that have to be loaded: at first, from a throttled source, and at most. */
const EVERY = [160, 250, 1200] as const;
/** What a late image makes of that time, and what so many ms without one do. */
const [SLOWER, FASTER, WHILE] = [1.3, 0.8, 5000];
/** The first image after a start is loaded beside another one, so half its time is what one takes. At most three times as long. */
const [FIRST, FIRST_MOST] = [0.5, 3];
/** An image is left out for at most so many metres, and so many degrees between the roads at both ends. */
export const STRIDE = 40;
const BEND = 30;
/** Images ahead: as many as are shown in this time, but at least and at most so many. */
const AHEAD = [2500, 3, 8] as const;
/** So many images in a row may be missing before playback stops. */
const MISSES = 3;
/** Milliseconds that playback waits for an image while one behind it is there. */
const PATIENCE = 1500;

/** What is known about an image on the way. */
export interface Place {
  links: readonly NavLink[];
  /** The direction of travel there. */
  travel: number | null;
}

/** One image that will be shown. */
interface Step {
  readonly id: ImageId;
  /** The link that leads to it: from the image before it, which may be one that is left out. */
  readonly link: NavLink;
  /** Whether the way went along the sequence there. */
  readonly along: boolean;
  /** Metres from the image that is shown before it. */
  distance: number;
  /** The time between two images that it was planned with. */
  readonly every: number;
  /** How many images in a row cannot be had right before it. */
  misses: number;
  /** It was asked for before it was planned, so that it comes in time says nothing about the line. */
  readonly isOld: boolean;
}

/** What playback needs from the navigator. */
export interface Route {
  readonly window: ViewerWindow;
  /** The image on screen. */
  image(): ImageNode | null;
  /** Whether there is an image to go on from, and no move under way. */
  isReady(): boolean;
  /** Null as long as nobody can tell. */
  about(id: ImageId, side: 'next' | 'prev'): Place | null;
  /** Looks for something among the links of the image on screen, again when more of them are known. */
  among<T>(pick: () => T | null, wanted: () => boolean): Promise<T | null | undefined>;
  /** How many images may be loaded ahead, and how many of them decoded. */
  room(): [most: number, decoded: number];
  /** Whether the picture of an image has been asked for. */
  isAsked(id: ImageId): boolean;
  /** Whether at least the file of its picture has come. */
  isThere(id: ImageId): boolean;
  /** Loads an image ahead of the move to it. Resolves too when that does not work. */
  ready(id: ImageId): Promise<void>;
  go(id: ImageId): void;
  /** Calls the move off that go() began, unless its image is on screen already or somebody else waits for it. */
  stop(): void;
  changed(state: PlaybackState): void;
}

export interface Playback {
  play(options?: PlayOptions): void;
  pause(): void;
  setSpeed(speed: PlaybackSpeed): void;
  state(): PlaybackState;
  /** Whether it has a way on from the image on screen. */
  canGo(): boolean;
  /** Whether a move to an image goes along the way. Playback goes on from there then. */
  takes(id: ImageId): boolean;
  /** The images it will need, as far as the way is known. */
  ahead(): Want[];
  /** A move is over, whoever asked for it. */
  arrived(image: ImageNode): void;
  /** A move has come to nothing. The id is given where it cannot be had. */
  missed(id?: ImageId | null): void;
  /** An image that was to be loaded ahead is gone. */
  gone(id: ImageId): void;
  /** The page was hidden, or is visible again. */
  visibility(): void;
  destroy(): void;
}

const linkOf = (links: readonly NavLink[], kind: NavLink['kind']): NavLink | undefined => links.find((link) => link.kind === kind);

/** The direction of travel at an image. Where it is not known, its neighbours in the sequence tell. */
function roadOf({ links, travel }: Place): number | null {
  const next = linkOf(links, 'next');
  const back = linkOf(links, 'prev');
  return travel ?? next?.bearing ?? (back ? back.bearing + 180 : null);
}

/** The link that goes on from an image: along the sequence, or into the one that continues it on that side. */
function follow(place: Place, along: boolean): NavLink | null {
  const { links } = place;
  const direct = linkOf(links, along ? 'next' : 'prev');
  const road = roadOf(place);
  if (direct || road === null) return direct ?? null;
  return linkToward(links.filter((link) => link.kind === 'continue'), along ? road : road + 180, 90);
}

/** Whether the way goes along the sequence that a link has led into. It may run against the former one. */
function goesAlong(link: NavLink | null, place: Place, along: boolean): boolean {
  const road = link?.kind === 'continue' ? roadOf(place) : null;
  return road === null ? along : angleDiff(road, link!.bearing) < 90;
}

/** The same link for somebody who has turned round. */
const reverse = (link: NavLink | null): NavLink | null => link && { ...link, bearing: link.bearing + 180 };

export function createPlayback(route: Route, speed: PlaybackSpeed | undefined): Playback {
  const { window: win } = route;
  const speedOf = (value: unknown, former: PlaybackSpeed): PlaybackSpeed => (SPEEDS.includes(value) ? (value as PlaybackSpeed) : former);
  let state: PlaybackState = { state: 'paused', speed: speedOf(speed, 1), direction: 'forward', buffering: false };
  /** The images that will be shown. It grows at its far end, so that nothing is loaded in vain. */
  let steps: Step[] = [];
  /** Whether the way went along the sequence or against it at the link that led to the image, and that link. */
  let along = true;
  let entry: NavLink | null = null;
  /** The image on the way whose links are needed to plan on. */
  let missing: ImageId | null = null;
  /** Images that cannot be had. */
  const gone = new Set<ImageId>();
  /** The time between two images that steps are planned with. */
  let every = 0;
  /** When it was changed last. */
  let tunedAt = 0;
  /** When playback began, until the first image that was asked for since then has come. */
  let begunAt = Infinity;
  let shownAt = -Infinity;
  /** When the image on screen should have come. A small delay is made up for by the next one. */
  let startedAt = -Infinity;
  /** When the next one should come. */
  let due = Infinity;
  /** Whatever changes the plan begins a new round, with timers of its own, and leaves the old one without effect. */
  let timers: Timeout[] = [];

  const now = (): number => win.performance.now();
  const isPlaying = (): boolean => state.state === 'playing';

  /** Where to go from the image on screen, and whether that is along the sequence. */
  function way(): [link: NavLink | null, along: boolean] {
    const place = route.image() && route.about(route.image()!.id, 'next');
    if (!place) return [null, along];
    const side = goesAlong(entry, place, along);
    return [follow(place, side), side];
  }

  function set(change: Partial<PlaybackState>): void {
    const next = { ...state, ...change };
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    state = next;
    route.changed(next);
  }

  function halt(): void {
    for (const timer of timers) timer.stop();
    timers = [];
    due = Infinity;
  }

  /** Milliseconds from the image before a step to its own. A provider may have left the distance out. */
  const timeOf = ({ distance, every: usual }: Step): number => clamp((distance / PACE / state.speed) * 1000 || usual, SHORTEST, LONGEST);

  /** The next image to show behind another one. Null where the way ends, and where nobody knows yet how it goes on. */
  function stride(from: Pick<Step, 'id' | 'along'> & { link: NavLink | null }): Step | null {
    const isFirst = !steps.length;
    const enough = (PACE * state.speed * every) / 1000;
    let start: [Place, NavLink] | undefined;
    let at: Step | undefined;
    // A bound for links that lead round in a circle.
    for (let left = 100; left--; ) {
      const { id, link: entry, along } = at ?? from;
      const usable = at && !gone.has(id) ? at : null;
      const place = route.about(id, along ? 'next' : 'prev');
      if (!place) {
        missing = id;
        return usable;
      }
      const side = goesAlong(entry, place, along);
      const link = follow(place, side);
      if (!link) return usable;
      start ||= [place, link];
      const { imageId, kind } = link;
      const distance = (at?.distance ?? 0) + link.distance;
      if (usable && (distance > STRIDE || isBend(...start, link))) return usable;
      at = { id: imageId, link, along: side, distance, every, misses: (at?.misses ?? 0) + +gone.has(id), isOld: route.isAsked(imageId) };
      if (!gone.has(imageId) && (kind === 'continue' || !link.distance || !(distance < enough) || (isFirst && at.isOld))) return at;
    }
    return null;
  }

  /** Whether the road behind a link goes another way than where a step begins. */
  function isBend({ travel }: Place, { bearing }: NavLink, link: NavLink): boolean {
    const then = route.about(link.imageId, 'next')?.travel ?? null;
    return (travel === null || then === null ? angleDiff(bearing, link.bearing) : angleDiff(travel, then)) > BEND;
  }

  /** Makes the route as long as it should be, as far as the way is known. */
  function plan(): Step | null {
    const image = route.image();
    if (!image) return null;
    const [time, least, most] = AHEAD;
    every = Math.max(every, EVERY[+isThrottled(image.source)]!);
    missing = null;
    const isLong = (): boolean => steps.length >= least && steps.reduce((sum, step) => sum + timeOf(step), 0) >= time;
    while (steps.length < Math.min(most, route.room()[0]) && !isLong()) {
      const step = stride(steps[steps.length - 1] ?? { id: image.id, link: entry, along });
      if (!step) break;
      steps.push(step);
    }
    return steps[0] ?? null;
  }

  /** Has what nobody has asked for yet planned anew. */
  function cut(): void {
    const at = steps.findIndex(({ id }) => !route.isAsked(id));
    if (at >= 0) steps.length = at;
  }

  /** A step came late, or has not come yet. Those planned from now on lie further apart. */
  function slowDown(step: Step): void {
    const first = Math.min((now() - begunAt) * FIRST, step.every * FIRST_MOST);
    every = Math.min(Math.max(every, step.every * SLOWER, first), EVERY[2]);
    cut();
  }

  /**
   * Leaves an image out that cannot be had. False where it is one too many in a row. That one stays until the move to
   * it has failed, which tells everybody.
   */
  function pass(id: ImageId, hasFailed = false): boolean {
    const at = steps.findIndex((step) => step.id === id);
    if (at < 0) return true;
    const { distance, misses } = steps[at]!;
    const next = steps[at + 1];
    const isFine = misses + (next?.misses ?? 0) + 1 < MISSES;
    if (!isFine && !hasFailed) return false;
    gone.add(id);
    steps.splice(at, 1);
    if (next) {
      next.distance += distance;
      next.misses += misses + 1;
    }
    return isFine;
  }

  async function run(): Promise<void> {
    halt();
    if (!isPlaying() || win.document.hidden) return;
    const own = timers;
    const wanted = (): boolean => own === timers;
    const late = startTimeout(Math.max(0, shownAt + SHORTEST - now()) + GRACE, () => set({ buffering: true }), win);
    timers.push(late);
    if (!route.isReady()) return;

    const step = await route.among(plan, wanted);
    if (!wanted()) return;
    if (!step) {
      halt();
      return set({ state: missing === null ? 'ended' : 'paused', buffering: false });
    }
    const wait = Math.max(0, startedAt + timeOf(step) - now(), shownAt + SHORTEST - now());
    due = now() + wait;
    late.restart(wait + GRACE);
    const pause = new Promise<void>((resolve) => timers.push(startTimeout(wait, resolve, win)));
    // Also while the move to it is under way, which tries again what could not be loaded ahead.
    const patience = startTimeout(wait + PATIENCE, () => {
      const isStuck = !route.isThere(step.id) && route.image()?.id !== step.id;
      if (!isStuck || !steps.some(({ id }) => route.isThere(id)) || !pass(step.id)) return patience.restart(GRACE);
      route.stop();
      void run();
    }, win);
    timers.push(patience);
    await Promise.all([route.ready(step.id), pause]);
    if (!wanted()) return;
    if (steps[0] === step) route.go(step.id);
    // It turned out to be gone.
    else void run();
  }

  return {
    play({ speed: pace, direction = state.direction } = {}) {
      if (direction !== state.direction) {
        along = !along;
        entry = reverse(entry);
        route.stop();
        // An image that is on screen already stays. It does not lie on the new way.
        steps = route.isReady() ? [] : steps.slice(0, 1).map((step) => ({ ...step, along: !step.along, link: reverse(step.link)!, distance: 0 }));
      }
      gone.clear();
      for (const step of steps) step.misses = 0;
      cut();
      begunAt = tunedAt = now();
      set({ state: 'playing', speed: speedOf(pace, state.speed), direction });
      void run();
    },
    pause() {
      if (!isPlaying()) return;
      halt();
      set({ state: 'paused', buffering: false });
      route.stop();
    },
    setSpeed(value) {
      set({ speed: speedOf(value, state.speed) });
      cut();
      void run();
    },
    state: () => state,
    canGo: () => !!way()[0],
    takes(id) {
      if (!isPlaying()) return false;
      if (steps[0]?.id === id) return true;
      // One that would have been left out joins the route.
      const [link, side] = way();
      if (link?.imageId !== id) return false;
      halt();
      if (steps[0] && !((steps[0].distance -= link.distance) > 0)) steps = [];
      steps.unshift({ id, link, along: side, distance: link.distance, every, misses: 0, isOld: route.isAsked(id) });
      return true;
    },
    ahead() {
      if (steps[0] && now() - due > GRACE) slowDown(steps[0]);
      plan();
      const decoded = route.room()[1];
      const wants: Want[] = steps.map(({ id }, i) => (i < decoded ? { id, base: true } : { id, file: true }));
      if (missing !== null && missing !== route.image()?.id) wants.push({ id: missing, onward: true });
      return wants;
    },
    arrived({ id }) {
      const time = now();
      const lag = time - due;
      const isSlight = lag >= 0 && lag <= GRACE;
      const [step] = steps;
      if (step?.id === id) {
        ({ along, link: entry } = step);
        steps.shift();
        if (lag > GRACE) {
          slowDown(step);
          tunedAt = time;
        } else if (time - tunedAt > WHILE && steps.every(({ id }) => route.isAsked(id))) {
          every *= FASTER;
          tunedAt = time;
        }
      } else {
        steps = [];
        along = state.direction === 'forward';
        entry = null;
      }
      if (step?.id !== id || !step.isOld) begunAt = Infinity;
      shownAt = time;
      startedAt = isSlight ? due : time;
      set({ buffering: false, ...(state.state === 'ended' && { state: 'paused' }) });
      void run();
    },
    missed(id) {
      if (id == null || pass(id, true)) void run();
      else {
        halt();
        set({ state: 'paused', buffering: false });
      }
    },
    gone: (id) => void pass(id),
    visibility() {
      // An image that was on screen while nobody could see it gets its time now.
      if (!win.document.hidden && isPlaying()) shownAt = startedAt = now();
      void run();
    },
    destroy() {
      halt();
      state = { ...state, state: 'paused', buffering: false };
    },
  };
}
