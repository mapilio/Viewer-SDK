// The tiles on the GPU: one array texture whose layers hold a tile each, and per image a small table that
// tells the shader which layer covers which cell of the image.

import type { TileRef } from '../internal.ts';
import { arrayBytes, layerCount } from './governor.ts';
import { newTexture } from './program.ts';
import type { TileGrid } from './wanted.ts';

/** Mip levels of a layer. A coarser tile or the base takes over before a tile is reduced further. */
export const MIPS = 3;

type Size = readonly [width: number, height: number];

/** Makes the lower mip levels of a layer from its level 0. */
export type MipBlit = (array: WebGLTexture, layer: number, size: Size) => void;

export function createMipBlit(gl: WebGL2RenderingContext): MipBlit {
  const from = gl.createFramebuffer();
  const to = gl.createFramebuffer();
  return (array, layer, [width, height]) => {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to);
    for (let i = 0; i < MIPS - 1; i++) {
      gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, array, i, layer);
      gl.framebufferTextureLayer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, array, i + 1, layer);
      gl.blitFramebuffer(0, 0, width >> i, height >> i, 0, 0, width >> (i + 1), height >> (i + 1), gl.COLOR_BUFFER_BIT, gl.LINEAR);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };
}

export function newTileArray(gl: WebGL2RenderingContext, [width, height]: Size, layers: number): WebGLTexture {
  const array = newTexture(gl, gl.TEXTURE_2D_ARRAY, gl.LINEAR_MIPMAP_LINEAR);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, MIPS, gl.RGBA8, width, height, layers);
  return array;
}

export const sameTile = (a: TileRef, b: TileRef): boolean => a.level === b.level && a.col === b.col && a.row === b.row;

interface Resident {
  key: string;
  tile: TileRef;
  grid: TileGrid;
  /** Counts up with every use. */
  used: number;
}

export interface TileCache {
  /** Makes room for tiles of this size in so many bytes and tells how many fit; 0 when tiles are off. */
  allocate(size: Size, bytes: number): number;
  /** GPU memory in use. */
  bytes(): number;
  has(key: string, tile: TileRef): boolean;
  /**
   * Copies a tile into a layer. `bitmaps` is the tile and, where the driver cannot make mip levels, its smaller
   * versions. Tiles that `keep` names stay. Of the others those of another image go first, then the one unused
   * for longest.
   */
  upload(key: string, tile: TileRef, grid: TileGrid, bitmaps: readonly ImageBitmap[], keep: readonly TileRef[]): void;
  /** Marks tiles as just used. */
  touch(key: string, tiles: readonly TileRef[]): void;
  /** The array and the page table of an image. Null while no tile of it is here. */
  lookup(key: string): { tiles: WebGLTexture; pages: WebGLTexture } | null;
}

export function createTileCache(gl: WebGL2RenderingContext, blit: MipBlit): TileCache {
  let array: WebGLTexture | null = null;
  let size: Size = [0, 0];
  let room = 0;
  let clock = 0;
  /** By layer. */
  let layers: (Resident | null)[] = [];
  const tables = new Map<string, WebGLTexture>();

  const find = (key: string, tile: TileRef): number =>
    layers.findIndex((resident) => resident?.key === key && sameTile(resident.tile, tile));

  /** Writes the page table of an image anew. */
  const list = (key: string): void => {
    const mine = layers.flatMap((resident, layer) => {
      if (resident?.key !== key) return [];
      const { tile, grid } = resident;
      return { layer, tile, grid, shift: grid.levels.find(({ index }) => index === tile.level)!.shift };
    });
    let table = tables.get(key);
    if (!mine.length) {
      if (table) gl.deleteTexture(table);
      tables.delete(key);
      return;
    }
    const { cols, rows } = mine[0]!.grid.levels[0]!;
    if (table) gl.bindTexture(gl.TEXTURE_2D, table);
    else {
      table = newTexture(gl, gl.TEXTURE_2D, gl.NEAREST);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG8UI, cols, rows);
      tables.set(key, table);
    }
    const cells = new Uint8Array(cols * rows * 2);
    // Finer tiles overwrite coarser ones.
    for (const { layer, tile, shift } of mine.sort((a, b) => b.shift - a.shift)) {
      for (let y = tile.row << shift; y < Math.min(rows, (tile.row + 1) << shift); y++) {
        for (let x = tile.col << shift; x < Math.min(cols, (tile.col + 1) << shift); x++) {
          cells.set([layer + 1, shift], (y * cols + x) * 2);
        }
      }
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.RG_INTEGER, gl.UNSIGNED_BYTE, cells);
  };

  return {
    allocate(next, bytes) {
      if (next[0] === size[0] && next[1] === size[1] && (bytes === room || layerCount(bytes, ...next) === layers.length)) return layers.length;
      for (const table of tables.values()) gl.deleteTexture(table);
      tables.clear();
      gl.deleteTexture(array);
      size = next;
      room = bytes;
      let count = layerCount(bytes, ...size);
      // Errors of earlier calls are not about this one.
      gl.getError();
      while (count) {
        array = newTileArray(gl, size, count);
        if (gl.getError() !== gl.OUT_OF_MEMORY) break;
        gl.deleteTexture(array);
        count >>= 1;
      }
      layers = new Array<null>(count).fill(null);
      return count;
    },
    bytes: () => arrayBytes(layers.length, ...size),
    has: (key, tile) => find(key, tile) >= 0,
    upload(key, tile, grid, bitmaps, keep) {
      let layer = find(key, tile);
      if (layer < 0) layer = layers.indexOf(null);
      if (layer < 0) {
        const age = (resident: Resident): number => {
          if (resident.key !== key) return resident.used - clock;
          return keep.some((other) => sameTile(other, resident.tile)) ? Infinity : resident.used;
        };
        layer = 0;
        layers.forEach((resident, i) => {
          if (age(resident!) < age(layers[layer]!)) layer = i;
        });
        const old = layers[layer]!;
        layers[layer] = null;
        list(old.key);
      }
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, array);
      bitmaps.forEach((bitmap, i) => {
        const width = Math.min(bitmap.width, size[0] >> i);
        const height = Math.min(bitmap.height, size[1] >> i);
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, i, 0, 0, layer, width, height, 1, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      });
      if (bitmaps.length < MIPS) blit(array!, layer, size);
      layers[layer] = { key, tile, grid, used: ++clock };
      list(key);
    },
    touch(key, tiles) {
      clock++;
      for (const resident of layers) {
        if (resident?.key === key && tiles.some((tile) => sameTile(tile, resident.tile))) resident.used = clock;
      }
    },
    lookup(key) {
      const pages = tables.get(key);
      return pages ? { tiles: array!, pages } : null;
    },
  };
}
