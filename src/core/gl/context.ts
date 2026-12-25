// WebGL contexts: whether the page gets one, whether it draws what it should, and what to do when the
// browser takes it away.

import { matchesMedia } from '../../shared/env.ts';
import type { ViewerWindow } from '../../shared/env.ts';
import type { RendererEvent } from '../../types/index.ts';
import { directionToImage } from '../math/camera.ts';
import type { Camera } from '../math/camera.ts';
import { apply, basis } from '../math/mat3.ts';
import { lens, planetAt, unproject } from '../math/projection.ts';
import { pageRecord } from '../page.ts';
import type { ContextSlot, PooledContext } from '../page.ts';
import { newTexture } from './program.ts';
import type { Draw } from './program.ts';
import { MIPS, newTileArray } from './tilecache.ts';
import type { MipBlit } from './tilecache.ts';

type Power = WebGLPowerPreference;

const EVENTS = ['webglcontextlost', 'webglcontextrestored'] as const;
/** Contexts that viewers leave behind when they end. */
const POOL = 2;

const attributesFor = (powerPreference: Power): WebGLContextAttributes => ({
  alpha: true,
  antialias: false,
  depth: false,
  stencil: false,
  preserveDrawingBuffer: false,
  powerPreference,
});

function open(canvas: HTMLCanvasElement, power: Power): PooledContext | null {
  const attributes = attributesFor(power);
  const gl = canvas.getContext('webgl2', attributes);
  return gl && { canvas, gl, loss: gl.getExtension('WEBGL_lose_context')!, attributes, isLost: false };
}

/**
 * Gives a context up and keeps it for the next viewer. That frees its memory now, not when the canvas is collected.
 * Some browsers go on counting a lost context, so a new one in its place would cost somebody else theirs.
 */
function park(context: PooledContext, pool: PooledContext[], most = Infinity): void {
  const { canvas, gl, loss } = context;
  const once = { once: true };
  // It is on its way back.
  if (gl.isContextLost()) return canvas.addEventListener(EVENTS[1], () => park(context, pool, most), once);
  context.isLost = false;
  const told = (event: Event): void => {
    // Without this it could not be restored.
    event.preventDefault();
    context.isLost = true;
  };
  canvas.addEventListener(EVENTS[0], told, once);
  loss.loseContext();
  if (pool.length < most) pool.push(context);
}

/** Whether a page gets a WebGL 2 context. Tried once per page. */
export function hasWebgl2(win: ViewerWindow): boolean {
  const page = pageRecord();
  if (page.webgl2 === null) {
    const context = 'WebGL2RenderingContext' in win && open(win.document.createElement('canvas'), 'default');
    page.webgl2 = !!context;
    if (context) park(context, page.pool);
  }
  return page.webgl2;
}

export interface ContextHost {
  readonly window: ViewerWindow;
  readonly power: Power;
  visible(): boolean;
  /** Creates a canvas for the viewer. */
  canvas(): HTMLCanvasElement;
  /** There is a context to fill, for the first time or again. */
  opened(gl: WebGL2RenderingContext): void;
  /** The context is given up for now. It can still be drawn with, for the last time. */
  leaving(): void;
  /** The browser took the context. */
  lost(): void;
  /** The context came back, and the picture it is for is still on its way. */
  isWaiting(): boolean;
  /** Whether the viewer needs as little memory as it can, so that another loss counts as a failure. */
  isLowest(): boolean;
  /** Another element took the place of the one before. */
  replaced(): void;
  /** No context could be kept. */
  failed(): void;
}

export interface ContextKeeper {
  readonly canvas: HTMLCanvasElement;
  /**
   * Gets a context, for the first time or again. A page has only so many: the viewer that was out of sight for
   * longest gives its own up. One on screen has to do so only when this is `urgent`, and nobody while it waits for
   * its picture: then this is tried again until there is one to be had.
   */
  open(urgent?: boolean): void;
  /** The viewer has come into view: a lost context may be fetched back. */
  wake(): void;
  /** It has gone out of view, and gives its context up after a while. */
  rest(): void;
  destroy(): void;
}

