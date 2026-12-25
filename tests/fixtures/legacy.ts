// The list that old links count along: the frames of a sequence ordered by id, starting at 1.
//
//   const answer = legacy('GET', legacyPath(sequenceId));
//   legacyPhoto(sequenceId, photoId)                 the frame such a link means

import { TOWN } from './town.ts';
import type { TownPoint } from './town.ts';

export interface LegacyEntry {
  photo_uuid: string;
  created_by_id: number;
  id: number;
  capture_time: string;
  filename: string;
  latitude: string;
  longitude: string;
  uploaded_hash: string;
  sequence_uuid: string;
  heading: number;
  resolution: string;
  fov: string | null;
  vfov: string | null;
}

export interface LegacySequence {
  data: {
    info: { sequence_uuid: string; start_address: string | null };
    entries: LegacyEntry[];
  };
}

export interface LegacyNotFound {
  success: false;
  message: string[];
  error_code: number;
}

export interface LegacyAnswer {
  status: number;
  headers: Readonly<Record<string, string>>;
  body: LegacySequence | LegacyNotFound;
}

const FOUND: Readonly<Record<string, string>> = Object.freeze({
  'content-type': 'application/json',
  'cache-control': 'no-cache, private',
  'access-control-allow-origin': '*',
});

const NOT_FOUND: Readonly<Record<string, string>> = Object.freeze({ 'content-type': 'application/json; charset=UTF-8' });

export const legacyPath = (sequenceId: string): string => `/api/embed/${encodeURIComponent(sequenceId)}`;

export function legacyFrames(sequenceId: string): TownPoint[] {
  return TOWN.images.filter((p) => p.sequence === sequenceId).sort((a, b) => a.id - b.id);
}

/** `photoId` counts from 1. */
export function legacyPhoto(sequenceId: string, photoId: number): TownPoint | undefined {
  return Number.isInteger(photoId) ? legacyFrames(sequenceId)[photoId - 1] : undefined;
}

function verticalAngle(point: TownPoint): string | null {
  const { fov, resolution } = point.properties;
  const size = /^(\d+)x(\d+)$/.exec(resolution);
  if (!size || fov === null || fov <= 0 || fov >= 180) return null;
  const [width, height] = [Number(size[1]), Number(size[2])];
  if (width === 2 * height) return null;
  const half = Math.atan((Math.tan((fov * Math.PI) / 360) * height) / width);
  return ((half * 360) / Math.PI).toFixed(1);
}

function entry(point: TownPoint): LegacyEntry {
  const p = point.properties;
  return {
    photo_uuid: `TownPhoto${String(point.id).padStart(13, '0')}${Math.floor(point.time)}`,
    created_by_id: p.created_by_id,
    id: point.id,
    capture_time: p.capture_time.replace(/\.0$/, ''),
    filename: p.filename,
    latitude: String(point.lngLat[1]),
    longitude: String(point.lngLat[0]),
    uploaded_hash: p.uploaded_hash,
    sequence_uuid: p.sequence_uuid,
    heading: p.heading,
    resolution: p.resolution,
    fov: p.fov === null ? null : String(p.fov),
    vfov: verticalAngle(point),
  };
}

export function legacy(method: string, path: string): LegacyAnswer {
  const route = /^\/api\/embed\/([^/?#]+)$/.exec(path);
  if (method !== 'GET' || !route) throw new Error(`The legacy fixture answers GET /api/embed/{sequence} only, not ${method} ${path}`);
  let id = route[1]!;
  try {
    id = decodeURIComponent(id);
  } catch {
    // A segment that is not properly escaped names no sequence.
  }
  const frames = legacyFrames(id);
  const first = frames[0];
  if (!first) return { status: 404, headers: NOT_FOUND, body: { success: false, message: ['Not Found'], error_code: 404 } };
  const info = { sequence_uuid: first.sequence, start_address: first.properties.capture_address ?? null };
  return { status: 200, headers: FOUND, body: { data: { info, entries: frames.map(entry) } } };
}
