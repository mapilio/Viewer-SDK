import { graphOf } from '../../nav/graph.ts';
import { compareIds } from '../../nav/nav2.ts';
import { checkId } from '../../nav/target.ts';
import { angleDiff } from '../../shared/angles.ts';
import { viewerError } from '../../shared/errors.ts';
import { bearingBetween, metresBetween } from '../../shared/local.ts';
import { Lru } from '../../shared/lru.ts';
import type { ImageId, ImageryProvider, ImageStub, NavLink, RequestOptions, StacOptions, ViewerError } from '../../types/index.ts';
import { readPages } from '../api/pages.ts';
import { CAPABILITIES, NODES } from '../common.ts';
import { withClientGraph } from '../provider.ts';
import { createSend, type Scope, Shared } from '../request.ts';
import { hookFor, nearestOf, within, withAddress, type Wrap } from '../static/stated.ts';
import { boxAround } from '../tilemath.ts';
import { placeOf, resolve, type StacItem, type StacLink, toNode, toStub } from './item.ts';

/** No comma, which separates ids in a query, nothing that climbs up a path, and nothing that cannot be escaped. */
const ID = /^(?!\.+$)[^,\p{Cs}]+$/u;

/** What Panoramax gives in one answer at most. Not all servers go on on a second page. */
const AREA = 10_000;
/** Frames per page of a sequence. */
const PAGE = 1000;
/**
 * Metres the graph may ask for at once. A cell of zoom 17 fits into such a circle even at the equator, and a
 * search goes by a box anyway.
 */
const CELL_REACH = 220;

/** Links of a server lead no closer than this: at a red light one frame hides the next. */
const STEP = 1.5;
/** Degrees between two links. */
const APART = 35;

interface Collection {
  features: StacItem[];
  links?: StacLink[];
}

/** What is known of an image. */
interface Known {
  item: StacItem;
  /** Servers name the neighbours only to somebody who asks for one image alone. */
  alone: boolean;
}

/** Links that take a body are of no use here. */
const linkTo = (links: StacLink[] | undefined, name: string): string | undefined =>
  links?.find(({ rel, method }) => rel === name && method !== 'POST')?.href;

