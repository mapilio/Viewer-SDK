// Angles are degrees everywhere outside the shader. Bearings run clockwise from north.

export const RAD = Math.PI / 180;

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** Wraps an angle into 0..360. */
export const wrap360 = (deg: number): number => ((deg % 360) + 360) % 360;

/** Shortest signed turn from `from` to `to`, -180 (inclusive) to 180, positive clockwise. */
export const signedDiff = (from: number, to: number): number => ((((to - from) % 360) + 540) % 360) - 180;

/** Size of the angle between two bearings, 0 to 180. */
export const angleDiff = (a: number, b: number): number => Math.abs(signedDiff(a, b));

/** The bearing a fraction `t` of the way from one bearing to another, the short way round. */
export const lerpBearing = (from: number, to: number, t: number): number => wrap360(from + signedDiff(from, to) * t);
