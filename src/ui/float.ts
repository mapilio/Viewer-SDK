// What floats over the picture next to a control: the lists that open from it and the tooltip.

import { startTimeout } from '../shared/abort.ts';
import type { ViewerWindow } from '../shared/env.ts';
import { buttonsIn, put, show } from './dom.ts';
import type { Maker } from './dom.ts';

/** Ms before a tooltip shows, and ms after the last one within which the next shows at once. */
const PATIENCE = 450;
const WARM = 400;

/** What tells whether somebody uses the keyboard. */
const INPUT = ['keydown', 'pointerdown'] as const;

/** Next to its anchor, over it in the lower half of the viewer, and inside the viewer in any case. */
function place(box: HTMLElement, element: HTMLElement, anchor: Element, isList: boolean): void {
  const frame = box.getBoundingClientRect();
  const at = anchor.getBoundingClientRect();
  const edge = isList ? 8 : 4;
  const left = at.left - frame.left;
  const top = at.top - frame.top;
  const isAtStart = left + at.width / 2 < frame.width / 2;
  const isOver = top + at.height / 2 > frame.height / 2;
  const gap = edge + 2;
  let under = top + at.height + gap;
  // Measured where the edge does not squeeze it.
  element.style.left = '0';
  if (isList) {
    // Not half on the card, which may be a little higher than the buttons.
    const card = box.querySelector('.info')!.getBoundingClientRect();
    const bottom = card.bottom - frame.top;
    const isClear = isAtStart ? card.left > at.left + element.offsetWidth : card.right < at.right - element.offsetWidth;
    if (!isClear && bottom < frame.height / 2) under = Math.max(under, bottom + gap);
    // What opened the list stays in reach. Where the list does not fit it ends in the middle of a row, to show that it goes on.
    const room = Math.max(96, isOver ? top - gap - edge : frame.height - under - edge);
    const middles = Array.from(element.children as HTMLCollectionOf<HTMLElement>, (row) => row.offsetTop + row.offsetHeight / 2);
    element.style.maxHeight = `${element.scrollHeight > room ? Math.max(...middles.filter((middle) => middle < room)) : room}px`;
  }
  const { offsetWidth: width, offsetHeight: height } = element;
  let x = left + (at.width - width) / 2;
  let y = isOver ? top - gap - height : under;
  if (isList) x = isAtStart ? left : left + at.width - width;
  else if (anchor.closest('[data-beside]')) {
    x = isAtStart ? left + at.width + gap : left - gap - width;
    y = top + (at.height - height) / 2;
  }
  const within = (value: number, room: number): string => `${Math.round(Math.max(edge, Math.min(room - edge, value)))}px`;
  element.style.left = within(x, frame.width - width);
  element.style.top = within(y, frame.height - height);
}

export interface Lists {
  /** The list that is open. */
  readonly open: HTMLElement | null;
  toggle(list: HTMLElement, trigger: HTMLElement, anchor?: HTMLElement): void;
  /** Returns whether there was one to close. */
  close(): boolean;
  /** Puts an open list in its place again. */
  settle(): void;
}

/** `picture`: a press on it that closes a list does nothing else. */
export function createLists(win: ViewerWindow, box: HTMLElement, picture: Element, changed: () => void): Lists {
  const { document: doc } = win;
  const root = box.getRootNode() as ShadowRoot;
  let open: { list: HTMLElement; trigger: HTMLElement; anchor: HTMLElement } | null = null;

  const onPress = (event: Event): void => {
    const path = event.composedPath();
    if (!open || path.includes(open.list) || path.includes(open.trigger)) return;
    close();
    if (path.includes(picture)) event.stopPropagation();
  };
  const close = (): boolean => {
    if (!open) return false;
    const { list, trigger } = open;
    open = null;
    doc.removeEventListener('pointerdown', onPress, true);
    if (list.contains(root.activeElement)) trigger.focus({ preventScroll: true });
    show(list, false);
    put(trigger, 'aria-expanded', 'false');
    changed();
    return true;
  };
  box.addEventListener('focusout', ({ relatedTarget }) => {
    if (open && relatedTarget && !open.list.contains(relatedTarget as Node) && relatedTarget !== open.trigger) close();
  });

  return {
    get open() {
      return open && open.list;
    },
    toggle(list, trigger, anchor = trigger) {
      const wasOpen = open?.list === list;
      close();
      if (wasOpen) return;
      open = { list, trigger, anchor };
      put(trigger, 'aria-expanded', 'true');
      changed();
      show(list, true);
      place(box, list, anchor, true);
      doc.addEventListener('pointerdown', onPress, true);
      (list.querySelector<HTMLElement>('[aria-current]') ?? buttonsIn(list)[0])?.focus({ preventScroll: true });
    },
    close,
    settle() {
      if (open) place(box, open.list, open.anchor, true);
    },
  };
}

export interface Tips {
  /** Returns whether there was one. */
  hide(): boolean;
  destroy(): void;
}

/** Names the buttons without words: under a mouse that rests, at once where the keyboard moves the focus, never for a finger. */
export function createTips(win: ViewerWindow, make: Maker, box: HTMLElement, keyOf: (button: HTMLElement) => string): Tips {
  const words = make('span');
  const key = make('kbd');
  // The button has the same name already.
  const tip = make('div', { class: 'tip', 'aria-hidden': 'true', hidden: '' }, words, key);
  box.append(tip);
  let target: HTMLElement | null = null;
  let last = -WARM;
  let isTyping = false;

  const hide = (): boolean => {
    wait.stop();
    target = null;
    if (tip.hidden) return false;
    last = win.performance.now();
    show(tip, false);
    return true;
  };
  const wait = startTimeout(
    PATIENCE,
    () => {
      if (!target?.isConnected || target.closest('[hidden]') || target.getAttribute('aria-expanded') === 'true') return;
      words.textContent = target.getAttribute('aria-label');
      key.textContent = keyOf(target);
      show(key, !!key.textContent);
      show(tip, true);
      place(box, tip, target, false);
    },
    win,
  );
  wait.stop();
  const want = (event: Event, isNow: boolean): void => {
    const next = (event.target as Element).closest<HTMLElement>('.c, [data-size="small"] .dates');
    if (next === target) return;
    hide();
    target = next;
    if (next) wait.restart(isNow || win.performance.now() - last < WARM ? 0 : PATIENCE);
  };

  box.addEventListener('pointerover', (event) => event.pointerType === 'mouse' && want(event, false));
  box.addEventListener('pointerleave', hide);
  box.addEventListener('focusin', (event) => isTyping && want(event, true));
  box.addEventListener('focusout', hide);
  // On the root, because Tab leads in from the picture.
  const root = box.getRootNode();
  const onInput = ({ type }: Event): void => {
    isTyping = type === 'keydown';
    if (!isTyping) hide();
  };
  for (const type of INPUT) root.addEventListener(type, onInput, true);
  return {
    hide,
    destroy() {
      hide();
      for (const type of INPUT) root.removeEventListener(type, onInput, true);
    },
  };
}
