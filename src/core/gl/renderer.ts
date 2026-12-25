// Puts the parts of the engine together: draws a frame when something has changed, keeps the drawing
// buffer in step with the element, and holds the textures the image loader brings.

import { angleDiff, RAD } from '../../shared/angles.ts';
import { Emitter } from '../../shared/emitter.ts';
import { watchMedia } from '../../shared/env.ts';
import type { ViewerWindow } from '../../shared/env.ts';
import { ViewerError } from '../../shared/errors.ts';
import type { CameraModel, CoreOptions, DeviceClass, ErrorCode, RendererEvent, View, ViewEvent, ViewState } from '../../types/index.ts';
import type { FrameEvent, Renderer, TextureStore, TileRef, Transition, Vec3 } from '../internal.ts';
import { pixelDensity } from '../math/camera.ts';
import { applyInverse, basis, relative } from '../math/mat3.ts';
import type { Mat3 } from '../math/mat3.ts';
import { smooth } from '../math/projection.ts';
import { screenDensity, viewLens } from '../math/view.ts';
import type { ViewModel } from '../math/view.ts';
import { holdsTiles, pageRecord } from '../page.ts';
import type { GpuUse } from '../page.ts';
import { ANISOTROPY, hasWebgl2, keepContext, selfTest } from './context.ts';
import { budgetOf, bufferRatio, createGovernor, detectDevice, layerCount } from './governor.ts';
import { createProgram } from './program.ts';
import type { Layer, Picture, Program } from './program.ts';
import { createBases } from './textures.ts';
import type { Bases } from './textures.ts';
import { createMipBlit, createTileCache, sameTile } from './tilecache.ts';
import type { MipBlit, TileCache } from './tilecache.ts';
import { ENOUGH_ON_SMALL, chooseLevel, tileGrid, visibleCells } from './wanted.ts';
import type { TileGrid } from './wanted.ts';

/** Time for uploads in a frame while nothing moves, ms. */
const UPLOAD_TIME = 6;
/** Frames without a picture at the start, from which the governor learns the display period. */
const WARM_UP = 12;
/** A view that turns faster than this is not steady, degrees per second. */
const FAST = 30;
/** Longest side of the small copy of the picture that shows after a loss, and how long after a frame it is made. */
const COPY_SIDE = 512;
const COPY_DELAY = 500;
/** Times that a tile without its mip levels is asked for again. */
const RETRIES = 8;

export interface EngineHost {
  readonly window: ViewerWindow;
  /** The canvas becomes its first child and fills it. */
  readonly root: HTMLElement;
  readonly view: ViewModel;
  readonly options: Pick<CoreOptions, 'deviceClass' | 'powerPreference' | 'maxPixelRatio' | 'memoryBudget'>;
  /** At most once per frame, after it was drawn. */
  viewChanged(change: Pick<ViewEvent, 'reason' | 'moving'>): void;
  resized(): void;
  /** There will be no picture from here. */
  failed(code: ErrorCode, message?: string): void;
}

export interface Engine extends Renderer, TextureStore {
  /** True while a fade makes no sense: nobody sees it, or the device needed a lower resolution to keep up. */
  readonly strained: boolean;
  /** Gives up at once on a page without WebGL 2. */
  probe(): void;
  /** Runs once the viewer is on screen, or less than the height or width of the window away, in a page that shows. */
  whenNear(run: () => void): void;
  /**
   * Creates the context, or gets it back. The engine works without one until then, but shows nothing. An `urgent`
   * call may take it from another viewer on screen.
   */
  start(urgent?: boolean): void;
  /** Somebody uses this viewer: it goes first where memory is shared. */
  touch(): void;
  /** Calls `run` in every frame until it returns false, with the ms since the frame before; Infinity when nobody looks any more. */
  animate(run: (dt: number) => boolean): void;
  /**
   * Calls back once the image is on screen as it is known now. Out of sight it is enough that its base is on the GPU.
   */
  afterFrame(run: () => void): void;
  /** Calls back once the base of the current image is on the GPU, in sight or not, or when there will be none. */
  whenDrawable(run: () => void): void;
  /** Size of the base or placeholder of an image, px. */
  sizeOf(key: string): { width: number; height: number } | undefined;
  /** Size of the drawing buffer at full scale. */
  readonly buffer: readonly [width: number, height: number];
  /** Longest side of a picture that readPixels() can draw. */
  readonly maxSide: number;
  /** Takes the size of the element again. */
  measure(): void;
  destroy(): void;
}

