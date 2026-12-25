import { RAD } from '../shared/angles.ts';
import { fromLocal, localFrame } from '../shared/local.ts';
import type { LngLat, PoseTier } from '../types/index.ts';

/** Length of a cone in px, which is the same at every zoom. */
const LENGTH = 64;

/** Its length in metres on a map that does not tell its zoom. */
const RADIUS = 40;

/** The most metres it takes. Beyond that the earth is round, and the map shows a continent. */
const FARTHEST = 1e6;

/** Metres that a pixel covers at the equator and zoom 0, where the world is 512 px wide. */
const PIXEL = 78271.517;

/** What the camera sees. `lngLat` is null while no image is shown. */
export interface Sight {
  lngLat: LngLat | null;
  bearing: number;
  hfov: number;
  bearingAccuracy: PoseTier;
}

/**
 * The camera and its cone as GeoJSON. Across the 180th meridian the longitudes run on beyond 180, which is how
 * maps want a shape that crosses it.
 */
export function drawSight({ lngLat, bearing, hfov, bearingAccuracy }: Sight, zoom?: number): object {
  const features: object[] = [];
  const add = (type: string, coordinates: unknown): void => {
    features.push({ type: 'Feature', properties: { accuracy: bearingAccuracy }, geometry: { type, coordinates } });
  };
  if (lngLat) {
    if (bearingAccuracy !== 'none') {
      const frame = localFrame(lngLat);
      const radius = zoom === undefined ? RADIUS : Math.min((LENGTH * PIXEL * Math.cos(lngLat[1] * RAD)) / 2 ** zoom, FARTHEST);
      const steps = Math.ceil(hfov / 6);
      const ring: LngLat[] = [lngLat];
      for (let i = steps; i >= 0; i--) {
        const at = (bearing + hfov * (i / steps - 0.5)) * RAD;
        ring.push(fromLocal(frame, radius * Math.sin(at), radius * Math.cos(at)));
      }
      add('Polygon', [[...ring, lngLat]]);
    }
    add('Point', lngLat);
  }
  return { type: 'FeatureCollection', features };
}
