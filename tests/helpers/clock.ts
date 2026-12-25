// Time for tests: a window whose timers, animation frames and clocks stand still until the test moves them.
//
//   const clock = new Clock({ fetch: world.fetch });
//   clock.advance(300);          300 ms pass at once, with every timer and frame they contain
//   clock.frame();               on to the next frame, which is drawn
//   await clock.settle();        time stands still, promises and answered requests come through
//   await clock.run(300);        as advance, and settles after every timer and frame
//   await clock.runUntilIdle();  until no timer and no frame is waiting any more

export type ClockWindow = Pick<
  Window,
  'setTimeout' | 'clearTimeout' | 'setInterval' | 'clearInterval' | 'requestAnimationFrame' | 'cancelAnimationFrame' | 'fetch'
> & {
  readonly performance: Pick<Performance, 'now'>;
  readonly Date: Pick<DateConstructor, 'now'>;
};

export interface ClockOptions<Extra extends object = object> {
  /** Serves `window.fetch`. Without it every request is refused. */
  fetch?: typeof fetch;
  /** What `performance.now()` says at first. Default 1000, so that no time looks like "never". */
  start?: number;
  /** What `Date.now()` says at first. Default: the first moment of 2026, UTC. */
  date?: number;
  /** Milliseconds from one frame to the next. Default 16. */
  frameTime?: number;
  window?: Extra;
}

interface Timer {
  id: number;
  due: number;
  every: number | null;
  call(): void;
}

const MOST_CALLBACKS = 100_000;

/** Turns of the event loop that let an answer of the network fixture and what follows from it through. */
const TURNS = 12;

export class Clock<Extra extends object = object> {
  readonly window: ClockWindow & Extra;
  /** False: no frame is drawn, as on a page in the background. */
  drawing = true;

  private _start: number;
  private _now: number;
  private _date: number;
  private _frameTime: number;
  private _passed = 0;
  private _fetch: typeof fetch | null;
  private _ids = 0;
  private _timers = new Map<number, Timer>();
  private _frames = new Map<number, FrameRequestCallback>();
  private _busy = false;

  constructor(options: ClockOptions<Extra> = {}) {
    this._start = this._now = options.start ?? 1000;
    this._date = options.date ?? Date.UTC(2026, 0, 1);
    this._frameTime = options.frameTime ?? 16;
    this._fetch = options.fetch ?? null;
    this._arrive(this._now);

    const own: ClockWindow = {
      setTimeout: (handler: TimerHandler, delay?: number, ...args: unknown[]) => this._set(handler, delay, args, false),
      setInterval: (handler: TimerHandler, delay?: number, ...args: unknown[]) => this._set(handler, delay, args, true),
      clearTimeout: (id) => void this._timers.delete(id!),
      clearInterval: (id) => void this._timers.delete(id!),
      requestAnimationFrame: (callback) => {
        this._frames.set(++this._ids, callback);
        return this._ids;
      },
      cancelAnimationFrame: (id) => void this._frames.delete(id),
      performance: { now: () => this._now },
      Date: { now: () => this._date + (this._now - this._start) },
      fetch: (input, init) => this._request(input, init),
    };
    this.window = Object.assign(own, options.window) as ClockWindow & Extra;
  }

  get now(): number {
    return this._now;
  }

  get pending(): { timeouts: number; intervals: number; frames: number } {
    let intervals = 0;
    for (const timer of this._timers.values()) if (timer.every !== null) intervals++;
    return { timeouts: this._timers.size - intervals, intervals, frames: this._frames.size };
  }

  /** For a parameter that is declared as a whole `Window`. Members the clock does not have are undefined. */
  asWindow(): Window & typeof globalThis {
    return this.window as unknown as Window & typeof globalThis;
  }

  serve(server: typeof fetch | null): void {
    this._fetch = server;
  }

  advance(ms: number): void {
    const until = this._now + span(ms);
    this._exclusive(() => {
      const count = counter();
      for (let next = this._next(until); next; next = this._next(until)) {
        count();
        next();
      }
      this._arrive(until);
    });
  }

  frame(count = 1): void {
    for (let i = 0; i < count; i++) this.advance(this._nextFrame() - this._now);
  }

  async settle(): Promise<void> {
    for (let i = 0; i < TURNS; i++) await turn();
  }

  async run(ms: number): Promise<void> {
    const until = this._now + span(ms);
    await this._exclusively(async () => {
      await this._steps(until);
      this._arrive(until);
    });
  }

