import { en } from '../../locales/en.ts';
import { tr } from '../../locales/tr.ts';
import { createI18n } from '../../shared/i18n.ts';
import { parseUrlState } from '../../shared/urlstate.ts';
import type { ViewerApi, ViewerConstructor, ViewerOptions } from '../../types/index.ts';
import { createFrameEndpoint } from '../frame.ts';
import type { FrameEndpoint } from '../frame.ts';

const HOME = 'https://mapilio.com/';

const FILL = 'position:absolute;top:0;right:0;bottom:0;left:0';
const MESSAGE =
  'position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);box-sizing:border-box;max-width:100%;margin:0;' +
  'padding:12px 16px;border-radius:8px;background:rgba(20,22,26,.85);color:#fff;font:15px/1.5 system-ui,sans-serif;text-align:center';

/** Shows what the URL of the page asks for, and answers messages when it says so. */
export function startPage(window: Window, Viewer: ViewerConstructor): void {
  const { document } = window;
  const { target, view, lookAt, options, accent, api, ...peer } = parseUrlState(window.location.search);
  // Where the viewer looks for languages beside its own.
  Object.assign(window, { mapilio: { locales: { tr } } });
  const text = createI18n({ locale: options?.locale, catalogues: { en, tr } });

  const add = <K extends keyof HTMLElementTagNameMap>(parent: Element, name: K, style: string): HTMLElementTagNameMap[K] => {
    const element = document.createElement(name);
    element.style.cssText = style;
    parent.append(element);
    return element;
  };

  // The photo reaches under a notch, the controls keep clear of it.
  const safe = ['top', 'right', 'bottom', 'left'].map((side) => `--mv-safe-${side}:env(safe-area-inset-${side},0px)`).join(';');
  document.body.style.cssText = 'margin:0;background:#14161a;' + safe;
  const settings: ViewerOptions = {
    ...options,
    container: add(document.body, 'main', FILL),
    view,
    // Until there is a first image, the page itself says why.
    strings: { 'Status.Empty': '', 'Error.NoneNear': '' },
  };
  // A viewer has no option for a place to face, a move has.
  const viewer: ViewerApi = new Viewer(lookAt ? settings : { ...settings, target });
  if (accent) {
    viewer.element.style.setProperty('--mv-color-accent', '#' + accent);
    viewer.refreshTheme();
  }

  const message = add(document.body, 'p', MESSAGE);
  message.setAttribute('role', 'status');
  message.lang = text.lang;
  let endpoint: FrameEndpoint | null = null;

  const say = (words: string): void => {
    message.hidden = !words;
    message.textContent = words;
  };
  const sayEmpty = (): void => {
    say(text.text('Status.Empty'));
    message.append(' · ');
    const link = add(message, 'a', 'color:inherit');
    link.textContent = viewer.provider.attribution;
    link.href = HOME;
    link.target = '_blank';
    link.rel = 'noopener';
    link.addEventListener('click', (event) => {
      if (endpoint?.handOver('link', { url: HOME, kind: 'attribution' })) event.preventDefault();
    });
  };

  let place = typeof target === 'object' && 'lngLat' in target ? target.lngLat : null;
  const stop = viewer.on('navigate', ({ phase, cause, error }) => {
    if (phase === 'end') {
      stop();
      viewer.setOptions({ strings: {} });
    } else if (phase === 'cancel') {
      if (error?.code !== 'no_image_near') say('');
      else if (place && (lookAt || cause === 'init')) {
        const [lng, lat] = place.map(String) as [string, string];
        say(text.text('Error.NoneNear', { place: text.text('Photo.Place', { lng, lat }) }));
      } else sayEmpty();
      // Another move is for another place, which its event does not tell. One of the host may even come before
      // the viewer has begun with the place in the URL, and then the viewer never does.
      place = null;
    } else say('');
  });

  if (target === undefined) sayEmpty();
  else say('');
  if (api) endpoint = createFrameEndpoint(viewer, window, peer);
  if (lookAt && target !== undefined) void viewer.moveTo(target, { view, lookAt });
}
