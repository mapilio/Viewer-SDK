import { viewerError } from '../../shared/errors.ts';
import type { CameraModel } from '../../types/index.ts';
import { radialLimit, verticalFov } from '../math/camera.ts';
import type { Camera } from '../math/camera.ts';
import { RAD } from '../../shared/angles.ts';
import type { Mat3, Vec3 } from '../math/mat3.ts';
import type { Lens } from '../math/projection.ts';
import { fragmentShader, vertexShader } from './shader.ts';

export interface Layer {
  /** View space to the frame of the image. */
  view: Mat3;
  camera: Camera | CameraModel;
  base: WebGLTexture;
  lens: Lens;
  /** From its place to the camera, and the way up, in the frame of the image. */
  from?: Vec3;
  up?: Vec3;
}

export interface TileSet {
  tiles: WebGLTexture;
  pages: WebGLTexture;
  /** Size of the finest level in tiles, not rounded. */
  grid: readonly [x: number, y: number];
  /** Size of a tile, px. */
  size: readonly [width: number, height: number];
}

export interface Picture {
  layers: readonly [Layer, Layer?];
  tiles?: TileSet | null | undefined;
  mix?: number;
  /** The camera is between the places of the two images. */
  walk?: {
    /** Metres above the ground, and the radius of the sphere on which everything else lies. */
    far: readonly [height: number, radius: number];
    /** Elevation below which each image shows its carrier, in radians, how much the other image counts there, and how much it does beside a flat photo. */
    hidden: readonly [first: number, second: number, share: number, beside: number];
  };
}

/** Draws a picture over the whole viewport of the framebuffer that is bound. */
export type Draw = (picture: Picture) => void;

export interface Program extends Draw {
  /**
   * Whether the driver is done with what this picture needs, by default a single panorama; null where it does not
   * tell. Until then a drawing has to wait for it.
   */
  isLinked(picture?: Pick<Picture, 'layers'>): boolean | null;
}

/** Parts of the shader that not every picture needs. */
const PARTS = ['FLAT', 'SECOND'];
/** Which of them a picture needs, one bit for each. */
const partsOf = ({ layers }: Pick<Picture, 'layers'>): number => Number(layers.some((layer) => layer?.camera.projection === 'perspective')) + 2 * Number(!!layers[1]);

const UNIFORMS = ['uMix', 'uLens', 'uView', 'uCamera', 'uLimit', 'uFrom', 'uUp', 'uFar', 'uHidden', 'uGrid', 'uTexel'] as const;

/** Creates a texture and leaves it bound. */
export function newTexture(gl: WebGL2RenderingContext, target: number, filter: number): WebGLTexture {
  const texture = gl.createTexture();
  gl.bindTexture(target, texture);
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filter === gl.NEAREST ? filter : gl.LINEAR);
  gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

type Locations = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;

/**
 * Compiles the programs. Whether that worked is asked at the first draw only: until then the driver can compile
 * while the first image downloads.
 */
export function createProgram(gl: WebGL2RenderingContext, sources = [vertexShader, fragmentShader]): Program {
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  const programs = new Map<number, { program: WebGLProgram; at?: Locations }>();
  // Every sampler needs a texture of its kind, also where there are no tiles.
  let none: TileSet | undefined;

  const compile = (parts: number) => {
    const known = programs.get(parts);
    if (known) return known;
    const program = gl.createProgram();
    const defines = PARTS.map((part, i) => (parts & (1 << i) ? `\n#define ${part}` : '')).join('');
    sources.forEach((source, i) => {
      const shader = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER)!;
      gl.shaderSource(shader, source.replace('\n', `${defines}\n`));
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    });
    gl.linkProgram(program);
    const made: { program: WebGLProgram; at?: Locations } = { program };
    programs.set(parts, made);
    return made;
  };
  // The first one, and the one for the first step to another image.
  compile(0);
  compile(2);

  const prepare = (parts: number): Locations => {
    const made = compile(parts);
    const { program } = made;
    if (made.at) {
      gl.useProgram(program);
      return made.at;
    }
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw viewerError('renderer_selftest_failed', gl.getProgramInfoLog(program) || 'The shader does not link');
    }
    gl.useProgram(program);
    gl.uniform1iv(gl.getUniformLocation(program, 'uBase'), [0, 1]);
    gl.uniform1i(gl.getUniformLocation(program, 'uTiles'), 2);
    gl.uniform1i(gl.getUniformLocation(program, 'uPages'), 3);
    if (!none) {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const pages = newTexture(gl, gl.TEXTURE_2D, gl.NEAREST);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG8UI, 1, 1);
      const tiles = newTexture(gl, gl.TEXTURE_2D_ARRAY, gl.LINEAR);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, 1, 1, 1);
      none = { tiles, pages, grid: [1, 1], size: [1, 1] };
    }
    return (made.at = Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])) as Locations);
  };

  const draw: Draw = (picture) => {
    const { layers, tiles, mix = 0, walk } = picture;
    const at = prepare(partsOf(picture));
    const [first, second = first] = layers;
    const both = [first, second];
    const cameras = both.map(({ camera }) => {
      if (camera.projection !== 'perspective') return [0, 0, 0, 0, 0];
      const { hfov, k1 = 0, k2 = 0 } = camera;
      return [2 * Math.tan((hfov * RAD) / 2), 2 * Math.tan((verticalFov(camera) * RAD) / 2), k1, k2, radialLimit(k1, k2)];
    });
    const set = tiles ?? none!;
    gl.uniform1f(at.uMix, mix);
    gl.uniform3fv(at.uLens, both.flatMap(({ lens: { sx, sy, planet } }) => [sx, sy, planet]));
    gl.uniformMatrix3fv(at.uView, false, both.flatMap(({ view }) => view));
    gl.uniform4fv(at.uCamera, cameras.flatMap((camera) => camera.slice(0, 4)));
    gl.uniform1fv(at.uLimit, cameras.map((camera) => camera[4]!));
    gl.uniform3fv(at.uFrom, both.flatMap(({ from }) => from ?? [0, 0, 0]));
    gl.uniform3fv(at.uUp, both.flatMap(({ up }) => up ?? [0, 1, 0]));
    gl.uniform2fv(at.uFar, walk ? walk.far : [0, 0]);
    gl.uniform4fv(at.uHidden, walk ? walk.hidden : [0, 0, 0, 0]);
    gl.uniform2fv(at.uGrid, set.grid);
    gl.uniform2f(at.uTexel, 1 / set.size[0], 1 / set.size[1]);
    [first.base, second.base, set.tiles, set.pages].forEach((texture, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(unit === 2 ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, texture);
    });
    gl.activeTexture(gl.TEXTURE0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  return Object.assign(draw, {
    isLinked(picture?: Pick<Picture, 'layers'>) {
      const { at, program } = compile(picture ? partsOf(picture) : 0);
      return !!at || (parallel && !!gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR));
    },
  });
}
