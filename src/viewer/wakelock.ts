import type { ViewerWindow } from '../shared/env.ts';

/** Keeps the screen on while it is wanted and the page can be seen, where the browser lets a page do so. */
export function createWakeLock(win: ViewerWindow): { want(on: boolean): void; destroy(): void } {
  const { document: doc } = win;
  let wanted = false;
  let lock: WakeLockSentinel | null = null;
  let asking = false;

  async function update(): Promise<void> {
    const on = wanted && !doc.hidden;
    if (!on) {
      void lock?.release().catch(() => {});
      lock = null;
    } else if (!lock && !asking) {
      asking = true;
      try {
        lock = await win.navigator.wakeLock.request('screen');
      } catch {
        // Without one the screen goes dark as it always does.
      }
      asking = false;
      // It may be too late by now.
      if (!wanted || doc.hidden) void update();
    }
  }
  // The browser takes the lock away from a page that is hidden.
  const onVisibility = (): void => {
    if (doc.hidden) lock = null;
    void update();
  };
  doc.addEventListener('visibilitychange', onVisibility);

  return {
    want(on) {
      wanted = on;
      void update();
    },
    destroy() {
      wanted = false;
      void update();
      doc.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
