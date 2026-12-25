// The page of engine.spec.ts: an engine without a viewer, pictures with known colours, and counters on WebGL calls.

import { ANISOTROPY } from '../../../../src/core/gl/context.ts';
import { createEngine } from '../../../../src/core/gl/renderer.ts';
import type { Engine } from '../../../../src/core/gl/renderer.ts';
import type { TileRef } from '../../../../src/core/internal.ts';
import { directionToImage, pixelDensity } from '../../../../src/core/math/camera.ts';
import { apply, applyInverse, basis, direction } from '../../../../src/core/math/mat3.ts';
import { createView, rayAt, screenDensity } from '../../../../src/core/math/view.ts';
import type { ViewModel } from '../../../../src/core/math/view.ts';
import type { CameraModel, CoreOptions, DeviceClass, ImageLevel, RendererEvent, View } from '../../../../src/types/index.ts';

export type Rgb = [red: number, green: number, blue: number];
export type Paint = Rgb | { url: string } | keyof typeof PATTERNS;

const wave = (i: number): number => Math.min(i % 64, 64 - (i % 64)) * 8;

/** Colour of a pixel by its place (0 to 1) and its column and row. */
const PATTERNS = {
  gradient: (u: number, v: number): Rgb => [u * 255, v * 255, 128],
  fineAcross: (u: number, _v: number, x: number): Rgb => [Math.min(255, wave(x)), u * 255, 0],
  fineDown: (_u: number, v: number, _x: number, y: number): Rgb => [Math.min(255, wave(y)), v * 255, 0],
  seamBand: (u: number): Rgb => (u < 0.03 || u >= 0.97 ? [255, 0, 0] : [0, 0, 255]),
  halves: (u: number): Rgb => (u < 0.5 ? [255, 0, 0] : [0, 255, 0]),
  mirrored: (u: number, v: number): Rgb => [255 - u * 255, v * 255, 20],
  /** Red is what carries the camera, 40 degrees and more below the horizon. */
  carrier: (_u: number, v: number): Rgb => (v > 130 / 180 ? [255, 0, 0] : [0, 255, 0]),
  leftGreen: (u: number): Rgb => (u < 0.3 ? [0, 220, 0] : [0, 0, 220]),
};

async function bitmap(paint: Paint, width: number, height: number): Promise<ImageBitmap> {
  const options = { premultiplyAlpha: 'none' } as const;
  if (typeof paint === 'object' && 'url' in paint) return createImageBitmap(await (await fetch(paint.url)).blob(), options);
  const data = new ImageData(width, height);
  const colour = Array.isArray(paint) ? () => paint : PATTERNS[paint];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.data.set([...colour((x + 0.5) / width, (y + 0.5) / height, x, y), 255], (y * width + x) * 4);
  }
  return createImageBitmap(data, options);
}

export const counts = { draws: 0, tiles: 0 };
const gl = WebGL2RenderingContext.prototype;
const { drawArrays, texSubImage3D } = gl;
gl.drawArrays = function (...args) {
  if (!this.getParameter(this.FRAMEBUFFER_BINDING)) counts.draws++;
  drawArrays.apply(this, args);
};
gl.texSubImage3D = function (...args: unknown[]) {
  if ((args[5] as number) > 64) counts.tiles++;
  (texSubImage3D as (...args: unknown[]) => void).apply(this, args);
};

/** Shows the base texture without its mip levels, to compare single texels. */
let plain = false;
const { texParameteri, texParameterf } = gl;
gl.texParameteri = function (target, name, value) {
  texParameteri.call(this, target, name, plain && name === this.TEXTURE_MIN_FILTER ? this.LINEAR : value);
};
/** Filters every base that comes from now on, also where the engine does not want it. */
let always = false;
gl.texParameterf = function (target, name, value) {
  if (!plain) texParameterf.call(this, target, name, always ? ANISOTROPY : value);
  filters.push(value);
};
const filters: number[] = [];