  /** Intervals run along, but do not count as work. Throws after `limit` ms. Returns the milliseconds that passed. */
  async runUntilIdle(limit = 60_000): Promise<number> {
    const from = this._now;
    const until = from + span(limit);
    await this._exclusively(async () => {
      if (await this._steps(until, () => this._idle())) return;
      const { timeouts, frames } = this.pending;
      throw new Error(`Not idle after ${limit} ms: ${timeouts} timeouts and ${frames} frame callbacks are waiting`);
    });
    return this._now - from;
  }

  private _idle(): boolean {
    const { timeouts, frames } = this.pending;
    return timeouts === 0 && (frames === 0 || !this.drawing);
  }

  private async _steps(until: number, done: () => boolean = () => false): Promise<boolean> {
    const count = counter();
    await this.settle();
    while (!done()) {
      const next = this._next(until);
      if (!next) return false;
      count();
      next();
      await this.settle();
    }
    return true;
  }

  private _nextFrame(): number {
    return Math.max(this._passed + this._frameTime, Math.ceil(this._now / this._frameTime) * this._frameTime);
  }

  private _arrive(at: number): void {
    this._now = at;
    this._passed = Math.floor(at / this._frameTime) * this._frameTime;
  }

  private _next(until: number): (() => void) | null {
    let first: Timer | null = null;
    for (const timer of this._timers.values()) if (!first || timer.due < first.due) first = timer;

    const frame = this.drawing && this._frames.size > 0 ? this._nextFrame() : Infinity;
    if (first && first.due <= frame) {
      const timer = first;
      return timer.due > until ? null : () => this._fire(timer);
    }
    return frame > until ? null : () => this._draw(frame);
  }

  private _fire(timer: Timer): void {
    this._now = Math.max(this._now, timer.due);
    this._timers.delete(timer.id);
    if (timer.every !== null) {
      // Back in at the end, behind the timers that were set for the same time before.
      timer.due = this._now + timer.every;
      this._timers.set(timer.id, timer);
    }
    timer.call();
  }

  private _draw(at: number): void {
    this._arrive(at);
    const due = [...this._frames.keys()];
    for (const id of due) {
      const callback = this._frames.get(id);
      this._frames.delete(id);
      callback?.(at);
    }
  }

  private _set(handler: TimerHandler, delay: number | undefined, args: unknown[], repeat: boolean): number {
    if (typeof handler !== 'function') throw new TypeError('A timer takes a function');
    const wait = Math.max(repeat ? 1 : 0, Number(delay) || 0);
    const id = ++this._ids;
    this._timers.set(id, { id, due: this._now + wait, every: repeat ? wait : null, call: () => void handler(...args) });
    return id;
  }

  /** The network fixture sets the global setTimeout before its fetch returns, so that one is replaced for the call. */
  private _request(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    if (!this._fetch) return Promise.reject(new TypeError('This window has no network'));
    const signal = init?.signal ?? (input instanceof Request ? input.signal : null);
    const real = globalThis.setTimeout;
    const wait = (handler: () => void, delay?: number): object => {
      const id = this._set(handler, delay, [], false);
      signal?.addEventListener('abort', () => this._timers.delete(id), { once: true });
      return {};
    };
    globalThis.setTimeout = wait as unknown as typeof setTimeout;
    try {
      return this._fetch(input, init);
    } finally {
      globalThis.setTimeout = real;
    }
  }

  private _enter(): void {
    if (this._busy) throw new Error('The clock is already running');
    this._busy = true;
  }

  private _exclusive(work: () => void): void {
    this._enter();
    try {
      work();
    } finally {
      this._busy = false;
    }
  }

  private async _exclusively(work: () => Promise<void>): Promise<void> {
    this._enter();
    try {
      await work();
    } finally {
      this._busy = false;
    }
  }
}

function span(ms: number): number {
  if (!(ms >= 0 && ms < Infinity)) throw new RangeError(`Time cannot pass by ${ms} ms`);
  return ms;
}

function counter(): () => void {
  let left = MOST_CALLBACKS;
  return () => {
    if (--left < 0) throw new Error(`${MOST_CALLBACKS} callbacks ran and more are due: a timer seems to set itself again and again`);
  };
}

function turn(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof setImmediate === 'function') {
      setImmediate(resolve);
      return;
    }
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}
