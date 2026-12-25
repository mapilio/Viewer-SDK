import type { CoreOptions, KeyAction } from '../../types/index.ts';
import type { Hands } from './input.ts';

const KEYS: Record<KeyAction, string> = {
  rotateLeft: 'ArrowLeft',
  rotateRight: 'ArrowRight',
  tiltUp: 'Shift+ArrowUp',
  tiltDown: 'Shift+ArrowDown',
  zoomIn: '+',
  zoomOut: '-',
  reset: 'Home',
  stepForward: 'ArrowUp',
  stepBack: 'ArrowDown',
  next: 'PageDown',
  prev: 'PageUp',
  togglePlay: ' ',
  help: '?',
  escape: 'Escape',
};

/** The key map that an option stands for. A key the host gives to one action is taken from the default of another. */
export function keyMap(keyboard: CoreOptions['keyboard'] = true): Record<KeyAction, string[] | false> {
  const own = typeof keyboard === 'object' ? keyboard : {};
  const taken = Object.values(own).flatMap((keys) => keys || []);
  const entries = Object.entries(KEYS).map(([action, key]) => {
    const keys = own[action as KeyAction] ?? (!taken.includes(key) && [key]);
    return [action, keyboard && keys && [...keys]];
  });
  return Object.fromEntries(entries) as Record<KeyAction, string[] | false>;
}

/** Hands the keys of the map on, and keeps those that were used from the page. */
export function keyListener({ options, sink }: Pick<Hands, 'options' | 'sink'>): (event: KeyboardEvent) => void {
  /** Whether the last key was used. */
  let used = false;
  return (event) => {
    const { key, shiftKey } = event;
    // The browser and the system have their own use for these.
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const names = [shiftKey ? 'Shift+' + key : key];
    // Where a character needs Shift depends on the keyboard: '+' and '?' are what they are either way.
    if (/^\S$/.test(key)) names.push(key);
    const map = keyMap(options.keyboard);
    const actions = Object.keys(map) as KeyAction[];
    const [action] = names.flatMap((name) => actions.find((action) => map[action] && map[action].includes(name)) ?? []);
    if (!action) return;
    // A key held down turns on and on, but it does not switch to and fro.
    if (!event.repeat || !/^(toggle|help|esc)/.test(action)) used = sink.key(action, event);
    if (!used) return;
    event.preventDefault();
    event.stopPropagation();
  };
}
