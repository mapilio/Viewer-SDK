/** WGS 84 degrees, longitude first. */
export type LngLat = [lng: number, lat: number];

/** CSS pixels from the top left corner of the viewer. */
export interface ScreenPoint {
  x: number;
  y: number;
}