/** Contexts that the viewers of a page have at a time. Browsers allow 16, or 8 on phones, for everything in a tab. */
const MOST = 8;
const MOST_COARSE = 3;
/** How long a viewer out of sight keeps its context, ms. */
const LINGER = 10_000;
/** How long a lost context may take to come back by itself, ms. */
const PATIENCE = 1000;
/** A viewer that got its context back keeps it so long at least while it waits for its picture, ms. */
const TENURE = 5000;
/** Time between two attempts to get a context while all of them are needed, ms. */
const AGAIN = 100;
/** A context lost again within this time counts as a failure, ms. */
const UNSTABLE = 10_000;
/** This many failures within a minute end the attempts. */
const STRIKES = 3;

export function keepContext(host: ContextHost): ContextKeeper {
  const { window: win } = host;
  const { contexts, pool } = pageRecord();
  let canvas = host.canvas();
  let context: PooledContext | null = null;
  /**
   * 'asking': tries to get one; 'coming': asked back from the pool; 'lost': taken by the browser; 'idle': given back
   * by it while nobody looks.
   */
  let state: 'none' | 'asking' | 'live' | 'coming' | 'lost' | 'idle' = 'none';
  let timer = 0;
  let resting = 0;
  let returned = 0;
  let strikes: number[] = [];

  const now = (): number => win.performance.now();

  const slot: ContextSlot = {
    visibleAt: 0,
    get isBusy() {
      return state === 'coming' || (state === 'live' && now() < returned + TENURE && host.isWaiting());
    },
    demote() {
      host.leaving();
      release();
      const { width, height } = canvas;
      use(host.canvas());
      // What is drawn over the picture goes by its size.
      Object.assign(canvas, { width, height });
    },
  };

  /** Takes a place among the contexts of the page. */
  const claim = (urgent?: boolean): boolean => {
    while (!contexts.has(slot)) {
      if (contexts.size < (matchesMedia(win, '(pointer: coarse)') ? MOST_COARSE : MOST)) contexts.add(slot);
      else {
        const free = [...contexts].filter((one) => !one.isBusy);
        const first = free.reduce((a, b) => (b.visibleAt < a.visibleAt ? b : a), free[0]!);
        if (!free.length || (first.visibleAt === Infinity && !urgent)) return false;
        first.demote();
      }
    }
    return true;
  };

  /** Counts a failure. True when it was one too many. */
  const strike = (): boolean => {
    strikes = [...strikes.filter((at) => at > now() - 60_000), now()];
    if (strikes.length < STRIKES) return false;
    destroy();
    host.failed();
    return true;
  };

  const ask = (): void => {
    state = 'asking';
    timer = win.setTimeout(() => {
      timer = 0;
      take(true);
    }, AGAIN);
  };

  const start = (): void => {
    state = 'live';
    // The browser gave it back, but others have all the places.
    if (!claim(true)) {
      slot.demote();
      return ask();
    }
    returned = now();
    if (!host.visible()) rest();
    host.opened(context!.gl);
  };

  const wait = (): void => {
    if (!timer && host.visible()) timer = win.setTimeout(recreate, PATIENCE);
  };

  const restore = (): void => {
    if (state === 'coming') context!.loss.restoreContext();
  };

  const on = (event: Event): void => {
    if (event.type === EVENTS[1]) {
      win.clearTimeout(timer);
      timer = 0;
      if (state === 'lost' && !host.visible()) state = 'idle';
      else start();
      return;
    }
    // Without this the browser does not bring the context back.
    event.preventDefault();
    // It had been given up only just now. It can be restored once the event is over.
    if (state === 'coming') return void win.setTimeout(restore, 0);
    const isFailure = host.isLowest() && now() - returned <= UNSTABLE;
    state = 'lost';
    contexts.delete(slot);
    host.lost();
    if (!isFailure || !strike()) wait();
  };

  const listen = (how: 'addEventListener' | 'removeEventListener'): void => {
    for (const type of EVENTS) canvas[how](type, on);
  };

  const use = (next: HTMLCanvasElement): void => {
    listen('removeEventListener');
    canvas.replaceWith(next);
    canvas = next;
    host.replaced();
  };

  /** Takes a context from the pool or makes one. */
  const acquire = (): void => {
    // Nobody can use what was made in a frame that is gone.
    pool.splice(0, Infinity, ...pool.filter((one) => one.canvas.ownerDocument.defaultView));
    const same = JSON.stringify(attributesFor(host.power));
    const at = pool.findIndex(({ canvas: other, attributes }) => other.ownerDocument === canvas.ownerDocument && JSON.stringify(attributes) === same);
    if (at < 0) {
      context = open(canvas, host.power);
      listen('addEventListener');
      return context ? start() : undefined;
    }
    [context] = pool.splice(at, 1) as [PooledContext];
    use(context.canvas);
    listen('addEventListener');
    state = 'coming';
    if (context.isLost) restore();
    wait();
  };

  /** Some browsers never return a context they took, but give a new one to a new canvas. */
  const recreate = (): void => {
    timer = 0;
    // Out of sight by now: wake() starts over.
    if (!host.visible()) return;
    if (!claim(true)) return wait();
    if (host.isLowest() && strike()) return;
    // The browser may bring it back after all. The next viewer can have it then.
    if (context) park(context, pool);
    use(host.canvas());
    acquire();
    if (!context && !strike()) wait();
  };

  const rest = (): void => {
    if (slot.visibleAt === Infinity) slot.visibleAt = now();
    win.clearTimeout(resting);
    resting = win.setTimeout(() => contexts.has(slot) && slot.demote(), LINGER);
  };

  const take = (urgent?: boolean): void => {
    if (!/none|asking/.test(state)) return;
    if (!claim(urgent)) return urgent && !timer ? ask() : undefined;
    win.clearTimeout(timer);
    timer = 0;
    acquire();
    if (context) return;
    destroy();
    host.failed();
  };

  const release = (most?: number): void => {
    win.clearTimeout(timer);
    timer = 0;
    listen('removeEventListener');
    contexts.delete(slot);
    if (context && state !== 'lost') park(context, pool, most);
    context = null;
    state = 'none';
  };

  const destroy = (): void => {
    win.clearTimeout(resting);
    release(POOL);
  };

  return {
    get canvas() {
      return canvas;
    },
    open: take,
    wake() {
      slot.visibleAt = Infinity;
      win.clearTimeout(resting);
      if (state === 'idle') start();
      else if (/lost|coming/.test(state)) wait();
    },
    rest,
    destroy,
  };
}

