// Measures what the engine needs to know about a device, with the engine's own parts. `npm run device-page` builds it
// into one HTML file: open it on the device, keep it in front until the report appears, and copy the report.
//
// The report is kept while the page runs. When a browser ends the page, loading it again goes on with the next step
// and says where it ended.
//
//   ?quick=1      a short run that shows that everything works; its times mean little
//   ?layers=<n>   the largest tile array to try, default 254

import { ANISOTROPY, selfTest } from '../../src/core/gl/context.ts';
import { budgetOf, bufferRatio, detectDevice, layerCount, MIB } from '../../src/core/gl/governor.ts';
import { createProgram } from '../../src/core/gl/program.ts';
import type { Draw, Layer, Picture } from '../../src/core/gl/program.ts';
import { createEngine, fill } from '../../src/core/gl/renderer.ts';
import { fragmentShader, vertexShader } from '../../src/core/gl/shader.ts';
import { createBases } from '../../src/core/gl/textures.ts';
import type { Bases } from '../../src/core/gl/textures.ts';
import { createMipBlit, createTileCache, newTileArray } from '../../src/core/gl/tilecache.ts';
import type { TileCache } from '../../src/core/gl/tilecache.ts';
import { tileGrid, visibleCells } from '../../src/core/gl/wanted.ts';
import type { TileLevel } from '../../src/core/gl/wanted.ts';
import type { Renderer, TileRef } from '../../src/core/internal.ts';
import { directionToImage, imageToDirection, pixelDensity } from '../../src/core/math/camera.ts';
import { apply, basis, bearingPitch } from '../../src/core/math/mat3.ts';
import { unproject } from '../../src/core/math/projection.ts';
import { createView, viewLens } from '../../src/core/math/view.ts';
import { createStage } from '../../src/core/scene/stage.ts';
import { DetectionsLayer } from '../../src/overlays/detections.ts';
import { version } from '../../src/shared/version.ts';
import type { CameraModel, DeviceClass } from '../../src/types/index.ts';

const query = new URLSearchParams(location.search);
const quick = query.has('quick');
const mostLayers = Number(query.get('layers') ?? 254);

const RUNGS = [1, 0.75, 0.5, 0.375];
const TILE = 960;
const FOV = 100;
const PANORAMA = { projection: 'equirectangular', width: 7680, height: 3840 } as const;
const LEVELS = [
  { width: 2048, height: 1024, url: '' },
  { width: 3840, height: 1920, tileWidth: TILE, tileHeight: TILE, url: '' },
  { width: 7680, height: 3840, tileWidth: TILE, tileHeight: TILE, url: '' },
];
const GRID = tileGrid(LEVELS)!;

const byId = (id: string): HTMLElement => document.getElementById(id)!;
const stage = byId('stage');
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const nextFrame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));
const round = (value: number, digits = 1): string => value.toFixed(digits);
const sorted = (values: readonly number[]): number[] => [...values].sort((a, b) => a - b);
const at = (values: readonly number[], part: number): number => sorted(values)[Math.min(values.length - 1, Math.floor(values.length * part))] ?? NaN;
const mib = (bytes: number): string => `${Math.round(bytes / MIB)} MiB`;

interface Saved {
  lines: string[];
  step: number;
}

const STORE = 'viewer-device-report';
let saved: Saved = { lines: [], step: -1 };

function keep(): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(saved));
  } catch {
    // Without a store a run that is cut short starts over.
  }
}

function say(name: string, value: string): void {
  saved.lines.push(`${name}: ${value}`);
  keep();
}

function correct(name: string, value: string): void {
  saved.lines.pop();
  say(name, value);
}

const status = (text: string): void => void (byId('status').textContent = text);

/** Red rises across the panorama and green down it; blue names the picture. */
function coded(level: { width: number; height: number }, x0: number, y0: number, width: number, height: number, blue: number): Promise<ImageBitmap> {
  const data = new ImageData(width, height);
  const pixels = new Uint32Array(data.data.buffer);
  const reds = Uint8Array.from({ length: width }, (_, x) => Math.round(((x0 + x + 0.5) / level.width) * 255));
  for (let y = 0; y < height; y++) {
    const rest = (255 << 24) | (blue << 16) | (Math.round(((y0 + y + 0.5) / level.height) * 255) << 8);
    for (let x = 0; x < width; x++) pixels[y * width + x] = rest | reds[x]!;
  }
  return createImageBitmap(data, { premultiplyAlpha: 'none' });
}

