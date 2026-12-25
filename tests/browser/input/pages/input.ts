// The page of input.spec.ts: a CoreViewer that writes down what it is told by hand.

import { CoreViewer, internals } from '../../../../src/core/viewer.ts';
import { screenDensity } from '../../../../src/core/math/view.ts';
import type { CoreOptions, ImageDescriptor, ScreenPoint, ViewState } from '../../../../src/types/index.ts';

const log: string[] = [];
let core: CoreViewer;
let stage: HTMLElement;

export const bench = {
  log,
  get core() {
    return core;
  },
  get stage() {
    return stage;
  },

  /** `below`: height of what follows on the page, CSS pixels. */
  async open(image: ImageDescriptor, options: Partial<CoreOptions> = {}, below = 0): Promise<void> {
    const rest = document.createElement('div');
    rest.style.height = `${below}px`;
    document.body.append(rest);
    core = new CoreViewer({ container: 'photo', deviceClass: 'high', ...options });
    stage = internals(core).stage?.element ?? (document.getElementById('photo')!.firstElementChild as HTMLElement);
    stage.tabIndex = 0;
    await core.show(image, { transition: 'cut' });
    core.on('sceneclick', ({ point, pointerType }) => log.push(`click ${Math.round(point.x)} ${Math.round(point.y)} ${pointerType}`));
    core.on('gesturehint', ({ kind }) => log.push(`hint ${kind}`));
    core.on('keyaction', ({ action, originalEvent }) => {
      log.push(`key ${action}`);
      originalEvent.preventDefault();
    });
    internals(core).onHover((point) => log.push(point ? `hover ${Math.round(point.x)} ${Math.round(point.y)}` : 'leave'));
    await bench.rest();
  },

  view(): ViewState & { density: number } {
    const view = core.getView();
    return { ...view, density: screenDensity(view) };
  },

  under({ x, y }: ScreenPoint): [bearing: number, pitch: number] {
    const { bearing, pitch } = core.unproject({ x, y })!;
    return [bearing, pitch];
  },

  async pixel(): Promise<number[]> {
    const { data, width, height } = await internals(core).renderer.readPixels(64, 36);
    const at = (Math.floor(height / 2) * width + width / 2) * 4;
    return [...data.subarray(at, at + 4)];
  },

  mouse(type: 'down' | 'move' | 'up', clientX: number): void {
    stage.dispatchEvent(new PointerEvent(`pointer${type}`, { pointerId: 77, pointerType: 'mouse', clientX, clientY: 180, buttons: type === 'up' ? 0 : 1, bubbles: true }));
  },

  /** To the left by 192 px. `wait`: ms of rest before the release; `nudge`: way of the release itself. */
  async toss(wait = 0, nudge = 0): Promise<void> {
    const pause = (time: number): Promise<unknown> => new Promise((resolve) => setTimeout(resolve, time));
    bench.mouse('down', 450);
    for (let way = 16; way <= 192; way += 16) {
      await pause(8);
      bench.mouse('move', 450 - way);
    }
    if (wait) await pause(wait);
    bench.mouse('up', 258 - nudge);
  },

  async rest(): Promise<void> {
    for (let still = 0, seen = ''; still < 12; ) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const { bearing, pitch, fov } = core.getView();
      const now = [bearing, pitch, fov, scrollY].join();
      still = now === seen ? still + 1 : 0;
      seen = now;
    }
  },
};

declare global {
  interface Window {
    hands: typeof bench;
  }
}
window.hands = bench;
