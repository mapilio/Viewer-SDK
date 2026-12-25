// The view projection: which direction each point of the screen looks along. The fragment
// shader runs the same formulas, so pointer picking and overlays land on the pixel.

import { RAD, clamp } from '../../shared/angles.ts';
import type { Vec3 } from './mat3.ts';

/**
 * How the view is flattened onto the screen.
 *
 * `planet` slides the projection centre back from the middle of the sphere (0, an ordinary
 * rectilinear view) to its far side (1, stereographic), which is what lets the view open
 * past 180° into a "little planet". `sx` and `sy` are the half extents of the screen in
 * projected units.
 */
export interface Lens {
  planet: number;
  sx: number;
  sy: number;
}

/** Builds the lens for a field of view measured along the longer side of the viewport. */
export function lens(fov: number, width: number, height: number, planet = 0): Lens {
  const half = (fov * RAD) / 2;
  const s = ((planet + 1) * Math.sin(half)) / (planet + Math.cos(half));
  return width >= height ? { planet, sx: s, sy: (s * height) / width } : { planet, sx: (s * width) / height, sy: s };
}

/** Camera-space direction through a point of the screen. nx and ny run from -1 to 1, y up. */
export function unproject(l: Lens, nx: number, ny: number): Vec3 {
  const d = l.planet;
  const x = nx * l.sx;
  const y = ny * l.sy;
  const k = (x * x + y * y) / ((d + 1) * (d + 1));
  const c = (-k * d + Math.sqrt(Math.max(0, 1 + k * (1 - d * d)))) / (1 + k);
  const f = (d + c) / (d + 1);
  return [x * f, y * f, c];
}

/** Field of view across and down the viewport, in degrees. */
export function fieldOfView(l: Lens): [horizontal: number, vertical: number] {
  const angle = (nx: number, ny: number): number => (2 * Math.acos(clamp(unproject(l, nx, ny)[2], -1, 1))) / RAD;
  return [angle(1, 0), angle(0, 1)];
}

/**
 * Screen position of a camera-space direction, or null when it cannot be shown (behind a
 * rectilinear camera, or at the single point a planet view cannot reach).
 */
export function project(l: Lens, v: Vec3): [nx: number, ny: number] | null {
  const n = Math.hypot(v[0], v[1], v[2]);
  if (!n) return null;
  const w = l.planet + v[2] / n;
  if (w <= 1e-6) return null;
  const f = (l.planet + 1) / (w * n);
  return [(v[0] * f) / l.sx, (v[1] * f) / l.sy];
}

/** Eases 0..1 in and out. */
export const smooth = (t: number): number => t * t * (3 - 2 * t);

/**
 * How far the lens leans towards the little planet at a field of view: an ordinary
 * rectilinear view up to 90 degrees, fully stereographic from 150.
 */
export const planetAt = (fov: number): number => smooth(clamp((fov - 90) / 60, 0, 1));
