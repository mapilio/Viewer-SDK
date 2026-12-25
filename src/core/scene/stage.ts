// What lies between the picture and the interface: the element that takes focus and input, and the canvas with
// everything that is drawn over the picture.

import { angleDiff } from '../../shared/angles.ts';
import { attempt } from '../../shared/attempt.ts';
import { windowOf } from '../../shared/env.ts';
import type { Room } from '../../shared/room.ts';
import type { DrawFrame, GroundCursor, GroundMarker, ScreenPoint, ViewState } from '../../types/index.ts';
import { fill } from '../gl/renderer.ts';
import type { CreateStage, SceneItem, SceneSpot, Stage, StageHit, StageImage } from '../internal.ts';
import { screenOf } from '../math/screen.ts';
import { createGround, drawCursor, drawFocus, drawMark } from './ground.ts';
import type { Look, Mark } from './ground.ts';
import { strokes, write } from './items.ts';
import { createGroup, MOST } from './mirror.ts';

interface MarkerEntry {
  label: string;
  marker: GroundMarker;
}

interface ItemEntry {
  item: SceneItem;
  key?: string;
}

type Box = NonNullable<SceneSpot['box']>;

/** Another direction is no longer the arrow one was on. */
const SAME_WAY = 45;
/** The pointer rests on an arrow for so long before the distance shows beside it, ms ... */
const PATIENCE = 450;
/** ... unless it showed beside another one less than this ago. */
const WARM = 300;

const CORNERS = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;

const WHITE = 'rgba(255, 255, 255, .92)';

const isArrow = (hit: StageHit | null): boolean => !!hit && !('draw' in hit.item);

