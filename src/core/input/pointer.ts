// Mouse, pen and fingers on the stage: press, drag, pinch and hover.

import type { ScreenPoint, ViewState } from '../../types/index.ts';
import { screenDensity } from '../math/view.ts';
import { record, SPAN, velocity } from './inertia.ts';
import type { Sample } from './inertia.ts';
import type { Hands } from './input.ts';

/** How far a pointer may stray from where it went down before a press becomes a drag, CSS pixels. */
const SLOP = 6;
const FINGER_SLOP = 10;
/** The second tap of a pair comes within this time and distance, ms and CSS pixels. */
const TWICE = 250;
const NEAR = 24;

/** Middle of the fingers and how far they are apart; 0 with one finger. */
interface Grip extends ScreenPoint {
  spread: number;
}

export interface PointerInput {
  listeners: Record<string, (event: PointerEvent) => void>;
  /** Drops what waits for a frame. */
  rest(): void;
}

export function pointerInput({ win, stage, options, sink, view, guard, place }: Hands): PointerInput {
  const fingers = new Map<number, ScreenPoint>();
  /** 'held': a drag that is left to the page. */
  let phase: 'press' | 'drag' | 'held' = 'press';
  let pinched = false;
  let last: Grip;
  let track: Sample[] = [];
  /** The last tap, until the next press, and the tap right before the press that is on. */
  let tapped: Sample | null = null;
  let before: Sample | null = null;
  /** What a pinch began with: distance of the fingers and pixels per radian. */
  let spread = 0;
  let density = 0;
  let frame = 0;
  let hovered = false;

  const isLocked = ({ pointerType }: PointerEvent): boolean => guard.on && pointerType === 'touch' && fingers.size < 2;

  const rest = (): void => {
    if (frame) win.cancelAnimationFrame(frame);
    frame = 0;
  };

  const leave = (): void => {
    rest();
    if (hovered) sink.leave();
    hovered = false;
  };

  const grip = (): Grip => {
    const [a, b = a] = [...fingers.values()] as [ScreenPoint, ScreenPoint?];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, spread: Math.hypot(a.x - b.x, a.y - b.y) };
  };

  /** Fingers were put down or lifted: go on from where the others are. */
  const anchor = (time: number): void => {
    last = grip();
    track = [{ ...last, time }];
    spread = last.spread;
    density = screenDensity(view.getView());
  };

  /** Change of the field of view after which the picture has grown as much as the fingers have moved apart. */
  const pinchFactor = (now: number, state: ViewState): number => {
    let fov = 0;
    for (let step = 170; step > 1e-6; step /= 2) if (screenDensity({ ...state, fov: fov + step }) * spread > density * now) fov += step;
    return fov / state.fov;
  };

  const follow = (event: PointerEvent): void => {
    const { pointerId, pointerType, timeStamp: time } = event;
    const point = place(event);
    const from = fingers.get(pointerId)!;
    if (point.x === from.x && point.y === from.y) return;
    fingers.set(pointerId, point);
    record(track, { ...point, time });
    if (phase === 'press') {
      const slop = pointerType === 'touch' ? FINGER_SLOP : SLOP;
      const dx = point.x - last.x;
      const dy = point.y - last.y;
      const way = Math.hypot(dx, dy);
      if (way <= slop) return;
      leave();
      phase = isLocked(event) && Math.abs(dy) > Math.abs(dx) ? 'held' : 'drag';
      if (phase === 'held') sink.blocked('touch');
      // The slop is lost, so that the view does not jump. What a slow machine reports beyond it is not.
      last.x += (dx * slop) / way;
      last.y += (dy * slop) / way;
    }
    if (phase === 'held') return;
    const next = grip();
    view.panBy(next.x - last.x, isLocked(event) ? 0 : next.y - last.y);
    // From the start of the pinch, not from the last event: fingers report one after the other, and at a limit
    // of the zoom the ups and downs of a steady pair would not cancel out.
    if (spread && next.spread) view.zoomAt(pinchFactor(next.spread, view.getView()), next.x, next.y);
    last = next;
  };

  const end = (event: PointerEvent): void => {
    const { type, pointerId, timeStamp: time } = event;
    if (!fingers.has(pointerId)) return;
    const lifted = type === 'pointerup';
    if (lifted) follow(event);
    const { x, y } = fingers.get(pointerId)!;
    const locked = isLocked(event);
    fingers.delete(pointerId);
    if (fingers.size) return anchor(time);
    if (phase === 'drag') {
      // The second finger of a pinch is lifted a moment after the first, still on the move.
      const thrown = lifted && options.inertia !== false && !(pinched && time - track[0]!.time < SPAN);
      const [vx, vy] = thrown ? velocity(track, time) : [0, 0];
      view.fling(vx, locked ? 0 : vy);
    } else if (phase === 'press') {
      if (lifted) {
        sink.tap(x, y, event.pointerType);
        const paired = before && time - before.time <= TWICE && Math.hypot(x - before.x, y - before.y) <= NEAR;
        if (paired && options.doubleClickZoom !== false) sink.doubleTap(x, y);
        else tapped = { x, y, time };
      } else if (locked) {
        // The browser has begun to scroll the page.
        sink.blocked('touch');
      }
    }
  };

  return {
    rest,
    listeners: {
      pointerdown(event) {
        const { button, target, pointerId, timeStamp } = event;
        rest();
        // Whatever lies on the stage is a control.
        if (button || target !== stage) return;
        // A stage that was taken out of the page is not told that it lost a finger.
        for (const id of fingers.keys()) if (!stage.hasPointerCapture(id)) fingers.delete(id);
        before = tapped;
        tapped = null;
        pinched = fingers.size > 0;
        if (!pinched) guard.decide();
        phase = pinched ? 'drag' : 'press';
        fingers.set(pointerId, place(event));
        view.stop();
        anchor(timeStamp);
        try {
          stage.setPointerCapture(pointerId);
        } catch {
          // The event comes from a script. The drag ends at the edge.
        }
      },
      pointermove(event) {
        const { target, pointerId, pointerType, buttons } = event;
        if (fingers.has(pointerId)) {
          // The release went to a menu or a dialog of the browser, or another button is still down.
          if (buttons & 1) follow(event);
          else end(event);
        } else if (pointerType !== 'touch' && !buttons) {
          if (target !== stage) return leave();
          const { x, y } = place(event);
          rest();
          frame = win.requestAnimationFrame(() => {
            hovered = true;
            sink.hover(x, y);
          });
        }
      },
      pointerup: end,
      pointercancel: end,
      lostpointercapture: end,
      pointerleave: leave,
      // Safari lets a drag that begins here select the text around the viewer, whatever `user-select` says.
      selectstart(event) {
        if (fingers.size) event.preventDefault();
      },
    },
  };
}
