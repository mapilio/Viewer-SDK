import { bindGraph, createClientGraph } from '../../nav/graph.ts';
import { pickNearest } from '../../nav/ground.ts';
import { classifyHeading } from '../../nav/heading.ts';
import { compareIds } from '../../nav/nav2.ts';
import { checkId } from '../../nav/target.ts';
import { clamp } from '../../shared/angles.ts';
import { viewerError } from '../../shared/errors.ts';
import { Lru } from '../../shared/lru.ts';
import type { BlurArea, ImageId, ImageNode, ImageryProvider, ImageStub, LngLat, MapilioOptions, MapilioRecord, RequestKind, RequestOptions } from '../../types/index.ts';
import { CELL_ZOOM, createCells } from '../cells.ts';
import { CAPABILITIES, NODES } from '../common.ts';
import { type Row, toNode, toStub } from '../node.ts';
import { runSliced } from '../points.ts';
import { createSend, type Scope, Shared } from '../request.ts';
import { poseOf } from './heading.ts';
import { LAYER, readCell } from './tiles.ts';
import { boxFilter, imageFilter, readRows, sequenceFilter, wfsUrl } from './wfs.ts';

const GEO = 'https://geo.mapilio.com/';

const IMAGE_ID = /^[1-9]\d{0,15}$/;
/** Not all sequence ids are UUIDs. */
const SEQUENCE_ID = /^[\w-]{1,64}$/;

/** For the people who look at reports, and for a program: as much as fits into the 2,000 characters of a report. */
function blurMessage(areas: readonly BlurArea[], page: string): string {
  const count = (kind: BlurArea['kind'], name: string): string => {
    const { length } = areas.filter((area) => area.kind === kind);
    return length ? `${length} ${name}${length > 1 ? 's' : ''}` : '';
  };
  return `Blur request: ${[count('face', 'face'), count('plate', 'number plate')].filter(Boolean).join(', ')}\n${page}\n${JSON.stringify({ blur: areas })}`;
}

const pageOf = ({ id }: Pick<ImageNode, 'id'>): string => `https://mapilio.com/app?pId=${id}`;

const fill = (template: string, values: Record<string, unknown>): string =>
  template.replace(/\{(\w+)\}/g, (_, name: string) => encodeURIComponent(String(values[name])));

