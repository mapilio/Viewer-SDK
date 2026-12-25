// The page of the end-to-end tests. It writes down what happens and reads pixels off the canvases on screen.

import type { CoreViewer } from '../../../src/core/viewer.ts';
import { internals } from '../../../src/core/viewer.ts';
import { mapilio } from '../../../src/data/mapilio/provider.ts';
import { staticProvider } from '../../../src/data/static/provider.ts';
import { Box } from '../../../src/overlays/box.ts';
import type {
  Detection,
  ImageryProvider,
  LngLat,
  MapilioOptions,
  NavigateEvent,
  ScreenPoint,
  StaticItem,
  StepDirection,
  ViewerError,
  ViewerOptions,
  ViewTarget,
} from '../../../src/types/index.ts';
import { Viewer } from '../../../src/viewer/viewer.ts';

export interface WalkOptions extends Omit<ViewerOptions, 'container' | 'host'> {
  /** Own pictures in place of those of the town. */
  items?: StaticItem[];
  hosts?: MapilioOptions;
  /** Treats the image host as throttled, whatever its name. */
  throttled?: boolean;
}

let street: Viewer;
const inside = () => internals(street.core as CoreViewer);
const log: string[] = [];
const moves: { to: NavigateEvent['to']; cause: NavigateEvent['cause']; ms: number }[] = [];

/** A canvas keeps its picture for the frame only. */
function copyOf(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const copy = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  copy.canvas.width = canvas.width;
  copy.canvas.height = canvas.height;
  copy.drawImage(canvas, 0, 0);
  return copy;
}

