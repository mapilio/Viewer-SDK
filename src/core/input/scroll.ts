// Who else has a use for the wheel: the page around the viewer, and boxes on the stage.

import type { ViewerWindow } from '../../shared/env.ts';

const overflow = (win: ViewerWindow, element: Element): string => win.getComputedStyle(element).overflowY;

const overflows = ({ scrollHeight, clientHeight }: Element): boolean => scrollHeight > clientHeight;

/** Whether an element or one around it, up to `end`, is a box with something to scroll. */
export function scrolls(win: ViewerWindow, box: Element | null, end?: Element): boolean {
  for (; box && box !== end; box = box.assignedSlot || box.parentElement || (box.getRootNode() as ShadowRoot).host) {
    if (overflows(box) && /auto|scroll/.test(overflow(win, box))) return true;
  }
  return false;
}

/** Whether the page has a use for the wheel and for a finger on the viewer. */
export function pageScrolls(stage: HTMLElement, win: ViewerWindow): boolean {
  const { fullscreenElement, scrollingElement, documentElement, body } = win.document;
  if (fullscreenElement) return false;
  // What is around a frame cannot be seen from inside.
  if (win.parent !== win) return true;
  return (
    stage.clientHeight < 0.9 * win.innerHeight &&
    (scrolls(win, stage) ||
      // The window takes the overflow of the root, or that of the body where the root has none of its own.
      (!!scrollingElement &&
        overflows(scrollingElement) &&
        !/^(visible)?(hidden|clip)/.test(overflow(win, documentElement) + overflow(win, body))))
  );
}