function plain(width: number, height: number, colour: string): Promise<ImageBitmap> {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  const context = canvas.getContext('2d')!;
  context.fillStyle = colour;
  context.fillRect(0, 0, width, height);
  return createImageBitmap(canvas, { premultiplyAlpha: 'none' });
}

const BASE = 100;
const TILED = 200;

interface Bench {
  gl: WebGL2RenderingContext;
  draw: Draw;
  bases: Bases;
  cache: TileCache;
  width: number;
  height: number;
  level: TileLevel;
}

let bench: Bench | null = null;
let device: DeviceClass = 'high';
let seamIsClean = false;

const contextOf = (canvas: HTMLCanvasElement): WebGL2RenderingContext | null =>
  canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false });

const release = (gl: WebGL2RenderingContext | null): void => gl?.getExtension('WEBGL_lose_context')?.loseContext();

/** Waits until everything that was drawn is done. */
const settle = (gl: WebGL2RenderingContext): void => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));

const frameSize = (): { width: number; height: number } => ({ width: innerWidth, height: innerHeight });
/** A phone at ratio 2, the size that frame times of different devices are compared at. */
const PHONE = { width: 390, height: 844 };

/** A frame of a slow pan. The tiles on the GPU cover all of the pan. */
function picture(kind: 'tiles' | 'base' | 'fade' | 'walk', step: number, size: { width: number; height: number }, buffer: number): Picture {
  const { bases, cache } = bench!;
  const view = { fov: FOV, ...size };
  const lens = viewLens(view);
  const isWalk = kind === 'walk';
  const two = isWalk || kind === 'fade';
  const layer = (key: string, away = 0): Layer => ({
    base: bases.get(key)!.texture,
    camera: PANORAMA,
    lens,
    view: basis((step % 20) * 0.3),
    ...(isWalk && { from: [0, 0, away] as [number, number, number] }),
  });
  return {
    layers: two ? [layer('a', 1.5), layer('b', -1.5)] : [layer('a')],
    mix: two ? 0.5 : 0,
    ...(isWalk && { walk: { far: [2, 16], hidden: [-0.7, -0.7, 1, 1] } as const }),
    tiles: kind === 'base' ? null : { ...cache.lookup('a')!, grid: GRID.levels[0]!.grid, size: GRID.size },
  };
}

function cellsOf(level: TileLevel): TileRef[] {
  const cells = new Map<string, TileRef>();
  for (const size of [frameSize(), PHONE]) {
    for (const bearing of [0, 2, 4, 6]) {
      for (const { col, row } of visibleCells(level, PANORAMA, basis(bearing), viewLens({ fov: FOV, ...size }))) {
        cells.set(`${col}/${row}`, { level: level.index, col, row });
      }
    }
  }
  return [...cells.values()];
}

async function openBench(): Promise<void> {
  const canvas = fill(document.createElement('canvas'));
  stage.replaceChildren(canvas);
  const { width, height } = frameSize();
  const ratio = bufferRatio(width, height, devicePixelRatio, 2, budgetOf(device).pixels);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const gl = contextOf(canvas);
  if (!gl) throw new Error('No WebGL 2 context');
  const blit = createMipBlit(gl);
  const cache = createTileCache(gl, blit);
  bench = { gl, draw: createProgram(gl), bases: createBases(gl, 4, () => false), cache, width: canvas.width, height: canvas.height, level: GRID.levels[0]! };
}

