// The page of speed.spec.ts: the time of a frame, and what the shader saves where a tile covers the base.

import { ANISOTROPY } from '../../../../src/core/gl/context.ts';
import { createProgram } from '../../../../src/core/gl/program.ts';
import type { Picture } from '../../../../src/core/gl/program.ts';
import { fragmentShader, vertexShader } from '../../../../src/core/gl/shader.ts';
import { createBases } from '../../../../src/core/gl/textures.ts';
import { createMipBlit, createTileCache } from '../../../../src/core/gl/tilecache.ts';
import { tileGrid } from '../../../../src/core/gl/wanted.ts';
import { basis } from '../../../../src/core/math/mat3.ts';
import { viewLens } from '../../../../src/core/math/view.ts';

/** Replaces a part of the shader, whose blanks the build has taken out. */
function swap(from: string, to: string): string {
  const pattern = from.replace(/[^\w\s]/g, '\\$&').replace(/\s+/g, '\\s*');
  if (!new RegExp(pattern).test(fragmentShader)) throw new Error(`Not in the shader: ${from}`);
  return fragmentShader.replace(new RegExp(pattern), to);
}

const BASE = 'textureGrad(base, uv, d.xy, d.zw).rgb';
/** Looks at the base for every pixel. Its colour counts a little, or the driver would leave it out. */
const bothShader = swap('c = textureLod(uTiles, vec3(st, page.r - 1u), lod).rgb;', `c = mix(textureLod(uTiles, vec3(st, page.r - 1u), lod).rgb, ${BASE}, .01);`);

async function noise(width: number, height: number): Promise<ImageBitmap> {
  const data = new ImageData(width, height);
  let seed = 7;
  for (let i = 0; i < data.data.length; i++) {
    seed = (seed * 48271) % 2147483647;
    data.data[i] = i % 4 === 3 ? 255 : seed & 255;
  }
  return createImageBitmap(data, { premultiplyAlpha: 'none' });
}

async function speed(): Promise<Record<string, number | string>> {
  const canvas = document.createElement('canvas');
  canvas.width = 780;
  canvas.height = 1688;
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false })!;
  gl.viewport(0, 0, canvas.width, canvas.height);
  const lean = createProgram(gl);
  const bases = createBases(gl, 4, () => false);
  const picture = await noise(2048, 1024);
  for (const key of ['a', 'b']) {
    bases.upload(key, picture, true);
    bases.wrap(bases.get(key)!, true);
  }
  const cache = createTileCache(gl, createMipBlit(gl));
  cache.allocate([960, 960], 256 << 20);
  const grid = tileGrid([
    { width: 2048, height: 1024, url: '' },
    { width: 7680, height: 3840, tileWidth: 960, tileHeight: 960, url: '' },
  ])!;
  const tile = await noise(960, 960);
  for (let i = 0; i < 32; i++) cache.upload('a', { level: 1, col: i % 8, row: i >> 3 }, grid, [tile], []);

  const lens = viewLens({ fov: 100, width: 390, height: 844 });
  const camera = { projection: 'equirectangular' } as const;
  const layer = (key: string, i: number) => ({ base: bases.get(key)!.texture, camera, lens, view: basis(i * 3, -5) });
  const tiles = { ...cache.lookup('a')!, grid: [8, 4], size: [960, 960] } as const;
  const pixel = new Uint8Array(4);
  /** The fastest of many frames: what else the machine does can only make one slower. */
  const time = (draw: (picture: Picture) => void, frame: (i: number) => Picture): number => {
    let best = Infinity;
    for (let i = 0; i < 40; i++) {
      const start = performance.now();
      draw(frame(i));
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      best = Math.min(best, performance.now() - start);
    }
    return Math.round(best * 10) / 10;
  };
  const covered = (i: number): Picture => ({ layers: [layer('a', i)], tiles });
  const plain = (i: number): Picture => ({ layers: [layer('a', i)] });
  const fade = (i: number): Picture => ({ layers: [layer('a', i), layer('b', i)], tiles, mix: 0.5 });

  const result: Record<string, number | string> = {
    renderer: String(gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)),
    covered: time(lean, covered),
    base: time(lean, plain),
    fade: time(lean, fade),
  };
  bases.setAnisotropy(ANISOTROPY);
  result.baseFiltered = time(lean, plain);
  const both = createProgram(gl, [vertexShader, bothShader]);
  both(covered(0));
  result.bothFiltered = time(both, covered);
  bases.setAnisotropy(1);
  result.both = time(both, covered);
  result.ratio = Math.round((100 * (result.covered as number)) / result.both) / 100;
  result.error = gl.getError();
  return result;
}

declare global {
  interface Window {
    speed: typeof speed;
  }
}
window.speed = speed;
