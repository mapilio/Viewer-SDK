// Directions and rotations.
//
// World frame: x east, y up, z north, with the camera at the origin. Bearings are degrees
// clockwise from true north, pitch is degrees above the horizon. A camera-space direction
// is x right, y up, z forward. Matrices are 3x3, column-major, and hold the axes of a
// frame in world coordinates (right, up, forward).

import { RAD, wrap360 } from '../../shared/angles.ts';

export type Vec3 = [x: number, y: number, z: number];
export type Mat3 = number[];

/** Unit vector looking along a bearing and pitch. */
export function direction(bearing: number, pitch = 0): Vec3 {
  const b = bearing * RAD;
  const p = pitch * RAD;
  const c = Math.cos(p);
  return [Math.sin(b) * c, Math.sin(p), Math.cos(b) * c];
}

/** Bearing and pitch of a world direction. Straight up or down keeps bearing 0. */
export function bearingPitch(v: Vec3): [bearing: number, pitch: number] {
  const flat = Math.hypot(v[0], v[2]);
  return [flat < 1e-12 ? 0 : wrap360(Math.atan2(v[0], v[2]) / RAD), Math.atan2(v[1], flat) / RAD];
}

/**
 * Axes of a camera (or of a photo) that looks along bearing and pitch. A positive roll dips
 * its right side.
 */
export function basis(bearing: number, pitch = 0, roll = 0): Mat3 {
  const b = bearing * RAD;
  const p = pitch * RAD;
  const sb = Math.sin(b);
  const cb = Math.cos(b);
  const sp = Math.sin(p);
  const cp = Math.cos(p);
  let r: Vec3 = [cb, 0, -sb];
  let u: Vec3 = [-sb * sp, cp, -cb * sp];
  if (roll) {
    const k = roll * RAD;
    const c = Math.cos(k);
    const s = Math.sin(k);
    const r0 = r;
    r = [r0[0] * c - u[0] * s, r0[1] * c - u[1] * s, r0[2] * c - u[2] * s];
    u = [r0[0] * s + u[0] * c, r0[1] * s + u[1] * c, r0[2] * s + u[2] * c];
  }
  return [r[0], r[1], r[2], u[0], u[1], u[2], sb * cp, sp, cb * cp];
}

/** m · v: takes a direction out of the frame into world coordinates. */
export function apply(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0]! * v[0] + m[3]! * v[1] + m[6]! * v[2],
    m[1]! * v[0] + m[4]! * v[1] + m[7]! * v[2],
    m[2]! * v[0] + m[5]! * v[1] + m[8]! * v[2],
  ];
}

/** mᵀ · v: brings a world direction into the frame. */
export function applyInverse(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0]! * v[0] + m[1]! * v[1] + m[2]! * v[2],
    m[3]! * v[0] + m[4]! * v[1] + m[5]! * v[2],
    m[6]! * v[0] + m[7]! * v[1] + m[8]! * v[2],
  ];
}

/** aᵀ · b: the rotation that takes directions of frame b into frame a. */
export const relative = (a: Mat3, b: Mat3): Mat3 => [0, 3, 6].flatMap((i) => applyInverse(a, b.slice(i, i + 3) as Vec3));