async function describe(): Promise<void> {
  const { userAgent, platform, hardwareConcurrency, maxTouchPoints } = navigator;
  const { deviceMemory, userAgentData } = navigator as { deviceMemory?: number; userAgentData?: { getHighEntropyValues(names: string[]): Promise<Record<string, unknown>> } };
  say('Page', `viewer ${version}, ${new Date().toISOString()}${quick ? ', quick run' : ''}`);
  say('Browser', userAgent);
  const more = await userAgentData?.getHighEntropyValues(['model', 'platformVersion', 'fullVersionList']).catch(() => null);
  if (more) say('Browser details', JSON.stringify(more));
  say('Device', `${platform || 'unknown platform'}, ${hardwareConcurrency ?? '?'} cores, ${deviceMemory ?? '?'} GB memory stated, ${maxTouchPoints} touch points`);
  say('Screen', `${screen.width}x${screen.height}, window ${innerWidth}x${innerHeight}, pixel ratio ${devicePixelRatio}`);

  device = detectDevice(window);
  const gl = contextOf(document.createElement('canvas'));
  if (!gl) throw new Error('No WebGL 2 context');
  const names = gl.getExtension('WEBGL_debug_renderer_info');
  const get = (name: number): unknown => gl.getParameter(name);
  say('GPU', names ? `${get(names.UNMASKED_RENDERER_WEBGL)} (${get(names.UNMASKED_VENDOR_WEBGL)})` : String(get(gl.RENDERER)));
  say('Limits', `texture ${get(gl.MAX_TEXTURE_SIZE)}, layers ${get(gl.MAX_ARRAY_TEXTURE_LAYERS)}, renderbuffer ${get(gl.MAX_RENDERBUFFER_SIZE)}`);
  const extensions = ['EXT_texture_filter_anisotropic', 'KHR_parallel_shader_compile', 'WEBGL_lose_context'];
  say('Extensions', extensions.map((name) => `${name} ${gl.getExtension(name) ? 'yes' : 'no'}`).join(', '));
  if ((get(gl.MAX_TEXTURE_SIZE) as number) <= 4096) device = 'low';
  const budget = budgetOf(device);
  say('Device class', `${device}: ${mib(budget.tiles)} of tiles (${layerCount(budget.tiles, TILE, TILE)} of ${TILE} px), ${budget.bases} bases`);
  release(gl);
}

async function shader(): Promise<void> {
  /** Compiles and links as the engine does, but asks after each step so that each has a time of its own. */
  const build = (salt: string): number[] => {
    const gl = contextOf(document.createElement('canvas'))!;
    const program = gl.createProgram();
    const times = [performance.now()];
    [vertexShader, fragmentShader].forEach((source, i) => {
      const part = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER)!;
      gl.shaderSource(part, source + salt);
      gl.compileShader(part);
      if (!gl.getShaderParameter(part, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(part) ?? 'The shader does not compile');
      gl.attachShader(program, part);
    });
    times.push(performance.now());
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'The shader does not link');
    times.push(performance.now());
    gl.useProgram(program);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    settle(gl);
    times.push(performance.now());
    release(gl);
    return times.slice(1).map((time, i) => time - times[i]!);
  };
  const text = ([compile, link, first]: number[]): string => `compile ${round(compile!)} ms, link ${round(link!)} ms, first draw ${round(first!)} ms`;
  // Browsers keep compiled shaders. One they have not seen yet makes them do the work.
  say('Shader, new', text(build(`\n#define RUN${Date.now()} 1`)));
  say('Shader, again', text(build('')));
}

