import type { Viewer as ViewerType, ViewerOptions } from '../../../../src/types/index.ts';
import { Viewer } from '../../../../src/viewer/viewer.ts';
import { MockViewer } from '../../../helpers/mock-viewer.ts';
import { mockProvider, townWorld } from '../../../helpers/mock-world.ts';
import type { MockWorld } from '../../../helpers/mock-world.ts';
import type { TownSequenceName } from '../../../fixtures/town.ts';
import { SCRIPTS } from '../../../unit/viewer/behaviour.ts';

export async function runScript(name: string, kind: 'real' | 'mock'): Promise<unknown> {
  const viewers: ViewerType[] = [];
  // Not throttled, so that both viewers move at full speed.
  const world = (sequences?: TownSequenceName[]): MockWorld =>
    townWorld({ sequences, amend: (node) => ({ ...node, source: { ...node.source!, throttled: false, maxConcurrent: 6 } }) });
  const result = await SCRIPTS[name]!({
    open(options: ViewerOptions = {}) {
      const all: ViewerOptions = { container: 'photo', ui: 'none', deviceClass: 'high', provider: mockProvider(world()), ...options };
      const viewer = kind === 'real' ? new Viewer(all) : new MockViewer(all);
      viewers.push(viewer);
      return viewer;
    },
    part: (part) => mockProvider(world([part])),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
  for (const viewer of viewers) viewer.destroy();
  return JSON.parse(JSON.stringify(result ?? null));
}

declare global {
  interface Window {
    runScript: typeof runScript;
  }
}
window.runScript = runScript;
