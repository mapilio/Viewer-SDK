import { createNavigator } from '../../../src/nav/controller.ts';
import { bindGraph } from '../../../src/nav/graph.ts';
import type { ClientGraph, Navigator } from '../../../src/nav/internal.ts';
import { viewerError } from '../../../src/shared/errors.ts';
import type { ImageNode, ImageryProvider, ImageStub, NavLink, ProviderNode, ViewerOptions } from '../../../src/types/index.ts';
import { FakeHost, settle } from './host.ts';
import { graphFrom, secondsAfter, stub } from './world.ts';

export const east = Array.from({ length: 30 }, (_, i) => stub(`e${i}`, i * 10 - 150, 0, { sequenceId: 'e', capturedAt: secondsAfter(i) }));

type WholeNode = ProviderNode & Pick<ImageNode, 'camera' | 'source'>;

export const nodeOf = ({ id, lngLat, capturedAt, sequenceId }: ImageStub, pose: Partial<ProviderNode['pose']> = {}): WholeNode => ({
  id,
  lngLat,
  capturedAt,
  capturedAtBasis: 'utc',
  camera: { projection: 'equirectangular', width: 8000, height: 4000 },
  pose: {
    bearing: 90,
    bearingSource: 'travel',
    travelBearing: 90,
    mountOffset: 0,
    pitch: 0,
    roll: 0,
    cameraHeight: 2,
    cameraHeightSource: 'assumed',
    hiddenBelow: 0,
    hiddenBelowSource: 'assumed',
    grade: 'D',
    ...pose,
  },
  source: { key: id, width: 8000, height: 4000, levels: [] },
  sequence: { id: sequenceId! },
});

export const toward = (imageId: string, bearing: number, kind: NavLink['kind'] = 'branch'): NavLink => ({
  imageId,
  kind,
  bearing,
  distance: 9,
  projection: 'equirectangular',
  capturedAt: null,
});

export const capabilities = {
  links: 'client',
  alternates: 'client',
  nearest: false,
  sequences: false,
  detections: false,
  coverage: false,
  poseQuality: true,
  imageTiles: false,
  report: false,
  blur: false,
  batchSize: 1,
  maxRadius: 25,
  headingSemantics: 'unknown',
} as const;

export interface Setup {
  graph: ClientGraph;
  host: FakeHost;
  nav: Navigator;
}

export interface Extras {
  graph?: ClientGraph;
  bound?: boolean;
  options?: ViewerOptions;
}

export function setup(stubs: ImageStub[], overrides: Partial<ImageryProvider> = {}, { graph = graphFrom(stubs), bound = true, options = {} }: Extras = {}): Setup {
  const provider: ImageryProvider = {
    name: 'line',
    attribution: '',
    capabilities,
    async getImage(id) {
      const found = stubs.find((item) => item.id === id);
      if (!found) throw viewerError('image_not_found', undefined, { imageId: id });
      return nodeOf(found);
    },
    getNear: async (center, radius) => graph.near(center, radius),
    getLinks: async (id) => graph.links(id)!,
    ...overrides,
  };
  if (bound) bindGraph(provider, graph);
  const host = new FakeHost();
  return { graph, host, nav: createNavigator(host, provider, options) };
}

export async function at(id: string, ...rest: Parameters<typeof setup>): Promise<Setup> {
  const made = setup(...rest);
  await made.nav.moveTo(id);
  await settle();
  return made;
}
