// Addresses in the web-mercator tile pyramid (XYZ scheme, y counted from the top).

import { fromLocal, localFrame } from '../shared/local.ts';
import type { LngLat } from '../types/index.ts';

/** Longitude and latitude of a position inside a tile. */
export function tileToLngLat(z: number, tx: number, ty: number, x: number, y: number, extent: number): [lng: number, lat: number] {
  const n = 2 ** z;
  const lng = ((tx + x / extent) / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + y / extent)) / n))) * 180) / Math.PI;
  return [lng, lat];
}

/** The tile that contains a position, with fractional parts kept so callers can find neighbours. */
export function lngLatToTile(z: number, lng: number, lat: number): [x: number, y: number] {
  const n = 2 ** z;
  const rad = (lat * Math.PI) / 180;
  return [((lng + 180) / 360) * n, ((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * n];
}

/** West, south, east and north of the square around a circle. */
export function boxAround(center: LngLat, radius: number): [west: number, south: number, east: number, north: number] {
  const frame = localFrame(center);
  return [...fromLocal(frame, -radius, -radius), ...fromLocal(frame, radius, radius)];
}
