// Marking faces and number plates that can still be recognised, and the places that were sent from here. A place is kept
// as the line around it in the stored image, so it stays where it is when the view turns or zooms.

import { clamp } from '../shared/angles.ts';
import type { TextKey } from '../shared/i18n.ts';
import type { BlurArea, ImageId, ScreenPoint, ViewerApi, ViewTarget } from '../types/index.ts';
import { put, show, write } from './dom.ts';
import type { Maker } from './dom.ts';
import type { UiHost } from './internal.ts';
import type { Parts } from './parts.ts';

/** Boxes in one request. */
const MOST = 10;
/** Px of a box that a tap or the button puts down, and of the smallest. */
const USUAL = 60;
const LEAST = 8;
/** Px that a pointer may stray before a press becomes a drag, and that an arrow key moves a box. */
const SLOP = 6;
const STEP = 5;
/** Times its height that a box is wide from which on it is taken for a number plate. */
const PLATE = 1.8;
/** Points along each side of a box as it is drawn, and as it is sent, where a bulge between two of them would count. */
const SIDE = 8;
const FINE = 64;
/** Px that the button of a box takes over or under it, for a mouse and for a finger. */
const REACH = [36, 44] as const;
/** Dots along the longer side of a place that was sent: too few for a face or a number to be made out. */
const DOTS = 4;

type Place = [u: number, v: number];
type Point = [x: number, y: number];
export type Rect = [left: number, top: number, right: number, bottom: number];

const span = (values: number[]): [low: number, high: number] => [Math.min(...values), Math.max(...values)];
const around = ([x, y]: Point, width = USUAL, height = USUAL): Rect => [x - width / 2, y - height / 2, x + width / 2, y + height / 2];
const middleOf = ([left, top, right, bottom]: Rect): Point => [(left + right) / 2, (top + bottom) / 2];

/** Points along the edge of a box, clockwise from the top left corner. */
export function outline([left, top, right, bottom]: Rect, side = SIDE): ScreenPoint[] {
  return Array.from({ length: 4 * side }, (_, i) => {
    // Over the four sides, up and down again.
    const along = (at: number): number => clamp(1.5 - Math.abs((at / side) % 4 - 1.5), 0, 1);
    return { x: left + (right - left) * along(i), y: top + (bottom - top) * along(i + 3 * side) };
  });
}

/** The box of the stored image around a closed line, rounded outwards. `isRound`: the image is a panorama. */
export function enclose(line: readonly Place[], isRound: boolean): BlurArea['box'] {
  const start = line[0]!;
  let [u] = start;
  // The short way from each point to the next, across the seam if need be.
  const across = [...line, start].map(([next]) => (u = isRound ? next - Math.round(next - u) : next));
  let [x0, x1] = span(across);
  let [y0, y1] = span(line.map(([, v]) => v));
  // The line goes round a pole, which it holds as well.
  if (Math.abs(u - start[0]) > 0.5) {
    [x0, x1] = [0, 1];
    if (y0 + y1 < 1) y0 = 0;
    else y1 = 1;
  }
  const turns = Math.floor(x0);
  x1 -= turns;
  return [Math.floor((x0 - turns) * 1e5) / 1e5, Math.floor(y0 * 1e5) / 1e5, Math.ceil((x1 > 1 ? x1 - 1 : x1) * 1e5) / 1e5, Math.ceil(y1 * 1e5) / 1e5];
}

/** The box from a corner that stays to a point, no smaller than LEAST. */
export function between([fixedX, fixedY]: Point, [x, y]: Point): Rect {
  const side = (from: number, to: number) => span([from, to < from ? Math.min(to, from - LEAST) : Math.max(to, from + LEAST)]);
  const [left, right] = side(fixedX, x);
  const [top, bottom] = side(fixedY, y);
  return [left, top, right, bottom];
}

