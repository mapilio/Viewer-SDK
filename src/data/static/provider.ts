import { graphOf } from '../../nav/graph.ts';
import { linkSequence } from '../../nav/nav2.ts';
import { viewerError } from '../../shared/errors.ts';
import { bearingBetween, metresBetween } from '../../shared/local.ts';
import type { GeoJsonObject, ImageId, ImageryProvider, ImageStub, LngLat, NavLink, ProviderNode, RequestOptions, StaticItem, StaticOptions } from '../../types/index.ts';
import { CAPABILITIES } from '../common.ts';
import { isPanorama } from '../node.ts';
import { withClientGraph } from '../provider.ts';
import { createSend, type Scope, Shared } from '../request.ts';
import { basisOf, bearingOf, cameraOf, hookFor, nearestOf, poseOf, within, type Wrap } from './stated.ts';

interface Sequence {
  /** In order. */
  frames: ImageStub[];
  /** Directions of travel, worked out when somebody asks for the first one. */
  tracks?: Map<ImageId, number | null>;
}

interface Entry {
  item: StaticItem;
  stub: ImageStub;
  sequence?: Sequence;
}

/** The list once it has been read. */
interface Index {
  entries: Map<ImageId, Entry>;
  stubs: ImageStub[];
  sequences: Map<string, Sequence>;
  tiled: boolean;
}

const REACH = 1000;

const isPosition = (place: unknown): place is LngLat =>
  Array.isArray(place) && Number.isFinite(place[0]) && Number.isFinite(place[1]) && Math.abs(place[1]) <= 90;

/** What a list holds, or null when it is not one. */
function listOf(data: unknown): Partial<StaticItem>[] | null {
  if (Array.isArray(data)) return data;
  const { type, features } = (data ?? {}) as Partial<GeoJsonObject>;
  if (type !== 'FeatureCollection' || !Array.isArray(features)) return null;
  return features.map((feature) => {
    const { id, geometry, properties } = feature ?? {};
    const lngLat = geometry?.type === 'Point' ? geometry.coordinates : null;
    return { ...properties, id: properties?.id ?? id, lngLat } as Partial<StaticItem>;
  });
}

const numberOf = (value: unknown): number | undefined => (Number.isFinite(value) ? (value as number) : undefined);
const sizeOf = (value: unknown): number | undefined => (numberOf(value)! > 0 ? (value as number) : undefined);

/**
 * A member of a list, or null when it is no picture at a place. Lists come out of exports and tables, which write
 * nested values as text for example. What cannot be used counts as not given.
 */
function itemOf(member: unknown): StaticItem | null {
  const item = (member ?? {}) as StaticItem;
  const { id, lngLat, url, links, capturedAt } = item;
  const source = Array.isArray(item.source?.levels) && item.source.levels.every((level) => level?.url) ? item.source : undefined;
  if (!(Number.isSafeInteger(id) || (id && typeof id === 'string')) || !isPosition(lngLat) || !(source || (url && typeof url === 'string'))) return null;
  return {
    ...item,
    source,
    width: sizeOf(item.width),
    height: sizeOf(item.height),
    cameraHeight: sizeOf(item.cameraHeight),
    pitch: numberOf(item.pitch),
    roll: numberOf(item.roll),
    grade: ['A', 'B', 'C', 'D'].includes(item.grade!) ? item.grade : undefined,
    frame: numberOf(item.frame),
    capturedAt: typeof capturedAt === 'string' ? capturedAt : undefined,
    links: Array.isArray(links) ? links.filter((link) => link?.imageId !== undefined) : undefined,
  };
}

/** Reads a list. A collection may hold other things as well, which are left out. */
function indexOf(data: unknown, files: Set<string>): Index | null {
  const list = listOf(data);
  if (!list) return null;
  const entries = new Map<ImageId, Entry>();
  const sequences = new Map<string, Sequence>();
  let tiled = false;
  for (const raw of list) {
    const item = itemOf(raw);
    if (!item) continue;
    const { id, lngLat, url, previewUrl, source, sequenceId = null, capturedAt = null, frame, hfov } = item;
    const { width, height } = source ?? item;
    const stub: ImageStub = {
      id: String(id),
      lngLat: [lngLat[0], lngLat[1]],
      sequenceId: sequenceId === null ? null : String(sequenceId),
      frame,
      capturedAt,
      projection: item.projection ?? (isPanorama(`${width}x${height}`, hfov) ? 'equirectangular' : 'perspective'),
      heading: bearingOf(item.bearing),
      raw,
    };
    entries.set(stub.id, { item, stub });
    if (source) tiled ||= source.levels.some(({ tileWidth }) => tileWidth);
    else for (const file of [url, previewUrl]) if (file) files.add(file);
  }
  for (const entry of entries.values()) {
    const { sequenceId } = entry.stub;
    if (sequenceId === null) continue;
    entry.sequence = sequences.get(sequenceId) ?? { frames: [] };
    entry.sequence.frames.push(entry.stub);
    sequences.set(sequenceId, entry.sequence);
  }
  for (const { frames } of sequences.values()) {
    if (frames.every(({ frame }) => Number.isFinite(frame))) frames.sort((a, b) => a.frame! - b.frame!);
    // The graph has to come to the order of the list as well.
    else frames.forEach((stub, i) => (stub.frame = i));
  }
  return { entries, stubs: [...entries.values()].map(({ stub }) => stub), sequences, tiled };
}

