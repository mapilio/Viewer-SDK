// Longitude and latitude to metres and back, on a plane that touches the ellipsoid at an
// origin. Good to a few centimetres within a kilometre, which is all a street-level viewer
// ever looks at. Positions are [lng, lat] in degrees (WGS 84).

import { RAD, signedDiff, wrap360 } from './angles.ts';

const A = 6378137;
const E2 = 0.0066943799901413165;

export interface LocalFrame {
  lng: number;
  lat: number;
  /** Metres per degree of longitude and of latitude at the origin. */
  east: number;
  north: number;
}

/** Metres per degree of longitude and latitude at a latitude. */
function scale(lat: number): [east: number, north: number] {
  const s = Math.sin(lat * RAD);
  const w = Math.sqrt(1 - E2 * s * s);
  return [(A / w) * Math.cos(lat * RAD) * RAD, ((A * (1 - E2)) / (w * w * w)) * RAD];
}

export function localFrame(origin: readonly [lng: number, lat: number]): LocalFrame {
  const [east, north] = scale(origin[1]);
  return { lng: origin[0], lat: origin[1], east, north };
}

/** Metres east and north of the frame's origin. */
export function toLocal(frame: LocalFrame, lngLat: readonly [lng: number, lat: number]): [east: number, north: number] {
  return [signedDiff(frame.lng, lngLat[0]) * frame.east, (lngLat[1] - frame.lat) * frame.north];
}

/** The inverse of `toLocal`. */
export function fromLocal(frame: LocalFrame, east: number, north: number): [lng: number, lat: number] {
  return [frame.lng + east / frame.east, frame.lat + north / frame.north];
}

/** Metres between two nearby positions. Not for distances beyond a few kilometres. */
export function metresBetween(a: readonly [lng: number, lat: number], b: readonly [lng: number, lat: number]): number {
  const [east, north] = scale((a[1] + b[1]) / 2);
  return Math.hypot(signedDiff(a[0], b[0]) * east, (b[1] - a[1]) * north);
}

/** Compass bearing from one position to another nearby one. */
export function bearingBetween(a: readonly [lng: number, lat: number], b: readonly [lng: number, lat: number]): number {
  const [east, north] = scale((a[1] + b[1]) / 2);
  return wrap360(Math.atan2(signedDiff(a[0], b[0]) * east, (b[1] - a[1]) * north) / RAD);
}
