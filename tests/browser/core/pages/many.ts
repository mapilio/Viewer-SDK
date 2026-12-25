// The page of contexts.spec.ts: many viewers in a grid beside a WebGL context that belongs to somebody else.

import type { PageRecord } from '../../../../src/core/page.ts';
import { CoreViewer, internals } from '../../../../src/core/viewer.ts';
import type { CoreOptions, ImageDescriptor, ViewerError } from '../../../../src/types/index.ts';

const seen = new Set<WebGL2RenderingContext>();
const contexts = {
  made: 0,
  most: 0,
  get live() {
    return [...seen].filter((gl) => !gl.isContextLost()).length;
  },
};
const { getContext } = HTMLCanvasElement.prototype;
HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
  const context = (getContext as (...args: unknown[]) => RenderingContext | null).apply(this, args);
  if (args[0] === 'webgl2' && context && !seen.has(context as WebGL2RenderingContext)) {
    const count = (): void => void (contexts.most = Math.max(contexts.most, contexts.live));
    seen.add(context as WebGL2RenderingContext);
    contexts.made++;
    count();
    this.addEventListener('webglcontextrestored', count);
  }
  return context;
} as typeof getContext;

/** How long a viewer out of sight keeps its context, ms: in the library, and on this page. */
const LINGER = 10_000;
let linger = 300;
const { setTimeout: later } = window;
window.setTimeout = ((run: TimerHandler, ms?: number, ...args: unknown[]) => later(run, ms === LINGER ? linger : ms, ...args)) as typeof setTimeout;

const canvas = document.body.appendChild(document.createElement('canvas'));
canvas.width = canvas.height = 16;
const map = canvas.getContext('webgl2')!;
let lost = 0;
canvas.addEventListener('webglcontextlost', () => lost++);
canvas.style.cssText = 'position: absolute; right: 0; bottom: 0';
map.clearColor(1, 1, 0, 1);
map.clear(map.COLOR_BUFFER_BIT);
seen.clear();
contexts.made = contexts.most = 0;

interface Entry {
  core: CoreViewer;
  box: HTMLElement;
  log: string[];
}
const viewers: Entry[] = [];

export const many = {
  CoreViewer,
  internals,
  contexts,
  viewers,
  set linger(ms: number) {
    linger = ms;
  },
  get mapLost() {
    return lost > 0 || map.isContextLost();
  },
  get record() {
    return (globalThis as unknown as Record<symbol, PageRecord>)[Symbol.for('mapilio.viewer.page.v1')]!;
  },

  open(options: Partial<CoreOptions> = {}, width = 160, height = 90): Entry {
    const box = document.createElement('div');
    Object.assign(box.style, { width: `${width}px`, height: `${height}px`, float: 'left', position: 'relative' });
    document.body.insertBefore(box, canvas);
    const core = new CoreViewer({ container: box, deviceClass: 'high', ...options });
    const log: string[] = [];
    core.on('renderer', ({ state }) => log.push(state));
    core.on('load', ({ stage, limited }) => log.push(`${stage}${limited ? ' limited' : ''}`));
    core.on('error', ({ code }) => log.push(code));
    const entry = { core, box, log };
    viewers.push(entry);
    return entry;
  },

  show: (core: CoreViewer, image: ImageDescriptor): Promise<string> =>
    core.show(image).then(
      () => 'shown',
      (error: ViewerError) => error.code,
    ),

  move(index: number, away: boolean): void {
    viewers[index]!.box.style.top = away ? '20000px' : '';
  },

  holders: (): boolean[] => [...many.record.gpu].map(({ tileBytes }) => tileBytes > 0),

  async until(test: () => boolean): Promise<void> {
    while (!test()) await many.wait(20);
  },
  wait: (ms: number): Promise<void> => new Promise((resolve) => later(resolve, ms)),

  /** Resolves when no viewer has said anything for a second, or after ten seconds. */
  async quiet(): Promise<void> {
    const said = (): number => viewers.reduce((sum, { log }) => sum + log.length, 0);
    for (let i = 0, before = -1; before !== said(); i++) {
      if (i === 10) throw new Error('No end to it');
      before = said();
      await many.wait(1000);
    }
  },
};

declare global {
  interface Window {
    many: typeof many;
  }
}
window.many = many;
