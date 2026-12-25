import { defineElement, MapilioViewerElement } from '../../../../src/element/element.ts';
import { viewerError } from '../../../../src/shared/errors.ts';
import { OPTIONS } from '../../../../src/shared/optionnames.ts';
import type { MapilioViewerElement as ElementType } from '../../../../src/types/index.ts';
import { sequence } from '../../../fixtures/town.ts';
import { mockProvider } from '../../../helpers/mock-world.ts';
import type { Viewer } from '../viewer.ts';
import { control, pause, viewers } from '../viewer.ts';

const drive = sequence('main-east');

const bench = {
  define: defineElement,
  Class: MapilioViewerElement,
  options: OPTIONS,
  viewers,
  ids: drive.points.map(({ id }) => String(id)),
  sequenceId: drive.id,
  provider: mockProvider(),
  refuse: (refuse: boolean) => void (control.refusal = refuse ? viewerError('invalid_options', 'Refused') : null),
  task: () => pause(),
  get first() {
    return document.querySelector<ElementType>('#first')!;
  },
  viewer: (element: ElementType) => element.viewer as Viewer,
  create(attributes: Record<string, string> = {}): ElementType {
    const element = document.createElement('mapilio-viewer') as ElementType;
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    return element;
  },
};

declare global {
  interface Window {
    elementBench: typeof bench;
  }
}

window.elementBench = bench;
