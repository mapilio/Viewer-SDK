// The element a viewer lives in, and when it starts.

import { adoptStyles, findElement, windowOf } from '../shared/env.ts';
import type { ViewerWindow } from '../shared/env.ts';
import { viewerError } from '../shared/errors.ts';
import type { ViewerOptions } from '../types/index.ts';

// The ring of the picture is light with a dark edge, to be seen on any photo.
const STYLE =
  ':host{position:relative}:host(.mapilio-viewer){width:100%;height:100%}[part=stage]{position:absolute;inset:0;overflow:hidden;background:#0f1113}' +
  '[part=stage] :focus-visible{outline:2px solid var(--mv-color-focus,#fff);box-shadow:inset 0 0 0 4px rgba(0,0,0,.6)}';

export interface Frame {
  readonly window: ViewerWindow;
  readonly host: HTMLElement;
  readonly root: ShadowRoot;
  /** Where the engine draws. */
  readonly stage: HTMLElement;
  remove(): void;
}

/** Makes the host element, or takes the one that is given, and puts a stage into its shadow root. */
export function createFrame({ container, host: given }: ViewerOptions): Frame {
  const place = findElement(given ?? container);
  const win = place && windowOf(place);
  if (!win || (given && container)) throw viewerError('invalid_options', 'Pass an element as `container` or as `host`');
  const { document: doc } = win;
  const host = given ?? doc.createElement('div');
  if (!given) host.className = 'mapilio-viewer';
  let root: ShadowRoot;
  try {
    root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  } catch (cause) {
    throw viewerError('invalid_options', 'This element cannot be a host', { cause });
  }
  const stage = doc.createElement('div');
  stage.setAttribute('part', 'stage');
  root.append(stage);

  const undress = adoptStyles(win, root, STYLE);
  if (!given) place.append(host);

  return {
    window: win,
    host,
    root,
    stage,
    remove() {
      root.textContent = '';
      undress();
      if (!given) host.remove();
    },
  };
}

/** Calls `run` once the element is within one viewport of being visible, or at once where nobody can tell. */
export function whenNear(win: ViewerWindow, element: HTMLElement, run: () => void): () => void {
  if (!win.IntersectionObserver) {
    run();
    return () => {};
  }
  const watch = new win.IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      watch.disconnect();
      run();
    },
    { rootMargin: '100%' },
  );
  watch.observe(element);
  return () => watch.disconnect();
}

/** Something to wait for that is over once, whoever says so. */
export interface Gate {
  readonly promise: Promise<void>;
  open(): void;
}

export function createGate(): Gate {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
}