interface Kit {
  gl: WebGL2RenderingContext;
  draw: Program;
  blit: MipBlit;
  bases: Bases;
  cache: TileCache;
  /** Null until the program is there. */
  test: RendererEvent['selfTest'];
}

interface Shown {
  key: string;
  camera: CameraModel;
  rotation: Mat3;
  apart?: View | undefined;
}

interface Upload {
  key: string;
  tile: TileRef;
  bitmaps: ImageBitmap[];
}

interface EngineEvents {
  canvas: HTMLCanvasElement;
  state: RendererEvent;
  frame: FrameEvent;
  wanted: string;
  restored: void;
}

type Wanted = Omit<ReturnType<TextureStore['wanted']>, 'steady'>;
const NOTHING: Wanted = { tiles: [], limited: false };

/** Lays an element over all of the viewer. */
export function fill<T extends HTMLElement>(element: T): T {
  Object.assign(element.style, { position: 'absolute', top: '0', left: '0', width: '100%', height: '100%' });
  return element;
}

const close = (bitmaps: readonly ImageBitmap[]): void => bitmaps.forEach((bitmap) => bitmap.close());

export function createEngine(host: EngineHost): Engine {
  const { window: win, root, view, options } = host;
  const { document: doc } = win;
  const page = pageRecord();
  const governor = createGovernor();
  const { deviceClass = 'auto' } = options;
  let device = deviceClass === 'auto' ? detectDevice(win) : deviceClass;
  /** Contexts that the browser took. Each one costs a class, and below the lowest there are no tiles. */
  let losses = 0;
  let isBare = false;

  const events = new Emitter<EngineEvents>();
  const on =
    <K extends keyof EngineEvents>(type: K) =>
    (cb: (event: EngineEvents[K]) => void): (() => void) =>
      events.on(type, cb);

  let kit: Kit | null = null;
  let over = false;
  const slots: { a: Shown | null; b: Shown | null } = { a: null, b: null };
  /** Key of the image in slot 'a'. */
  let current: string | undefined;
  let transition: Transition | null = null;

  // ---- Size ----

  let width = 0;
  let height = 0;
  let ratio = 1;
  /** Full size of the drawing buffer. */
  let buffer: readonly [width: number, height: number] = [1, 1];

  const measure = (entry?: ResizeObserverEntry): void => {
    const { clientWidth, clientHeight } = root;
    // Hidden by its page. It will have a size again, and until then nothing has to be said about it.
    if (width && height && !(clientWidth && clientHeight)) return;
    const before = [width, height, ratio].join();
    width = clientWidth;
    height = clientHeight;
    const deviceRatio = win.devicePixelRatio || 1;
    ratio = bufferRatio(width, height, deviceRatio, options.maxPixelRatio ?? 2, budget().pixels);
    buffer = [Math.round(width * ratio), Math.round(height * ratio)];
    // At the full ratio the browser knows best how the edges were rounded. Emulated screens report nonsense.
    const exact = ratio === deviceRatio && entry?.devicePixelContentBoxSize?.[0];
    if (exact && Math.abs(exact.inlineSize - buffer[0]) < 2 && Math.abs(exact.blockSize - buffer[1]) < 2) {
      buffer = [exact.inlineSize, exact.blockSize];
    }
    view.setFrame(width, height, ratio, 1);
    stale = true;
    invalidate();
    if ([width, height, ratio].join() !== before) host.resized();
  };

  const budget = () => {
    const own = budgetOf(device, options.memoryBudget);
    const tiles = losses ? Math.min(own.tiles, budgetOf(device).tiles) : own.tiles;
    return { ...own, tiles: isBare || !holdsArray ? 0 : tiles };
  };

  // ---- Memory shared with the other viewers of the page ----

  let holdsArray = true;

  const use: GpuUse = {
    baseBytes: 0,
    tileBytes: 0,
    usedAt: 0,
    visibleArea: 0,
    update() {
      const holds = holdsTiles(page, use, device === 'low' ? 1 : 2);
      if (holds === holdsArray) return;
      holdsArray = holds;
      if (!holds) freeTiles();
      stale = true;
      schedule();
    },
  };

  const share = (): void => page.gpu.forEach((other) => other.update());

  const count = (): void => {
    use.baseBytes = kit!.bases.bytes();
    use.tileBytes = kit!.cache.bytes();
  };

  const freeTiles = (): void => {
    kit!.cache.allocate([1, 1], 0);
    wanted = NOTHING;
    stale = true;
    count();
  };

  // ---- Wanted tiles ----

  const grids = new Map<string, { grid: TileGrid; base: number }>();
  let wanted = NOTHING;
  /** The image they belong to. */
  let subject: string | undefined;
  /** Whether they were told ahead, and none of them was taken. */
  let isAhead = false;
  let hasTiles = true;
  let stale = true;
  let level = 0;
  /** Whether the coarser one before it is in use, because the tiles of this one are too many. */
  let isCrowded = false;
  /** Where the view was when the tiles were chosen, and how far it may turn until they are chosen again. */
  let planned: { view: ViewState; reach: number } | null = null;

  const isWanted = (key: string, tile: TileRef): boolean => !transition && key === subject && wanted.tiles.some((other) => sameTile(other, tile));

  const plan = (): void => {
    stale = false;
    const now = view.getView();
    // Of an image on its way in the tiles are told ahead. They get their place on the GPU when it has come: until then
    // that belongs to the one it takes over from.
    const image = transition ? slots.b : slots.a;
    const set = image && grids.get(image.key);
    const state = (): string => JSON.stringify([subject, wanted, isAhead, kit?.cache.bytes()]);
    const before = state();
    wanted = NOTHING;
    subject = image?.key;
    isAhead = !!transition;
    planned = { view: now, reach: Infinity };
    if (kit?.test && set && width && height) {
      const { camera } = image;
      const isPhoto = camera.projection === 'perspective';
      const density = pixelDensity(camera) / camera.width;
      const screen = screenDensity(now) * ratio;
      const levels = [...set.grid.levels].reverse();
      const fit = chooseLevel(
        [set.base, ...levels.map((one) => one.width)].map((w) => w * density),
        screen,
        transition ? 0 : level,
        device === 'low',
        isPhoto,
      );
      const isKept = isCrowded && !transition && fit === level;
      if (!transition) {
        level = fit;
        isCrowded = false;
      }
      let chosen = levels[fit - 1];
      if (chosen) {
        const rotation = relative(image.rotation, basis(now.bearing, now.pitch));
        const lens = viewLens(now);
        const bytes = budget().tiles;
        const room = !hasTiles ? 0 : transition ? layerCount(bytes, ...set.grid.size) : kit.cache.allocate(set.grid.size, bytes);
        let cells = visibleCells(chosen, camera, rotation, lens);
        const coarser = levels[fit - 2];
        // A view that is a little softer as a whole looks better than one with edges from the base. How many tiles there
        // are changes as the view turns, so the finer level comes back only when there is room to spare.
        if (cells.length > (isKept ? 0.75 : 1) * room && coarser && coarser.width * density >= screen * ENOUGH_ON_SMALL) {
          if (!transition) isCrowded = true;
          chosen = coarser;
          cells = visibleCells(chosen, camera, rotation, lens);
        }
        const { index, grid } = chosen;
        const tiles = cells.slice(0, room).map(({ col, row }) => ({ level: index, col, row }));
        wanted = { tiles, limited: cells.length > room };
        planned.reach = (isPhoto ? camera.hfov : 360) / grid[0] / 4;
        kit.cache.touch(image.key, tiles);
        count();
      }
    }
    if (image && state() !== before) events.emit('wanted', image.key);
  };

  /** How far the view has turned since then, degrees, and how much it was zoomed. */
  const since = (old: View): [turn: number, zoom: number] => {
    const now = view.getView();
    return [Math.hypot(angleDiff(now.bearing, old.bearing) * Math.cos(now.pitch * RAD), now.pitch - old.pitch), Math.abs(Math.log(now.fov / old.fov))];
  };

  /** Whether other tiles may be wanted by now. At rest every difference counts. */
  const hasMoved = (): boolean => {
    if (!planned) return true;
    const [turn, zoom] = since(planned.view);
    return turn > (moving ? planned.reach : 0) || zoom > (moving ? 0.1 : 0);
  };

  // ---- Uploads ----

  let queue: Upload[] = [];
  let uploads = 0;
  let spent = 0;
  let moving = false;
  let retries = RETRIES;

  const flush = (): void => {
    while (kit && queue.length && (moving || transition ? !uploads : spent < UPLOAD_TIME)) {
      const { key, tile, bitmaps } = queue.shift()!;
      const start = win.performance.now();
      const set = grids.get(key);
      // A bitmap that was closed in the meantime has no size.
      const usable = bitmaps.every((bitmap) => bitmap.width);
      if (usable && set && isWanted(key, tile)) {
        kit.cache.upload(key, tile, set.grid, bitmaps, wanted.tiles);
        uploads++;
        invalidate();
      }
      close(bitmaps);
      if (!usable) events.emit('wanted', key);
      spent += win.performance.now() - start;
    }
    if (queue.length) schedule();
  };

  const drop = (): void => {
    for (const { bitmaps } of queue) close(bitmaps);
    queue = [];
  };

  const enqueue = (upload: Upload): void => {
    queue.push(upload);
    if (over) drop();
    else flush();
  };

  /** A base came while there was no context. */
  let missed = false;
  /** The loader brings the textures again, and nothing was drawn with them yet. */
  let isRefilling = false;
  /** Who wants to read a picture back also where nobody sees it. */
  let readers: (() => void)[] = [];

  const serve = (): void => {
    if (!over && current !== undefined && !kit?.bases.get(current)?.sharp) return;
    const waiting = readers;
    readers = [];
    for (const run of waiting) run();
  };

  const upload = (key: string, bitmap: ImageBitmap, sharp: boolean): void => {
    if (!kit && !over) keeper.open(visible() || !!readers.length);
    if (!kit || kit.gl.isContextLost()) {
      missed = true;
      return;
    }
    kit.bases.upload(key, bitmap, sharp);
    count();
    uploads++;
    invalidate();
    if (!visible()) settled();
    serve();
  };

  // ---- Drawing ----

  /** The view an image is seen through. One that is leaving keeps its own. */
  const through = ({ apart: { bearing, pitch, fov } = { bearing: 0, pitch: 0, fov: 1 }, camera }: Shown, now: ViewState): ViewState => ({
    ...now,
    bearing: now.bearing + bearing,
    pitch: now.pitch + pitch,
    fov: now.fov * fov,
    flat: camera.projection === 'perspective',
  });

  /** `part`: how much of the turn between the two images is over; below 0, how much of it is still to come. */
  const layer = (image: Shown | null, now: ViewState, offset?: Vec3, part = 0): Layer | null => {
    const base = image && kit!.bases.get(image.key);
    if (!base) return null;
    const { camera, rotation } = image;
    const seen = through(image, now);
    const [bearing, pitch] = transition?.turn ?? [0, 0];
    kit!.bases.wrap(base, !seen.flat);
    return {
      base: base.texture,
      camera,
      lens: viewLens(seen),
      view: relative(rotation, basis(seen.bearing + part * bearing, seen.pitch + part * pitch)),
      ...(offset && { from: applyInverse(rotation, [...offset]), up: applyInverse(rotation, [0, 1, 0]) }),
    };
  };

  /** What to draw into a picture of `now.width` by `now.height` CSS pixels. */
  const compose = (now: ViewState, pixelRatio: number): Picture | null => {
    const { mix = 0, offsetA, offsetB, cameraHeight, farRadius, hiddenBelowA, hiddenBelowB } = transition ?? ({} as Partial<Transition>);
    const [gone, left] = [offsetA, offsetB].map((offset = [0, 0, 0]) => Math.hypot(...offset)) as [number, number];
    const way = gone + left || 1;
    const first = layer(slots.a, now, offsetA, gone / way);
    const second = transition && layer(slots.b, now, offsetB, -left / way);
    if (!first) return second && { layers: [second] };
    const { key, camera } = slots.a!;
    const place = hasTiles ? kit!.cache.lookup(key) : null;
    const set = grids.get(key);
    const finest = set?.grid.levels[0];
    const picture: Picture = {
      layers: second ? [first, second] : [first],
      mix: second ? mix : 0,
      tiles: place &&
        finest && {
          ...place,
          grid: finest.grid,
          size: set.grid.size,
        },
    };
    if (second && farRadius) {
      // Not at the ends, where one image is on screen as it is.
      const share = (slope: number): number => smooth(Math.min(1, (slope * Math.min(gone, left)) / way));
      picture.walk = {
        far: [cameraHeight!, farRadius],
        hidden: [-hiddenBelowA! * RAD, -hiddenBelowB! * RAD, hiddenBelowA && hiddenBelowB ? share(5) : 0, share(20)],
      };
    }
    return picture;
  };

  /** The driver has no program for two images at once. */
  let isSingle = false;

  /** False when nothing was drawn. Without a program for this kind of picture there will be no more of them. */
  const paint = (picture: Picture | null): boolean => {
    const { gl, draw, bases, test } = kit!;
    bases.setAnisotropy(test?.seam && governor.anisotropic && !transition ? ANISOTROPY : 1);
    if (!picture) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return true;
    }
    try {
      draw(picture);
      return true;
    } catch (error) {
      const [first, second] = picture.layers;
      if (gl.isContextLost()) return false;
      if (second) {
        isSingle = true;
        return paint({ ...picture, layers: [first] });
      }
      fail('renderer_selftest_failed', (error as Error).message);
      return false;
    }
  };

  /** Draws the picture at another size, or a smaller one where memory is short, and reads it back. Null while there is none. */
  const render = (w: number, h: number): ImageData | null => {
    const picture = w && h && isReady(true) && compose({ ...view.getView(), width: w, height: h }, 1);
    if (!picture) return null;
    const { gl } = kit!;
    const target = gl.createFramebuffer();
    const store = gl.createRenderbuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.bindRenderbuffer(gl.RENDERBUFFER, store);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, store);
    gl.viewport(0, 0, w, h);
    // Without memory for the buffer the framebuffer is not complete.
    const fits = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    // Upside down, because the first row in memory is the lowest one.
    for (const one of picture.layers) one!.lens.sy *= -1;
    let data: ImageData | null = null;
    if (fits && paint(picture)) {
      data = new win.ImageData(w, h);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data.data);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(target);
    gl.deleteRenderbuffer(store);
    return fits ? data : render(w >> 1, h >> 1);
  };

  // ---- The latest picture, for the time without a context ----

  let copy: HTMLCanvasElement | null = null;
  /** The image in it. */
  let copied: string | undefined;
  let copyTimer = 0;
  /** What the copy shows, once the context was given up; empty when it does not show what it should. */
  let frozen: string | null = null;

  const look = (): string => {
    const { bearing, pitch, fov } = view.getView();
    return JSON.stringify([slots, bearing, pitch, fov, width, height]);
  };

  /** False while there is nothing to copy. */
  const keepCopy = (side: number): boolean => {
    const scale = Math.min(1, side / Math.max(...buffer));
    const [w, h] = buffer.map((one) => Math.max(1, Math.round(one * scale))) as [number, number];
    const data = kit?.test && render(w, h);
    if (!data) return false;
    copy ||= fill(doc.createElement('canvas'));
    copied = current;
    Object.assign(copy, { width: data.width, height: data.height });
    copy.getContext('2d')?.putImageData(data, 0, 0);
    return true;
  };

  const leave = (): void => {
    win.clearTimeout(copyTimer);
    // Behind the canvas, which is transparent until there is something to draw again.
    if (copy && copied === current) root.prepend(copy);
    kit = null;
    page.gpu.delete(use);
    share();
    drop();
    wanted = NOTHING;
    stale = true;
  };

  /** Gets the context back where there is something to do with it. */
  const recall = (): void => {
    if (!kit && (missed || (frozen !== null && frozen !== look()))) keeper.open(true);
  };

  // ---- Frames ----

  let request = 0;
  let last = 0;
  let dirty = false;
  /** The latest frame was drawn and nothing was uploaded: the time to the next one is what the drawing takes. */
  let fair = false;
  /** It had two images in it, which takes longer. */
  let isMixed = false;
  let warmUp = 0;
  let inView = !win.IntersectionObserver;
  let isNear = inView;
  /** Speed of the view over the last frames, degrees per second. Not finite from a zoom until the view rests. */
  let speed = 0;
  /** The view in the frame before. */
  let before = view.getView();
  let runs: ((dt: number) => boolean)[] = [];
  let after: (() => void)[] = [];
  let approached: (() => void)[] = [];

  const visible = (): boolean => inView && !doc.hidden && !over;

  const schedule = (): void => {
    if (!request && visible()) request = win.requestAnimationFrame(frame);
  };

  const invalidate = (): void => {
    dirty = true;
    schedule();
  };

  const settled = (): void => {
    // It comes back with the context, if it is not on screen in the copy.
    if (!over && slots.a && !kit?.bases.get(slots.a.key) && frozen !== look()) return;
    const waiting = after;
    after = [];
    for (const run of waiting) run();
  };

  const advance = (dt: number): void => {
    // What a run starts belongs to the next frame.
    const now = runs;
    runs = [];
    const going = now.filter((run) => run(dt));
    runs.unshift(...going);
  };

  const frame = (time: number): void => {
    request = 0;
    const dt = last ? time - last : 0;
    if (last) governor.sample(dt, fair && !uploads, isMixed);
    last = time;
    fair = false;
    uploads = spent = 0;

    moving = view.tick(dt);
    const [turn, zoom] = since(before);
    before = view.getView();
    speed = !moving ? 0 : zoom ? Infinity : speed + ((dt && (turn / dt) * 1000) - speed) * (1 - Math.exp(-dt / 40));
    advance(dt);
    let ready = isReady();
    if (stale || hasMoved()) plan();
    flush();

    const scale = moving || transition ? governor.scale : 1;
    const picture = dirty && ready ? compose({ ...view.getView(), width, height }, ratio * scale) : null;
    // The driver is not done with the shader for this kind of picture. What is on screen stays.
    if (picture && kit!.draw.isLinked(picture) === false) ready = false;
    if (dirty && (ready || !kit)) {
      dirty = false;
      view.setFrame(width, height, ratio, scale);
      const now = view.getView();
      if (ready) {
        const { canvas } = keeper;
        const [w, h] = buffer.map((side) => Math.max(1, Math.round(side * scale))) as [number, number];
        // Setting the size clears the canvas, also when it stays the same.
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        kit!.gl.viewport(0, 0, w, h);
        fair = paint(picture);
        // A listener may have ended the engine.
        if (over) return;
        if (picture && fair) {
          isMixed = !!picture.layers[1];
          isRefilling = false;
          copy?.remove();
          frozen = null;
          win.clearTimeout(copyTimer);
          // What waits for its shader is copied after it was drawn.
          copyTimer = win.setTimeout(() => dirty || keepCopy(COPY_SIDE), COPY_DELAY);
        }
      } else recall();
      events.emit('frame', { view: now, scale, moving, walking: !!transition?.farRadius });
    }
    const change = view.changes();
    if (change) {
      if (change.reason === 'user') touch();
      host.viewChanged(change);
    }
    if (!queue.length && (ready || !kit)) settled();

    if (moving || runs.length || dirty || queue.length || warmUp-- > 0) schedule();
    if (!request) last = 0;
  };

  const pause = (): void => {
    // Without a display there may be no such function, and then there was no request either.
    if (request) win.cancelAnimationFrame(request);
    request = last = 0;
  };

  const see = (): void => {
    if (visible()) {
      keeper.wake();
      if (missed || frozen !== null) keeper.open(true);
      invalidate();
    } else if (!over) {
      keeper.rest();
      pause();
      advance(Infinity);
      settled();
    }
    if (isNear && !doc.hidden) {
      const waiting = approached;
      approached = [];
      for (const run of waiting) run();
    }
  };

  const touch = (): void => {
    use.usedAt = win.performance.now();
    share();
  };

  // ---- Context ----

  const state = (name: RendererEvent['state']): void => {
    if (!over) events.emit('state', { state: name, deviceClass: device, selfTest: kit?.test ?? null });
  };

  const fail = (code: ErrorCode, message?: string): void => {
    if (over) return;
    state('static');
    // A listener may have ended the engine.
    if (over) return;
    host.failed(code, message);
    stop();
  };

  let contexts = 0;

  /**
   * Checks a new context once. False when it cannot be used, or not yet: the first time the driver compiles on the
   * side, unless somebody has to `wait`.
   */
  const isReady = (wait?: boolean): boolean => {
    if (!kit || kit.gl.isContextLost()) return false;
    if (kit.test) return true;
    const linked = kit.draw.isLinked();
    if (!wait && contexts < 2 && !(linked ?? kit.bases.bytes())) {
      if (linked === false) schedule();
      return false;
    }
    let message: string | undefined;
    try {
      kit.test = selfTest(kit.gl, kit.draw, kit.blit);
    } catch (error) {
      message = (error as Error).message;
    }
    if (kit.gl.isContextLost()) {
      // Lost in the meantime, which says nothing about the driver.
      kit.test = null;
      return false;
    }
    if (kit.test?.pageTable && kit.test.direction) {
      stale = true;
      state(contexts > 1 ? 'restored' : 'ready');
      // A listener may have ended the engine.
      return !over;
    }
    fail('renderer_selftest_failed', message);
    return false;
  };

  const keeper = keepContext({
    window: win,
    power: options.powerPreference ?? 'default',
    visible,
    canvas: () => fill(doc.createElement('canvas')),
    opened(gl) {
      const most = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number | null;
      // One that is lost already answers with null.
      if (deviceClass === 'auto' && most && most <= 4096) device = 'low';
      const blit = createMipBlit(gl);
      kit = {
        gl,
        draw: createProgram(gl),
        blit,
        bases: createBases(gl, budget().bases, (key) => key === current || key === slots.b?.key, freeTiles),
        cache: createTileCache(gl, blit),
        test: null,
      };
      page.gpu.add(use);
      share();
      stale = true;
      warmUp = WARM_UP;
      measure();
      isRefilling = !!contexts++ || missed;
      missed = false;
      if (isRefilling) events.emit('restored', undefined);
    },
    leaving() {
      if (kit) {
        const isShown = keepCopy(Infinity);
        frozen = isShown ? look() : kit.bases.get(current!) ? '' : null;
        leave();
        // Not at once: whoever takes the context must not find its viewer destroyed by a listener.
        win.setTimeout(state, 0, 'released');
      }
      invalidate();
    },
    lost() {
      leave();
      losses++;
      if (device === 'low') isBare = true;
      else device = device === 'high' ? 'mid' : 'low';
      state('lost');
    },
    isWaiting: () => isRefilling && (visible() || !!readers.length),
    isLowest: () => isBare,
    // It may have been made elsewhere.
    replaced: () => events.emit('canvas', fill(keeper.canvas)),
    failed: () => fail(contexts ? 'context_lost' : 'webgl2_unavailable'),
  });
  root.prepend(keeper.canvas);

  // ---- Surroundings ----

  let resizing: ResizeObserver | undefined;
  if (win.ResizeObserver) {
    resizing = new win.ResizeObserver((entries) => measure(entries[0]));
    try {
      resizing.observe(root, { box: 'device-pixel-content-box' });
    } catch {
      resizing.observe(root);
    }
  }

  /** The ratio changes without the size when the window goes to another screen. */
  let unwatch = (): void => {};
  const watch = (): void => {
    unwatch();
    unwatch = watchMedia(win, `(resolution: ${win.devicePixelRatio}dppx)`, () => {
      measure();
      watch();
    });
  };
  watch();

  const observers = win.IntersectionObserver
    ? [
        new win.IntersectionObserver(
          (entries) => {
            const { isIntersecting, intersectionRect } = entries[entries.length - 1]!;
            const changed = isIntersecting !== inView;
            inView = isIntersecting;
            use.visibleArea = intersectionRect.width * intersectionRect.height;
            share();
            if (changed) see();
          },
          { threshold: [0, 0.25, 0.5, 0.75, 1] },
        ),
        new win.IntersectionObserver(
          (entries) => {
            isNear = entries[entries.length - 1]!.isIntersecting;
            see();
          },
          { rootMargin: '100%' },
        ),
      ]
    : [];
  for (const observer of observers) observer.observe(root);
  doc.addEventListener('visibilitychange', see);
  root.addEventListener('pointerdown', touch);

  function stop(): void {
    over = true;
    pause();
    keeper.destroy();
    keeper.canvas.remove();
    leave();
    copy?.remove();
    settled();
    serve();
  }

  return {
    get canvas() {
      return keeper.canvas;
    },
    get deviceClass() {
      return device;
    },
    get strained() {
      return governor.strained || isSingle || !visible();
    },
    get buffer() {
      return buffer;
    },
    get maxSide() {
      return kit ? (kit.gl.getParameter(kit.gl.MAX_RENDERBUFFER_SIZE) as number) : 0;
    },
    onCanvasChange: on('canvas'),
    onState: on('state'),
    onFrame: on('frame'),
    onWantedChange: on('wanted'),
    onContextRestored: on('restored'),
    invalidate,
    probe() {
      if (!hasWebgl2(win)) fail('webgl2_unavailable');
    },
    whenNear(run) {
      if (isNear && !doc.hidden) run();
      else approached.push(run);
    },
    start(urgent) {
      if (over) return;
      if (visible()) keeper.wake();
      else keeper.rest();
      keeper.open(urgent);
    },
    touch,
    animate(run) {
      runs.push(run);
      if (visible()) schedule();
      else advance(Infinity);
    },
    afterFrame(run) {
      after.push(run);
      if (visible()) invalidate();
      else settled();
    },
    whenDrawable(run) {
      readers.push(run);
      serve();
    },
    sizeOf: (key) => kit?.bases.get(key),
    measure,
    destroy() {
      resizing?.disconnect();
      unwatch();
      for (const observer of observers) observer.disconnect();
      doc.removeEventListener('visibilitychange', see);
      stop();
    },

    setImage(slot, image) {
      if (slot === 'a') {
        if (image?.key !== current) {
          level = 0;
          isCrowded = false;
        }
        current = image?.key;
      }
      slots[slot] = image && { key: image.key, camera: image.camera, rotation: Array.from(image.rotation), apart: image.apart };
      // A prefetched base may have come while both images were on screen.
      if (!slots.b) kit?.bases.trim();
      if (!slots.a) {
        win.clearTimeout(copyTimer);
        copy?.remove();
        copy = frozen = null;
      }
      stale = true;
      invalidate();
      serve();
    },
    setTransition(next) {
      transition = next;
      stale = true;
      invalidate();
    },
    async readPixels(w, h) {
      const data = render(w, h);
      if (!data) throw new ViewerError('not_ready', 'No picture');
      return data;
    },

    uploadPlaceholder(key, bitmap) {
      if (!kit?.bases.get(key)) upload(key, bitmap, false);
    },
    uploadBase: (key, bitmap) => upload(key, bitmap, true),
    hasBase: (key) => !!kit?.bases.get(key)?.sharp,
    configureTiles(key, levels) {
      const grid = tileGrid(levels);
      grids.delete(key);
      if (grid) grids.set(key, { grid, base: levels[0]!.tileWidth ? 0 : levels[0]!.width });
      // Only what can be on screen again without a new load has to be remembered.
      for (const old of grids.keys()) if (grids.size > 32 && old !== current) grids.delete(old);
      stale = true;
      schedule();
    },
    wanted(key) {
      // Nobody could say yet whether the base is enough.
      if (isReady(true) && stale) plan();
      // Nothing is asked for while nobody is near.
      return { ...(key === subject ? wanted : NOTHING), steady: speed < FAST && isNear && !doc.hidden };
    },
    showTiles(shown) {
      hasTiles = shown;
      stale = true;
      invalidate();
    },
    uploadTile(key, tile, bitmap) {
      if (stale) plan();
      if (!kit?.test || !isWanted(key, tile)) {
        bitmap.close();
        return false;
      }
      if (kit.test.mipBlit) enqueue({ key, tile, bitmaps: [bitmap] });
      else {
        const smaller = [1, 2].map((i) =>
          win.createImageBitmap(bitmap, {
            resizeWidth: Math.max(1, bitmap.width >> i),
            resizeHeight: Math.max(1, bitmap.height >> i),
            premultiplyAlpha: 'none',
          }),
        );
        Promise.all(smaller).then(
          (bitmaps) => enqueue({ key, tile, bitmaps: [bitmap, ...bitmaps] }),
          () => {
            close([bitmap]);
            for (const one of smaller) one.then((made) => made.close(), () => {});
            if (retries-- > 0) events.emit('wanted', key);
          },
        );
      }
      return true;
    },
    hasTile: (key, tile) =>
      !!kit?.cache.has(key, tile) || queue.some((upload) => upload.key === key && sameTile(upload.tile, tile)),
    retain: (keys) => kit?.bases.retain(keys),
  };
}