/** What codedMips() makes of the mip levels 1 and 2. */
const LEVELS: Rgb[] = [[0, 255, 0], [0, 0, 255]];

/** Metres from the ground to the camera. */
const HEIGHT = 2;

interface Way {
  part: number;
  mix: number;
  step: number;
  bearing?: number;
  hidden?: number;
  /** Degrees between the directions the two images are seen in. */
  turn?: number;
}

const offsets = (step: number, bearing: number, part: number) =>
  [part, part - 1].map((way) => {
    const [x, y, z] = direction(bearing);
    return [x * step * way, y, z * step * way] as [number, number, number];
  }) as [[number, number, number], [number, number, number]];

let engine: Engine;
let view: ViewModel;
let root: HTMLElement;
const events: RendererEvent[] = [];
const wantedCalls: string[] = [];
const refills = { count: 0 };
const cameras = new Map<string, CameraModel>();

export const lab = {
  events,
  counts,
  wantedCalls,
  refills,

  filters,

  mount(width: number, height: number, deviceClass: DeviceClass | 'auto' = 'high', options: Pick<CoreOptions, 'memoryBudget' | 'powerPreference'> = {}): Promise<void> {
    root = document.createElement('div');
    Object.assign(root.style, { position: 'relative', width: `${width}px`, height: `${height}px`, background: 'rgb(9, 9, 9)' });
    document.body.append(root);
    view = createView(() => engine?.invalidate(), () => false);
    engine = createEngine({
      window,
      root,
      view,
      options: { deviceClass, ...options },
      viewChanged() {},
      resized() {},
      failed: (code) => events.push({ state: 'static', deviceClass, selfTest: null, code } as unknown as RendererEvent),
    });
    engine.onState((event) => events.push(event));
    engine.onWantedChange((key) => wantedCalls.push(key));
    engine.onContextRestored(() => refills.count++);
    engine.measure();
    engine.start();
    return new Promise((resolve) => engine.whenNear(resolve));
  },

  endWhenReady(): void {
    engine.onState(() => engine.destroy());
  },

  async checked(): Promise<void> {
    for (let i = 0; i < 60 && !events.length; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  },

  async show(key: string, camera: CameraModel, base: { paint: Paint; width: number; height: number }, levels: Partial<ImageLevel>[] = []): Promise<void> {
    cameras.set(key, camera);
    engine.uploadBase(key, await bitmap(base.paint, base.width, base.height));
    engine.configureTiles(key, [{ width: base.width, height: base.height, url: '' }, ...(levels as ImageLevel[])]);
    lab.use('a', key);
    await lab.checked();
  },

  async base(key: string, paint: Paint, width: number, height: number): Promise<void> {
    engine.uploadBase(key, await bitmap(paint, width, height));
    await lab.checked();
  },

  use(slot: 'a' | 'b', key: string | null, bearing = 0, apart?: View, model?: CameraModel): void {
    if (key && model) cameras.set(key, model);
    const camera = key ? cameras.get(key)! : null;
    engine.setImage(slot, camera && { key: key!, camera, rotation: basis(bearing), ...(apart && { apart }) });
    if (slot === 'a' && camera && !apart) view.setImage({ bearing, tier: 'exact', density: pixelDensity(camera), flat: camera.projection === 'perspective' });
  },

  mix(value: number | null): void {
    const still = [0, 0, 0] as const;
    engine.setTransition(
      value === null
        ? null
        : { mix: value, offsetA: still, offsetB: still, cameraHeight: 0, farRadius: 0, hiddenBelowA: 0, hiddenBelowB: 0 },
    );
  },

  /** Part of the way to an image that is `step` metres ahead at `bearing`. */
  walk({ part, mix, step, bearing = 0, hidden = 0, turn = 0 }: Way): void {
    const [offsetA, offsetB] = offsets(step, bearing, part);
    engine.setTransition({ mix, offsetA, offsetB, turn: [turn, 0], cameraHeight: HEIGHT, farRadius: Math.max(16, 1.3 * step), hiddenBelowA: hidden, hiddenBelowB: hidden });
  },

  /** Where the CPU places some pixels in both images: on the ground, or else on the far sphere behind it. */
  ways({ part, step, bearing = 0, turn = 0 }: Way, points: [x: number, y: number][], width = 256, height = 128): { uv: [number, number]; elevation: number }[][] {
    const now = { ...view.getView(), width, height };
    return offsets(step, bearing, part).map((from, i) =>
      points.map(([x, y]) => {
        const v = apply(basis(now.bearing + turn * (part - i), now.pitch), rayAt(now, Math.floor(x * width) + 0.5, Math.floor(y * height) + 0.5));
        const radius = Math.max(16, 1.3 * step);
        const down = v[1] < 0 ? HEIGHT / -v[1] : Infinity;
        let hit = from.map((value, i) => value + v[i]! * down);
        if (!(Math.hypot(hit[0]!, hit[2]!) <= radius)) {
          const centre = [from[0], from[1] + HEIGHT, from[2]];
          const b = centre.reduce((sum, value, i) => sum + value * v[i]!, 0);
          const c = centre.reduce((sum, value) => sum + value * value, 0) - radius * radius;
          const far = -b + Math.sqrt(b * b - c);
          hit = from.map((value, i) => value + v[i]! * far);
        }
        const long = Math.hypot(...hit);
        const elevation = (Math.asin(hit[1]! / long) * 180) / Math.PI;
        return { uv: [Math.atan2(hit[0]!, hit[2]!) / (2 * Math.PI) + 0.5, 0.5 - elevation / 180], elevation };
      }),
    );
  },

  /** Limits off, so that a test can look as close as it wants. */
  look(target: Partial<View>): Promise<void> {
    view.setLimits({ minFov: 0.5, maxFov: 320, maxScale: 1e9 });
    view.jump({ pitch: 0, bearing: 0, ...target }, 'api');
    return lab.frame();
  },

  /** Pixels per radian at the centre of the screen. */
  lookAtDensity(density: number): Promise<void> {
    let [low, high] = [1, 300];
    for (let i = 0; i < 50; i++) {
      const fov = (low + high) / 2;
      if (screenDensity({ ...view.getView(), fov }) > density) low = fov;
      else high = fov;
    }
    return lab.look({ fov: high });
  },

  /** Breaks the mip levels the GPU makes, as some drivers do. */
  withoutBlit(): void {
    gl.blitFramebuffer = () => {};
  },

  /** Bitmaps of a width that `fails` cannot be made. */
  countBitmaps(fails: (width: number) => boolean): { made: number; closed: number } {
    const count = { made: 0, closed: 0 };
    const { createImageBitmap: create } = window;
    const { close } = ImageBitmap.prototype;
    ImageBitmap.prototype.close = function () {
      if (this.width) count.closed++;
      close.call(this);
    };
    window.createImageBitmap = (async (...args: unknown[]) => {
      if (fails((args[1] as ImageBitmapOptions).resizeWidth ?? 0)) throw new Error('No memory');
      count.made++;
      return (create as (...args: unknown[]) => Promise<ImageBitmap>)(...args);
    }) as typeof createImageBitmap;
    return count;
  },

  /** Gives every tile a green level 1 and a blue level 2, so that a red tile shows the level it is drawn from. */
  codedMips(): void {
    lab.withoutBlit();
    const { createImageBitmap: create } = window;
    window.createImageBitmap = ((source: ImageBitmap, options: ImageBitmapOptions) => {
      const { resizeWidth, resizeHeight } = options;
      if (!resizeWidth) return create(source, options);
      return bitmap(LEVELS[source.width / resizeWidth > 3 ? 1 : 0]!, resizeWidth, resizeHeight!);
    }) as typeof createImageBitmap;
  },

  /** The same for a base of this size. */
  codedBase(width: number, height: number): void {
    const { generateMipmap } = gl;
    gl.generateMipmap = function (target) {
      generateMipmap.call(this, target);
      if (target !== this.TEXTURE_2D) return;
      LEVELS.forEach((colour, i) => {
        const [across, down] = [width >> (i + 1), height >> (i + 1)];
        const pixels = new Uint8Array(across * down * 4).map((_, at) => [...colour, 255][at % 4]!);
        this.texSubImage2D(target, i + 1, 0, 0, across, down, this.RGBA, this.UNSIGNED_BYTE, pixels);
      });
    };
  },

  /** The next `count` allocations of a tile array, or of another texture, find no memory. */
  shortOfMemory(count: number, name: 'texStorage3D' | 'texStorage2D' = 'texStorage3D'): void {
    const { getError } = gl;
    const allocate = gl[name] as (...args: number[]) => void;
    let failed = false;
    gl[name] = function (this: WebGL2RenderingContext, ...args: number[]) {
      failed = count-- > 0;
      if (!failed) allocate.apply(this, args);
    };
    gl.getError = function () {
      const error = failed ? this.OUT_OF_MEMORY : getError.call(this);
      failed = false;
      return error;
    };
  },

  limit(name: 'MAX_TEXTURE_SIZE', value: number | null): void {
    const { getParameter } = gl;
    gl.getParameter = function (which) {
      return which === this[name] ? value : getParameter.call(this, which);
    };
  },

  spoil(...drawings: number[]): void {
    const { readPixels } = gl;
    let count = 0;
    gl.readPixels = function (this: WebGL2RenderingContext, ...args: unknown[]) {
      (readPixels as (...args: unknown[]) => void).apply(this, args);
      if (drawings.includes(count++)) (args[6] as Uint8Array).fill(7);
    } as typeof readPixels;
  },

  slowUploads(ms: number): void {
    const { now } = performance;
    let late = 0;
    performance.now = () => now.call(performance) + late;
    const { texSubImage3D: copy } = gl;
    gl.texSubImage3D = function (this: WebGL2RenderingContext, ...args: unknown[]) {
      const before = now.call(performance);
      (copy as (...args: unknown[]) => void).apply(this, args);
      late += ms + before - now.call(performance);
    } as typeof copy;
  },

  /** The driver compiles on the side and is done after so many questions. Returns what it was asked. */
  compiling(questions: number): string[] {
    const asked: string[] = [];
    const { getExtension, getProgramParameter } = gl;
    gl.getExtension = function (this: WebGL2RenderingContext, name: string) {
      return name === 'KHR_parallel_shader_compile' ? { COMPLETION_STATUS_KHR: 0x91b1 } : (getExtension as (name: string) => unknown).call(this, name);
    } as typeof getExtension;
    gl.getProgramParameter = function (program, name) {
      asked.push(name === 0x91b1 ? 'done?' : 'link');
      return name === 0x91b1 ? questions-- <= 0 : getProgramParameter.call(this, program, name);
    };
    return asked;
  },

  pace(ms: (width: number) => number): void {
    const { requestAnimationFrame: request } = window;
    let time = performance.now();
    window.requestAnimationFrame = (run) => request(() => run((time += ms(engine.canvas.width))));
  },

  strained: () => engine.strained,

  alwaysFilter(): void {
    always = true;
  },

  withoutMips(): void {
    plain = true;
  },

  wanted: (key: string) => engine.wanted(key),
  showTiles: (shown: boolean): void => engine.showTiles(shown),
  hasTile: (key: string, tile: TileRef) => engine.hasTile(key, tile),
  hasBase: (key: string) => engine.hasBase(key),
  sizeOf: (key: string) => engine.sizeOf(key),
  remove: () => engine.destroy(),
  retain: (keys: string[]) => engine.retain(keys),

  async tile(key: string, tile: TileRef, paint: Paint, width: number, height: number): Promise<boolean> {
    return engine.uploadTile(key, tile, await bitmap(paint, width, height));
  },

  stir(): Promise<void> {
    lab.pan(1, 0);
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
  },

  burst: (key: string, tiles: readonly TileRef[], paint: Paint): Promise<number> => lab.hand(key, tiles, paint, true),

  async hand(key: string, tiles: readonly TileRef[], paint: Paint, stir?: boolean): Promise<number> {
    const bitmaps = await Promise.all(tiles.map(() => bitmap(paint, 512, 512)));
    if (stir) await lab.stir();
    const before = counts.tiles;
    tiles.forEach((tile, i) => engine.uploadTile(key, tile, bitmaps[i]!));
    return counts.tiles - before;
  },

  async tiles(key: string, tiles: readonly TileRef[], paint: (tile: TileRef) => Paint, width = 512, height = 512): Promise<void> {
    for (const tile of tiles) await lab.tile(key, tile, paint(tile), width, height);
    await lab.frame();
  },

  /** At points given as parts of the width and height, from the top left corner. */
  async pixels(points: [x: number, y: number][], width = 256, height = 128): Promise<number[][]> {
    const { data } = await engine.readPixels(width, height);
    return points.map(([x, y]) => {
      const at = (Math.min(height - 1, Math.floor(y * height)) * width + Math.min(width - 1, Math.floor(x * width))) * 4;
      return [...data.subarray(at, at + 4)];
    });
  },

  async pixel(): Promise<number[]> {
    return (await lab.pixels([[0.5, 0.5]]))[0]!;
  },

  async others(colour: Rgb, tolerance = 40, width = 256, height = 128): Promise<number> {
    const { data } = await engine.readPixels(width, height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (colour.some((value, j) => Math.abs(value - data[i + j]!) > tolerance)) count++;
    return count;
  },

  /** In texels, between the place a pixel shows and the one the CPU computes for it. */
  async directionError(key: string, axis: 0 | 1, texels: number, width = 256, height = 128): Promise<number> {
    const { data } = await engine.readPixels(width, height);
    const now = { ...view.getView(), width, height };
    let worst = 0;
    for (let y = 3; y < height; y += 7) {
      for (let x = 3; x < width; x += 7) {
        const world = apply(basis(now.bearing, now.pitch), rayAt(now, x + 0.5, y + 0.5));
        const uv = directionToImage(cameras.get(key)!, applyInverse(basis(0), world));
        const at = (y * width + x) * 4;
        if (!uv) continue;
        const texel = uv[axis] * texels - 0.5;
        // The ramp tells nothing at its turning points and across the seam.
        const phase = ((texel % 32) + 32) % 32;
        if (phase < 2 || phase > 29 || texel < 2 || texel > texels - 3) continue;
        if (Math.abs(data[at + 1]! - uv[axis] * 255) > 2) return Infinity;
        const low = Math.floor(texel);
        const fine = wave(low) + (wave(low + 1) - wave(low)) * (texel - low);
        worst = Math.max(worst, Math.abs(data[at]! - fine) / 8);
      }
    }
    return worst;
  },

  places(key: string, points: [x: number, y: number][], width = 256, height = 128): ([u: number, v: number] | null)[] {
    const now = { ...view.getView(), width, height };
    return points.map(([x, y]) => {
      const world = apply(basis(now.bearing, now.pitch), rayAt(now, Math.floor(x * width) + 0.5, Math.floor(y * height) + 0.5));
      return directionToImage(cameras.get(key)!, world);
    });
  },

  frame: (): Promise<void> => new Promise((resolve) => engine.afterFrame(resolve)),
  wait: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)),
  pan: (dx: number, dy: number): void => view.panBy(dx, dy),
  zoom: (factor: number): void => view.zoomAt(factor, 128, 64),
  turn: (degrees: number): void => view.panBy((-degrees * Math.PI * screenDensity(view.getView())) / 180, 0),
  canvas: (): { width: number; height: number; same: boolean } => ({
    width: engine.canvas.width,
    height: engine.canvas.height,
    same: engine.canvas === root.firstElementChild,
  }),
  view: () => view.getView(),
  glError: (): number => engine.canvas.getContext('webgl2')!.getError(),
};

declare global {
  interface Window {
    lab: typeof lab;
  }
}
window.lab = lab;
