// What a host may ask for, checked before anybody else is asked for it.

import { viewerError } from '../shared/errors.ts';
import type { ImageId, LngLat, MoveTarget } from '../types/index.ts';

/** Metres around a place that a move to it looks in. */
const NEAR = 50;

/** An id as text. Hosts may hand in whole numbers. */
export function checkId(id: unknown, form = /^[^]+$/): ImageId {
  const text = Number.isSafeInteger(id) ? String(id) : id;
  if (typeof text !== 'string' || !form.test(text)) throw viewerError('invalid_id', `Not an id: ${String(id)}`);
  return text;
}

export const isPlace = (value: unknown): value is LngLat =>
  Array.isArray(value) && value.length === 2 && value.every(Number.isFinite) && Math.abs(value[1]) <= 90;

const isCount = (value: unknown, least: number): boolean => Number.isSafeInteger(value) && (value as number) >= least;

/** What to look for where a target is no id: a place, or a frame of a sequence. */
export interface Search {
  lngLat?: LngLat | undefined;
  radius: number;
  prefer: 'best' | 'nearest';
  sequenceId: string;
  position: number;
  legacyIndex?: number | undefined;
}

/** The id in a target, or what to look for. Throws for what can never be a target. */
export function readTarget(target: MoveTarget): ImageId | Search {
  if (typeof target !== 'object') return checkId(target);
  if (target && 'imageId' in target) return checkId(target.imageId);
  const { lngLat, radius = NEAR, prefer = 'best', sequenceId, position = 0, legacyIndex } = (target ?? {}) as Partial<Search>;
  const search = { lngLat, radius, prefer, sequenceId: sequenceId!, position, legacyIndex };
  if (lngLat) {
    if (isPlace(lngLat) && radius > 0) return search;
  } else if (sequenceId && typeof sequenceId === 'string' && isCount(position, 0) && isCount(legacyIndex ?? 1, 1)) return search;
  throw viewerError('invalid_target', 'A target is an id, a place, or a position in a sequence');
}
