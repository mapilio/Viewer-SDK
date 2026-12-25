import { attachMap } from '../../../../src/map/adapter.ts';
import { mapilio } from '../../../../src/data/mapilio/provider.ts';
import { Viewer } from '../../../../src/viewer/viewer.ts';
import { FakeMap } from '../../../unit/map/fake-map.ts';

declare global {
  interface Window {
    mapBench: { attachMap: typeof attachMap; FakeMap: typeof FakeMap; mapilio: typeof mapilio; Viewer: typeof Viewer };
  }
}

window.mapBench = { attachMap, FakeMap, mapilio, Viewer };