async function check(): Promise<void> {
  await openBench();
  const { gl, draw, bases, cache, width, height } = bench!;
  const start = performance.now();
  const test = selfTest(gl, draw, createMipBlit(gl));
  say('Self-test', `${Object.entries(test).map(([name, ok]) => `${name} ${ok ? 'ok' : name === 'seam' ? `not clean with filter ${ANISOTROPY}, so without it` : 'FAILED'}`).join(', ')} (${round(performance.now() - start)} ms)`);
  seamIsClean = test.seam;

  for (const [key, blue] of [['a', BASE], ['b', BASE + 20]] as const) {
    bases.upload(key, await coded(LEVELS[0]!, 0, 0, 2048, 1024, blue), true);
    bases.wrap(bases.get(key)!, true);
  }
  let cells: TileRef[] = [];
  for (const level of GRID.levels) {
    cells = cellsOf(level);
    if (cache.allocate(GRID.size, cells.length * TILE * TILE * 4 * 1.3125) < cells.length) continue;
    bench!.level = level;
    break;
  }
  const { level } = bench!;
  const bitmaps = await Promise.all(cells.map(({ col, row }) => coded(LEVELS[level.index]!, col * TILE, row * TILE, TILE, TILE, TILED)));
  settle(gl);
  const from = performance.now();
  cells.forEach((tile, i) => cache.upload('a', tile, GRID, [bitmaps[i]!], cells));
  settle(gl);
  say('Tile upload', `${round((performance.now() - from) / cells.length)} ms for one of ${TILE} px with its mip levels (${cells.length} tiles)`);
  for (const bitmap of bitmaps) bitmap.close();

  gl.viewport(0, 0, width, height);
  const shown = picture('tiles', 0, frameSize(), width);
  draw(shown);
  const pixel = new Uint8Array(4);
  let worst = 0;
  let elsewhere = 0;
  const N = 9;
  for (let i = 0; i < N * N; i++) {
    const [x, y] = [Math.floor((((i % N) + 0.5) / N) * width), Math.floor(((Math.floor(i / N) + 0.5) / N) * height)];
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    const direction = unproject(shown.layers[0].lens, (2 * x + 1) / width - 1, (2 * y + 1) / height - 1);
    const [u, v] = directionToImage(PANORAMA, apply(shown.layers[0].view, direction))!;
    if (Math.abs(pixel[2]! - TILED) > 2) elsewhere++;
    worst = Math.max(worst, Math.abs(pixel[0]! - u * 255), Math.abs(pixel[1]! - v * 255));
  }
  say('Picture', `${N * N - elsewhere} of ${N * N} pixels come from tiles, the farthest is ${round(worst, 2)} of 255 levels from its place${elsewhere || worst > 2 ? ', WRONG' : ', ok'}`);
}

/** Tiles at the edge of a photo leave a part of their layer as it was. None of that may be seen. */
async function partialTile(): Promise<void> {
  const gl = contextOf(document.createElement('canvas'))!;
  const [width, height] = [320, 180];
  gl.canvas.width = width;
  gl.canvas.height = height;
  gl.viewport(0, 0, width, height);
  const draw = createProgram(gl);
  const cache = createTileCache(gl, createMipBlit(gl));
  const bases = createBases(gl, 2, () => false);
  const side = 512;
  const photo = { width: 1280, height: 720 };
  const camera: CameraModel = { projection: 'perspective', ...photo, hfov: 70, hfovSource: 'default' };
  const full = tileGrid([{ width: 256, height: 256, url: '' }, { width: 1536, height: 1024, tileWidth: side, tileHeight: side, url: '' }])!;
  const cut = tileGrid([{ width: 256, height: 144, url: '' }, { ...photo, tileWidth: side, tileHeight: side, url: '' }])!;
  const cells = [0, 1, 2, 3, 4, 5].map((i): TileRef => ({ level: 1, col: i % 3, row: Math.floor(i / 3) }));
  cache.allocate(full.size, cells.length * side * side * 4 * 1.3125);
  for (const tile of cells) cache.upload('old', tile, full, [await plain(side, side, 'rgb(255, 0, 0)')], []);
  for (const tile of cells) {
    const size = [Math.min(side, photo.width - tile.col * side), Math.min(side, photo.height - tile.row * side)] as const;
    cache.upload('new', tile, cut, [await plain(...size, 'rgb(0, 160, 0)')], []);
  }
  bases.upload('new', await plain(256, 144, 'rgb(0, 160, 0)'), true);
  const pixels = new Uint8Array(width * height * 4);
  const corner = basis(...bearingPitch(imageToDirection(camera, 1, 1)));
  const results = [2, 40, 72].map((fov, level) => {
    const lens = viewLens({ fov, width, height, flat: true });
    draw({
      layers: [{ base: bases.get('new')!.texture, camera, lens, view: corner }],
      tiles: { ...cache.lookup('new')!, grid: cut.levels[0]!.grid, size: cut.size },
    });
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const isInPhoto = (x: number, y: number): boolean => {
      const place = directionToImage(camera, apply(corner, unproject(lens, (2 * x + 1) / width - 1, (2 * y + 1) / height - 1)));
      return !!place && place.every((part) => part > 0 && part < 1);
    };
    let seen = 0;
    let wrong = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (!isInPhoto((i / 4) % width, Math.floor(i / 4 / width))) continue;
      seen++;
      if (pixels[i]! > 30) wrong++;
    }
    return `level ${level} ${wrong || seen < 1000 ? `WRONG in ${wrong} of ${seen} pixels` : 'ok'}`;
  });
  say('Partial tile', results.join(', '));
  release(gl);
}

