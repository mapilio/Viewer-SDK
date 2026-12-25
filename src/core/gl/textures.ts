// Base textures: one per image, small enough to be on screen at once, with mip levels.

import { viewerError } from '../../shared/errors.ts';
import { newTexture } from './program.ts';

export interface BaseTexture {
  texture: WebGLTexture;
  width: number;
  height: number;
  /** False for the tiny picture that stands in until the base is here. */
  sharp: boolean;
  around: boolean;
}

export interface Bases {
  /** Throws where there is no memory for it, not even with everything gone that is not on screen. */
  upload(key: string, bitmap: ImageBitmap, sharp: boolean): void;
  get(key: string): BaseTexture | undefined;
  /** Keeps these as long as they are on their way to the screen. Of the others the oldest goes first. */
  retain(keys: readonly string[]): void;
  /** Drops the oldest ones that are not on screen until at most so many are left; without a number as many as may stay. */
  trim(most?: number): void;
  /** GPU memory in use. */
  bytes(): number;
  setAnisotropy(value: number): void;
  /** A panorama continues across its left and right edge, a photo does not. */
  wrap(base: BaseTexture, around: boolean): void;
}

/** `shown` tells what is on screen, `relieve` frees memory that something else holds. */
export function createBases(gl: WebGL2RenderingContext, limit: number, shown: (key: string) => boolean, relieve = () => {}): Bases {
  // In the order they came. Going by the last use would drop one that waits for its turn before one that had it.
  const bases = new Map<string, BaseTexture>();
  let kept: readonly string[] = [];
  const extension = gl.getExtension('EXT_texture_filter_anisotropic');
  let anisotropy = 1;

  const filter = ({ texture }: BaseTexture): void => {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (extension) gl.texParameterf(gl.TEXTURE_2D, extension.TEXTURE_MAX_ANISOTROPY_EXT, anisotropy);
  };

  const drop = (key: string): void => {
    const base = bases.get(key);
    if (base) gl.deleteTexture(base.texture);
    bases.delete(key);
  };

  const trim = (most = limit): void => {
    for (const key of [...bases.keys()]) if (bases.size > most && !shown(key) && !kept.includes(key)) drop(key);
  };

  /** Null when there is no memory. */
  const store = (picture: ImageBitmap | HTMLCanvasElement): WebGLTexture | null => {
    const { width, height } = picture;
    const texture = newTexture(gl, gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR);
    // Errors of earlier calls are not about this one.
    gl.getError();
    gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(width, height))) + 1, gl.RGBA8, width, height);
    if (gl.getError() === gl.OUT_OF_MEMORY) {
      gl.deleteTexture(texture);
      return null;
    }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    gl.generateMipmap(gl.TEXTURE_2D);
    return texture;
  };

  const half = (bitmap: ImageBitmap): HTMLCanvasElement => {
    const canvas = (gl.canvas as HTMLCanvasElement).ownerDocument.createElement('canvas');
    Object.assign(canvas, { width: bitmap.width >> 1 || 1, height: bitmap.height >> 1 || 1 });
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  };

  return {
    upload(key, bitmap, sharp) {
      drop(key);
      trim(limit - 1);
      let picture: ImageBitmap | HTMLCanvasElement = bitmap;
      let texture = store(picture);
      if (!texture) {
        relieve();
        trim(0);
        texture = store(picture) ?? store((picture = half(bitmap)));
      }
      if (!texture) {
        bitmap.close();
        throw viewerError('image_decode_failed', 'No GPU memory for the picture');
      }
      const base = { texture, width: picture.width, height: picture.height, sharp, around: false };
      filter(base);
      bases.set(key, base);
    },
    get: (key) => bases.get(key),
    retain(keys) {
      kept = keys;
    },
    trim,
    // The mip levels add a third.
    bytes: () => [...bases.values()].reduce((sum, { width, height }) => sum + (width * height * 16) / 3, 0),
    setAnisotropy(value) {
      if (value === anisotropy) return;
      anisotropy = value;
      bases.forEach(filter);
    },
    wrap(base, around) {
      if (base.around === around) return;
      base.around = around;
      gl.bindTexture(gl.TEXTURE_2D, base.texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, around ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    },
  };
}
