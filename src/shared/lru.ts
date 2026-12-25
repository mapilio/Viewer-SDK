// A map that drops its least recently used entries once it holds more than its limit.

export interface LruOptions<K, V> {
  max: number;
  /** Entries this returns true for stay, even when the map is over its limit because of them. */
  keep?: (key: K) => boolean;
  /** Called for every value that leaves the map, whatever the reason, once it is gone. */
  onEvict?: (value: V) => void;
}

export class Lru<K, V> {
  // A Map iterates in the order of insertion, so the first entry is the one unused for longest.
  private _entries = new Map<K, V>();
  private _options: LruOptions<K, V>;

  constructor(options: LruOptions<K, V>) {
    this._options = options;
  }

  /** Returns a value and marks it as just used. */
  get(key: K): V | undefined {
    const value = this._entries.get(key);
    if (this._entries.delete(key)) this._entries.set(key, value!);
    return value;
  }

  /** Returns a value without marking it as used. */
  peek(key: K): V | undefined {
    return this._entries.get(key);
  }

  values(): Iterable<V> {
    return this._entries.values();
  }

  /** Adds or replaces a value. */
  set(key: K, value: V): void {
    if (this._entries.get(key) !== value) this.delete(key);
    this._entries.delete(key);
    this._entries.set(key, value);
    this.trim(key);
  }

  delete(key: K): void {
    const value = this._entries.get(key);
    if (this._entries.delete(key)) this._options.onEvict?.(value!);
  }

  clear(): void {
    for (const key of [...this._entries.keys()]) this.delete(key);
  }

  /**
   * Drops what is over the limit, which is needed when `keep` starts to give up entries. The entry that was just set
   * is never the one to go: its caller is about to use it.
   */
  trim(latest?: K): void {
    for (const key of this._entries.keys()) {
      if (this._entries.size <= this._options.max) return;
      if (key !== latest && !this._options.keep?.(key)) this.delete(key);
    }
  }
}
