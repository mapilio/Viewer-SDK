// The town as a STAC API in the form Panoramax gives it: each picture is an item, each sequence a collection.
//
//   const host = new StacHost();
//   host.requests                            every request in order, with its credentials
//   host.behave({ when: /search/, status: 503 });
//   host.assertNoStrays();                   throws if something was asked that has no route

import './no-network.ts';
import { bearingBetween, metresBetween } from '../../src/shared/local.ts';
import { TOWN, pointsInBox, pointsNear, sequenceById } from './town.ts';
import type { TownPoint } from './town.ts';

export const STAC_ROOT = 'https://stac.example.invalid/api';

export const STAC_LICENCE = Object.freeze({ id: 'CC-BY-SA-4.0', url: 'https://spdx.org/licenses/CC-BY-SA-4.0.html' });

/** The most items one may ask for, and the number that comes when nobody asks. */
const MOST = 10_000;
const USUAL = 10;
/** Metres around a picture in which `related` ones are looked for. */
const RELATED = 15;

export interface StacOptions {
  /** The most items on a page, however many are asked for. Default: 10,000. */
  page?: number;
  /** Whether single items name their neighbours. Default: true. */
  chain?: boolean;
  /** Write the addresses of links without the host. */
  relative?: boolean;
}

export interface StacAnswer {
  status: number;
  body: unknown;
}

export interface StacFixtureLink {
  rel: string;
  type?: string;
  href: string;
  id?: string;
  geometry?: { type: 'Point'; coordinates: [number, number] };
  datetime?: string;
  method?: string;
}

export const stacId = (point: Pick<TownPoint, 'id'>): string => `00000000-0000-4000-a000-${String(point.id).padStart(12, '0')}`;

const BY_ID = new Map(TOWN.points.map((point) => [stacId(point), point]));

export const pointOfItem = (id: string): TownPoint | undefined => BY_ID.get(id);

const placeOf = (point: TownPoint): { type: 'Point'; coordinates: [number, number] } => ({ type: 'Point', coordinates: [...point.lngLat] });
const timeOf = (point: TownPoint): string => new Date(Math.floor(point.time) * 1000).toISOString().replace('.000Z', '+00:00');
const collectionUrl = (id: string): string => `${STAC_ROOT}/collections/${encodeURIComponent(id)}`;
const itemUrl = (point: TownPoint): string => `${collectionUrl(point.sequence)}/items/${stacId(point)}`;
export const pictureUrl = (point: TownPoint, file: string): string => `${STAC_ROOT}/pictures/${stacId(point)}/${file}`;

/** Where the camera looks, in whole degrees: the stored heading, or the way to the next frame. */
export function azimuthOf(point: TownPoint): number | null {
  const { heading } = point.properties;
  if (heading > 0) return Math.round(heading) % 360;
  const next = sequenceById(point.sequence)!.points[point.order + 1];
  return next ? Math.round(bearingBetween(point.lngLat, next.lngLat)) % 360 : null;
}

function neighbours(point: TownPoint): StacFixtureLink[] {
  const { points } = sequenceById(point.sequence)!;
  const link = (rel: string, to: TownPoint | undefined): StacFixtureLink[] =>
    to ? [{ rel, type: 'application/geo+json', geometry: placeOf(to), id: stacId(to), href: itemUrl(to), ...(rel === 'related' && { datetime: timeOf(to) }) }] : [];
  const related = new Map<string, TownPoint>();
  for (const near of pointsNear(point.lngLat, RELATED)) {
    if (near.point.sequence !== point.sequence && !related.has(near.point.sequence)) related.set(near.point.sequence, near.point);
  }
  return [...link('next', points[point.order + 1]), ...link('prev', points[point.order - 1]), ...[...related.values()].flatMap((to) => link('related', to))];
}

