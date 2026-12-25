// Turns what happens on the stage element into moves of the view and calls of the sink.

import { windowOf } from '../../shared/env.ts';
import type { ViewerWindow } from '../../shared/env.ts';
import type { CoreOptions, ScreenPoint } from '../../types/index.ts';
import type { CreateInput, InputSink, ViewController } from '../internal.ts';
import { keyListener, keyMap } from './keyboard.ts';
import { pointerInput } from './pointer.ts';
import { pageScrolls } from './scroll.ts';
import { wheelListener } from './wheel.ts';

/** What the listeners share. */
export interface Hands {
  win: ViewerWindow;
  stage: HTMLElement;
  view: ViewController;
  sink: InputSink;
  /** The options in force. */
  options: CoreOptions;
  /** Leaves the wheel and the vertical drag of one finger to the page while it is on. */
  guard: { on: boolean; decide(): void };
  /** Where on the stage an event happened, CSS pixels. */
  place(event: MouseEvent): ScreenPoint;
}

export const createInput: CreateInput = (stage, view, sink, initial) => {
  const win = windowOf(stage)!;
  const options = { ...initial };
  const { style } = stage;
  const guard: Hands['guard'] = {
    on: false,
    decide() {
      const { gesture = 'auto' } = options;
      guard.on = gesture === 'auto' ? pageScrolls(stage, win) : gesture === 'cooperative';
      style.touchAction = guard.on ? 'pan-y' : 'none';
    },
  };
  const hands: Hands = {
    win,
    stage,
    view,
    sink,
    options,
    guard,
    place({ clientX, clientY }) {
      const { left, top, width } = stage.getBoundingClientRect();
      // The host may have scaled the viewer with a transform.
      const scale = stage.clientWidth / width || 1;
      return { x: (clientX - left) * scale, y: (clientY - top) * scale };
    },
  };
  const pointers = pointerInput(hands);
  const press = keyListener(hands);
  const listeners = {
    ...pointers.listeners,
    wheel: wheelListener(hands),
    keydown(event: KeyboardEvent) {
      const target = event.target as Element;
      // An arrow has a button that is not seen. The keys that this has no use for are meant for the picture.
      if (target === stage || (target.closest('[role="none"]') && !/^(Enter| )$/.test(event.key))) press(event);
    },
  };
  const listen = (method: 'addEventListener' | 'removeEventListener'): void => {
    for (const [type, listener] of Object.entries(listeners)) stage[method](type, listener as EventListener, { passive: false });
  };

  style.webkitUserSelect = 'none';
  guard.decide();
  listen('addEventListener');
  const sizes = win.ResizeObserver && new win.ResizeObserver(guard.decide);
  sizes?.observe(stage);

  return {
    setOptions(changes) {
      Object.assign(options, changes);
      guard.decide();
    },
    getKeyMap: () => keyMap(options.keyboard),
    destroy() {
      listen('removeEventListener');
      sizes?.disconnect();
      pointers.rest();
    },
  };
};