/** The public images of Mapilio. */
export function mapilio(options?: MapilioOptions): ImageryProvider;
export function mapilio(options: MapilioOptions = {}, scope: Scope = globalThis): ImageryProvider {
  const {
    tileUrl = GEO + 'map/{x}/{y}/{z}',
    tileZoom = CELL_ZOOM,
    wfsUrl: wfs = GEO + 'mapilio/ows',
    legacyApiUrl = 'https://end.mapilio.com',
    reportUrl,
    imageHost,
    credentials,
    transformRequest,
  } = options;
  // The tiles have points from zoom 15.
  const zoom = clamp(Math.round(tileZoom) || CELL_ZOOM, 15, CELL_ZOOM);
  const report = !!reportUrl && /^https:/i.test(reportUrl);
  const { maxRadius } = CAPABILITIES;

  const graph = createClientGraph();
  const send = createSend(scope, options);
  const shared = new Shared();
  const rows = new Lru<ImageId, Row>({ max: NODES });
  const sequences = new Lru<string, ImageStub[]>({ max: 4 });

  /** All who ask for one address at a time share the request. */
  const get = <B, T>(url: string, kind: RequestKind, request: RequestOptions, body: 'json' | 'arrayBuffer', read: (body: B) => T): Promise<T> =>
    shared.join(url, request.signal, (signal) => send(url, kind, { ...request, signal }, body, read));
  const query = (filter: string, request: RequestOptions): Promise<Row[]> => get(wfsUrl(wfs, filter), 'data', request, 'json', readRows);

  const cells = createCells(graph, scope, shared, {
    async load({ x, y }, request, urgent) {
      const across = 2 ** (CELL_ZOOM - zoom);
      const url = fill(tileUrl, { x: Math.floor(x / across), y: Math.floor(y / across), z: zoom });
      const data = await get(url, 'tile', request, 'arrayBuffer', (bytes: ArrayBuffer) => bytes);
      return runSliced(readCell(data, zoom, x, y), scope, request.signal, urgent);
    },
    around: async (center, radius, request) => (await query(boxFilter(center, radius), request)).map(toStub),
  });

  /** The row of an image whose sequence is loaded. */
  const listed = (id: ImageId): Row | undefined => {
    for (const frames of sequences.values()) {
      const stub = frames.find((frame) => frame.id === id);
      if (stub) return { lngLat: stub.lngLat, record: stub.raw as MapilioRecord };
    }
    return undefined;
  };

  const find = async (given: ImageId, request: RequestOptions): Promise<Row> => {
    const id = checkId(given, IMAGE_ID);
    const row = rows.get(id) ?? listed(id) ?? (await query(imageFilter(id), request))[0];
    if (!row) {
      // It may be withdrawn and still be in its tile. The graph leaves it out from now on, whatever is loaded.
      graph.remove(id);
      throw viewerError('image_not_found', undefined, { imageId: id });
    }
    rows.set(id, row);
    return row;
  };

  const getNear = async (center: LngLat, radius: number, request: RequestOptions = {}): Promise<ImageStub[]> =>
    cells.near(center, Math.min(radius, maxRadius), request);

  const provider: ImageryProvider = {
    name: 'mapilio',
    attribution: options.attribution ?? 'Mapilio',
    capabilities: { ...CAPABILITIES, coverage: true, poseQuality: true, imageTiles: true, report, blur: true, headingSemantics: 'mixed' },
    transformRequest,

    /** The pose is as good as what is loaded around the image. Asking again later costs no request. */
    async getImage(id, request = {}) {
      const row = await find(id, request);
      if (request.priority === 'high') cells.use(row.lngLat);
      const { id: own, sequenceId, heading, projection } = toStub(row);
      const frames = sequences.peek(sequenceId!) ?? graph.frames(sequenceId!);
      const kind = classifyHeading(frames);
      const pose = poseOf(heading, graph.track(own, kind === 'direct'), kind, projection === 'equirectangular');
      return toNode(row, pose, imageHost, credentials);
    },
    getNear,
    async getLinks(id, request = {}) {
      return cells.links(toStub(await find(id, request)), request);
    },
    async getSequence(sequenceId, request = {}) {
      checkId(sequenceId, SEQUENCE_ID);
      let frames = sequences.get(sequenceId);
      if (!frames) {
        // Several frames can share a second. Those without a time go last.
        frames = (await query(sequenceFilter(sequenceId), request))
          .map(toStub)
          .sort((a, b) => compareIds(a.capturedAt ?? '~', b.capturedAt ?? '~') || compareIds(a.id, b.id));
        if (frames.length) sequences.set(sequenceId, frames);
      }
      // A copy, because callers may sort it or cut it.
      return { sequenceId, frames: [...frames] };
    },
    findNearest: async (lngLat, { radius = 50, prefer = 'best', ...request } = {}) => pickNearest(await getNear(lngLat, radius, request), prefer),
    /** Old links count along a list that is ordered by id, not by time. */
    async resolve({ sequenceId, legacyIndex }, request = {}) {
      checkId(sequenceId, SEQUENCE_ID);
      const ids = await get(`${legacyApiUrl}/api/embed/${sequenceId}`, 'data', request, 'json', ({ data }: { data?: { entries?: { id: unknown }[] } }) =>
        (data?.entries ?? []).map(({ id }) => String(id)),
      );
      const id = ids[legacyIndex - 1] ?? null;
      if (id !== null && !IMAGE_ID.test(id)) throw viewerError('provider_error', 'The answer has no usable id');
      return id;
    },
    coverage: () => ({
      tiles: [tileUrl],
      minzoom: 6,
      maxzoom: CELL_ZOOM,
      pointLayer: LAYER,
      pointMinzoom: 15,
      idProperty: 'id',
      lineLayer: 'map_roads_line',
    }),
    ...(report && { reportUrl: ({ id }) => fill(reportUrl, { id }) }),
    requestBlur({ image, areas }, request = {}) {
      const form = new URLSearchParams({ imagery_id: image.id, message: blurMessage(areas, pageOf(image)) });
      return shared.join({}, request.signal, (signal) => send(`${legacyApiUrl}/api/image-report`, 'data', { ...request, signal }, 'text', () => {}, form));
    },
    permalink: pageOf,
    destroy() {
      shared.end();
      rows.clear();
      sequences.clear();
      cells.destroy();
    },
  };
  bindGraph(provider, graph);
  return provider;
}