interface Box {
  readonly element: HTMLElement;
  /** The button that removes it. */
  readonly removing: HTMLElement;
  line: Place[];
  /** What is sent. */
  area: BlurArea['box'];
  /** Where it is on the screen; null behind the view. */
  rect: Rect | null;
  /** The view it was put down in. */
  view: ViewTarget;
  kind: BlurArea['kind'];
  /** Somebody has said what it is. Until then its shape does. */
  isSure?: boolean;
}

/** A pointer that is down. */
interface Hand {
  /** What was heard of it last. */
  last: PointerEvent;
  from: Point;
  /** None until the pointer has gone far enough to draw one. */
  box?: Box | undefined;
  /** The box before. */
  was?: Box | undefined;
  /** The corners that go along and stay. Without them all of the box goes along. */
  corners?: [pulled: Point, fixed: Point];
}

export interface Marking {
  /** The places in the picture, a line of help and a bar. */
  readonly elements: readonly HTMLElement[];
  readonly isOpen: boolean;
  open(): void;
  /** Leaves without sending. Returns whether there was something to leave. */
  close(): boolean;
  /** Brings the texts up to date, and ends where another image is shown. */
  sync(): void;
  /** Puts all places where the view has them. */
  look(): void;
}

interface Setup {
  viewer: ViewerApi;
  host: UiHost;
  stage: Element;
  make: Maker;
  parts: Parts;
  /** The control is switched on, and somebody takes the requests. */
  isWanted(): boolean;
  /** The main pointer is a finger. */
  isTouch(): boolean;
  /** There is little room. */
  isSmall(): boolean;
  /** Shows a few words for a moment. */
  tell(text: string): void;
  /** It has begun or ended. */
  changed(isOpen: boolean): void;
}