/** The direction of travel by the same rule as in the graph, which would have to load the surroundings first. */
function trackOf({ stub, sequence }: Entry): number | null {
  if (!sequence) return null;
  sequence.tracks ||= new Map(
    linkSequence(
      sequence.frames.map(({ id, lngLat }, ord) => ({ id, lngLat, ord, seq: '', t: 0, pano: true })),
      { distance: (a, b) => metresBetween(a.lngLat, b.lngLat), bearing: (a, b) => bearingBetween(a.lngLat, b.lngLat) },
    ).map(({ p, track }) => [p.id, track]),
  );
  return sequence.tracks.get(stub.id)!;
}

/** Without a size there is no camera yet: it is made once the file is decoded. */
function toNode(entry: Entry, credentials: RequestCredentials): ProviderNode {
  const { item, stub } = entry;
  const { id, lngLat, capturedAt, projection, sequenceId, frame, heading } = stub;
  const { source, url, previewUrl, hfov, pitch = 0, roll = 0, grade = null, attribution, license, description } = item;
  const { width, height } = source ?? item;
  const panorama = projection === 'equirectangular';
  return {
    id,
    lngLat,
    capturedAt,
    capturedAtBasis: basisOf(capturedAt),
    ...(source ? { source: { credentials, ...source } } : { url }),
    ...(previewUrl && { previewUrl }),
    ...(width && height
      ? { camera: cameraOf(panorama, width, height, hfov, 'measured') }
      : { ...(item.projection && { projection }), ...(hfov && { hfov }) }),
    // Nobody has measured a direction that comes from the track.
    pose: { ...poseOf(heading, panorama, item.cameraHeight), travelBearing: trackOf(entry), pitch, roll, grade: heading === null ? null : grade },
    sequence: sequenceId === null ? null : { id: sequenceId, frame },
    ...(attribution && { attribution }),
    ...(license && { license }),
    ...(description && { description }),
    raw: stub.raw,
  };
}

/** Bring your own images, as a list or a GeoJSON file. */
export function staticProvider(options: StaticOptions): ImageryProvider;
export function staticProvider(options: StaticOptions, scope: Scope = globalThis): ImageryProvider {
  const { items, links = 'auto', attribution = '', credentials = 'same-origin', transformRequest } = options ?? ({} as StaticOptions);
  const files = new Set<string>();
  const send = createSend(scope, { credentials, transformRequest });
  const shared = new Shared();
  let index = typeof items === 'string' ? null : indexOf(items, files);

  const read = (request: RequestOptions = {}): Promise<Index> =>
    shared.join(files, request.signal, async (signal) => {
      if (!index && typeof items === 'string') {
        index = await send(items, 'data', { ...request, signal }, 'json', (data) => indexOf(data, files));
        provider.capabilities.imageTiles = !!index?.tiled;
      }
      if (!index) throw viewerError(typeof items === 'string' ? 'provider_error' : 'invalid_options', 'The items are neither a list nor a FeatureCollection');
      return index;
    });

  const source: ImageryProvider = {
    name: 'static',
    attribution,
    capabilities: { ...CAPABILITIES, batchSize: 1000, maxRadius: REACH, imageTiles: !!index?.tiled },
    transformRequest: hookFor({ credentials, transformRequest }, files),
    async getImage(id, request) {
      const entry = (await read(request)).entries.get(id);
      if (!entry) throw viewerError('image_not_found', undefined, { imageId: id });
      return toNode(entry, credentials);
    },
    getNear: async (center, radius, request) => within((await read(request)).stubs, center, Math.min(radius, REACH)),
    async getSequence(sequenceId, request) {
      return { sequenceId, frames: [...((await read(request)).sequences.get(sequenceId)?.frames ?? [])] };
    },
    destroy: () => shared.end(),
  };
  source.findNearest = nearestOf(source);

  const provider = (withClientGraph as Wrap)(source, scope);
  if (links === 'none') provider.capabilities.links = links;

  /** The links an item brings along; null where they have to be computed. */
  function own({ entries }: Index, { item, stub, sequence }: Entry): NavLink[] | null {
    const wanted = links === 'none' ? [] : (item.links ?? (links === 'items' ? [] : null));
    return (
      wanted &&
      wanted.flatMap(({ imageId, kind }) => {
        const to = entries.get(String(imageId))?.stub;
        if (!to) return [];
        const step = sequence && to.sequenceId === stub.sequenceId ? sequence.frames.indexOf(to) - sequence.frames.indexOf(stub) : 0;
        const { lngLat, projection, capturedAt, sequenceId } = to;
        return {
          imageId: to.id,
          kind: kind ?? (step === 1 ? 'next' : step === -1 ? 'prev' : 'branch'),
          bearing: bearingBetween(stub.lngLat, lngLat),
          distance: metresBetween(stub.lngLat, lngLat),
          projection,
          capturedAt,
          sequenceId,
        };
      })
    );
  }

  // The graph is what the viewer asks, so the links of the items go in there.
  const graph = graphOf(provider)!;
  const compute = graph.links;
  graph.links = (id) => {
    const answer = compute(id);
    const entry = index?.entries.get(id);
    const given = answer && entry && own(index!, entry);
    return given ? { ...answer, links: given } : answer;
  };

  const { getImage, getLinks } = provider;
  provider.getImage = async (id, request) => {
    // All there is to know is in memory, so the links can be there from the start.
    await getLinks!(id, request);
    return getImage(id, request);
  };
  provider.getImages = async (ids, request) => {
    const { entries } = await read(request);
    return Promise.all(ids.filter((id) => entries.has(String(id))).map((id) => getImage(id, request)));
  };
  return provider;
}