export const createStage: CreateStage = (root, renderer, { label, towards }) => {
  const win = windowOf(root)!;
  const make = (parent: HTMLElement, role: string): HTMLElement => {
    const element = root.ownerDocument.createElement('div');
    element.setAttribute('role', role);
    parent.append(element);
    return element;
  };
  const name = (element: HTMLElement, text = ''): void => {
    if (text) element.setAttribute('aria-label', text);
    else element.removeAttribute('aria-label');
  };

  const element = fill(make(root, 'region'));
  element.tabIndex = 0;
  Object.assign(element.style, { overflow: 'hidden', cursor: 'grab', outlineOffset: '-3px' });
  // For assistive technology only. It also measures the way from the edge to the pad, in whatever unit that is given.
  const unseen = make(element, 'none');
  Object.assign(unseen.style, {
    position: 'absolute',
    bottom: 'var(--mv-pad-offset, 64px)',
    width: '1px',
    height: '1px',
    overflow: 'hidden',
    clipPath: 'inset(50%)',
    whiteSpace: 'nowrap',
  });
  const picture = make(unseen, 'img');
  const live = make(unseen, 'status');

  const items: SceneItem[] = [];
  const ground = createGround();
  let image: StageImage | null = null;
  let markers: readonly GroundMarker[] = [];
  let cursor: GroundCursor | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let look: Look | null = null;
  let frame: DrawFrame | null = null;
  /** The camera is between two images. */
  let walking = false;
  let marks: Mark[] = [];
  let pointer: ScreenPoint | null = null;
  let hovered: StageHit | null = null;
  /** When the distance beside the arrow under the pointer is due, and until when another one has not to wait for its own. */
  let due = 0;
  let warm = 0;
  let timer = 0;
  let pressed = false;
  /** The arrow under a finger or a button that is down. */
  let held: GroundMarker | null = null;
  /** What was asked to have a ring while no button has the focus. */
  let ringed: SceneItem | GroundMarker | null = null;
  const activated = new Set<Parameters<Stage['onActivate']>[0]>();

  const refresh = (): void => renderer.invalidate();

  const readLook = (): Look => {
    const style = win.getComputedStyle(element);
    const read = (name: string, other: string): string => style.getPropertyValue(`--mv-${name}`).trim() || other;
    const accent = read('color-accent', '#0056f1');
    return {
      marker: read('marker-color', WHITE),
      branch: read('marker-branch-color', WHITE),
      cursor: read('cursor-color', '#fff'),
      accent,
      focus: read('color-focus', accent),
      stroke: read('overlay-stroke', '#fff'),
      halo: read('overlay-halo', 'rgba(0, 0, 0, .6)'),
      fill: read('overlay-fill', 'transparent'),
      font: `500 12px ${read('font', 'system-ui, sans-serif')}`,
      pad: parseFloat(win.getComputedStyle(unseen).bottom) || 0,
    };
  };

  // ---- Buttons for what is drawn ----

  const middle = ([x, y, width, height]: Box): ScreenPoint => ({ x: x + width / 2, y: y + height / 2 });

  /** The place of something in the picture, if it is there. */
  const seen = (place: ScreenPoint | undefined): ScreenPoint | null =>
    place && frame && place.x >= 0 && place.y >= 0 && place.x <= frame.view.width && place.y <= frame.view.height ? place : null;

  const spotOf = ({ item, key }: ItemEntry): { detail?: unknown; box: Box | null; at: ScreenPoint | null } => {
    const { detail, box = null } = attempt(() => item.locate?.(key)) ?? {};
    return { detail, box, at: seen(box ? middle(box) : undefined) };
  };

  const activate = (item: StageHit['item'], detail: unknown, at: ScreenPoint | null, source?: 'pointer'): void => {
    // Something beside the picture stands for what one looks at.
    const { width, height } = frame ? frame.view : { width: 0, height: 0 };
    for (const cb of [...activated]) cb({ item, detail, point: at ?? { x: width / 2, y: height / 2 }, source });
  };

  const markerButtons = createGroup<MarkerEntry>(unseen, element, {
    distance({ marker: a }, { marker: b }) {
      const turn = angleDiff(a.bearing, b.bearing);
      return a.id === b.id && turn <= SAME_WAY ? -1 : turn;
    },
    press: ({ marker }) => activate(marker, null, seen(marks.find((mark) => mark.marker === marker))),
    changed: refresh,
  });

  const itemButtons = createGroup<ItemEntry & { label: string }>(unseen, element, {
    distance: (a, b) => (a.item === b.item && a.key === b.key ? 0 : 360),
    press(entry) {
      // While the view moves, a button can be there longer than what it stands for.
      if (!items.includes(entry.item)) return;
      const { detail, at } = spotOf(entry);
      activate(entry.item, detail, at);
    },
    changed() {
      refresh();
      const entry = itemButtons.active;
      // Nobody can see the focus on something behind the view.
      if (entry && !spotOf(entry).at) attempt(() => entry.item.reveal?.(entry.key));
    },
  });

  /** What has a ring: the focus goes first. */
  const ringOf = (): { target: SceneItem | GroundMarker; key?: string } | null => {
    const item = itemButtons.active;
    const target = markerButtons.active?.marker ?? item?.item ?? ringed;
    return target && { target, key: item?.key };
  };

  // ---- Under the pointer ----

  const ask = (item: SceneItem, at: ScreenPoint): unknown => (item.hitTest ? attempt(() => item.hitTest!(at, frame!), null) : null);

  const find = (x: number, y: number): StageHit | null => {
    const marker = ground.hit(x, y);
    if (marker) return { item: marker, detail: null };
    let best: StageHit | null = null;
    let least = Infinity;
    // From the top down, so that the upper one of two equals wins.
    for (const item of frame && !walking ? inOrder().reverse() : []) {
      const detail = ask(item, { x, y });
      if (detail === null) continue;
      const area = item.area ?? 0;
      if (area < least) [best, least] = [{ item, detail }, area];
    }
    // Data that is null could not be told from a miss.
    if (best && best.detail === undefined) best.detail = spotOf(best as ItemEntry).detail;
    return best;
  };

  const mark = (target: StageHit | null, hit = target): void => {
    const item = target?.item;
    if (item && 'draw' in item) attempt(() => item.mark?.(hit));
  };

  const point = (drawing?: boolean): boolean => {
    const hit = pointer && find(pointer.x, pointer.y);
    const other = hit?.item !== hovered?.item;
    if (other || hit?.detail !== hovered?.detail) {
      mark(hovered, null);
      mark(hit);
      if (isArrow(hit) !== isArrow(hovered)) {
        const now = win.performance.now();
        win.clearTimeout(timer);
        if (isArrow(hit)) {
          due = now < warm ? now : now + PATIENCE;
          timer = win.setTimeout(refresh, PATIENCE);
        } else warm = now < due ? 0 : now + WARM;
      }
      hovered = hit;
      // A layer may make up a new detail for every question, which must not go on for ever.
      if (other || !drawing) refresh();
    }
    element.style.cursor = pressed && !pointer ? 'grabbing' : hit || cursor?.state === 'go' ? 'pointer' : 'grab';
    return !!hit;
  };

  const press = ({ type, clientX, clientY }: PointerEvent): void => {
    pressed = type === 'pointerdown';
    const { left, top, width } = element.getBoundingClientRect();
    // The host may have scaled the viewer with a transform.
    const scale = element.clientWidth / width || 1;
    const former = held;
    held = pressed ? ground.hit((clientX - left) * scale, (clientY - top) * scale) : null;
    if (held !== former) refresh();
    point();
  };
  for (const type of ['pointerdown', 'pointerup', 'pointercancel'] as const) element.addEventListener(type, press);

  // An element of the host takes the pointer itself: the input layer never hears of it.
  element.addEventListener('click', ({ target }) => {
    const item = items.find(({ element: own }) => own?.contains(target as Node));
    const { detail, box, at } = item ? spotOf({ item }) : {};
    if (item && box && ask(item, middle(box)) !== null) activate(item, detail, at!, 'pointer');
  });

  // ---- Drawing ----

  const inOrder = (): SceneItem[] => [...items].sort((a, b) => (a.order ?? 1) - (b.order ?? 1));

  const drawItems = (ctx: CanvasRenderingContext2D | null, now: DrawFrame, only: (item: SceneItem) => boolean): void => {
    const { stroke, fill, halo, font } = look!;
    for (const item of inOrder().filter(only)) {
      // A browser that is out of memory gives no context. An element needs none.
      if (!ctx && !item.element) continue;
      // Each item starts from the same state, whatever the one before left behind.
      ctx?.save();
      if (ctx) Object.assign(ctx, { strokeStyle: stroke, fillStyle: fill, shadowColor: halo, font });
      attempt(() => item.draw(ctx!, now));
      ctx?.restore();
    }
  };

  const frameOf = (view: ViewState, moving: boolean): DrawFrame => {
    const at = screenOf(view);
    return {
      view,
      imageId: image!.id,
      pixelRatio: view.pixelRatio,
      moving,
      project(position) {
        // On the way nothing has a place.
        const world = walking ? null : towards(position);
        return world && at(world);
      },
    };
  };

  /** The corners of a flat photo on the screen, from the top left one clockwise. */
  const edgesOf = (view: ViewState): (ScreenPoint | null)[] | undefined => {
    const at = screenOf(view);
    return view.flat ? CORNERS.map(([u, v]) => at(towards({ space: 'image', u, v })!)) : undefined;
  };

  const drawRing = (ctx: CanvasRenderingContext2D, { width, height }: ViewState, { target, key }: NonNullable<ReturnType<typeof ringOf>>): void => {
    const lines = [[5, '#fff'], [2, look!.focus]] as const;
    if (!('draw' in target)) {
      const mark = marks.find(({ marker, live }) => live && marker === target);
      if (mark) drawFocus(ctx, mark, [...lines]);
      return;
    }
    const { box, at } = spotOf({ item: target, key });
    // Something without a place of its own covers all of the picture. The ring stays inside, or nobody would see it.
    const [x, y, wide, high] = at && box ? box : [0, 0, width, height];
    const [left, top] = [Math.max(x - 5, 4), Math.max(y - 5, 4)];
    ctx.beginPath();
    ctx.rect(left, top, Math.min(x + wide + 5, width - 4) - left, Math.min(y + high + 5, height - 4) - top);
    strokes(ctx, ...lines);
  };

  const draw = (view: ViewState, moving: boolean): void => {
    look ||= readLook();
    const time = win.performance.now();
    const ring = ringOf();
    const drawn = !!image && (markers.length || marks.length || cursor || ring || items.some((item) => !item.element));
    if (!drawn && canvas) {
      canvas.remove();
      canvas = null;
    }
    if (!image) {
      frame = null;
      marks = [];
      return;
    }
    if (drawn && !canvas) {
      canvas = fill(root.ownerDocument.createElement('canvas'));
      canvas.style.pointerEvents = 'none';
      element.prepend(canvas);
    }
    frame = frameOf(view, moving);
    const ctx = canvas && canvas.getContext('2d');
    if (ctx) {
      const { width, height } = renderer.canvas;
      // Setting the size clears the canvas, also when it stays the same.
      if (canvas!.width !== width) canvas!.width = width;
      if (canvas!.height !== height) canvas!.height = height;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.setTransform(width / view.width, 0, 0, height / view.height, 0, 0);
    }
    drawItems(walking ? null : ctx, frame, () => true);
    marks = ground.place(view, image, look, ring?.target, time, edgesOf(view));
    if (pointer) point(true);
    if (ctx) {
      const { font, halo } = look;
      const { right = 0, bottom = 0, between } = ground.room ?? ({} as Partial<Room>);
      /** The distance to a place in the picture, on the side of it that has room. */
      const tell = ({ x, y, wide }: ScreenPoint & { wide: number }, label = ''): void => {
        // Level with the lower controls there can be less of it than over them.
        const edge = view.width - Math.max(right, between && y > view.height - bottom ? between.right : 0);
        ctx.font = font;
        const long = ctx.measureText(label).width;
        const beside = wide / 2 + 8;
        write(ctx, label, x + (x + beside + long > edge ? -beside - long : beside), y, look!.cursor, halo);
      };
      // On an arrow the pointer means the arrow.
      const at = cursor && !walking && !isArrow(hovered) && drawCursor(ctx, view, image, cursor, look.cursor);
      for (const mark of marks) drawMark(ctx, mark, look, [hovered?.item, held, ring?.target].includes(mark.marker), canvas!.width / view.width);
      if (at) tell(at, cursor!.label);
      const over = time >= due && marks.find(({ marker, live }) => live && marker === hovered?.item);
      if (over) {
        const { x0, x1, y0, y1 } = over.box;
        tell({ x: over.x + (x0 + x1) / 2, y: over.y + (y0 + y1) / 2, wide: x1 - x0 }, over.marker.hint);
      }
      if (ring && !(walking && 'draw' in ring.target)) drawRing(ctx, view, ring);
    }
    if (ground.moving) refresh();
    if (!moving && !walking) {
      itemButtons.set(
        items.flatMap((item): (ItemEntry & { label: string })[] => {
          const own = attempt(() => item.mirror?.());
          return own ? (own.items ?? [{ ...own, key: undefined }]).map(({ key, label }) => ({ label, item, key })) : [];
        }),
        Math.max(MOST - markers.length, 1),
      );
    }
  };

  const release = renderer.onFrame((next) => {
    walking = next.walking;
    if (next.view.width && next.view.height) draw(next.view, next.moving);
  });

  const stage: Stage = {
    element,
    setLabel(text, description) {
      name(element, text);
      name(picture, description);
      picture.hidden = !description;
    },
    setImage(next) {
      image = next;
      refresh();
    },
    add(item) {
      items.push(item);
      if (item.element) {
        Object.assign(item.element.style, { position: 'absolute', left: '0', top: '0', visibility: 'hidden' });
        element.insertBefore(item.element, unseen);
      }
      refresh();
    },
    remove(item) {
      const index = items.indexOf(item);
      if (index < 0) return;
      items.splice(index, 1);
      item.element?.remove();
      if (ringed === item) ringed = null;
      refresh();
    },
    setGroundMarkers(next) {
      markers = [...next];
      ground.setMarkers(markers);
      markerButtons.set(markers.map((marker) => ({ label: marker.label, marker })));
      refresh();
    },
    setRoom(next) {
      ground.room = next;
      refresh();
    },
    setPace(time) {
      ground.pace = time;
    },
    turn: ground.turn,
    setCursor(next) {
      cursor = next;
      point();
      refresh();
    },
    hitTest: find,
    setHover(next) {
      pointer = next;
      return point();
    },
    onActivate(cb) {
      activated.add(cb);
      return () => void activated.delete(cb);
    },
    setFocusRing(target) {
      ringed = target;
      refresh();
    },
    announce(message) {
      // The same words again are a change only with something added to them.
      live.textContent = message === live.textContent ? `${message}\u00a0` : message;
    },
    restyle() {
      look = null;
      refresh();
    },
    paint(ctx, now = frame?.view) {
      if (!now || !image || walking) return;
      look ||= readLook();
      const { width, height } = ctx.canvas;
      const scale = Math.max(width, height) / Math.max(now.width, now.height);
      const view = { ...now, width: width / scale, height: height / scale, pixelRatio: scale };
      ctx.save();
      ctx.scale(scale, scale);
      mark(hovered, null);
      drawItems(ctx, frameOf(view, false), (item) => !item.element);
      mark(hovered);
      // Placed anew: a picture of another shape has nothing to do with where the marks on screen are on their way to.
      const still = createGround();
      still.room = ground.room;
      still.setMarkers(markers);
      let time = 0;
      let placed: Mark[];
      do placed = still.place(view, image, look, null, (time += 34), edgesOf(view));
      while (still.moving);
      for (const one of placed) drawMark(ctx, one, look, false, scale);
      ctx.restore();
      // What was drawn last is what a click is compared with: that has to be the screen again.
      refresh();
    },
    destroy() {
      win.clearTimeout(timer);
      release();
      for (const item of items.splice(0)) {
        item.element?.remove();
        // An item can outlive the viewer. It must not go on asking for data, nor keep the viewer in memory.
        attempt(() => item.attach?.(null));
      }
      element.remove();
    },
  };
  stage.setLabel(label);
  return stage;
};
