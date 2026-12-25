// Fullscreen: that of the browser where an element can have it, else a dialog over the page.

import type { ViewerWindow } from '../shared/env.ts';
import type { Capabilities, ViewerEventMap } from '../types/index.ts';

type Mode = ViewerEventMap['fullscreen']['mode'];

/** A dialog that covers the page. The z-index counts where there is no top layer. */
const COVER = {
  position: 'fixed',
  inset: '0',
  width: '100%',
  height: '100%',
  maxWidth: 'none',
  maxHeight: 'none',
  margin: '0',
  padding: '0',
  border: '0',
  background: 'none',
  color: 'inherit',
  zIndex: 'var(--mv-z-index, 2147483647)',
};

export interface Fullscreen {
  readonly active: boolean;
  /** Resolves in any case. */
  set(active: boolean): Promise<void>;
  destroy(): void;
}

/** Covering the page is no use inside a frame. */
export function fullscreenWay(win: ViewerWindow): Capabilities['fullscreen'] {
  if (win.document.fullscreenEnabled) return 'native';
  return win.parent === win ? 'pseudo' : 'none';
}

/** `root` is the shadow root of `host`. What is in it moves to the dialog and back. */
export function createFullscreen(
  win: ViewerWindow,
  host: HTMLElement,
  root: ShadowRoot,
  label: () => string,
  changed: (active: boolean, mode: Mode) => void,
): Fullscreen {
  const { document: doc } = win;
  let mode: Mode | null = null;
  /** What was asked for last, which a slow answer of the browser may contradict. */
  let wanted = false;
  let uncover: (() => void) | null = null;

  const put = (next: Mode | null): void => {
    const former = mode;
    if (next === former) return;
    mode = next;
    changed(!!next, (next ?? former)!);
  };
  const follow = (): void => {
    if (host.matches(':fullscreen')) put('native');
    else if (mode === 'native') put(null);
  };
  host.addEventListener('fullscreenchange', follow);

  /** Changes the place of the elements and leaves the focus where it was. */
  const move = (change: () => void): void => {
    const focused = root.activeElement as HTMLElement | null;
    change();
    focused?.focus({ preventScroll: true });
  };

  const cover = (): void => {
    const dialog = doc.createElement('dialog');
    const { cssText } = host.style;
    const isModal = !!dialog.showModal;
    Object.assign((isModal ? dialog : host).style, COVER);
    if (isModal) {
      dialog.setAttribute('aria-label', label());
      dialog.addEventListener('close', () => uncover?.());
      move(() => {
        dialog.append(...root.childNodes);
        root.append(dialog);
        dialog.showModal();
      });
    }
    uncover = () => {
      uncover = null;
      if (isModal) {
        move(() => {
          root.append(...dialog.childNodes);
          dialog.remove();
        });
      } else host.style.cssText = cssText;
      put(null);
    };
    put('pseudo');
  };

  return {
    get active() {
      return !!mode;
    },
    async set(active) {
      wanted = active;
      if (active === !!mode) return;
      if (!active) return mode === 'native' ? doc.exitFullscreen().catch(() => {}) : uncover?.();
      if (fullscreenWay(win) === 'native') {
        try {
          await host.requestFullscreen();
          if (!wanted) await doc.exitFullscreen();
          else follow();
          return;
        } catch {
          // Without a press of the user, for one.
          if (!wanted || mode) return;
        }
      }
      if (win.parent === win) cover();
    },
    destroy() {
      wanted = false;
      host.removeEventListener('fullscreenchange', follow);
      if (mode === 'native') void doc.exitFullscreen().catch(() => {});
      uncover?.();
    },
  };
}
