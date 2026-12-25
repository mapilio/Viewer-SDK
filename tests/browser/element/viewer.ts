// The mock viewer, or the default one with the controls of the mock. `viewers` has every viewer the page has made, and
// setting `refusal` makes the next constructor throw it.

import type { ViewerError, ViewerOptions } from '../../../src/types/index.ts';
import { MockViewer } from '../../helpers/mock-viewer.ts';
import { mockProvider } from '../../helpers/mock-world.ts';
import { RealViewer } from '../../helpers/real-viewer.ts';

/** The bundle says which. */
declare const REAL_VIEWER: boolean;

export const viewers: Viewer[] = [];

export const control: { refusal: ViewerError | null } = { refusal: null };

const Base = (REAL_VIEWER ? RealViewer : MockViewer) as typeof MockViewer;

export class Viewer extends Base {
  readonly given: ViewerOptions;

  constructor(options: ViewerOptions) {
    if (control.refusal) throw control.refusal;
    super({ ...options, provider: options.provider ?? mockProvider() });
    this.given = options;
    const slot = document.createElement('slot');
    slot.name = 'top-start';
    this.element.shadowRoot!.append(slot);
    viewers.push(this);
  }
}

/** A pause of the page, and longer where a viewer is at work that would be done by then as a mock. */
export async function pause(ms = 30): Promise<void> {
  const wait = (time: number): Promise<void> => new Promise((done) => setTimeout(done, time));
  await wait(ms);
  if (!REAL_VIEWER) return;
  const isBusy = (): boolean => viewers.some(({ mock }) => (mock as unknown as { busy: boolean }).busy);
  for (const end = performance.now() + 10_000; isBusy() && performance.now() < end; ) await wait(5);
}
