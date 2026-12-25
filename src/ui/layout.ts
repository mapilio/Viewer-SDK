// Which part of the interface stands where, what it is made of, and what room that leaves for the arrows on the
// road. Everything about the arrangement is in this file: another one replaces it and nothing else.
//
// The photo is the interface. A few dark, quiet controls stand at its edges, dark in both themes. What opens from
// them (lists, cards, hints) follows the theme.

import type { Room } from '../shared/room.ts';
import type { Maker } from './dom.ts';

export interface Frame {
  /** 'small' up to 400 by 320, 'compact' under 600 wide. */
  size: 'small' | 'compact' | 'full';
  /** The main pointer is a finger. */
  touch: boolean;
  width: number;
  height: number;
}

/** What there is to place. A list comes right after the control that opens it, which is its place for the Tab key too. */
export type Pieces = Record<'card' | 'quality' | 'more' | 'fullscreen' | 'sequence' | 'scrubber' | 'compass' | 'zoom' | 'note' | 'line', readonly HTMLElement[]>;

export interface Arrangement {
  /** The children of the root. */
  readonly rows: readonly HTMLElement[];
  /** What the room depends on. */
  readonly corners: readonly HTMLElement[];
  /** `box` is that of the photo. */
  room(frame: Frame, box: DOMRect): Room;
}

/** Whether a control has a place of its own at the edge. Otherwise it is in "more". */
export const atEdge: Record<'quality' | 'fullscreen' | 'zoom', (frame: Frame) => boolean> = {
  quality: ({ size }) => size !== 'small',
  fullscreen: ({ size }) => size === 'full',
  zoom: ({ size, touch }) => size !== 'small' && !touch,
};

/** Px between an arrow and a control. */
const CLEAR = 12;

export function arrange(make: Maker, { card, quality, more, fullscreen, sequence, scrubber, compass, zoom, note, line }: Pieces): Arrangement {
  const slot = (name: string): HTMLElement => make('slot', { name });
  for (const [surface] of [card, quality, more, fullscreen, sequence, scrubber, compass, zoom, line]) surface!.classList.add('s');
  // A page moves a corner by the padding of its part.
  const corner = (name: string, kind: string, ...children: Node[]): HTMLElement => make('div', { class: `corner ${kind}`, part: name }, ...children);
  const topStart = corner('top-start', 'tl', ...card, slot('top-start'));
  // People look for the button that closes something in the corner itself.
  const topEnd = corner('top-end', '', slot('top-end'), ...quality, ...more, ...fullscreen, slot('close'));
  const bottomStart = corner('bottom-start', 'bl', ...sequence, ...scrubber, slot('bottom-start'));
  // Beside this column is more room for a tooltip than over it.
  const column = make('div', { class: 'column', 'data-beside': '' }, ...compass, ...zoom);
  const bottomEnd = corner('bottom-end', '', slot('bottom-end'), column);
  // Its size tells when the notch comes to another side, as on a phone that is turned upside down.
  const notch = make('i', { class: 'notch' });
  return {
    rows: [make('div', { class: 'row' }, topStart, topEnd), ...note, ...line, make('div', { class: 'row bottom' }, bottomStart, bottomEnd), notch],
    corners: [topStart, topEnd, bottomStart, bottomEnd, notch],
    room({ size, height }, box) {
      const [first, second, row, end, stack] = [topStart, topEnd, bottomStart, bottomEnd, column].map((element) => element.getBoundingClientRect()) as [DOMRect, DOMRect, DOMRect, DOMRect, DOMRect];
      const small = size === 'small';
      // A column higher than the row of buttons keeps the arrows off its side, and the other side goes along.
      const side = stack.top < row.top - 4 ? Math.min(box.right - stack.left, stack.right - box.left) + CLEAR : small ? 10 : 16;
      const [left, right] = row.left < end.left ? [row, end] : [end, row];
      return {
        // Whatever a host puts there, half of the picture is for the arrows.
        top: Math.min(Math.max(first.bottom, second.bottom) - box.top + CLEAR, height / 2),
        right: side,
        bottom: box.bottom - row.top + (small ? 1 : 2) * CLEAR,
        left: side,
        between: { left: left.right - box.left + CLEAR, right: box.right - right.left + CLEAR, bottom: small ? 14 : 24 },
      };
    },
  };
}

