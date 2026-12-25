// A small typed event emitter. A listener that throws does not stop the others: its error goes to
// the console.

import type { Unsubscribe } from '../types/index.ts';
import { attempt } from './attempt.ts';

type Listener<T> = (event: T) => void;

interface Entry<T> {
  readonly listener: Listener<T>;
  readonly once: boolean;
}

type Lists<Events> = { [K in keyof Events]?: readonly Entry<Events[K]>[] };

export class Emitter<Events extends object> {
  // Lists are replaced, never changed, so an event reaches those who listened when it was sent.
  private _lists: Lists<Events> = {};

  /** Adds a listener and returns a function that removes it again. */
  on<K extends keyof Events>(type: K, listener: Listener<Events[K]>): Unsubscribe {
    return this._add(type, { listener, once: false });
  }

  once<K extends keyof Events>(type: K, listener: Listener<Events[K]>): Unsubscribe {
    return this._add(type, { listener, once: true });
  }

  /** Removes a listener, whether it came with on() or with once(). */
  off<K extends keyof Events>(type: K, listener: Listener<Events[K]>): void {
    this._remove(type, this._lists[type]?.find((entry) => entry.listener === listener));
  }

  emit<K extends keyof Events>(type: K, event: Events[K]): void {
    const lists = this._lists;
    for (const entry of lists[type] ?? []) {
      if (entry.once) {
        // An event sent by an earlier listener may have reached it already.
        if (!lists[type]?.includes(entry)) continue;
        this._remove(type, entry);
      }
      attempt(() => entry.listener(event));
      // removeAll() was called, usually by destroy(): nobody hears anything after that.
      if (this._lists !== lists) return;
    }
  }

  /** Removes every listener, also those an event under way has not reached yet. */
  removeAll(): void {
    this._lists = {};
  }

  private _add<K extends keyof Events>(type: K, entry: Entry<Events[K]>): Unsubscribe {
    this._lists[type] = [...(this._lists[type] ?? []), entry];
    return () => this._remove(type, entry);
  }

  private _remove<K extends keyof Events>(type: K, entry: Entry<Events[K]> | undefined): void {
    this._lists[type] = this._lists[type]?.filter((other) => other !== entry);
  }
}
