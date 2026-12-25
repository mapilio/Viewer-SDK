import { placeInCells } from '../nav/cells.ts';
import { bindGraph, createClientGraph } from '../nav/graph.ts';
import { checkId } from '../nav/target.ts';
import { wrap360 } from '../shared/angles.ts';
import { metresBetween } from '../shared/local.ts';
import { Lru } from '../shared/lru.ts';
import type { ImageId, ImageryProvider, ImageStub, ProviderNode, RequestOptions } from '../types/index.ts';
import { CELL_ZOOM, createCells } from './cells.ts';
import { NODES } from './common.ts';
import { joinPoints } from './points.ts';
import { type Scope, Shared } from './request.ts';
import { tileToLngLat } from './tilemath.ts';

const OPTIONAL = [
  'getImages',
  'getSequence',
  'findNearest',
  'getDetections',
  'resolve',
  'coverage',
  'reportUrl',
  'requestBlur',
  'permalink',
  'transformRequest',
] as const;

/**
 * Adds getLinks(), worked out in the browser, to a provider that only knows which images are near a
 * place, and fills pose.travelBearing from the track.
 */
export function withClientGraph(provider: ImageryProvider): ImageryProvider;
export function withClientGraph(provider: ImageryProvider, scope: Scope = globalThis): ImageryProvider {
  if (provider.getLinks) return provider;
  const { name, attribution, capabilities } = provider;
  const { maxRadius, headingSemantics } = capabilities;
  const graph = createClientGraph();
  const shared = new Shared();
  const nodes = new Lru<ImageId, ProviderNode>({ max: NODES });

  const cells = createCells(graph, scope, shared, {
    async load({ x, y }, options) {
      const at = (u: number, v: number): [number, number] => tileToLngLat(CELL_ZOOM, x, y, u, v, 1);
      const radius = metresBetween(at(0, 0), at(1, 1)) / 2;
      // A centimetre more, for the corners.
      const margin = 0.01;
      // One circle around the cell, or one around each of n × n parts where the provider does not reach that far.
      const n = Math.ceil(radius / (maxRadius - margin)) || 1;
      const parts = Array.from({ length: n }, (_, i) => (i + 0.5) / n);
      const answers = await Promise.all(parts.flatMap((v) => parts.map((u) => provider.getNear(at(u, v), radius / n + margin, options))));
      const inside = new Map<ImageId, ImageStub>();
      for (const stub of answers.flat()) {
        const [tx, ty] = placeInCells(stub.lngLat);
        if (Math.floor(tx) === x && Math.floor(ty) === y) inside.set(stub.id, stub);
      }
      return joinPoints(null, [...inside.values()]);
    },
  });

  /** Hands a call on. Whoever waits when the provider is destroyed is told. */
  const ask = <T>(options: RequestOptions, call: (options: RequestOptions) => Promise<T>): Promise<T> =>
    shared.join({}, options.signal, async (signal) => call({ ...options, signal }));

  const find = async (given: ImageId, options: RequestOptions): Promise<ProviderNode> => {
    const id = checkId(given);
    const node = nodes.get(id) ?? (await ask(options, (request) => provider.getImage(id, request)));
    nodes.set(id, node);
    return node;
  };

  const stubOf = ({ id, lngLat, sequence, capturedAt, camera, projection, contributor }: ProviderNode): ImageStub => ({
    id,
    lngLat,
    sequenceId: sequence?.id ?? null,
    frame: sequence?.frame,
    capturedAt,
    // Nodes of pictures whose size is not known have no camera.
    projection: camera?.projection ?? projection ?? 'perspective',
    heading: null,
    contributorId: contributor?.id,
  });

  /** The pose is as good as what is loaded around the image. Asking again later costs no request. */
  const getImage = async (id: ImageId, options: RequestOptions = {}): Promise<ProviderNode> => {
    const node = await find(id, options);
    const { pose } = node;
    if (options.priority === 'high') cells.use(node.lngLat);
    const travelBearing = pose.travelBearing ?? graph.track(node.id, headingSemantics === 'image');
    return {
      ...node,
      pose: {
        ...pose,
        travelBearing,
        ...(pose.bearing === null &&
          travelBearing !== null && { bearing: wrap360(travelBearing - pose.mountOffset), bearingSource: 'travel' }),
      },
    };
  };

  const wrapped: ImageryProvider = {
    name,
    attribution,
    capabilities: { ...capabilities, links: 'client', alternates: 'client' },
    getImage,
    getNear: (center, radius, options = {}) => ask(options, (request) => provider.getNear(center, radius, request)),
    async getLinks(id, options = {}) {
      return cells.links(stubOf(await find(id, options)), options);
    },
    destroy() {
      shared.end();
      nodes.clear();
      cells.destroy();
      provider.destroy?.();
    },
  };
  // One by one, because the methods of a class are not copied by a spread.
  for (const key of OPTIONAL) {
    const method = provider[key] as ((...args: unknown[]) => unknown) | undefined;
    if (method) Object.assign(wrapped, { [key]: method.bind(provider) });
  }
  bindGraph(wrapped, graph);
  return wrapped;
}