export function stacItem(point: TownPoint, single = false) {
  const { width, height, properties } = point;
  const { fov, device_make: make, device_model: model, created_by_id: account } = properties;
  const sized = properties.resolution !== 'nonexnone';
  const cols = width >= 8192 ? 16 : width >= 4000 ? 8 : 4;
  const grid = {
    type: 'TileMatrixSetType',
    title: `Tiles of ${stacId(point)}`,
    identifier: `tiles-${stacId(point)}`,
    tileMatrix: [
      {
        type: 'TileMatrixType',
        identifier: '0',
        scaleDenominator: 1,
        topLeftCorner: [0, 0],
        tileWidth: width / cols,
        tileHeight: height / (cols / 2),
        matrixWidth: cols,
        matrixHeight: cols / 2,
      },
    ],
  };
  return {
    type: 'Feature',
    stac_version: '1.1.0',
    stac_extensions: ['https://stac-extensions.github.io/view/v1.0.0/schema.json', 'https://stac-extensions.github.io/perspective-imagery/v1.0.0/schema.json'],
    id: stacId(point),
    geometry: placeOf(point),
    bbox: [...point.lngLat, ...point.lngLat],
    collection: point.sequence,
    providers: [{ name: `town-account-${account}`, roles: ['producer'] }],
    properties: {
      datetime: timeOf(point),
      datetimetz: timeOf(point),
      created: '2026-06-01T08:00:00+00:00',
      updated: '2026-06-02T08:00:00+00:00',
      license: STAC_LICENCE.id,
      'view:azimuth': azimuthOf(point),
      'pers:pitch': 0,
      'pers:roll': 0,
      'pers:interior_orientation': {
        ...(make !== 'none' && { camera_manufacturer: make, camera_model: model }),
        ...(point.pano ? { field_of_view: 360 } : fov && { field_of_view: Math.round(fov) }),
        ...(sized && { sensor_array_dimensions: [width, height] }),
      },
      'geovisio:rank_in_collection': point.order + 1,
      'geovisio:status': 'ready',
      'quality:horizontal_accuracy': 4,
      exif: {},
      semantics: [],
      ...(point.pano && { 'tiles:tile_matrix_sets': { geovisio: grid } }),
    },
    links: [
      { rel: 'root', type: 'application/json', href: STAC_ROOT },
      { rel: 'parent', type: 'application/json', href: collectionUrl(point.sequence) },
      { rel: 'collection', type: 'application/json', href: collectionUrl(point.sequence) },
      { rel: 'self', type: 'application/geo+json', href: itemUrl(point) },
      { rel: 'license', href: STAC_LICENCE.url },
      ...(single ? neighbours(point) : []),
    ] as StacFixtureLink[],
    assets: {
      hd: { title: 'HD picture', type: 'image/jpeg', roles: ['data'], href: pictureUrl(point, 'hd.jpg') },
      sd: { title: 'SD picture', type: 'image/jpeg', roles: ['visual'], href: pictureUrl(point, 'sd.jpg') },
      thumb: { title: 'Thumbnail', type: 'image/jpeg', roles: ['thumbnail'], href: pictureUrl(point, 'thumb.jpg') },
    } as Record<string, { title: string; type: string; roles: string[]; href: string }>,
    ...(point.pano && {
      asset_templates: { tiles: { title: 'HD tiled picture', type: 'image/jpeg', roles: ['data'], href: pictureUrl(point, 'tiles/{TileCol}_{TileRow}.jpg') } },
    }),
  };
}

export type StacFixtureItem = ReturnType<typeof stacItem>;

const landing = {
  type: 'Catalog',
  stac_version: '1.1.0',
  id: 'town',
  title: 'Pictures of the town',
  description: 'An invented catalogue',
  conformsTo: ['https://api.stacspec.org/v1.0.0/core', 'https://api.stacspec.org/v1.0.0/item-search', 'http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/geojson'],
  links: [
    { rel: 'self', type: 'application/json', href: STAC_ROOT },
    { rel: 'root', type: 'application/json', href: STAC_ROOT },
    { rel: 'xyz', type: 'application/vnd.mapbox-vector-tile', href: `${STAC_ROOT}/map/{z}/{x}/{y}.mvt` },
    { rel: 'search', type: 'application/geo+json', method: 'POST', href: `${STAC_ROOT}/search` },
    { rel: 'search', type: 'application/geo+json', href: `${STAC_ROOT}/search` },
    { rel: 'data', type: 'application/json', href: `${STAC_ROOT}/collections` },
  ] as StacFixtureLink[],
};

class Refusal extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function page(url: URL, points: readonly TownPoint[], { page: size = MOST }: StacOptions): unknown {
  const { searchParams } = url;
  const text = searchParams.get('limit') ?? String(USUAL);
  if (!/^[1-9]\d*$/.test(text) || Number(text) > MOST) throw new Refusal(400, `limit is a number from 1 to ${MOST}`);
  const limit = Math.min(Number(text), size);
  const token = searchParams.get('token');
  const from = token === null ? 0 : Number(/^after-(\d+)$/.exec(token)?.[1] ?? NaN);
  if (isNaN(from)) throw new Refusal(400, 'token cannot be read');
  const shown = points.slice(from, from + limit);
  const links: StacFixtureLink[] = [{ rel: 'self', href: url.href }];
  if (from + limit < points.length) {
    const next = new URL(url);
    next.searchParams.set('token', `after-${from + limit}`);
    links.push({ rel: 'next', type: 'application/geo+json', href: next.href });
  }
  return { type: 'FeatureCollection', features: shown.map((point) => stacItem(point)), links };
}

function search(url: URL, options: StacOptions): unknown {
  const { searchParams } = url;
  const ids = searchParams.get('ids')?.split(',');
  const collections = searchParams.get('collections')?.split(',');
  let points: readonly TownPoint[] = TOWN.points;
  if (ids) points = ids.flatMap((id) => BY_ID.get(id) ?? []);
  const text = searchParams.get('bbox');
  if (text !== null) {
    const box = text.split(',').map(Number) as [number, number, number, number];
    if (box.length !== 4 || !box.every(Number.isFinite) || box[1] > box[3]) throw new Refusal(400, 'bbox is west,south,east,north');
    points = pointsInBox(...box);
  }
  if (collections) points = points.filter((point) => collections.includes(point.sequence));
  if (ids?.length === 1 && points.length && options.chain !== false) {
    return { type: 'FeatureCollection', features: [stacItem(points[0]!, true)], links: [{ rel: 'self', href: url.href }] };
  }
  return page(url, points, options);
}