/** Time of a frame, from blocks so long that a coarse clock does no harm. */
function frameTime(size: { width: number; height: number }, buffer: readonly [number, number], kind: Parameters<typeof picture>[0], filter: number): string {
  const { gl, draw, bases } = bench!;
  const { canvas } = gl;
  [canvas.width, canvas.height] = buffer;
  gl.viewport(0, 0, ...buffer);
  bases.setAnisotropy(filter);
  const frames = quick ? 2 : 10;
  const times: number[] = [];
  const began = performance.now();
  do {
    const start = performance.now();
    for (let i = 0; i < frames; i++) {
      draw(picture(kind, times.length * frames + i, size, buffer[0]));
      settle(gl);
    }
    times.push((performance.now() - start) / frames);
  } while (!quick && times.length < 9 && performance.now() - began < 2500);
  bases.setAnisotropy(1);
  return `${round(at(times, 0.5), 2)} (best ${round(at(times, 0), 2)})`;
}

async function frames(): Promise<void> {
  if (!bench) await check();
  const { width, height } = bench!;
  const measure = async (name: string, size: { width: number; height: number }, buffer: readonly [number, number]): Promise<void> => {
    const parts = [];
    for (const [label, kind, filter] of [
      ['tiles', 'tiles', 1],
      ['base', 'base', 1],
      ...(seamIsClean ? ([[`base with filter ${ANISOTROPY}`, 'base', ANISOTROPY]] as const) : []),
      ['fade', 'fade', 1],
      ['walk', 'walk', 1],
    ] as const) {
      parts.push(`${label} ${frameTime(size, buffer, kind, filter)}`);
      await nextFrame();
    }
    say(name, `${parts.join(', ')} at ${buffer.join('x')}`);
  };
  for (const rung of RUNGS) await measure(`Frame at ${rung}, ms`, frameSize(), [Math.round(width * rung), Math.round(height * rung)]);
  await measure('Frame for comparison, ms', PHONE, [780, 1688]);
}

/** The first intervals are left out. */
async function intervalsOf(count: number, each: (i: number) => void): Promise<number[]> {
  const found: number[] = [];
  let last = await nextFrame();
  for (let i = 0; i < count + 5; i++) {
    each(i);
    const time = await nextFrame();
    if (i >= 5) found.push(time - last);
    last = time;
  }
  return found;
}

function spread(intervals: readonly number[]): string {
  const middle = at(intervals, 0.5);
  const late = intervals.filter((value) => value > 1.5 * middle).length;
  return `median ${round(middle)}, 90% below ${round(at(intervals, 0.9))}, longest ${round(Math.max(...intervals))} ms, ${late} of ${intervals.length} late`;
}

async function intervals(): Promise<void> {
  if (!bench) await check();
  const count = quick ? 5 : 90;
  const { gl, draw, width, height } = bench!;
  say('Intervals, nothing drawn', spread(await intervalsOf(count, () => {})));
  for (const rung of RUNGS) {
    const [w, h] = [Math.round(width * rung), Math.round(height * rung)];
    Object.assign(gl.canvas, { width: w, height: h });
    gl.viewport(0, 0, w, h);
    say(`Intervals at ${rung}`, spread(await intervalsOf(count, (i) => draw(picture('tiles', i, frameSize(), w)))));
  }
}

