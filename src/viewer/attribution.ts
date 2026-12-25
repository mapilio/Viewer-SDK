// Who made an image and under which terms: the line that the interface shows, that snapshots carry and that is
// shared along with a link.

import type { I18n } from '../shared/i18n.ts';
import type { ImageNode } from '../types/index.ts';
import type { Attribution, AttributionPart } from '../ui/internal.ts';

export const isLink = (url: string | null | undefined): url is string => /^https:\/\//i.test(url ?? '');

/** `source` and `page` are what the provider says about itself and the image, `contributor` the name where the image carries none. */
export function attributionOf(
  image: ImageNode | null,
  source: string,
  page: string | null | undefined,
  texts: I18n,
  contributor?: string | null,
): Attribution {
  const { license } = image ?? {};
  const line: [AttributionPart['kind'], string | null | undefined, (string | null)?][] = [
    ['provider', image?.attribution ?? source, page],
    ['date', texts.date(image?.capturedAt)],
    ['contributor', image?.contributor?.name ?? contributor],
    ['license', license?.name ?? license?.id, license?.url],
  ];
  const parts = line.flatMap(([kind, text, url]) => (text ? [{ kind, text, ...(isLink(url) && { url }) }] : []));
  return { parts, text: parts.map(({ text }) => text).join(' · ') };
}