export function createMarking({ viewer, host, stage, make, parts: { button, group }, isWanted, isTouch, isSmall, tell, changed }: Setup): Marking {
  const root = stage.getRootNode() as ShadowRoot;
  const win = stage.ownerDocument.defaultView!;
  const scene = stage.querySelector('[role="region"]')!;
  /** The image that is marked. */
  let session: { imageId: ImageId } | null = null;
  let boxes: Box[] = [];
  /** The one that the bar is about. A pointer chooses, the keyboard gives it the focus too. */
  let chosen: Box | undefined;
  let hand: Hand | null = null;
  let isBusy = false;
  let hasFailed = false;
  let former: HTMLElement | null = null;
  /** What lies over the places that were sent. One without a width has no colours yet, and is grey. */
  const patches = new Map<Place[], HTMLCanvasElement>();

  const say = (key: TextKey): string => host.texts().text(key);
  const announce = (key: TextKey): void => viewer.core.announce(say(key));
  const isFull = (): boolean => boxes.length >= MOST;

  // ---- Places ----

  /** The page may have scaled the viewer. */
  const pointOf = ({ clientX, clientY }: PointerEvent): Point => {
    const { left, top, width } = stage.getBoundingClientRect();
    const scale = stage.clientWidth / width || 1;
    return [(clientX - left) * scale, (clientY - top) * scale];
  };
  /** What the line of help and the bar leave of the picture, as last measured. */
  let free: Rect = [0, 0, 0, 0];
  const within = ([x, y]: Point, [left, top, right, bottom]: Rect): Point => [clamp(x, left, right), clamp(y, top, bottom)];
  const picture = (): Rect => [0, 0, stage.clientWidth, stage.clientHeight];

  const rectOf = (line: readonly Place[]): Rect | null => {
    const points = line.flatMap(([u, v]) => viewer.project({ space: 'image', u, v }) ?? []);
    const [left, right] = span(points.map(({ x }) => x));
    const [top, bottom] = span(points.map(({ y }) => y));
    return points.length ? [left, top, right, bottom] : null;
  };
  const lay = ({ style }: HTMLElement, [left, top, right, bottom]: Rect): void =>
    void Object.assign(style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });

  const settle = (box: Box): void => {
    const { element, removing, line } = box;
    const rect = (box.rect = rectOf(line));
    element.classList.toggle('away', !rect);
    if (!rect) return;
    lay(element, rect);
    const reach = REACH[+isTouch()]!;
    const [, high, , low] = free;
    // Over the box, else under it, else inside.
    const at = rect[1] - reach >= high ? rect[1] - reach : rect[3] + reach <= low ? rect[3] + 8 : Math.max(rect[1], high) + 8;
    removing.style.top = `${at - rect[1] - 2}px`;
  };

  /** The edge of a part of the screen, in the stored image. */
  const trace = (rect: Rect, side?: number): Place[] =>
    outline(rect, side).flatMap((point) => {
      const at = host.imagePoint(point);
      return at ? [at.map((value) => clamp(value, 0, 1)) as Place] : [];
    });

  /** Puts a box around a part of the screen. A flat photo ends somewhere: there it is cut off, or refused if it has to stay whole. */
  const place = (box: Box, wanted: Rect, isWhole?: boolean): boolean => {
    const line = trace(wanted);
    const rect = rectOf(line);
    // Behind a flat photo there are no points.
    if (!rect || line.length < 4 * SIDE) return false;
    const [width, height] = [rect[2] - rect[0], rect[3] - rect[1]];
    if (width < (isWhole ? wanted[2] - wanted[0] - 0.5 : 1) || height < (isWhole ? wanted[3] - wanted[1] - 0.5 : 1)) return false;
    if (!box.isSure) box.kind = width > PLATE * height ? 'plate' : 'face';
    const { bearing, pitch, fov } = viewer.getView();
    const area = enclose(trace(wanted, FINE), viewer.getImage()!.camera.projection === 'equirectangular');
    Object.assign(box, { line, area, view: { bearing, pitch, fov } });
    settle(box);
    return true;
  };

  /** Moves a box from where it was, along the edge of a photo if it comes to one. Its middle stays in sight. */
  const move = (box: Box, { line, rect }: Box, [byX, byY]: Point): void => {
    const [left, top, right, bottom] = rect!;
    // The rectangle around a box that was turned is larger than the box, and would grow with every move.
    const [across, down] = [1.5, 0.5].map((at) => {
      const [a, b] = [at, at + 2].map((side) => viewer.project({ space: 'image', u: line[side * SIDE]![0], v: line[side * SIDE]![1] }));
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : Infinity;
    }) as Point;
    const size: Point = [Math.min(across, right - left), Math.min(down, bottom - top)];
    const [x, y] = middleOf(rect!);
    const [toX, toY] = within([x + byX, y + byY], free);
    const [atX, atY] = middleOf(box.rect!);
    const ways: Point[] = [[toX, toY], [toX, atY], [atX, toY]];
    ways.some((middle) => place(box, around(middle, ...size), true));
  };

  // ---- Boxes ----

  const create = (wanted: Rect): Box | undefined => {
    const removing = button('c s', 'remove', { icon: 'close', label: 'Blur.Remove', run: () => remove(box) });
    const element = make('div', { class: 'mark', role: 'application', tabindex: '0', 'aria-describedby': keys.id }, make('i'), make('i'), make('i'), make('i'), removing.element);
    const box: Box = { element, removing: removing.element, line: [], area: [0, 0, 0, 0], rect: null, view: {}, kind: 'face' };
    if (isFull()) announce('Blur.Full');
    if (isBusy || isFull() || !place(box, wanted)) return;
    removing.sync();
    boxes.push(box);
    layer.append(element);
    chosen = box;
    hasFailed = false;
    sync();
    announce(nameOf(box));
    return box;
  };

  /** Beside a flat photo there is nothing to mark. */
  const drop = (point: ScreenPoint): void => {
    if (viewer.unproject(point)?.image) create(around([point.x, point.y]));
  };

  const remove = (box: Box): void => {
    boxes = boxes.filter((one) => one !== box);
    chosen = boxes[boxes.length - 1];
    // The box goes with the focus in it.
    adding.element.focus({ preventScroll: true });
    box.element.remove();
    announce('Blur.Removed');
    sync();
  };

  /** Turns to where a box was put down. It was in sight there. */
  const turnTo = ({ view }: Box): void => void viewer.setView(view, { duration: 200 });
  const isInSight = ({ rect }: Box): boolean => {
    const [x, y] = rect ? middleOf(rect) : [-1, -1];
    return x >= 0 && y >= 0 && x <= stage.clientWidth && y <= stage.clientHeight;
  };
  const nameOf = ({ kind }: Box): TextKey => (kind === 'face' ? 'Blur.Face' : 'Blur.Plate');
  const boxAt = ({ target }: Event): Box | undefined => boxes.find(({ element }) => element.contains(target as Node));

  // ---- What there is ----

  const choice = (kind: BlurArea['kind'], label: TextKey) =>
    button('b', 'kind', {
      label,
      off: () => !chosen || isBusy,
      on: () => chosen?.kind === kind,
      run() {
        Object.assign(chosen!, { kind, isSure: true });
        if (!isInSight(chosen!)) turnTo(chosen!);
        sync();
      },
    });
  const closing = button('c', 'close', { icon: 'close', label: 'Control.Close', run: () => void close() });
  const kinds = group({ label: 'Control.Blur', shown: () => !isSmall() || !!chosen }, choice('face', 'Blur.Face'), choice('plate', 'Blur.Plate'));
  const adding = button('b', 'add', {
    label: 'Blur.Add',
    off: () => isBusy || isFull(),
    run() {
      const [x, y] = middleOf(free);
      // Beside those that have been left there, and on from the left when there is no more room.
      const box = create(around([(x + (boxes.length * USUAL) / 2) % free[2], y]));
      if (!box) return;
      // With the first one the bar may have grown.
      move(box, box, [0, middleOf(free)[1] - y]);
      box.element.focus({ preventScroll: true });
    },
  });
  const sending = button('b first', 'send', { label: () => (isBusy ? 'Blur.Sending' : 'Blur.Send'), off: () => isBusy || !chosen, run: () => void send() });
  const layer = make('div', { class: 'marks' });
  const words = make('span', { class: 't' });
  const keys = make('span', { id: 'mark-keys', hidden: '' });
  const help = make('div', { class: 'advice s', part: 'marking' }, words, keys, closing.element);
  const bar = make('div', { class: 'bar s', part: 'marking' }, kinds.element, adding.element, sending.element);

  layer.addEventListener('focusin', (event) => {
    chosen = boxAt(event)!;
    turnTo(chosen);
    sync();
  });
  layer.addEventListener('focusout', () => sync());
  layer.addEventListener('keydown', (event) => {
    const { key, target, shiftKey } = event;
    const box = boxAt(event)!;
    const { rect } = box;
    const by = ({ ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] } as Record<string, Point>)[key];
    if (/^(Delete|Backspace)$/.test(key)) remove(box);
    else if (!by || !rect || target !== box.element) return;
    else if (!shiftKey) move(box, box, by);
    else {
      const [x, y] = within([rect[2] + by[0], rect[3] + by[1]], picture());
      place(box, between([rect[0], rect[1]], [Math.max(x, rect[0]), Math.max(y, rect[1])]));
    }
    event.preventDefault();
    event.stopPropagation();
    sync();
  });

  // ---- Pointers ----

  const press = (event: PointerEvent, box?: Box): void => {
    if (hand) return;
    const rect = box?.rect;
    hand = { last: event, from: pointOf(event), box, was: box && { ...box } };
    // The rest of the way goes here, whatever is under the pointer.
    layer.setPointerCapture(event.pointerId);
    if (!rect) return;
    chosen = box;
    const corner = [...box!.element.children].indexOf(event.target as Element);
    const at = (i: number): Point => [rect[i % 2 ? 2 : 0], rect[i > 1 ? 3 : 1]];
    if (corner >= 0) hand.corners = [at(corner), at(3 - corner)];
    sync();
  };

  const follow = (event: PointerEvent): void => {
    if (hand?.last.pointerId !== event.pointerId) return;
    hand.last = event;
    const { from, box, was, corners = [from, from] } = hand;
    const [x, y] = pointOf(event);
    const by: Point = [x - from[0], y - from[1]];
    if (box && !hand.corners) return move(box, was!, by);
    const [[pulledX, pulledY], fixed] = corners;
    const wanted = between(fixed, within([pulledX + by[0], pulledY + by[1]], picture()));
    if (box) place(box, wanted);
    else if (Math.hypot(...by) > SLOP) Object.assign(hand, { box: create(wanted), corners });
    // Its kind goes with its shape.
    sync();
  };

  const release = ({ type, pointerId }: PointerEvent): void => {
    if (hand?.last.pointerId !== pointerId) return;
    const { box, from: [x, y] } = hand;
    hand = null;
    if (!box && type === 'pointerup') drop({ x, y });
  };

  /** Lets the picture have a finger that came down on a box. */
  const pass = ({ pointerId, pointerType, clientX, clientY }: PointerEvent): void =>
    void scene.dispatchEvent(new win.PointerEvent('pointerdown', { pointerId, pointerType, clientX, clientY }));
  /** Two fingers zoom, wherever they are. A box that the first has moved goes back. */
  const letGo = (): void => {
    if (!hand?.was) return;
    const { box, was, last } = hand;
    hand = null;
    Object.assign(box!, was);
    sync();
    pass(last);
  };

  layer.addEventListener('pointerdown', (event) => {
    if (event.button || (event.target as Element).closest('button')) return;
    if (event.isPrimary) return press(event, boxAt(event));
    letGo();
    pass(event);
  });
  // The picture gets it instead, and the page hears of that one only.
  layer.addEventListener('wheel', (event) => {
    event.stopPropagation();
    if (!scene.dispatchEvent(new win.WheelEvent('wheel', event))) event.preventDefault();
  });
  layer.addEventListener('pointermove', follow);
  for (const type of ['pointerup', 'pointercancel'] as const) layer.addEventListener(type, release);
  // The focus stays where it is, and the arrow keys go on turning the view.
  layer.addEventListener('mousedown', (event) => event.preventDefault());
  /** Before the picture hears of it. A finger looks around by dragging and marks by tapping, which the picture tells. */
  const onPicture = (event: Event): void => {
    const { pointerType, button, isPrimary } = event as PointerEvent;
    if (!isPrimary) letGo();
    if (pointerType === 'touch' || button) return;
    event.stopPropagation();
    if (isFull()) announce('Blur.Full');
    else if (!isBusy) press(event as PointerEvent);
  };

  // ---- From the beginning to the end ----

  const send = async (): Promise<void> => {
    const own = session!;
    const lines = boxes.map(({ line }) => line);
    isBusy = true;
    hasFailed = false;
    sync();
    announce('Blur.Sending');
    let key: TextKey = 'Blur.Sent';
    try {
      await host.requestBlur(boxes.map(({ area, kind }) => ({ kind, box: area })));
      host.blurred.set(own.imageId, [...(host.blurred.get(own.imageId) ?? []), ...lines]);
      look();
    } catch {
      key = 'Blur.Failed';
    }
    announce(key);
    // Somebody may have left by now, and is told all the same.
    if (own === session) {
      isBusy = false;
      hasFailed = key === 'Blur.Failed';
      sync();
      if (hasFailed) return;
      close();
    }
    tell(say(key));
  };

  const open = (): void => {
    viewer.pause();
    session = { imageId: viewer.getImage()!.id };
    former = root.activeElement as HTMLElement | null;
    host.seize(drop);
    stage.addEventListener('pointerdown', onPicture, true);
    changed(true);
    sync();
    adding.element.focus({ preventScroll: true });
    announce(isTouch() ? 'Blur.Tap' : 'Blur.Draw');
  };

  const close = (): boolean => {
    if (!session) return false;
    session = hand = null;
    chosen = undefined;
    isBusy = hasFailed = false;
    host.seize(null);
    stage.removeEventListener('pointerdown', onPicture, true);
    changed(false);
    if (root.activeElement) (former ?? viewer).focus();
    for (const { element } of boxes.splice(0)) element.remove();
    sync();
    return true;
  };

  /**
   * Draws a place as a few dots, which the browser blends as it makes them larger. A filter over the picture is no way:
   * where Firefox and WebKit draw without a graphics card they show nothing of it, and say that they know it.
   */
  const cover = async (patch: HTMLCanvasElement, [left, top, right, bottom]: Rect): Promise<void> => {
    const wanted = Math.min(1, DOTS / Math.max(right - left, bottom - top));
    const data = await host.readPixels(Math.ceil(stage.clientWidth * wanted), Math.ceil(stage.clientHeight * wanted));
    const scale = data.width / stage.clientWidth;
    Object.assign(patch, { width: Math.ceil((right - left) * scale), height: Math.ceil((bottom - top) * scale) });
    patch.getContext('2d')!.putImageData(data, -Math.round(left * scale), -Math.round(top * scale));
  };

  const look = (): void => {
    boxes.forEach(settle);
    const lines = host.blurred.get(viewer.getImage()?.id) ?? [];
    for (const [line, patch] of patches) if (!lines.includes(line)) patch.remove();
    for (const line of lines) {
      const patch = patches.get(line) ?? make('canvas', { class: 'patch', width: '0', 'aria-hidden': 'true' });
      patches.set(line, patch);
      if (!patch.isConnected) layer.prepend(patch);
      const rect = rectOf(line);
      if (!show(patch, !!rect)) continue;
      const [left, top, right, bottom] = rect!;
      const seen: Rect = [...within([left, top], picture()), ...within([right, bottom], picture())];
      lay(patch, seen);
      const [x, y] = middleOf(rect!);
      // Too little of it would give the wrong colours. Without any it stays grey until the view changes again.
      if (!patch.width && x === clamp(x, 0, stage.clientWidth) && y === clamp(y, 0, stage.clientHeight)) cover(patch, seen).catch(() => {});
    }
  };

  const sync = (): void => {
    if (session && (viewer.getImage()?.id !== session.imageId || !isWanted())) return void close();
    show(help, !!session);
    show(bar, !!session);
    layer.inert = isBusy;
    write(keys, say('Blur.Keys'));
    write(words, say(hasFailed ? 'Blur.Failed' : chosen?.element.matches(':focus-visible') ? 'Blur.Keys' : isFull() ? 'Blur.Full' : isTouch() ? 'Blur.Tap' : 'Blur.Draw'));
    // In a small frame the picture needs the room more, once somebody knows how it goes.
    show(words, !isSmall() || !chosen || hasFailed || isFull());
    boxes.forEach((box, i) => {
      put(box.element, 'aria-label', `${say(nameOf(box))} ${host.texts().number(i + 1)}`);
      put(box.element, 'aria-current', box === chosen ? 'true' : null);
    });
    for (const part of [closing, kinds, adding, sending]) part.sync();
    if (session) free = [0, words.hidden ? 0 : help.offsetTop + help.offsetHeight - layer.offsetTop, stage.clientWidth, bar.offsetTop - layer.offsetTop];
    look();
  };

  return {
    elements: [layer, help, bar],
    get isOpen() {
      return !!session;
    },
    open,
    close,
    sync,
    look,
  };
}
