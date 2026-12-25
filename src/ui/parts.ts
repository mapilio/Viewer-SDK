// Buttons and groups. Each knows when it shows and what it says; sync() brings it up to date.

import type { I18n, TextKey } from '../shared/i18n.ts';
import type { KeyAction } from '../types/index.ts';
import { draw, put, roam, show, write } from './dom.ts';
import type { Maker } from './dom.ts';
import type { IconName } from './icons.ts';

export interface Part {
  readonly element: HTMLElement;
  /** Returns whether there is anything to see. */
  sync(): boolean;
}

interface Spec {
  /** A function where it changes. One that names a key action brings the key into the tooltip. */
  label: TextKey | (() => TextKey);
  shown?(): boolean;
}

export interface ButtonSpec extends Spec {
  icon?: IconName | (() => IconName);
  /** Turns the icon, in degrees. */
  turn?: number;
  key?: KeyAction;
  /** Shows, but does nothing. It keeps the focus, which a disabled button would lose. */
  off?(): boolean;
  /** A switch, or one choice of a group, and whether it is on. */
  on?(): boolean;
  run(): void;
}

export interface Parts {
  /** `kind`: 'c' is a square with an icon, 'item' a row in a list, 'b' has words on it. `name` is its part. */
  button(kind: string, name: string, spec: ButtonSpec): Part;
  /** Gone with its last button. One stop for the Tab key, from where the arrow keys lead on. With an icon it is a row in a list, and its name stands before the buttons. */
  group(spec: Spec & { icon?: IconName }, ...parts: Part[]): Part;
}

const read = <T>(value: T | (() => T)): T => (typeof value === 'function' ? (value as () => T)() : value);

export function createParts(make: Maker, texts: () => I18n): Parts {
  const say = ({ label }: Spec): string => texts().text(read(label));
  return {
    button(kind, name, spec) {
      const { icon, label, key, shown, off, on, run } = spec;
      const drawing = icon && make.icon(read(icon), spec.turn);
      const text = make('span', { class: 't' });
      const element = make('button', { type: 'button', class: `${kind} ${name}`, part: `button ${name}` }, drawing ?? '', text);
      const action = key ?? /^Action\.(.)(.+)/.exec(label as string);
      if (action) element.dataset.key = typeof action === 'string' ? action : action[1]!.toLowerCase() + action[2];
      const isSwitch = on && kind === 'item';
      if (isSwitch) element.append(make('i', { class: 'switch' }));
      element.addEventListener('click', () => element.getAttribute('aria-disabled') === 'true' || run());
      return {
        element,
        sync() {
          if (!show(element, !shown || shown())) return false;
          write(text, say(spec));
          put(element, 'aria-label', say(spec));
          if (drawing) draw(drawing, read(icon));
          if (off) put(element, 'aria-disabled', String(off()));
          if (isSwitch) put(element, 'role', 'switch');
          if (on) put(element, isSwitch ? 'aria-checked' : 'aria-pressed', String(on()));
          return true;
        },
      };
    },
    group(spec, ...parts) {
      const { icon, shown } = spec;
      const text = make('span', { class: 't', 'aria-hidden': 'true' });
      const buttons = parts.map(({ element }) => element);
      const element = make('div', { role: 'toolbar', part: 'controls', class: icon ? 'item' : 'g' }, ...(icon ? [make.icon(icon), text, make('div', { class: 'of' }, ...buttons)] : buttons));
      const stop = (at: EventTarget | null): void => buttons.forEach((one) => put(one, 'tabindex', one === at ? '0' : '-1'));
      stop(buttons[0]!);
      element.addEventListener('focusin', ({ target }) => stop(target));
      // In a list the other keys lead from row to row.
      roam(element, icon ? /^Arrow(Left|Right)$/ : /^(Arrow.+|Home|End)$/);
      return {
        element,
        sync() {
          write(text, say(spec));
          put(element, 'aria-label', say(spec));
          const isSeen = (!shown || shown()) && parts.map((part) => part.sync()).includes(true);
          if (buttons.some((one) => !one.tabIndex && one.hidden)) stop(buttons.find((one) => !one.hidden) ?? buttons[0]!);
          return show(element, isSeen);
        },
      };
    },
  };
}