function route(url: URL, options: StacOptions): unknown {
  const path = url.pathname.slice(new URL(STAC_ROOT).pathname.length).replace(/\/$/, '');
  if (path === '') return landing;
  if (path === '/search') return search(url, options);
  const [, name, items, item] = /^\/collections\/([^/]+)(\/items(?:\/([^/]+))?)?$/.exec(path) ?? [];
  if (name === undefined) return null;
  const found = sequenceById(decodeURIComponent(name));
  if (!found) throw new Refusal(404, 'Collection doesn\'t exist');
  if (item !== undefined) {
    const point = BY_ID.get(item);
    if (point?.sequence !== found.id) throw new Refusal(404, 'Item doesn\'t exist');
    return stacItem(point, options.chain !== false);
  }
  if (items) return page(url, found.points, options);
  const length = found.points.reduce((sum, point, i) => sum + (i ? metresBetween(found.points[i - 1]!.lngLat, point.lngLat) : 0), 0);
  return {
    type: 'Collection',
    stac_version: '1.1.0',
    id: found.id,
    license: STAC_LICENCE.id,
    'geovisio:length_km': Math.round(length) / 1000,
    'stats:items': { count: found.points.length },
    links: [{ rel: 'items', type: 'application/geo+json', href: `${collectionUrl(found.id)}/items` }],
  };
}

/** Null where there is no such route. */
export function stacAnswer(address: string, options: StacOptions = {}): StacAnswer | null {
  const url = new URL(address);
  if (`${url.origin}${url.pathname}/`.indexOf(`${STAC_ROOT}/`) !== 0) return null;
  try {
    const body = route(url, options);
    if (body === null) return null;
    const text = JSON.stringify(body);
    return { status: 200, body: JSON.parse(options.relative ? text.replaceAll(`"href":"${new URL(STAC_ROOT).origin}`, '"href":"') : text) };
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return { status: error.status, body: { message: error.message, status_code: error.status } };
  }
}

export interface StacRequest {
  url: string;
  credentials: string | undefined;
  headers: Record<string, string>;
  /** Why no viewer should have sent this, or null. */
  stray: string | null;
  outcome: 'open' | 'answered' | 'aborted' | 'dropped';
}

export interface StacBehaviour {
  /** Which requests this is for. Default: all. */
  when?: RegExp;
  /** For how many of them. Default: all. */
  first?: number;
  status?: number | 'network';
  hang?: boolean;
  answer?: (body: any) => unknown;
}

export class StacHost {
  readonly requests: StacRequest[] = [];
  private _options: StacOptions;
  private _rule: StacBehaviour | null = null;
  private _left = 0;

  constructor(options: StacOptions = {}) {
    this._options = options;
  }

  /** One behaviour at a time, from now on; null ends it. */
  behave(rule: StacBehaviour | null): void {
    this._rule = rule;
    this._left = rule?.first ?? Infinity;
  }

  /** Path and query of every request. */
  get asked(): string[] {
    return this.requests.map(({ url }) => decodeURIComponent(url.replace(STAC_ROOT, '')));
  }

  assertNoStrays(): void {
    const strays = this.requests.filter(({ stray }) => stray !== null);
    if (strays.length) throw new Error(`Requests nobody should send:\n${strays.map(({ url, stray }) => `  ${url}: ${stray}`).join('\n')}`);
  }

  readonly fetch: typeof fetch = (input, init = {}) =>
    new Promise<Response>((resolve, reject) => {
      const { signal, credentials, method = 'GET' } = init;
      const url = String(input);
      if (signal?.aborted) return reject(signal.reason);
      const headers = Object.fromEntries(new Headers(init.headers));
      const answer = stacAnswer(url, this._options);
      const stray = method !== 'GET' ? `the method ${method}` : Object.keys(headers).length ? 'a header of its own' : answer ? null : 'no such route';
      const request: StacRequest = { url, credentials, headers, stray, outcome: 'open' };
      this.requests.push(request);
      if (stray !== null) return reject(new Error(`${url}: ${stray}`));
      const rule = this._left > 0 && (this._rule?.when ?? /^/).test(url) ? this._rule : null;
      if (rule) this._left--;
      signal?.addEventListener('abort', () => {
        if (request.outcome === 'open') request.outcome = 'aborted';
        reject(signal.reason);
      });
      if (rule?.hang) return;
      setImmediate(() => {
        if (request.outcome !== 'open') return;
        const { status = answer!.status } = rule ?? {};
        request.outcome = status === 'network' ? 'dropped' : 'answered';
        if (status === 'network') return reject(new TypeError(`fetch failed: ${url}`));
        const body = status !== answer!.status ? { message: 'A failure the test asked for' } : rule?.answer ? rule.answer(answer!.body) : answer!.body;
        resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
      });
    });
}
