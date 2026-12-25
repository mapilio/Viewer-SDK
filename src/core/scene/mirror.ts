// What is drawn on a canvas does not exist for a keyboard or a screen reader. So every mark and every item has a
// button that is there but not seen. The buttons of a group are one stop of the Tab key; the arrow keys move
// inside it.

/** Buttons of a group, at most. One more leads on to the rest. */
export const MOST = 40;

export interface Entry {
  label: string;
}

export interface Group<T extends Entry> {
  /** Shows these entries, so many at a time. The focus stays with what it was on, or with what takes its place. */
  set(entries: readonly T[], most?: number): void;
  /** What has the focus. */
  readonly active: T | null;
}

export interface GroupOptions<T> {
  /** How well one entry takes the place of another: 0 is as good as the same, above 45 is no match. */
  distance(from: T, to: T): number;
  press(entry: T): void;
  /** The focus has moved, or left. */
  changed(): void;
}

export function createGroup<T extends Entry>(parent: HTMLElement, stage: HTMLElement, { distance, press, changed }: GroupOptions<T>): Group<T> {
  const box = stage.ownerDocument.createElement('div');
  parent.append(box);
  const buttons: HTMLButtonElement[] = [];
  let entries: readonly T[] = [];
  let limit = MOST;
  let from = 0;
  let current = 0;
  let focused = false;
  /** What had the focus when it went, until the focus moves on by itself. */
  let lost: T | null = null;

  const shown = (): number => Math.min(entries.length - from, limit);
  const count = (): number => shown() + Number(entries.length > limit);

  /** What the current button stands for; nothing in the case of the one that leads on. */
  const entry = (): T | null => (current < shown() && entries[from + current]) || null;

  const go = (index: number): void => {
    current = index;
    buttons.forEach((button, i) => (button.tabIndex = i === index ? 0 : -1));
  };

  const focus = (index: number): void => {
    go(index);
    buttons[index]!.focus({ preventScroll: true });
  };

  const add = (): void => {
    const index = buttons.length;
    const button = stage.ownerDocument.createElement('button');
    button.type = 'button';
    button.addEventListener('focus', () => {
      focused = true;
      go(index);
      changed();
    });
    button.addEventListener('blur', () => {
      focused = false;
      changed();
    });
    button.addEventListener('click', () => {
      if (index < shown()) return press(entries[from + index]!);
      from = from + limit < entries.length ? from + limit : 0;
      fill();
      focus(0);
      trim();
    });
    buttons.push(button);
    box.append(button);
  };

  const fill = (): void => {
    while (buttons.length < count()) add();
    buttons.forEach((button, i) => {
      if (i >= count()) return;
      const text = i < shown() ? entries[from + i]!.label : `+${entries.length - shown()}`;
      if (button.textContent !== text) button.textContent = text;
    });
  };

  /** Takes away what is left over. The focus has left it by then. */
  const trim = (): void => {
    for (const button of buttons.splice(count())) button.remove();
  };

  box.addEventListener('keydown', (event) => {
    const steps: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: -current, End: -current - 1 };
    const step = steps[event.key];
    // With Shift the key is for the picture, with another one it belongs to the browser.
    if (step === undefined || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    focus((current + step + count()) % count());
  });
  stage.addEventListener('blur', () => (lost = null));

  return {
    set(next, most = MOST) {
      const old = entry();
      const onward = !old && entries.length > 0;
      const held = focused ? old : lost;
      entries = next;
      limit = most;
      if (from >= next.length) from = 0;
      const anchor = held ?? old;
      let index = -1;
      let least = 45;
      if (anchor) {
        next.forEach((entry, i) => {
          const away = distance(anchor, entry);
          if (away <= least && (away < least || index < 0)) [index, least] = [i, away];
        });
      }
      if (index >= 0) from = index - (index % limit);
      fill();
      const to = index >= 0 ? index - from : onward && next.length > limit ? shown() : -1;
      if (to >= 0 && (focused || held)) {
        lost = null;
        focus(to);
      } else {
        go(Math.max(to, 0));
        if (focused) {
          stage.focus({ preventScroll: true });
          lost = held;
        }
      }
      trim();
    },
    get active() {
      return focused ? entry() : null;
    },
  };
}
