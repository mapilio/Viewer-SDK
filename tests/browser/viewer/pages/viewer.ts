import { internals } from '../../../../src/core/viewer.ts';
import type { CoreViewer } from '../../../../src/core/viewer.ts';
import { mapilio } from '../../../../src/data/mapilio/provider.ts';
import { DetectionsLayer } from '../../../../src/overlays/detections.ts';
import { staticProvider } from '../../../../src/data/static/provider.ts';
import type { ImageryProvider, NavigateEvent, StaticItem, Viewer as ViewerType, ViewerEventMap, ViewerOptions } from '../../../../src/types/index.ts';
import type { UiHost } from '../../../../src/ui/internal.ts';
import { Viewer } from '../../../../src/viewer/viewer.ts';

const HOSTS = {
  tileUrl: 'https://geo.example.invalid/map/{x}/{y}/{z}',
  wfsUrl: 'https://geo.example.invalid/mapilio/ows',
  legacyApiUrl: 'https://end.example.invalid',
  imageHost: 'https://cdn.example.invalid',
};

const EVENTS: readonly (keyof ViewerEventMap)[] = [
  'ready', 'load', 'image', 'sequence', 'view', 'links', 'alternates', 'navigate', 'playback', 'quality', 'sceneclick', 'overlayclick', 'gesturehint', 'fullscreen',
  'motion', 'resize', 'renderer', 'error', 'destroy',
];

export interface Entry {
  type: keyof ViewerEventMap;
  text: string;
  event: unknown;
}

function lineOf(type: keyof ViewerEventMap, event: ViewerEventMap[keyof ViewerEventMap]): string {
  const { phase, to, cause, error, image, state, buffering, stage, imageId, code, targetImageId, active, mode, quality, hd } = event as unknown as NavigateEvent &
    Record<'image' | 'state' | 'buffering' | 'stage' | 'imageId' | 'code' | 'targetImageId' | 'active' | 'mode' | 'quality' | 'hd', any>;
  const words = {
    navigate: [phase, to, cause, error?.code],
    image: [image?.id],
    load: [stage, imageId],
    links: [imageId],
    alternates: [imageId],
    playback: [state, buffering && 'buffering'],
    quality: [quality, hd ? 'hd' : 'sd'],
    sceneclick: [String(targetImageId)],
    fullscreen: [active ? 'on' : 'off', mode],
    motion: [active ? 'on' : 'off'],
    renderer: [state],
    error: [code],
  }[type as string];
  return [type, ...(words ?? [])].filter(Boolean).join(' ');
}

export const bench = {
  Viewer,
  DetectionsLayer,
  mapilio: (): ImageryProvider => mapilio(HOSTS),
  staticProvider,
  viewer: null as unknown as ViewerType,
  log: [] as Entry[],

  open(options: ViewerOptions & { items?: StaticItem[] } = {}): ViewerType {
    const { items, ...rest } = options;
    const provider = items ? staticProvider({ items }) : mapilio(HOSTS);
    const viewer = new Viewer({ ...(!rest.host && { container: 'photo' }), provider, deviceClass: 'high', ui: 'none', ...rest });
    bench.viewer = viewer;
    const log: Entry[] = (bench.log = []);
    for (const type of EVENTS) viewer.on(type, (event) => log.push({ type, text: lineOf(type, event), event }));
    return viewer;
  },

  lines: (from = 0, ...leave: string[]): string[] => bench.log.slice(from).filter(({ type }) => !['view', 'resize', ...leave].includes(type)).map(({ text }) => text),

  async until(text: string, from = 0): Promise<void> {
    while (!bench.log.slice(from).some((entry) => entry.text === text)) await bench.wait(10);
  },

  links: async (): Promise<void> => {
    while (!bench.viewer.getLinks()?.length) await bench.wait(10);
  },

  wait: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)),

  spoken: (): string => internals(bench.viewer.core as CoreViewer).stage.element.querySelector('[role=status]')?.textContent ?? '',

  async press(id: string): Promise<void> {
    const { stage } = bench.internals();
    const find = (): boolean => {
      const { width, height } = bench.viewer.getView();
      for (let y = height - 5; y > 0; y -= 10) {
        for (let x = 5; x < width; x += 10) {
          const item = stage.hitTest(x, y)?.item;
          if (item && 'bearing' in item && item.id === id) return press(x, y);
        }
      }
      return false;
    };
    const press = (clientX: number, clientY: number): boolean => {
      for (const type of ['pointerdown', 'pointerup']) {
        stage.element.dispatchEvent(new PointerEvent(type, { clientX, clientY, pointerId: 1, isPrimary: true, bubbles: true, composed: true, pointerType: 'mouse', button: 0, buttons: type === 'pointerdown' ? 1 : 0 }));
      }
      return true;
    };
    while (!find()) await bench.wait(20);
  },

  /** Destroys a viewer from inside one of its events. */
  async dieAt(text: string): Promise<void> {
    const viewer = bench.open({ image: 900000005 });
    for (const type of EVENTS) viewer.on(type, (event) => lineOf(type, event).startsWith(text) && viewer.destroy());
    await bench.until('destroy');
  },

  label: () => bench.internals().stage.element.getAttribute('aria-label'),
  description: () => bench.internals().stage.element.querySelector('[role=img]')?.getAttribute('aria-label') ?? '',
  uiHost: (): UiHost => (bench.viewer as unknown as { _uiHost(): UiHost })._uiHost(),

  internals: () => internals(bench.viewer.core as CoreViewer),
};

declare global {
  interface Window {
    viewerBench: typeof bench;
  }
}
window.viewerBench = bench;
