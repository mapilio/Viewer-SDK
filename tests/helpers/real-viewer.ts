// The default viewer with the controls of the mock, so that one test can run with both. Wait until `mock.busy` is false
// where the mock would have been done.

import type { NavigateEvent, ViewerEventMap, ViewerOptions, ViewTarget } from '../../src/types/index.ts';
import { Viewer } from '../../src/viewer/viewer.ts';
import type { MockCall, MockControls, MockEvent, MockStage } from './mock-viewer.ts';

interface Inside {
  _options: ViewerOptions;
  _over: boolean;
  _begun: boolean;
  _move: NavigateEvent | null;
  _kept: unknown;
  _show(...args: unknown[]): Promise<void>;
  _go(...args: unknown[]): ReturnType<Viewer['moveTo']>;
  _emit(type: string, event: unknown): void;
}

const EVENTS: readonly (keyof ViewerEventMap)[] = [
  'ready', 'load', 'image', 'sequence', 'view', 'links', 'alternates', 'navigate', 'playback', 'quality', 'sceneclick', 'overlayclick', 'gesturehint', 'fullscreen',
  'motion', 'resize', 'renderer', 'error', 'destroy',
];

export type RealControls = Pick<MockControls, 'calls' | 'callsTo' | 'events' | 'clear' | 'options' | 'destroyed' | 'emit' | 'move'> & {
  /** Moves stop before their image comes, or before they end. */
  hold(stage: MockStage): void;
  release(stage: MockStage): void;
  look(view: ViewTarget): void;
  readonly busy: boolean;
};

export class RealViewer extends Viewer {
  readonly mock: RealControls;

  constructor(options: ViewerOptions) {
    super({ deviceClass: 'high', ...options });
    const inside = this as unknown as Inside;
    const calls: MockCall[] = [];
    const events: MockEvent[] = [];
    const held = new Map<MockStage, { gate: Promise<void>; open(): void }>();
    let parked = 0;
    for (const type of EVENTS) this.on(type, (event) => events.push({ type, event } as MockEvent));

    const pass = async (stage: MockStage): Promise<void> => {
      parked++;
      await held.get(stage)?.gate;
      parked--;
    };
    const show = inside._show.bind(this);
    inside._show = async (...args) => {
      if (held.has('preview')) await pass('preview');
      await show(...args);
      if (held.has('base')) await pass('base');
    };

    this.mock = {
      calls,
      events,
      callsTo: (method) => calls.filter((call) => call.method === method).map(({ args }) => args),
      clear() {
        calls.length = events.length = 0;
      },
      get options() {
        return inside._options;
      },
      get destroyed() {
        return inside._over;
      },
      get busy() {
        return !inside._over && !parked && (!inside._begun || !!inside._move || !!inside._kept);
      },
      emit: (type, event) => inside._emit(type, event),
      move: (target, cause, options) => inside._go(target, options, cause),
      look: (view) => void this.core.setView(view),
      hold(stage) {
        let open!: () => void;
        const gate = new Promise<void>((resolve) => (open = resolve));
        held.set(stage, { gate, open });
      },
      release(stage) {
        held.get(stage)?.open();
        held.delete(stage);
      },
    };

    for (const method of ['moveTo', 'setOptions', 'setView', 'refreshTheme'] as const) {
      const run = this[method].bind(this) as (...args: unknown[]) => unknown;
      Object.assign(this, {
        [method]: (...args: unknown[]) => {
          calls.push({ method, args });
          return run(...args);
        },
      });
    }
  }
}
