import type { Renderer, SceneItem, Stage } from '../../../../src/core/internal.ts';
import { direction } from '../../../../src/core/math/mat3.ts';
import { imageToDirection } from '../../../../src/core/math/camera.ts';
import { screenOf } from '../../../../src/core/math/screen.ts';
import { createStage } from '../../../../src/core/scene/stage.ts';
import { localFrame, toLocal } from '../../../../src/shared/local.ts';
import type { DrawFrame, OverlayPosition, PoseTier, ViewState } from '../../../../src/types/index.ts';

type Handler = (event: DomEvent) => void;

export interface DomEvent {
  type: string;
  target: Element;
  key?: string;
  defaultPrevented: boolean;
  stopped: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

export type Call = [name: string, ...args: unknown[]];

export class Page {
  active: Element | null = null;
  readonly styles: Record<string, string> = {};
  now = 1000;
  timers: { at: number; run: () => void }[] = [];
  coarse = false;
  canDraw = true;
  readonly window = {
    performance: { now: () => this.now },
    setTimeout: (run: () => void, time: number) => this.timers.push({ at: this.now + time, run }),
    clearTimeout: (id: number) => void delete this.timers[id - 1],
    matchMedia: () => ({ matches: this.coarse }),
    getComputedStyle: (element: Element) => ({
      bottom: element.style.bottom ? (this.styles['--mv-pad-offset'] ?? '64px') : '0px',
      getPropertyValue: (name: string) => this.styles[name] ?? '',
    }),
  };
  readonly document = { defaultView: this.window, createElement: (tag: string) => new Element(tag, this) };
}

export class Element {
  readonly style: Record<string, string> = {};
  readonly attributes: Record<string, string> = {};
  readonly children: Element[] = [];
  parent: Element | null = null;
  tabIndex = -1;
  textContent = '';
  hidden = false;
  width = 300;
  height = 150;
  clientWidth = 960;
  offsetWidth = 40;
  offsetHeight = 20;
  readonly calls: Call[] = [];
  private _handlers: [string, Handler][] = [];
  private _context: unknown = null;
  readonly tag: string;
  readonly page: Page;

  constructor(tag: string, page: Page) {
    this.tag = tag;
    this.page = page;
  }

  get ownerDocument() {
    return this.page.document;
  }

  append(...nodes: Element[]): void {
    for (const node of nodes) this._put(node, this.children.length);
  }

  prepend(node: Element): void {
    this._put(node, 0);
  }

  insertBefore(node: Element, before: Element): void {
    this._put(node, this.children.indexOf(before));
  }

  private _put(node: Element, at: number): void {
    node.remove();
    this.children.splice(at, 0, node);
    node.parent = this;
  }

  remove(): void {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
    if (this.page.active && this.contains(this.page.active)) this.page.active = null;
  }

  contains(other: Element | null): boolean {
    for (let node = other; node; node = node.parent) if (node === this) return true;
    return false;
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, width: 960, height: 540 };
  }

  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }

  removeAttribute(name: string): void {
    delete this.attributes[name];
  }

  addEventListener(type: string, handler: Handler): void {
    this._handlers.push([type, handler]);
  }

  fire(type: string, members: Partial<Record<'altKey' | 'ctrlKey' | 'metaKey', boolean>> & { key?: string; clientX?: number; clientY?: number } = {}, bubbles = true): DomEvent {
    const event: DomEvent = {
      type,
      target: this,
      defaultPrevented: false,
      stopped: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
      stopPropagation() {
        event.stopped = true;
      },
      ...members,
    };
    for (let node: Element | null = this; node && !event.stopped; node = bubbles ? node.parent : null) {
      for (const [name, handler] of node._handlers) if (name === type) handler(event);
    }
    return event;
  }

  focus(): void {
    const before = this.page.active;
    if (before === this) return;
    this.page.active = null;
    before?.fire('blur', {}, false);
    this.page.active = this;
    this.fire('focus', {}, false);
  }

  getContext(): unknown {
    if (!this.page.canDraw) return null;
    this._context ??= recorder(this.calls, this);
    return this._context;
  }

  find(tag: string): Element[] {
    return this.children.flatMap((child) => [...(child.tag === tag ? [child] : []), ...child.find(tag)]);
  }
}

