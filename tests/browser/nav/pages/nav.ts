import { CoreViewer, internals } from '../../../../src/core/viewer.ts';
import { mapilio } from '../../../../src/data/mapilio/provider.ts';
import { staticProvider } from '../../../../src/data/static/provider.ts';
import { createNavigator } from '../../../../src/nav/controller.ts';
import type { Navigator, NavHost } from '../../../../src/nav/internal.ts';
import type { ImageNode, NavigateEvent, SceneClickEvent, StaticItem, ViewerError, ViewerEventMap, ViewerOptions } from '../../../../src/types/index.ts';

const log: { ms: number; text: string }[] = [];
const note = (text: string): number => log.push({ ms: performance.now(), text });

let core: CoreViewer;
let nav: Navigator;

export const bench = {
  log,
  get core() {
    return core;
  },
  get nav() {
    return nav;
  },

  /** `items`: own pictures in place of those of the town. */
  open(options: ViewerOptions = {}, throttled = false, items?: StaticItem[]): void {
    core = new CoreViewer({ container: 'photo', deviceClass: 'high' });
    const { loader, onPair } = internals(core);
    const provider = items ? staticProvider({ items }) : mapilio({
      tileUrl: 'https://geo.example.invalid/map/{x}/{y}/{z}',
      wfsUrl: 'https://geo.example.invalid/mapilio/ows',
      imageHost: 'https://cdn.example.invalid',
    });
    const { getImage } = provider;
    if (!items) provider.getImage = async (...args) => {
      const node = await getImage(...args);
      return { ...node, source: { ...node.source!, throttled, maxConcurrent: throttled ? 3 : 6 } };
    };
    const host: NavHost = {
      window,
      show: (node, rest) => core.show(node, rest),
      getImage: () => core.getImage(),
      preload: (node, rest) => core.preload(node, rest),
      getView: () => core.getView(),
      asleep: () => undefined,
      room: () => [Infinity, 3],
      getPlace: () => 10,
      setGroundMarkers() {},
      setGroundCursor() {},
      setBusy: (busy) => loader.holdTiles(busy),
      format: (key) => key,
      distance: (metres) => `${Math.round(metres)} m`,
      stayed() {},
      lost() {},
      emit<K extends keyof ViewerEventMap>(type: K, event: ViewerEventMap[K]) {
        const { phase, to, image, state, code, targetImageId } = event as unknown as NavigateEvent & { image: ImageNode; state: string; targetImageId: string } & ViewerError;
        note([type, phase ?? state ?? code ?? targetImageId, to ?? image?.id].filter((part) => part !== undefined).join(' '));
      },
    };
    nav = createNavigator(host, provider, options);
    core.on('view', () => nav.viewChanged());
    core.on('sceneclick', (event) => nav.press(event));
    onPair(() => nav.dropPress());
    core.on('error', ({ code }) => note(`error ${code}`));
    core.on('load', ({ stage, imageId }) => note(`load ${stage} ${imageId}`));
  },

  press(bearing: number, pitch: number): void {
    const { width, height } = core.getView();
    nav.press({ ...core.unproject({ x: width / 2, y: height / 2 })!, bearing, pitch, point: { x: 10, y: 10 }, pointerType: 'mouse' } satisfies SceneClickEvent);
  },

  async until(text: string): Promise<void> {
    while (!log.some((entry) => entry.text === text)) await bench.wait(20);
  },

  wait: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)),
};

declare global {
  interface Window {
    navBench: typeof bench;
  }
}
window.navBench = bench;
