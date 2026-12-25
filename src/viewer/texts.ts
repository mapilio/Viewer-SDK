// Sentences about images and moves, for the live region, the text alternative and the messages of the interface.

import { bearingBetween, metresBetween } from '../shared/local.ts';
import type { I18n, TextKey } from '../shared/i18n.ts';
import type { ErrorCode, ImageNode, LngLat, MoveTarget, PoseTier, ViewerError } from '../types/index.ts';

const ERRORS: Partial<Record<ErrorCode, TextKey>> = {
  image_not_found: 'Error.NotFound',
  image_unavailable: 'Error.NotFound',
  invalid_id: 'Error.NotFound',
  image_timeout: 'Error.Image',
  image_decode_failed: 'Error.Image',
  provider_error: 'Error.Network',
  network: 'Error.Network',
  timeout: 'Error.Network',
  rate_limited: 'Error.Busy',
  local_network_blocked: 'Error.Blocked',
  no_image_near: 'Error.NoneNear',
  unsupported: 'Error.Unsupported',
};

const join = (...parts: (string | null | false | undefined)[]): string => parts.filter(Boolean).join(', ');

function placeText(texts: I18n, [lng, lat]: LngLat): string {
  const degrees = (value: number): string => texts.number(value, { maximumFractionDigits: 5 });
  return texts.text('Photo.Place', { lng: degrees(lng), lat: degrees(lat) });
}

/** `target`: what was asked for. */
export function errorText(texts: I18n, { code }: ViewerError, target?: MoveTarget): string | null {
  const key = ERRORS[code];
  if (!key) return null;
  const place = typeof target === 'object' && 'lngLat' in target ? placeText(texts, target.lngLat) : '';
  return texts.text(key, { place });
}

/** Says what an image shows when nobody has described it. `bearing` is that of the view. */
export function imageText(
  texts: I18n,
  { capturedAt, lngLat, pose }: Pick<ImageNode, 'capturedAt' | 'lngLat'> & { pose: { tier: PoseTier } },
  bearing: number,
): string {
  const date = texts.date(capturedAt);
  return join(
    texts.text('Viewer.Label'),
    date && texts.text('Photo.Taken', { date }),
    pose.tier !== 'none' && texts.text('Photo.Facing', { direction: texts.direction(bearing) }),
    placeText(texts, lngLat),
  );
}

/** 'Moved 12 m north-east, photo 34 of 210, May 2026'. */
export function moveText(texts: I18n, from: ImageNode | null, { lngLat, sequence, capturedAt }: ImageNode): string {
  const metres = from ? metresBetween(from.lngLat, lngLat) : 0;
  const { position, count } = sequence ?? {};
  return join(
    metres >= 0.5 && texts.text('Status.Moved', { distance: texts.distance(metres), direction: texts.direction(bearingBetween(from!.lngLat, lngLat)) }),
    position !== undefined && position >= 0 && texts.text('Photo.Position', { position: position + 1, count: count! }),
    texts.date(capturedAt, 'month'),
  );
}