/** At rest the 500 boxes have outlines and names, while the view moves most of them are dots. */
async function overlay(): Promise<void> {
  const [width, height] = [stage.clientWidth, stage.clientHeight];
  const view = { ...createView(() => {}, () => true).getView(), fov: FOV, width, height, pixelRatio: 1, bearingAccuracy: 'exact' } as const;
  const ratio = bufferRatio(width, height, devicePixelRatio, 2, budgetOf(device).pixels);
  const canvas = { width: Math.round(width * ratio), height: Math.round(height * ratio) };
  let draw: Parameters<Renderer['onFrame']>[0] = () => {};
  const renderer = { canvas, invalidate() {}, onFrame: (cb: typeof draw) => ((draw = cb), () => {}) } as unknown as Renderer;
  const towards: Parameters<typeof createStage>[2]['towards'] = (at) => (at.space === 'image' ? [...imageToDirection(PANORAMA, at.u, at.v)] : null);
  const scene = createStage(stage, renderer, { label: '', towards });
  scene.setImage({ id: 'a', cameraHeight: 2, hiddenBelow: 0, ground: true });
  const layer = new DetectionsLayer({ source: 'manual' }).setData(
    'a',
    Array.from({ length: 500 }, (_, i) => {
      const [u, v] = [0.38 + (i % 25) * 0.0095, 0.4 + Math.floor(i / 25) * 0.0095];
      return { key: String(i), class: `sign ${i % 9}`, score: 0.9, box: [u, v, u + 0.007, v + 0.007] as [number, number, number, number] };
    }),
  );
  scene.add(layer);
  layer.attach({ remove() {}, invalidate() {}, setView: () => Promise.resolve(), getImageId: () => 'a', towards });
  for (const moving of [false, true]) {
    const times: number[] = [];
    // The browser paints on its own time, which only the pace of the frames shows.
    const found = await intervalsOf(quick ? 5 : 60, (i) => {
      const start = performance.now();
      draw({ view: { ...view, bearing: (i % 20) * 0.3 }, scale: 1, moving, walking: false });
      times.push(performance.now() - start);
    });
    say(`500 boxes, ${moving ? 'moving' : 'at rest'}`, `script ${round(at(times, 0.5), 2)} ms, intervals ${spread(found)}, ${canvas.width}x${canvas.height}`);
  }
  scene.destroy();
}

async function engineRun(): Promise<void> {
  release(bench && bench.gl);
  bench = null;
  stage.replaceChildren();
  const view = createView(() => engine?.invalidate(), () => false);
  let problem = '';
  const engine: ReturnType<typeof createEngine> = createEngine({
    window,
    root: stage,
    view,
    options: { deviceClass: device },
    viewChanged() {},
    resized() {},
    failed: (code, message) => void (problem = `${code} ${message ?? ''}`),
  });
  let uploaded = 0;
  engine.onWantedChange((key) => {
    for (const tile of engine.wanted(key).tiles) {
      if (engine.hasTile(key, tile)) continue;
      void plain(TILE, TILE, `hsl(${tile.col * 40}, 50%, ${30 + tile.row * 12}%)`).then((bitmap) => {
        if (engine.uploadTile(key, tile, bitmap)) uploaded++;
      });
    }
  });
  engine.measure();
  engine.start();
  engine.uploadBase('a', await coded(LEVELS[0]!, 0, 0, 2048, 1024, BASE));
  engine.configureTiles('a', LEVELS);
  engine.setImage('a', { key: 'a', camera: PANORAMA, rotation: new Float32Array(basis(0)) });
  view.setImage({ bearing: 0, tier: 'exact', density: pixelDensity(PANORAMA), flat: false });
  await new Promise<void>((resolve) => engine.afterFrame(resolve));
  await wait(quick ? 100 : 1000);

  const times: number[] = [];
  const scales = new Set<number>();
  const stop = engine.onFrame(({ scale }) => {
    times.push(performance.now());
    scales.add(scale);
  });
  const turn = quick ? 200 : 4000;
  for (const bearing of [170, 340]) await view.animateTo({ bearing }, { duration: turn });
  stop();
  const found = times.slice(1).map((time, i) => time - times[i]!);
  say('Engine, one turn', problem || `${spread(found)}, resolution ${[...scales].sort().join(' ')}, ${engine.strained ? 'strained' : 'not strained'}, ${uploaded} tiles`);
  engine.destroy();
  stage.replaceChildren();
}

