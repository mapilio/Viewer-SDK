// Turns the readings of a phone's orientation sensor into the direction its back camera
// points, so that holding the phone up works like a window onto the panorama.
//
// The sensor reports alpha, beta and gamma in degrees (rotation about the device's z, x and
// y axis, applied in that order) relative to an earth frame of east, north and up. The
// device's own axes are x to the right of the screen, y to its top and z out of the glass.

import { RAD, wrap360 } from '../shared/angles.ts';

export interface DevicePose {
  /** Compass bearing the back camera looks along. Relative unless the sensor is absolute. */
  bearing: number;
  /** Degrees above the horizon. */
  pitch: number;
}

/**
 * @param screenAngle `screen.orientation.angle`: how far the page is rotated from the
 * device's natural orientation.
 */
export function devicePose(alpha: number, beta: number, gamma: number, screenAngle = 0): DevicePose {
  const a = alpha * RAD;
  const b = beta * RAD;
  const g = gamma * RAD;
  const sa = Math.sin(a);
  const ca = Math.cos(a);
  const sb = Math.sin(b);
  const cb = Math.cos(b);
  const sg = Math.sin(g);
  const cg = Math.cos(g);

  // Device axes in east, north, up.
  const x = [ca * cg - sa * sb * sg, cg * sa + ca * sb * sg];
  const y = [-cb * sa, ca * cb];
  const z = [cg * sa * sb + ca * sg, sa * sg - ca * cg * sb, cb * cg];

  // The page may be turned on the screen: its top is the device's, rotated about z.
  const t = screenAngle * RAD;
  const st = Math.sin(t);
  const ct = Math.cos(t);

  const east = -z[0]!;
  const north = -z[1]!;
  const up = -z[2]!;
  const flat = Math.hypot(east, north);
  // Looking straight up or down there is no bearing; fall back to where the top of the page points.
  const topEast = st * x[0]! + ct * y[0]!;
  const topNorth = st * x[1]! + ct * y[1]!;
  const bearing = flat > 1e-6 ? Math.atan2(east, north) : Math.atan2(up < 0 ? topEast : -topEast, up < 0 ? topNorth : -topNorth);

  return {
    bearing: wrap360(bearing / RAD),
    pitch: Math.atan2(up, flat) / RAD,
  };
}
