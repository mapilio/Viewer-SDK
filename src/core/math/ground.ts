// The ground is taken to be a flat plane a camera height below the camera. It is what makes
// a click on the road mean a place, and what the walk between two photos is projected on.

import type { Vec3 } from './mat3.ts';

/**
 * Where a world direction from a camera `height` metres above flat ground meets the ground:
 * metres east and north of the point below the camera. Null at or above the horizon.
 */
export function groundHit(v: Vec3, height: number): [east: number, north: number] | null {
  if (v[1] >= -1e-6) return null;
  const t = -height / v[1];
  return [v[0] * t, v[2] * t];
}

/** World direction from the camera to a point on the ground. */
export function groundDirection(east: number, north: number, height: number): Vec3 {
  const n = Math.hypot(east, north, height) || 1;
  return [east / n, -height / n, north / n];
}
