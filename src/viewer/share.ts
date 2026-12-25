// Links to what a viewer shows, and the ways a page can hand them on.

import type { ViewerWindow } from '../shared/env.ts';
import { viewerError } from '../shared/errors.ts';
import { formatUrlState } from '../shared/urlstate.ts';
import type { Capabilities, SharePayload, ViewerState } from '../types/index.ts';

/** Parameters that would turn the view of a link away. */
const LOOK = ['lookat-lnglat', 'lookat-latlng'];
/** Parameters of an embedded page that belong to one visit. Other pages may mean something else by them. */
const VISIT = ['api', 'cid', 'bridge', 'bridgeobject'];

/** `base` with the image and the view in its query; default: the address of the page. */
export function permalink(win: ViewerWindow, state: ViewerState, base?: string): string {
  const { href } = win.location;
  // The address of an empty frame leads nowhere.
  const page = /^about:/.test(href) ? win.document.baseURI : href;
  const url = new URL(base ?? page, page);
  const { searchParams: query } = url;
  const own = base === undefined ? ['origin', ...(win.parent !== win || query.has('bridge') ? VISIT : [])] : [];
  for (const name of [...LOOK, ...own]) query.delete(name);
  for (const [name, value] of new URLSearchParams(formatUrlState(state))) query.set(name, value);
  return url.href;
}

/** Whether the page may use a feature. Only some browsers can tell a frame what it was not given. */
export const isAllowed = ({ document }: ViewerWindow, feature: string): boolean =>
  (document as { featurePolicy?: { allowsFeature(name: string): boolean } }).featurePolicy?.allowsFeature(feature) ?? true;

export function shareWay(win: ViewerWindow): Capabilities['share'] {
  const { share, clipboard } = win.navigator as Partial<Navigator>;
  if (share && isAllowed(win, 'web-share')) return 'native';
  return clipboard && isAllowed(win, 'clipboard-write') ? 'clipboard' : 'none';
}

/** Opens the share sheet of the system, or copies the address where there is none. */
export async function shareLink(win: ViewerWindow, data: SharePayload, files?: File[]): Promise<'shared' | 'copied' | 'cancelled'> {
  const { navigator } = win;
  if (shareWay(win) === 'native') {
    try {
      await navigator.share(files && navigator.canShare?.({ files }) ? { ...data, files } : { ...data });
      return 'shared';
    } catch (error) {
      if ((error as Error).name === 'AbortError') return 'cancelled';
    }
  }
  try {
    await navigator.clipboard.writeText(data.url);
    return 'copied';
  } catch (cause) {
    throw viewerError('unsupported', 'Nothing here can share a link', { cause });
  }
}

/** Whether a link can open a new page. A frame of another origin cannot find out that it may not. */
export function canOpen(win: ViewerWindow): boolean {
  const parent = win.location.ancestorOrigins?.[0];
  // To ask for the element in a page of another origin is an error on the console of Safari.
  const frame = (parent && parent !== win.origin ? null : win.frameElement) as HTMLIFrameElement | null;
  if (frame) return !frame.hasAttribute('sandbox') || /(^|\s)allow-popups(\s|$)/i.test(frame.getAttribute('sandbox')!);
  return win.parent === win || win.origin !== 'null';
}
