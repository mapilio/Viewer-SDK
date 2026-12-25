// The dialog with the keys in force.

import type { I18n, TextKey } from '../shared/i18n.ts';
import type { KeyAction } from '../types/index.ts';
import { show } from './dom.ts';
import type { Maker } from './dom.ts';

export type KeyNames = Record<KeyAction, string[] | false>;

/** 'Shift+ArrowUp' as a keyboard has it: 'Shift + Up arrow'. */
export function keyText(texts: I18n, key: string): string {
  const [, shift, name] = /^(Shift\+)?([^]+)$/.exec(key)!;
  const id = name === ' ' ? 'Space' : name === '-' ? '−' : name!;
  const word = texts.text(`Key.${id}` as TextKey);
  return (shift ? `${texts.text('Key.Shift')} + ` : '') + (word.startsWith('Key.') ? id : word);
}

export interface KeyDialog {
  readonly element: HTMLElement;
  open(texts: I18n, keys: KeyNames): void;
  /** Returns whether it was open. */
  close(): boolean;
}

export function createKeyDialog(make: Maker, closeButton: HTMLElement): KeyDialog {
  const title = make('h2');
  const list = make('dl');
  const dialog = make('div', { class: 'dialog', part: 'dialog', role: 'dialog', 'aria-modal': 'true' }, make('div', { class: 'title' }, title, closeButton), list);
  const element = make('div', { class: 'scrim', hidden: '' }, dialog);
  let former: HTMLElement | null = null;

  const close = (): boolean => {
    if (element.hidden) return false;
    show(element, false);
    former?.focus({ preventScroll: true });
    former = null;
    return true;
  };
  element.addEventListener('click', ({ target }) => target === element && close());
  // There is one thing to go to.
  element.addEventListener('keydown', (event) => event.key === 'Tab' && event.preventDefault());

  return {
    element,
    close,
    open(texts, keys) {
      former ||= (element.getRootNode() as ShadowRoot).activeElement as HTMLElement | null;
      title.textContent = texts.text('Action.Help');
      dialog.setAttribute('aria-label', title.textContent);
      list.textContent = '';
      for (const action of Object.keys(keys) as KeyAction[]) {
        const names = keys[action];
        if (!names || !names.length) continue;
        const term = make('dt', {}, texts.text(`Action.${action[0]!.toUpperCase()}${action.slice(1)}` as TextKey));
        list.append(make('div', {}, term, make('dd', {}, make('kbd', {}, names.map((name) => keyText(texts, name)).join(', ')))));
      }
      show(element, true);
      closeButton.focus({ preventScroll: true });
    },
  };
}
