// The WFS of the point layer.

import type { LngLat } from '../../types/index.ts';
import { type Row, toRecord } from '../node.ts';
import { boxAround } from '../tilemath.ts';

/** The spelling matters: the answers to `typeNames` in the plural are not for a page to read. */
const QUERY =
  'service=WFS&version=1.0.0&request=GetFeature&typeName=mapilio:map_points&outputFormat=application/json&CQL_FILTER=';

// Filters. Ids are checked by the caller.
export const imageFilter = (id: string): string => `id=${id}`;
export const sequenceFilter = (id: string): string => `sequence_uuid='${id}'`;
/** A box, because the circles of the server are ellipses on the ground. */
export const boxFilter = (center: LngLat, radius: number): string => `BBOX(geom,${boxAround(center, radius).join()})`;

export const wfsUrl = (base: string, filter: string): string =>
  base + (base.includes('?') ? '&' : '?') + QUERY + encodeURIComponent(filter);

interface Feature {
  geometry?: { coordinates?: unknown } | null;
  properties?: Record<string, unknown> | null;
}

/** The rows of an answer, without those that do not describe an image. */
export function readRows({ features }: { features: Feature[] }): Row[] {
  const rows: Row[] = [];
  for (const { geometry, properties } of features) {
    const [lng, lat] = (geometry?.coordinates ?? []) as unknown[];
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || !properties) continue;
    const { id, sequence_uuid: sequence, uploaded_hash: hash, filename } = properties;
    if (!Number.isSafeInteger(id) || ![sequence, hash, filename].every((text) => text && typeof text === 'string')) continue;
    rows.push({ lngLat: [lng as number, lat as number], record: toRecord(properties) });
  }
  return rows;
}
