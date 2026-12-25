// Small tools for elements. What is written is compared first: most events change nothing that shows.

import { PATHS } from './icons.ts';
import type { IconName } from './icons.ts';

/** Sets an attribute, or removes it with null. */
export function put(element: Element, name: string, value: string | null): void {
  if (element.getAttribute(name) === value) return;
  if (value === null) element.removeAttribute(name);
  else element.setAttribute(name, value);
}

export function write(element: Element, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

/** Returns what it is told. */
export function show(element: HTMLElement, shown: boolean): boolean {
  if (element.hidden === shown) element.hidden = !shown;
  return shown;
}

export function draw(icon: Element, name: IconName): void {
  put(icon.firstElementChild!, 'd', PATHS[name].split('|')[0]!);
}

/** The buttons of a list that show. */
export const buttonsIn = (list: Element): HTMLElement[] => [...list.querySelectorAll('button')].filter((button) => !button.closest('[hidden]'));

/**
 * Lets the arrow keys, Home and End move the focus through the buttons in an element. `keys` are those it takes, with no
 * other key held down. Where the element has `rows`, a group of buttons in it is one stop.
 */
export function roam(element: HTMLElement, keys: RegExp, rows = false): void {
  element.addEventListener('keydown', (event) => {
    const { key, target } = event;
    if (!keys.test(key) || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const buttons = buttonsIn(element).filter((button) => !rows || !button.tabIndex);
    const isMirrored = /Left|Right/.test(key) && element.matches('[dir="rtl"] .g');
    const step = /Up|Left/.test(key) === isMirrored ? 1 : -1;
    const next = key === 'Home' ? 0 : key === 'End' ? -1 : buttons.indexOf(target as HTMLElement) + step;
    buttons[(next + buttons.length) % buttons.length]!.focus();
  });
}

type Attributes = Record<string, string>;

export interface Maker {
  <K extends keyof HTMLElementTagNameMap>(tag: K, attributes?: Attributes, ...children: (Node | string)[]): HTMLElementTagNameMap[K];
  /** `turn` in degrees, clockwise. */
  icon(name: IconName, turn?: number): Element;
}

export function maker(doc: Document): Maker {
  const fill = <T extends Element>(element: T, attributes: Attributes = {}, children: (Node | string)[]): T => {
    for (const name of Object.keys(attributes)) element.setAttribute(name, attributes[name]!);
    element.append(...children);
    return element;
  };
  const svg = (tag: string, attributes: Attributes, ...children: Node[]): Element => fill(doc.createElementNS('http://www.w3.org/2000/svg', tag), attributes, children);
  const make = ((tag, attributes, ...children) => fill(doc.createElement(tag), attributes, children)) as Maker;
  make.icon = (name, turn = 0) =>
    // The needle has two halves.
    svg('svg', { class: `ic ${name}`, viewBox: '0 0 20 20', 'aria-hidden': 'true' }, ...PATHS[name].split('|').map((d) => svg('path', { d, transform: `rotate(${turn} 10 10)` })));
  return make;
}