/** Goes on along the path of an address, which may have a query. */
const extend = (address: string, path: string): string => address.replace(/\/*(\?.*)?$/, (_, query = '') => path + query);

const withQuery = (address: string, query: string): string => address + (address.includes('?') ? '&' : '?') + query;

/** Servers compatible with Panoramax: a STAC API with street-level collections. */
export function stac(options: StacOptions): ImageryProvider;
export function stac(options: StacOptions, scope: Scope = globalThis): ImageryProvider {
  const { url, collections, attribution = '', credentials = 'same-origin', transformRequest } = withAddress(options, 'url');
  const { maxRadius } = CAPABILITIES;
  const files = new Set<string>();
  const send = createSend(scope, { credentials, transformRequest });
  const shared = new Shared();
  const items = new Lru<ImageId, Known>({ max: NODES });
  const sequences = new Lru<string, ImageStub[]>({ max: 4 });
  const only = collections?.length ? `&collections=${collections.map(encodeURIComponent).join()}` : '';
  let entry: { root: string; search: string; data: string } | undefined;

  /** Where the server is. Its address may be a path of the page. */
  const locate = (): string => {
    try {
      return new URL(url, (scope as Partial<Window>).document?.baseURI).href;
    } catch (cause) {
      throw viewerError('invalid_options', 'The url is not an address', { cause });
    }
  };

  /** Reads the landing page, once. */
  const start = async (request: RequestOptions): Promise<NonNullable<typeof entry>> => {
    const root = locate();
    return (entry ??= await shared.join(files, request.signal, (signal) =>
      send(root, 'data', { ...request, signal }, 'json', ({ stac_version: version, links }: { stac_version: string; links: StacLink[] }) => {
        const search = linkTo(links, 'search');
        if (!/^1\./.test(version) || !search) throw viewerError('provider_error', 'Not a STAC API of version 1 with a search');
        const data = linkTo(links, 'data');
        return { root, search: resolve(search, root), data: data ? resolve(data, root) : extend(root, '/collections') };
      }),
    ));
  };

  /** Reads page after page, until there are no more items or enough of them. */
  const list = (address: string, request: RequestOptions, enough = Infinity): Promise<StacItem[]> =>
    shared.join(address, request.signal, (signal) =>
      readPages(
        address,
        (page) =>
          send(page!, 'data', { ...request, signal }, 'json', ({ features, links }: Collection) => {
            const found = features.filter((item) => item?.id && item.properties && placeOf(item.geometry));
            const more = features.length ? linkTo(links, 'next') : undefined;
            // Part of a list is no answer: whoever gets it cannot tell that something is missing.
            if (features.length && !more && found.length < enough && links?.some(({ rel }) => rel === 'next')) {
              throw viewerError('provider_error', 'The next page of a list can only be read with POST');
            }
            return { found, next: more && resolve(more, page!) };
          }),
        enough,
      ),
    );

  const search = async (query: string, limit: number, request: RequestOptions, enough?: number): Promise<StacItem[]> => {
    const { search } = await start(request);
    return list(withQuery(search, `${query}${only}&limit=${limit}`), request, enough);
  };

  /** Loads the items that are not there yet, or not with their neighbours. */
  const load = async (ids: readonly ImageId[], request: RequestOptions, linked?: boolean): Promise<void> => {
    const missing = ids.filter((id) => !(linked ? items.peek(id)?.alone : items.peek(id)));
    const { length } = missing;
    if (!length) return;
    const alone = length === 1;
    const found = await search(`ids=${missing.map(encodeURIComponent).join()}`, length, request, length);
    if (alone) items.delete(missing[0]!);
    for (const item of found) {
      if (alone || !items.peek(item.id)) items.set(item.id, { item, alone });
    }
  };

  const find = async (given: ImageId, request: RequestOptions, linked?: boolean): Promise<StacItem> => {
    const id = checkId(given, ID);
    await load([id], request, linked);
    const known = items.get(id);
    if (!known) throw viewerError('image_not_found', undefined, { imageId: id });
    return known.item;
  };

  const source: ImageryProvider = {
    name: 'stac',
    attribution,
    capabilities: { ...CAPABILITIES, batchSize: 50, maxRadius: CELL_REACH },
    transformRequest: hookFor({ credentials, transformRequest }, files),
    async getImage(id, request = {}) {
      const item = await find(id, request);
      const node = toNode(item, entry!.root, credentials);
      for (const file of [node.url, node.previewUrl]) if (file) files.add(file);
      provider.capabilities.imageTiles ||= !!item.asset_templates;
      return node;
    },
    async getNear(center, radius, request = {}) {
      // Seven decimals are a centimetre.
      const box = boxAround(center, radius).map((value) => value.toFixed(7));
      return within((await search(`bbox=${box.join()}`, AREA, request)).map(toStub), center, radius);
    },
    async getSequence(sequenceId, request = {}) {
      checkId(sequenceId, ID);
      let frames = sequences.get(sequenceId);
      if (!frames) {
        const { data } = await start(request);
        try {
          frames = (await list(withQuery(extend(data, `/${encodeURIComponent(sequenceId)}/items`), `limit=${PAGE}`), request)).map(toStub);
          const numbered = frames.every(({ frame }) => frame !== undefined);
          frames.sort((a, b) => (numbered && a.frame! - b.frame!) || compareIds(a.capturedAt ?? '~', b.capturedAt ?? '~') || compareIds(a.id, b.id));
          sequences.set(sequenceId, frames);
        } catch (error) {
          if ((error as ViewerError).status !== 404) throw error;
          frames = [];
        }
      }
      return { sequenceId, frames: [...frames] };
    },
    destroy() {
      shared.end();
      items.clear();
      sequences.clear();
    },
  };

  const provider = (withClientGraph as Wrap)(source, scope);
  const { getNear, getLinks } = provider;
  provider.capabilities.maxRadius = maxRadius;
  provider.getNear = (center, radius, request) => getNear(center, Math.min(radius, maxRadius), request);
  provider.findNearest = nearestOf(provider);
  provider.getLinks = async (id, request = {}) => {
    await find(id, request, true);
    return getLinks!(id, request);
  };
  provider.getImages = async (given, request = {}) => {
    const ids = given.map((id) => checkId(id, ID));
    await load(ids, request);
    return Promise.all(ids.filter((id) => items.peek(id)).map((id) => provider.getImage(id, request)));
  };

  const graph = graphOf(provider)!;

  /** The chain of the sequence as the server has it. It knows the next frame where none is loaded nearby. */
  function chain(id: ImageId): NavLink[] {
    const item = items.peek(id)?.item;
    const from = item && toStub(item);
    return (['next', 'prev'] as const).flatMap((kind) => {
      const link = item?.links?.find(({ rel }) => rel === kind);
      const lngLat = placeOf(link?.geometry);
      if (!link?.id || !lngLat) return [];
      const distance = metresBetween(from!.lngLat, lngLat);
      if (distance < STEP) return [];
      const known = graph.near(lngLat, 1).find((stub) => stub.id === link.id);
      const { projection, capturedAt } = known ?? { projection: from!.projection, capturedAt: null };
      return { imageId: link.id, kind, bearing: bearingBetween(from!.lngLat, lngLat), distance, projection, capturedAt, sequenceId: from!.sequenceId };
    });
  }

  // The graph is what the viewer asks, so the links of the server go in there.
  const compute = graph.links;
  graph.links = (id) => {
    const answer = compute(id);
    // As long as the chain is not known the answer is not either: getLinks() asks for it.
    if (!answer || items.peek(id)?.alone === false) return null;
    const own = chain(id);
    const others = answer.links.filter((link) => !own.some(({ kind, bearing }) => kind === link.kind || angleDiff(bearing, link.bearing) < APART));
    return { ...answer, links: [...own, ...others] };
  };
  return provider;
}
