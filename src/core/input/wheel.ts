import { clamp } from '../../shared/angles.ts';
import type { Hands } from './input.ts';
import { scrolls } from './scroll.ts';

/** Change of the logarithm of the field of view per pixel of a wheel, and per pixel of a pinch on a trackpad. */
const TURN = 0.0015;
const PINCH = 0.01;
/** Most of a pinch in one event. A mouse wheel with Ctrl looks the same, and one notch of it is 100 pixels or more. */
const NOTCH = 0.18;
/** Pixels per unit of `deltaMode`: a pixel, a line, a page. */
const UNITS = [1, 33, 400];
/** After this long without an event a new turn begins, ms. */
const PAUSE = 300;

export function wheelListener({ win, stage, options, sink, view, guard, place }: Hands): (event: WheelEvent) => void {
  let last = -Infinity;
  let held = false;
  return (event) => {
    const { deltaY, deltaMode, ctrlKey, metaKey, timeStamp } = event;
    // A list in a marker scrolls, and at its end the view does not begin to zoom. With Ctrl the browser would zoom the page.
    if (options.wheel === false || !deltaY || (!ctrlKey && scrolls(win, event.target as Element, stage))) return;
    if (timeStamp - last > PAUSE) {
      held = false;
      guard.decide();
    }
    last = timeStamp;
    const first = !held;
    held = guard.on && !ctrlKey && !metaKey;
    if (held) return first && sink.blocked('wheel');
    event.preventDefault();
    const delta = deltaY * UNITS[deltaMode]!;
    const { x, y } = place(event);
    view.zoomAt(Math.exp(ctrlKey ? clamp(delta * PINCH, -NOTCH, NOTCH) : delta * TURN), x, y);
  };
}
