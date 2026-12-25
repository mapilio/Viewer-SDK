// The window and document a viewer lives in. They come from its element, never from the globals of
// the script: a page can mount a viewer into a frame, and there the globals belong to another window.
// Everything here can be called without a DOM.

export type ViewerWindow = Window & typeof globalThis;

/**
 * The window of an element, or of the script when no element is given. Null outside a browser and in
 * a document that is not shown in any window.
 */
export function windowOf(element?: Element | null): ViewerWindow | null {
  if (element) return element.ownerDocument.defaultView;
  return typeof window === 'undefined' ? null : window;
}

/** Tells elements from other values. `instanceof` fails for an element of another window. */
export function isElement(value: unknown): value is HTMLElement {
  return typeof value === 'object' && value !== null && (value as Node).nodeType === 1;
}

/** Resolves an option that takes an element or the id of one. */
export function findElement(target: HTMLElement | string | null | undefined): HTMLElement | null {
  if (typeof target === 'string') return typeof document === 'undefined' ? null : document.getElementById(target);
  return isElement(target) ? target : null;
}

/** The style sheets of a document by their text. All its viewers share them. */
const sheets = new WeakMap<Document, Map<string, CSSStyleSheet>>();

/** Adds a style sheet to a shadow root and returns a function that takes it away again. An environment without layout has none. */
export function adoptStyles(win: ViewerWindow, root: ShadowRoot, css: string): () => void {
  if (!root.adoptedStyleSheets) return () => {};
  const { document: doc } = win;
  if (!sheets.has(doc)) sheets.set(doc, new Map());
  const known = sheets.get(doc)!;
  const sheet = known.get(css) ?? new win.CSSStyleSheet();
  if (!known.has(css)) sheet.replaceSync(css);
  known.set(css, sheet);
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
  return () => {
    root.adoptedStyleSheets = root.adoptedStyleSheets.filter((other) => other !== sheet);
  };
}

const canAsk = (win: ViewerWindow | null): win is ViewerWindow => typeof win?.matchMedia === 'function';

/** The answer to a media query; false where nothing can tell. */
export function matchesMedia(win: ViewerWindow | null, query: string): boolean {
  return canAsk(win) && win.matchMedia(query).matches;
}

/** Asks whether the visitor wants nothing to move by itself. */
export const CALM = '(prefers-reduced-motion: reduce)';

/** Whether nothing may move by itself. */
export const isCalm = (win: ViewerWindow | null, { reducedMotion = 'auto' }: { reducedMotion?: boolean | 'auto' }): boolean =>
  reducedMotion === 'auto' ? matchesMedia(win, CALM) : reducedMotion;

/** Calls `listener` when the answer to a media query changes. Returns a function that ends this. */
export function watchMedia(win: ViewerWindow | null, query: string, listener: (matches: boolean) => void): () => void {
  if (!canAsk(win)) return () => {};
  const list = win.matchMedia(query);
  const onChange = (event: MediaQueryListEvent): void => listener(event.matches);
  list.addEventListener('change', onChange);
  return () => list.removeEventListener('change', onChange);
}
