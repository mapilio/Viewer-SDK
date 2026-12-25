// The input layer on a fake element and a fake window, with a view behind it and every call written down.

import { createInput } from '../../../../src/core/input/input.ts';
import type { ViewController } from '../../../../src/core/internal.ts';
import { createView } from '../../../../src/core/math/view.ts';
import type { ViewModel } from '../../../../src/core/math/view.ts';
import type { CoreOptions, KeyAction } from '../../../../src/types/index.ts';
import { Clock } from '../../../helpers/clock.ts';
import { FakeElement } from '../../../helpers/dom.ts';

export interface PageOptions {
  /** Height of the page and of the window, CSS pixels. */
  page?: number;
  screen?: number;
  framed?: boolean;
  fullscreen?: boolean;
  /** `overflow-y` of `<html>` and of `<body>`. */
  overflow?: [html: string, body: string];
  /** Height of what is in a `<body>` that is as high as the window. */
  inBody?: number;
  /** A box as high as the window around the stage: its `overflow-y` and the height of what is in it. */
  box?: [overflow: string, height: number];
  /** Size of the stage as laid out, and how much the host has scaled it. */
  height?: number;
  scale?: number;
  calm?: boolean;
}

type Point = [x: number, y: number];

const round = (value: number): number => Math.round(value * 1000) / 1000;

export const WIDTH = 800;
export const LEFT = 30;
export const TOP = 50;

export class Hands {
  readonly clock: Clock;
  readonly stage: FakeElement;
  readonly view: ViewModel;
  readonly page: Required<PageOptions>;
  readonly log: string[] = [];
  readonly moves: [name: string, ...args: number[]][] = [];
  readonly input: ReturnType<typeof createInput>;
  observers = 0;
  unused: KeyAction[] = [];
  private _resized: (() => void) | null = null;

  constructor(options: Partial<CoreOptions> = {}, page: PageOptions = {}) {
    const here = (this.page = { page: 900, screen: 900, framed: false, fullscreen: false, overflow: ['visible', 'visible'], inBody: 0, box: ['visible', 0], height: 600, scale: 1, calm: false, ...page });
    const hands = this;
    const around = (parentElement: object | null, overflowY: string, height: () => number) => ({
      parentElement,
      overflowY,
      clientHeight: here.screen,
      get scrollHeight() {
        return Math.max(here.screen, height());
      },
      getRootNode: (): object => document,
    });
    const html = around(null, here.overflow[0], () => here.page);
    const body = around(html, here.overflow[1], () => here.inBody);
    const document = {
      documentElement: html,
      body,
      scrollingElement: html,
      get fullscreenElement() {
        return here.fullscreen ? {} : null;
      },
    };
    this.clock = new Clock({
      window: {
        document,
        innerHeight: here.screen,
        getComputedStyle: ({ overflowY = 'hidden' }: { overflowY?: string }) => ({ overflowY }),
        ResizeObserver: class {
          constructor(call: () => void) {
            hands._resized = call;
          }
          observe(): void {
            hands.observers++;
          }
          disconnect(): void {
            hands.observers--;
          }
        },
      },
    });
    const window = this.clock.window as unknown as Record<string, unknown>;
    window.parent = here.framed ? {} : window;
    this.stage = new FakeElement({ width: WIDTH, left: LEFT, top: TOP }, window);
    Object.defineProperty(this.stage, 'clientHeight', { get: () => here.height });
    // In a shadow root, as in a viewer.
    const host = around(body, here.box[0], () => here.box[1]);
    Object.assign(this.stage, { parentElement: null, getRootNode: () => ({ host }) });
    this.stage.getBoundingClientRect = () => ({ left: LEFT, top: TOP, width: WIDTH * here.scale }) as ReturnType<FakeElement['getBoundingClientRect']>;

    this.view = createView(
      () => {},
      () => here.calm,
    );
    this.view.setFrame(WIDTH, here.height, 1, 1);
    const watched = new Proxy(this.view, {
      get: (view, name: keyof ViewController) => {
        const member = view[name] as (...args: number[]) => unknown;
        if (name === 'getView') return member;
        return (...args: number[]) => {
          this.moves.push([name, ...args.map(round)]);
          return member(...args);
        };
      },
    });
    const tell = (name: string) => (...args: unknown[]) =>
      void this.log.push([name, ...args.map((arg) => (typeof arg === 'number' ? round(arg) : arg)).filter((arg) => typeof arg !== 'object')].join(' '));
    this.input = createInput(
      this.stage.asElement(),
      watched,
      { tap: tell('tap'), doubleTap: tell('double'), hover: tell('hover'), leave: tell('leave'), key: (action) => (tell('key')(action), !this.unused.includes(action)), blocked: tell('blocked') },
      options as CoreOptions,
    );
  }

  resized(): void {
    this._resized?.();
  }

  /** Since the last call. */
  told(): string[] {
    return this.log.splice(0);
  }

  moved(name?: string): number[][] {
    return this.moves.splice(0).flatMap(([other, ...args]) => (name === undefined || other === name ? [args] : []));
  }

  pointer(type: string, [x, y]: Point, more: Record<string, unknown> = {}): Event {
    const { scale } = this.page;
    const down = type === 'pointerdown' || type === 'pointermove';
    return this.stage.fire(type, {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      buttons: down ? 1 : 0,
      clientX: LEFT + x * scale,
      clientY: TOP + y * scale,
      timeStamp: this.clock.now,
      ...more,
    });
  }

  /** One point every `every` ms. */
  drag(points: Point[], more: Record<string, unknown> = {}, every = 10): void {
    this.pointer('pointerdown', points[0]!, more);
    for (const point of points.slice(1)) {
      this.clock.advance(every);
      this.pointer('pointermove', point, more);
    }
    this.pointer('pointerup', points[points.length - 1]!, more);
  }

  tap(point: Point, more: Record<string, unknown> = {}): void {
    this.drag([point], more);
  }

  wheel(deltaY: number, more: Record<string, unknown> = {}): Event {
    return this.stage.fire('wheel', { deltaY, deltaMode: 0, ctrlKey: false, metaKey: false, clientX: LEFT + 400, clientY: TOP + 300, timeStamp: this.clock.now, ...more });
  }

  key(key: string, more: Record<string, unknown> = {}): { event: Event; stopped: boolean } {
    let stopped = false;
    const event = this.stage.fire('keydown', { key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, repeat: false, stopPropagation: () => (stopped = true), ...more });
    return { event, stopped };
  }
}

export const line = ([x0, y0]: Point, [x1, y1]: Point, steps: number): Point[] =>
  Array.from({ length: steps + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps]);