async function contexts(): Promise<void> {
  const most = quick ? 20 : 40;
  for (const releasing of [false, true]) {
    const all: WebGL2RenderingContext[] = [];
    const isLive = (gl: WebGL2RenderingContext): boolean => !gl.isContextLost();
    let end = '';
    for (let i = 0; i < most && !end; i++) {
      const gl = contextOf(document.createElement('canvas'));
      if (!gl) end = `none after ${all.length}`;
      else {
        all.push(gl);
        gl.clear(gl.COLOR_BUFFER_BIT);
        // The first one stays: it stands for the map of the host page.
        if (releasing && i) release(gl);
        await wait(20);
        if (!isLive(all[0]!)) end = `the first is lost once ${all.length} were made`;
      }
    }
    const live = all.filter(isLive).length;
    say(releasing ? 'Contexts, each released' : 'Contexts, none released', `${end || `no loss in ${most}`}${releasing ? '' : `, ${live} live at once`}`);
    all.forEach(release);
    await wait(100);
  }
}

/** Last, because a phone may end the page here. Every layer is written to, or a driver would only promise it. */
async function largestArray(): Promise<void> {
  const gl = contextOf(document.createElement('canvas'));
  if (!gl) throw new Error('No WebGL 2 context');
  const name = 'Largest tile array';
  const size = (layers: number): string => `${layers} layers of ${TILE} px, ${mib(layers * TILE * TILE * 4 * 1.3125)}`;
  say(name, 'none');
  let best = 'none';
  const target = gl.createFramebuffer();
  for (const layers of [4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 254]) {
    if (layers > mostLayers) {
      correct(name, `${best}, more was not tried`);
      break;
    }
    correct(name, `${best}; ended the page: ${size(layers)}`);
    status(`Trying ${size(layers)}`);
    await wait(50);
    gl.getError();
    const array = newTileArray(gl, [TILE, TILE], layers);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    for (let layer = 0; layer < layers; layer++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, array, 0, layer);
      gl.clearColor(layer / layers, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    settle(gl);
    const error = gl.getError();
    gl.deleteTexture(array);
    if (error || gl.isContextLost()) {
      correct(name, `${best}; refused with error ${error}: ${size(layers)}`);
      break;
    }
    best = size(layers);
    correct(name, best);
  }
  release(gl);
}

const STEPS: readonly (readonly [name: string, run: () => Promise<void>])[] = [
  ['Device', describe],
  ['Shader', shader],
  ['Picture', check],
  ['Partial tile', partialTile],
  ['Frame times', frames],
  ['Frame intervals', intervals],
  ['Overlay', overlay],
  ['Engine', engineRun],
  ['Contexts', contexts],
  ['Largest tile array', largestArray],
];

async function run(): Promise<void> {
  if (saved.step >= 0) say('Ended early', `the page was closed during: ${STEPS[saved.step]![0]}`);
  for (let i = saved.step + 1; i < STEPS.length; i++) {
    const [name, step] = STEPS[i]!;
    saved.step = i;
    keep();
    status(`${name}, step ${i + 1} of ${STEPS.length}. Keep this page in front.`);
    await nextFrame();
    await nextFrame();
    try {
      await step();
    } catch (error) {
      say(name, `failed, ${(error as Error).message}`);
    }
  }
  try {
    localStorage.removeItem(STORE);
  } catch {
    // Nothing was kept.
  }
  stage.remove();
  byId('status').hidden = true;
  byId('report').textContent = saved.lines.join('\n');
  byId('result').hidden = false;
}

async function copy(): Promise<void> {
  const text = byId('report').textContent!;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Pages opened from a file have no clipboard in some browsers.
    getSelection()!.selectAllChildren(byId('report'));
    document.execCommand('copy');
  }
  byId('copy').textContent = 'Copied';
}

byId('copy').addEventListener('click', () => void copy());
byId('again').addEventListener('click', () => location.reload());
try {
  saved = (JSON.parse(localStorage.getItem(STORE)!) as Saved | null) ?? saved;
} catch {
  // A first run.
}
void run();
