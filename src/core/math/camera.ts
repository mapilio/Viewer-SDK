// How a stored picture maps directions to its pixels. Directions are in the picture's own
// frame (x right, y up, z forward); u runs right and v down, both 0..1.

import { RAD, clamp } from '../../shared/angles.ts';
import type { Vec3 } from './mat3.ts';

const TAU = Math.PI * 2;

export type Camera =
  /** A full 360 by 180 degree panorama. */
  | { projection: 'equirectangular' }
  /** A pinhole camera: horizontal field of view in degrees, optional radial distortion. */
  | { projection: 'perspective'; width: number; height: number; hfov: number; k1?: number; k2?: number };

type Pinhole = Extract<Camera, { projection: 'perspective' }>;

/** Vertical field of view of a flat photo, in degrees. */
export function verticalFov(camera: Pinhole): number {
  return (2 * Math.atan((Math.tan((camera.hfov * RAD) / 2) * camera.height) / camera.width)) / RAD;
}

/** Pixels of the stored picture per radian at its centre. */
export function pixelDensity(camera: Camera & { width: number }): number {
  return camera.projection === 'perspective' ? camera.width / 2 / halfWidth(camera) : camera.width / TAU;
}

/**
 * The square of the radius up to which the distortion moves points outwards. Beyond it the polynomial
 * turns back and would show the picture a second time.
 */
export function radialLimit(k1 = 0, k2 = 0): number {
  const d = -3 * k1 + Math.sqrt(9 * k1 * k1 - 20 * k2);
  return d > 0 ? 2 / d : 1e9;
}

const halfWidth = (c: Pinhole): number => Math.tan((c.hfov * RAD) / 2);
const halfHeight = (c: Pinhole): number => (halfWidth(c) * c.height) / c.width;

/** Where a direction falls in the plane of the picture, also beyond its edges. Null behind a pinhole camera. */
export function imagePoint(camera: Camera, v: Vec3): [u: number, v: number] | null {
  if (camera.projection === 'equirectangular') {
    const n = Math.hypot(v[0], v[1], v[2]) || 1;
    return [Math.atan2(v[0], v[2]) / TAU + 0.5, Math.acos(clamp(v[1] / n, -1, 1)) / Math.PI];
  }
  if (v[2] <= 1e-9) return null;
  const x = v[0] / v[2];
  const y = v[1] / v[2];
  const r2 = Math.max(x * x + y * y, 1e-12);
  const s = Math.min(r2, radialLimit(camera.k1, camera.k2));
  const k = Math.sqrt(s / r2) * (1 + s * ((camera.k1 ?? 0) + s * (camera.k2 ?? 0)));
  return [0.5 + (x * k) / (2 * halfWidth(camera)), 0.5 - (y * k) / (2 * halfHeight(camera))];
}

/** Where a direction falls in the picture. Null when the picture does not cover it. */
export function directionToImage(camera: Camera, v: Vec3): [u: number, v: number] | null {
  const at = imagePoint(camera, v);
  return at && at[0] >= 0 && at[0] <= 1 && at[1] >= 0 && at[1] <= 1 ? at : null;
}

/** The direction a position in the picture looks along. */
export function imageToDirection(camera: Camera, u: number, v: number): Vec3 {
  if (camera.projection === 'equirectangular') {
    const lon = (u - 0.5) * TAU;
    const lat = v * Math.PI;
    const s = Math.sin(lat);
    return [s * Math.sin(lon), Math.cos(lat), s * Math.cos(lon)];
  }
  let x = (u - 0.5) * 2 * halfWidth(camera);
  let y = (0.5 - v) * 2 * halfHeight(camera);
  const k1 = camera.k1 ?? 0;
  const k2 = camera.k2 ?? 0;
  const rd = Math.hypot(x, y);
  if ((k1 || k2) && rd > 0) {
    // Undo the radial distortion: Newton's method on the radius.
    const most = Math.sqrt(radialLimit(k1, k2));
    let r = Math.min(rd, most);
    for (let i = 0; i < 8; i++) {
      const r2 = r * r;
      r = clamp(r - (r * (1 + r2 * (k1 + r2 * k2)) - rd) / (1 + r2 * (3 * k1 + 5 * r2 * k2) || 1), 0, most);
    }
    x *= r / rd;
    y *= r / rd;
  }
  const n = Math.hypot(x, y, 1);
  return [x / n, y / n, 1 / n];
}