export const walk = {
  log,
  moves,

  open({ items, hosts, throttled, ...options }: WalkOptions): void {
    const provider: ImageryProvider = items ? staticProvider({ items }) : mapilio(hosts);
    if (throttled) {
      const { getImage } = provider;
      provider.getImage = async (...request) => {
        const node = await getImage(...request);
        return node.source ? { ...node, source: { ...node.source, throttled: true, maxConcurrent: 3 } } : node;
      };
    }
    street = new Viewer({ container: 'street', provider, ui: 'none', restPitch: 0, ...options });
    street.on('navigate', ({ phase, to, cause }) => phase === 'start' && moves.push({ to, cause, ms: performance.now() }));
    street.on('sceneclick', ({ targetImageId }) => log.push(`press ${targetImageId}`));
    street.on('overlayclick', ({ overlayId }) => log.push(`overlay ${overlayId}`));
    street.on('playback', ({ state, buffering }) => log.push(`playback ${state}${buffering ? ' buffering' : ''}`));
    street.on('navigate', ({ phase, to, error }) => log.push(`navigate ${phase} ${to}${error ? ` ${error.code}` : ''}`));
    street.on('image', ({ image }) => log.push(`image ${image.id}`));
    street.on('links', ({ imageId }) => log.push(`links ${imageId}`));
    street.on('load', ({ imageId, stage, complete, limited }) => log.push(`load ${stage} ${imageId}${complete ? '' : ' incomplete'}${limited ? ' limited' : ''}`));
    street.on('error', ({ code }) => log.push(`error ${code}`));
  },

  /** The id of the image that a call leads to, or the code of its error. */
  moveTo: (id: string): Promise<string> => street.moveTo(id).then(({ id }) => id, (error: ViewerError) => error.code),
  step: (direction: StepDirection): Promise<string | undefined> =>
    street.step(direction).then((image) => image?.id, (error: ViewerError) => error.code),

  async stepAndLeave(direction: StepDirection): Promise<string | undefined> {
    const control = new AbortController();
    const stop = street.on('image', () => control.abort());
    const left = await street.step(direction, { signal: control.signal }).then((image) => image?.id, (error: ViewerError) => error.code);
    stop();
    return left;
  },

  turn: (view: ViewTarget): Promise<void> => street.setView(view),
  play: (speed: 1 | 2 | 4): void => street.play({ speed }),
  pause: (): void => street.pause(),
  spot: (lngLat: LngLat): ScreenPoint | null => street.project({ space: 'geo', lngLat, alt: 0 }),
  onPicture: ([u, v]: readonly [u: number, v: number]): ScreenPoint | null => street.project({ space: 'image', u, v }),
  marker(id: string): ScreenPoint | null {
    const { stage } = inside();
    const { width, height } = street.getView();
    for (let y = height - 5; y > 0; y -= 10) {
      for (let x = 5; x < width; x += 10) {
        const item = stage.hitTest(x, y)?.item;
        if (item && 'bearing' in item && item.id === id) return { x: x + 5, y: y - 5 };
      }
    }
    return null;
  },

  /** The middle of the arrows, in every frame of a step. */
  async arrows(direction: StepDirection): Promise<ScreenPoint[]> {
    const { renderer, stage } = inside();
    const seen: ScreenPoint[] = [];
    const stop = renderer.onFrame(({ view: { width, height } }) => {
      const on: ScreenPoint[] = [];
      for (let y = 4; y < height; y += 8) {
        for (let x = 4; x < width; x += 8) {
          const item = stage.hitTest(x, y)?.item;
          if (item && 'bearing' in item) on.push({ x, y });
        }
      }
      const mean = (axis: 'x' | 'y'): number => on.reduce((sum, point) => sum + point[axis], 0) / on.length;
      if (on.length) seen.push({ x: mean('x'), y: mean('y') });
    });
    renderer.invalidate();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await street.step(direction);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    stop();
    return seen;
  },

  box: (id: string, box: Detection['box']): void => void street.addOverlay(new Box({ id, box, label: id })),

  /** For every frame on the way: the pixel of the picture at the point, and the ink of the overlays around it. */
  async follow([u, v]: readonly [u: number, v: number], view: ViewTarget, duration: number): Promise<{ picture: number[]; ink: number; beside: number; bearing: number }[]> {
    const { renderer, stage } = inside();
    const seen: { picture: number[]; ink: number; beside: number; bearing: number }[] = [];
    const stop = renderer.onFrame(({ view: { width, bearing } }) => {
      const at = street.project({ space: 'image', u, v });
      const overlay = stage.element.querySelector('canvas');
      if (!at || !overlay) return;
      const scale = renderer.canvas.width / width;
      const [x, y] = [Math.round(at.x * scale), Math.round(at.y * scale)];
      const drawn = copyOf(overlay);
      const inkAt = (left: number): number => Math.max(...drawn.getImageData(left - 2, y - 2, 5, 5).data.filter((_, i) => i % 4 === 3));
      seen.push({ picture: [...copyOf(renderer.canvas).getImageData(x, y, 1, 1).data], ink: inkAt(x), beside: inkAt(x - 14), bearing });
    });
    const from = street.getView();
    await street.setView(view, { duration });
    while (new Set(seen.map(({ bearing }) => bearing.toFixed(2))).size < 5) {
      await street.setView(from, { duration });
      await street.setView(view, { duration });
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    stop();
    return seen;
  },

  state: () => ({
    image: street.getImage(),
    shown: street.core.getImage()?.id,
    links: street.getLinks(),
    view: street.getView(),
    markers: street.element.shadowRoot!.querySelectorAll('[part=stage] button').length,
  }),

  async until(line: string, from = 0): Promise<void> {
    while (!log.slice(from).includes(line)) await new Promise((resolve) => setTimeout(resolve, 20));
  },

  /** In the frame that is drawn next, at places given from 0 to 1. */
  async pixels(places: readonly (readonly [x: number, y: number])[]): Promise<number[][]> {
    const { renderer } = inside();
    const copy = await new Promise<CanvasRenderingContext2D>((resolve) => {
      const stop = renderer.onFrame(() => {
        stop();
        resolve(copyOf(renderer.canvas));
      });
      renderer.invalidate();
    });
    const { width, height } = copy.canvas;
    return places.map(([x, y]) => [...copy.getImageData(Math.floor(x * width), Math.floor(y * height), 1, 1).data]);
  },

  destroy: (): void => street.destroy(),
};

declare global {
  interface Window {
    walk: typeof walk;
  }
}
window.walk = walk;