export const LAYOUT = /* css */ `
/* From the lower edge to the middle of the arrows that have no place on the road. */
[part="stage"] { --pad: 60px; --mv-pad-offset: calc(var(--pad) + var(--bottom)); }
[data-size="small"][part="stage"] { --pad: 42px; }
/* What a notch and the edges of the screen take, as the page says it. In full screen the screen itself is asked. */
.ui, [part="stage"] {
  --top: var(--mv-safe-top, 0px);
  --right: var(--mv-safe-right, 0px);
  --bottom: var(--mv-safe-bottom, 0px);
  --left: var(--mv-safe-left, 0px);
  --out: calc(-1 * var(--top)) calc(-1 * var(--right)) calc(-1 * var(--bottom)) calc(-1 * var(--left));
}
[data-full] {
  --top: var(--mv-safe-top, env(safe-area-inset-top, 0px));
  --right: var(--mv-safe-right, env(safe-area-inset-right, 0px));
  --bottom: var(--mv-safe-bottom, env(safe-area-inset-bottom, 0px));
  --left: var(--mv-safe-left, env(safe-area-inset-left, 0px));
}
.notch { position: absolute; width: var(--left); height: var(--top); }

.ui {
  --size: max(24px, var(--mv-control-size, 40px));
  --gap: var(--mv-gap, 8px);
  --inset: var(--mv-gap, 12px);
  --icon: 20px;
  display: flex;
  flex-direction: column;
  padding: var(--inset);
}
[data-touch] { --size: max(44px, var(--mv-control-size, 44px)); }
[data-size="small"] { --size: max(24px, var(--mv-control-size, 32px)); --inset: var(--mv-gap, 8px); --icon: 18px; }
[data-size="small"]:not([data-touch]) { --row: 28px; }

.row, .corner, .column, .g { display: flex; gap: var(--gap); }
.row { flex-wrap: wrap-reverse; justify-content: space-between; }
.bottom, .line { margin-top: auto; }
.bottom { flex-wrap: nowrap; }
.bottom, .bottom .corner { align-items: flex-end; }
.tl, .column, .column .g { flex-direction: column; }
.tl { align-items: flex-start; }
/* A button of the page can be as large as those beside it. */
::slotted(*) { --mv-control-size: var(--size); }
/*
 * Where it gets narrow the text of the card wraps first, down to the width of a date. Then the other corner does, and
 * the buttons that open or close something stay on top. At last the card goes under them.
 */
.tl { flex: 1 1 min-content; }
.tl:has(.info:not([hidden])) { flex-basis: 8em; }
.tl + .corner { flex: 999 1 min-content; flex-wrap: wrap-reverse; justify-content: flex-end; align-content: flex-end; min-width: 0; max-width: fit-content; margin-inline-start: auto; }
/* What does not fit beside the buttons stands on top of them. That turns start and end around as well. */
.bottom .bl { flex-wrap: wrap-reverse; align-items: flex-start; }
.bl, .range { min-width: 0; }

.s {
  --fg: var(--mv-color-fg, #fff);
  --bg: var(--mv-color-bg, rgba(32, 33, 36, .86));
  --fg-2: rgba(255, 255, 255, .72);
  --line: rgba(255, 255, 255, .16);
  --over: rgba(128, 128, 128, .34);
  --radius: var(--mv-radius, 8px);
  color: var(--fg);
  background-color: var(--bg);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .07);
  border-radius: var(--radius);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
}
.s:focus-visible, .s :focus-visible { outline: 2px solid var(--mv-color-focus, #fff); outline-offset: -3px; }
.s a:focus-visible, .dates:focus-visible { outline-offset: 0; }
.column .s, .column .c { border-radius: 99px; }

/* One surface for a group, with a hairline between its buttons. */
.g { flex: none; gap: 0; }
.g > .c + .c::after { content: ""; position: absolute; inset: 25% auto 25% 0; width: 1px; background: var(--line); }
.column .c + .c::after { inset: 0 25% auto; width: auto; height: 1px; }

/* Small buttons still answer to 44 px of a finger. */
[data-size="small"][data-touch] .g > .c { width: 44px; }
[data-size="small"][data-touch] .s.c::before, [data-size="small"][data-touch] .s .c::before { content: ""; position: absolute; inset: -6px; }
[data-size="small"][data-touch] .g > .c::before { inset: -6px 0; }

.info { display: grid; align-content: center; gap: 4px; box-sizing: border-box; min-height: var(--size); padding: 8px 12px; overflow-wrap: anywhere; }
[data-size="small"] .info { display: flex; align-items: center; gap: 4px; padding: 4px 10px; }
[data-size="small"] .dates { justify-content: center; min-width: 24px; margin: 0; margin-inline-end: -6px; }
[data-size="small"] .dates .t { display: none; }
[data-size="small"][data-touch] .dates { min-width: 38px; margin-inline-end: -10px; }
[data-size="small"][data-touch] .dates::before { inset: -10px -2px; inset-inline-start: -4px; }
/* It gets shorter before it gets a row of its own. */
.range { display: flex; flex: 1 1 200px; align-items: center; gap: 12px; box-sizing: border-box; max-width: max-content; height: var(--size); padding: 0 14px; }
.line { align-self: flex-start; padding: 6px 12px; }
.line:not([hidden]) + .bottom { margin-top: var(--gap); }

@media (prefers-contrast: more) {
  .s { --fg-2: currentColor; --line: currentColor; background: var(--mv-color-bg, #202124); box-shadow: inset 0 0 0 1px; }
}
`;