export function recorder(calls: Call[] = [], canvas: unknown = null): CanvasRenderingContext2D {
  const state: Record<string, unknown> = { canvas, globalAlpha: 1, lineWidth: 1, strokeStyle: '#fff', fillStyle: 'transparent', shadowColor: '#111' };
  const saved: Record<string, unknown>[] = [];
  return new Proxy(state, {
    get(target, name: string) {
      if (name in target) return target[name];
      return (...args: unknown[]) => {
        calls.push([name, ...args]);
        if (name === 'save') saved.push({ ...target });
        if (name === 'restore') Object.assign(target, saved.pop());
        if (name === 'measureText') return { width: String(args[0]).length * 7 };
        if (name === 'stroke' || name === 'fill') calls.push(['ink', name === 'stroke' ? target.strokeStyle : target.fillStyle, target.lineWidth, target.globalAlpha]);
        return undefined;
      };
    },
    set(target, name: string, value) {
      target[name] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

export const HERE: [number, number] = [10, 50];

export function viewOf(view: Partial<ViewState> = {}): ViewState {
  return {
    bearing: 0,
    pitch: 0,
    fov: 90,
    hfov: 90,
    vfov: 60,
    yaw: 0,
    minFov: 10,
    maxFov: 120,
    width: 960,
    height: 540,
    pixelRatio: 1,
    flat: false,
    bearingAccuracy: 'approximate',
    ...view,
  };
}

export type Towards = (position: OverlayPosition) => [number, number, number] | null;

export const towardsPano: Towards = (position) => {
  if (position.space === 'sphere') return direction(position.yaw, position.pitch);
  if (position.space === 'image') return imageToDirection({ projection: 'equirectangular' }, position.u, position.v) as [number, number, number];
  const [east, north] = toLocal(localFrame(HERE), position.lngLat);
  return [east, (position.alt ?? 0) - 2, north];
};

export const towardsPhoto: Towards = (position) =>
  position.space === 'image'
    ? (imageToDirection({ projection: 'perspective', width: 4, height: 3, hfov: 70 }, position.u, position.v) as [number, number, number])
    : towardsPano(position);

export function frameOf(view: Partial<ViewState> = {}, more: Partial<DrawFrame> = {}, towards = towardsPano): DrawFrame {
  const state = viewOf(view);
  const at = screenOf(state);
  return {
    view: state,
    imageId: 'a',
    pixelRatio: 1,
    moving: false,
    project(position) {
      const world = towards(position);
      return world && at(world);
    },
    ...more,
  };
}

export function mount({ page = new Page(), tier = 'approximate' as PoseTier, towards = towardsPano } = {}) {
  const root = new Element('div', page);
  const canvas = { width: 960, height: 540 };
  const listeners = new Set<Parameters<Renderer['onFrame']>[0]>();
  let asked = 0;
  const renderer = {
    canvas,
    invalidate: () => void asked++,
    onFrame(cb: Parameters<Renderer['onFrame']>[0]) {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
  } as unknown as Renderer;
  const stage: Stage = createStage(root as unknown as HTMLElement, renderer, { label: 'Street', towards });
  stage.setImage({ id: 'a', cameraHeight: 2, hiddenBelow: 0, ground: true });
  const element = stage.element as unknown as Element;
  return {
    page,
    root,
    stage,
    element,
    canvas,
    listeners,
    get asked() {
      return asked;
    },
    frame(view: Partial<ViewState> = {}, moving = false, walking = false): void {
      page.now += 16;
      asked = 0;
      for (const cb of listeners) cb({ view: viewOf({ bearingAccuracy: tier, ...view }), scale: 1, moving, walking });
    },
    add(...items: SceneItem[]): void {
      for (const item of items) {
        stage.add(item);
        item.attach?.({
          remove: (other) => stage.remove(other),
          invalidate: () => renderer.invalidate(),
          setView: () => Promise.resolve(),
          getImageId: () => 'a',
          towards,
        });
      }
    },
    buttons: () => element.find('button').map((button) => button.textContent),
    drawn: () => element.find('canvas')[0]?.calls ?? [],
  };
}