const SIZE = 64;
const PANORAMA: Camera = { projection: 'equirectangular' };
type Rgb = readonly [number, number, number];

/** A small texture with these colours, given row by row. */
function pattern(gl: WebGL2RenderingContext, width: number, height: number, colour: (i: number) => Rgb): WebGLTexture {
  const texture = newTexture(gl, gl.TEXTURE_2D, gl.LINEAR);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels(width * height, colour));
  return texture;
}

const pixels = (count: number, colour: (i: number) => Rgb): Uint8Array =>
  Uint8Array.from({ length: count * 4 }, (_, i) => colour(i >> 2)[i & 3] ?? 255);

const RED: Rgb = [255, 0, 0];
const BLUE: Rgb = [0, 0, 255];

/**
 * Draws a few small pictures whose pixels are known. `seam` tells whether the seam of a panorama stays
 * clean with anisotropic filtering, which some drivers get wrong.
 */
export function selfTest(gl: WebGL2RenderingContext, draw: Draw, blit: MipBlit): NonNullable<RendererEvent['selfTest']> {
  const trash: WebGLTexture[] = [];
  const keep = (texture: WebGLTexture): WebGLTexture => {
    trash.push(texture);
    return texture;
  };
  const target = gl.createFramebuffer();
  const canvas = keep(newTexture(gl, gl.TEXTURE_2D, gl.LINEAR));
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, SIZE, SIZE);
  const read = new Uint8Array(SIZE * SIZE * 4);
  /** Draws into a strip per call of `each`, reads all of them and asks `good` about every pixel. */
  const passes = (strips: number, each: (strip: number) => void, good: (rgb: Uint8Array, x: number, y: number, strip: number) => boolean): boolean => {
    const high = Math.floor(SIZE / strips);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, canvas, 0);
    for (let i = 0; i < strips; i++) {
      gl.viewport(0, i * high, SIZE, high);
      each(i);
    }
    gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, read);
    for (let i = 0; i < SIZE * high * strips; i++) {
      const y = Math.floor(i / SIZE);
      if (!good(read.subarray(i * 4, i * 4 + 4), i % SIZE, y % high, Math.floor(y / high))) return false;
    }
    return true;
  };
  const is = (rgb: Uint8Array, colour: Rgb, tolerance = 2): boolean => colour.every((value, i) => Math.abs(value - rgb[i]!) <= tolerance);

  // 1. Only the finest level is red, and only next to the seam. A driver that takes the jump of u there for a distance
  // picks a coarse level or colours from far away, and either of them is blue.
  const levels = 7;
  const seam = keep(newTexture(gl, gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR));
  gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, SIZE, SIZE / 2);
  for (let i = 0; i < levels; i++) {
    const width = SIZE >> i;
    const height = Math.max(1, SIZE >> (i + 1));
    gl.texSubImage2D(gl.TEXTURE_2D, i, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels(width * height, (at) => (i || Math.abs((at % SIZE) - 31.5) < 28 ? BLUE : RED)));
  }
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  const filter = gl.getExtension('EXT_texture_filter_anisotropic');
  if (filter) gl.texParameterf(gl.TEXTURE_2D, filter.TEXTURE_MAX_ANISOTROPY_EXT, ANISOTROPY);
  const seamOk = passes(
    7,
    (i) => draw({ layers: [{ lens: lens(17, SIZE, 9), view: basis(180 + (i - 3) * 0.12), camera: PANORAMA, base: seam }] }),
    (rgb) => is(rgb, RED),
  );

  // 2. Four layers in a table of 4x2 cells, the last of them for a tile one level coarser. One cell is empty.
  const tiles = keep(newTileArray(gl, [8, 8], 4));
  const colours = [0, 1, 2, 3].map((i): Rgb => [40 + 60 * i, 200 - 50 * i, 90]);
  colours.forEach((colour, i) => {
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, 8, 8, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels(64, () => colour));
  });
  const pages = keep(newTexture(gl, gl.TEXTURE_2D, gl.NEAREST));
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG8UI, 4, 2);
  const cells = Uint8Array.of(1, 0, 2, 0, 4, 1, 4, 1, 0, 0, 3, 0, 4, 1, 4, 1);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 4, 2, gl.RG_INTEGER, gl.UNSIGNED_BYTE, cells);
  const plain = keep(pattern(gl, 1, 1, () => RED));
  const shown = [colours[0], colours[1], colours[3], colours[3], RED, colours[2], colours[3], colours[3]];
  const pageTable = passes(
    8,
    (i) =>
      draw({
        layers: [{ lens: lens(17, SIZE, 8), view: basis(((i % 4) - 1.5) * 90, i < 4 ? 45 : -45), camera: PANORAMA, base: plain }],
        tiles: { tiles, pages, grid: [4, 2], size: [8, 8] },
      }),
    (rgb, _x, _y, i) => is(rgb, shown[i]!),
  );

  // 3. A fine and a coarse ramp across the image and one down it tell a pixel's place to a texel of a 2048 px base.
  const wave = (i: number): number => Math.min(i % 64, 64 - (i % 64)) * 8;
  const ramp = (count: number) => (i: number): Rgb => [Math.min(255, wave(i)), (i * 255) / count, 0];
  const ramps = [keep(pattern(gl, 2048, 1, ramp(2048))), keep(pattern(gl, 1, 1024, ramp(1024)))];
  const wide = lens(110, SIZE, 32, planetAt(110));
  const view = basis(40, 20);
  const direction = passes(
    2,
    (i) => draw({ layers: [{ lens: wide, view, camera: PANORAMA, base: ramps[i]! }] }),
    (rgb, x, y, i) => {
      const uv = directionToImage(PANORAMA, apply(view, unproject(wide, (2 * x + 1) / SIZE - 1, (2 * y + 1) / 32 - 1)))!;
      const texel = uv[i]! * (i ? 1024 : 2048) - 0.5;
      const low = Math.floor(texel);
      const fine = wave(low) + (wave(low + 1) - wave(low)) * (texel - low);
      return Math.abs(rgb[0]! - Math.min(255, fine)) <= 9 && Math.abs(rgb[1]! - (texel * 255) / (i ? 1024 : 2048)) <= 2;
    },
  );

  // 4. The smallest level of a layer has to have the colour of its largest.
  blit(tiles, 1, [8, 8]);
  gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tiles, MIPS - 1, 1);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, read);
  const mipBlit = is(read, colours[1]!) && !gl.getError();

  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(target);
  for (const texture of trash) gl.deleteTexture(texture);
  return { seam: seamOk, pageTable, direction, mipBlit };
}

/** Samples of the anisotropic filter for the base, where the driver gets the seam right. */
export const ANISOTROPY = 4;
