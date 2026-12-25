// The records of tiles and WFS in the terms of the viewer. What it does not use is left to `raw`.

import { cameraFor, isPanoramic } from '../shared/camera.ts';
import { mapilioFileUrl, mapilioSource } from '../shared/mapilio-source.ts';
import type { ImageStub, LngLat, MapilioRecord, ProviderNode } from '../types/index.ts';

/** A record with its position. */
export interface Row {
  lngLat: LngLat;
  record: MapilioRecord;
}

/** Milliseconds since 1970, cut to whole ones. A time without a zone is read as UTC. NaN when there is none. */
export function timeOf(text: unknown): number {
  const m = /^([\d-]{10})(?:[ T]([\d:]{8})(\.\d{1,3})?\d*(Z|[+-]\d\d:?\d\d)?)?/.exec(String(text));
  return m ? Date.parse(`${m[1]}T${m[2] ?? '00:00:00'}${(m[3] ?? '.').padEnd(4, '0')}${m[4] ?? 'Z'}`) : NaN;
}

/** A time of a record as ISO text. It has no zone, because the records do not say which one it is in. */
export const timeText = (ms: number): string | null => (isNaN(ms) ? null : new Date(ms).toISOString().replace(/(\.000)?Z$/, ''));

/** Width and height out of 'WIDTHxHEIGHT', or null. Some rows say 'nonexnone'. */
export function sizeOf(text: unknown): [width: number, height: number] | null {
  const m = /^([1-9]\d*)x([1-9]\d*)$/.exec(String(text));
  return m && [Number(m[1]), Number(m[2])];
}

/** Small 2:1 pictures need a stored angle that says that they are panoramas. */
export function isPanorama(resolution: unknown, fov: unknown): boolean {
  const size = sizeOf(resolution);
  return !!size && (isPanoramic(...size) || (fov === 360 && size[0] === 2 * size[1]));
}

/** A stored heading. 0 and negative values stand for one that nobody measured. */
export const headingOf = (value: unknown): number | null => (Number(value) > 0 ? Number(value) % 360 : null);

const EMPTY = { heading: null, fov: null, resolution: null, created_by_id: null, device_make: null, device_model: null };

/** The one shape of a record: a tile leaves out what the image does not have, and the WFS sends null and another time format. */
export function toRecord(properties: Record<string, unknown>): MapilioRecord {
  const known = Object.entries(properties).filter(([, value]) => value !== null);
  return { ...EMPTY, ...Object.fromEntries(known), capture_time: timeText(timeOf(properties.capture_time)) } as MapilioRecord;
}

/** An id as text; '' when there is none. */
export const textOf = (value: unknown): string => (value ? String(value) : '');

export function toStub({ lngLat, record }: Row): ImageStub {
  const contributorId = textOf(record.created_by_id);
  return {
    id: String(record.id),
    lngLat: [...lngLat],
    sequenceId: record.sequence_uuid,
    capturedAt: record.capture_time,
    projection: isPanorama(record.resolution, record.fov) ? 'equirectangular' : 'perspective',
    heading: headingOf(record.heading),
    ...(contributorId && { contributorId }),
    raw: record,
  };
}

const named = (value: unknown): value is string => !!value && value !== 'none';

/**
 * The node of a record. A row without a usable size has `url`, the stored file, in place of `source` and
 * `camera`: size and projection are known once the file is decoded.
 */
export function toNode(row: Row, pose: ProviderNode['pose'], imageHost?: string, credentials: RequestCredentials = 'omit'): ProviderNode {
  const { record } = row;
  const { id, lngLat, capturedAt, projection, contributorId } = toStub(row);
  const { device_make: make, device_model: model, uploaded_hash: hash, filename, resolution } = record;
  const file = { hash, filename, imageHost };
  const size = sizeOf(resolution);
  let picture: Pick<ProviderNode, 'url' | 'camera' | 'source'> = { url: mapilioFileUrl(file) };
  if (size) {
    const [width, height] = size;
    const camera = cameraFor({ projection }, { width, height });
    picture = { camera, source: { ...mapilioSource({ ...file, width, height }), credentials } };
  }
  return {
    id,
    lngLat,
    capturedAt,
    capturedAtBasis: 'unknown',
    ...picture,
    pose,
    sequence: { id: record.sequence_uuid },
    ...(contributorId && { contributor: { id: contributorId } }),
    ...((named(make) || named(model)) && { device: { ...(named(make) && { make }), ...(named(model) && { model }) } }),
    raw: record,
  };
}
