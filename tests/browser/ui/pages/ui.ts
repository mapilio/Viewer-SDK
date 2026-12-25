import { en } from '../../../../src/locales/en.ts';
import { tr } from '../../../../src/locales/tr.ts';
import type { LinkRequest, Strings, ViewerOptions, ViewerUpdatableOptions } from '../../../../src/types/index.ts';
import { mountUi } from '../../../../src/ui/ui.ts';
import { MockViewer } from '../../../helpers/mock-viewer.ts';
import type { MockSetup } from '../../../helpers/mock-viewer.ts';
import { mockProvider, townWorld } from '../../../helpers/mock-world.ts';

export interface Scene extends MockSetup {
  photo?: 'white' | 'black';
  credited?: boolean;
  nameless?: boolean;
  detections?: boolean;
  blur?: boolean;
  turkish?: boolean;
  long?: boolean;
  slots?: boolean;
  dir?: string;
}

const provider = ({ credited, nameless, detections, blur }: Scene) => {
  const world = townWorld(
    credited
      ? { amend: (node) => ({ ...node, contributor: { name: 'Ada Example', url: 'https://people.example.invalid/ada' }, license: { name: 'CC BY-SA 4.0', url: 'https://licence.example.invalid/by-sa' } }) }
      : nameless
        ? { amend: (node) => ({ ...node, capturedAt: null }) }
        : {},
  );
  const base = mockProvider(world);
  return mockProvider(world, {
    ...(nameless && { attribution: '' }),
    ...(credited && { permalink: () => 'https://photos.example.invalid/1' }),
    capabilities: { ...base.capabilities, detections: !!detections, blur: !!blur },
    ...(detections && { getDetections: async () => [] }),
    ...(blur && { requestBlur: () => new Promise<void>((resolve, reject) => (bench.answer = { resolve, reject })) }),
  });
};

export const bench = {
  viewer: null as unknown as MockViewer,
  ui: null as unknown as ReturnType<typeof mountUi>,
  links: [] as LinkRequest[],
  answer: null as { resolve(): void; reject(error: Error): void } | null,

  open(options: ViewerOptions = {}, scene: Scene = {}): void {
    const { photo = 'white', slots, dir, turkish, long, ...setup } = scene;
    document.documentElement.dir = dir ?? '';
    const longer = (): Partial<Strings> => Object.fromEntries(Object.entries(en).map(([key, text]) => [key, `${text} ${'mnopqrst'.repeat(3).slice(0, Math.ceil(text.length / 3))}`]));
    const all: ViewerOptions = {
      image: '900000012',
      container: 'photo',
      provider: provider(scene),
      onLink: (link) => bench.links.push(link),
      ...(turkish && { locale: 'tr', strings: tr }),
      ...(long && { strings: longer() }),
      ...options,
    };
    const viewer = new MockViewer(all, setup);
    bench.viewer = viewer;
    viewer.element.classList.add(photo);
    if (slots) {
      for (const slot of ['top-start', 'top-end', 'close', 'bottom-start', 'bottom-end']) {
        const button = document.createElement('button');
        button.slot = slot;
        button.textContent = `Host ${slot}`;
        viewer.element.append(button);
      }
    }
    bench.ui = mountUi(viewer, viewer.element.shadowRoot!, all, viewer.mock.uiHost);
    new ResizeObserver(() => viewer.resize()).observe(viewer.element);
  },

  set(options: ViewerUpdatableOptions): void {
    bench.viewer.setOptions(options);
    bench.ui.update(options);
  },
};

window.uiBench = bench;
