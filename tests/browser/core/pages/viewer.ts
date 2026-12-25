// The page of viewer.spec.ts: a CoreViewer with everything it says written down.

import { CustomLayer } from '../../../../src/core/scene/items.ts';
import { CoreViewer, internals } from '../../../../src/core/viewer.ts';
import type { EnterOptions } from '../../../../src/core/internal.ts';
import type { CoreOptions, ImageDescriptor, ViewerError } from '../../../../src/types/index.ts';

const contexts = { open: 0, made: 0 };
const { getContext } = HTMLCanvasElement.prototype;
const seen = new WeakSet<object>();
HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
  const context = (getContext as (...args: unknown[]) => RenderingContext | null).apply(this, args);
  if (context && !seen.has(context) && args[0] === 'webgl2') {
    seen.add(context);
    contexts.open++;
    contexts.made++;
    this.addEventListener('webglcontextlost', () => contexts.open--);
    this.addEventListener('webglcontextrestored', () => contexts.open++);
  }
  return context;
} as typeof getContext;

const log: string[] = [];
let core: CoreViewer;

export const bench = {
  log,
  CustomLayer,
  contexts,
  get core() {
    return core;
  },
  get parts() {
    return internals(core);
  },

  open(options: Partial<CoreOptions> = {}): void {
    core = new CoreViewer({ container: 'photo', deviceClass: 'high', ...options });
    core.on('load', ({ imageId, stage, complete, limited }) => log.push(`load ${imageId} ${stage}${complete ? '' : ' incomplete'}${limited ? ' limited' : ''}`));
    core.on('error', ({ code }) => log.push(`error ${code}`));
    core.on('renderer', ({ state }) => log.push(`renderer ${state}`));
    core.on('destroy', () => log.push('destroy'));
  },

  /** 'shown', or the code of the error. */
  show(image: ImageDescriptor, options?: EnterOptions): Promise<string> {
    return core.show(image, options).then(
      () => 'shown',
      (error: ViewerError) => error.code,
    );
  },

  lose: (): void => internals(core).renderer.canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext(),

  code: (promise: Promise<unknown>): Promise<string> => promise.then(() => 'done', (error: ViewerError) => error.code),

  async pixel(x = 0.5, y = 0.5): Promise<number[]> {
    const { data, width, height } = await internals(core).renderer.readPixels(64, 36);
    const at = (Math.floor(y * height) * width + Math.floor(x * width)) * 4;
    return [...data.subarray(at, at + 4)];
  },

  pace(ms: (width: number) => number): void {
    const { requestAnimationFrame: request } = window;
    let time = performance.now();
    window.requestAnimationFrame = (run) => request(() => run((time += ms(internals(core).renderer.canvas.width))));
  },

  hide(hidden: boolean): void {
    Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  },

  async until(line: string, from = 0): Promise<void> {
    while (!log.slice(from).includes(line)) await new Promise((resolve) => setTimeout(resolve, 20));
  },

  frame: (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve())),
  wait: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)),
};

declare global {
  interface Window {
    bench: typeof bench;
  }
}
window.bench = bench;
