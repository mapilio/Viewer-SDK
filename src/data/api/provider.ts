import { checkId } from '../../nav/target.ts';
import { startTimeout } from '../../shared/abort.ts';
import { clamp, signedDiff } from '../../shared/angles.ts';
import { viewerError } from '../../shared/errors.ts';
import { Lru } from '../../shared/lru.ts';
import type { Detection, ImageId, ImageryProvider, ImageStub, LngLat, MapilioApiOptions, RequestOptions, ViewerError } from '../../types/index.ts';
import { CAPABILITIES, NODES } from '../common.ts';
import { createSend, type Scope, Shared } from '../request.ts';
import { withAddress } from '../static/stated.ts';
import { readPages } from './pages.ts';
import { type Answer, type DetectionRow, type NodeDocument, readDetection, readFrames, readNode, readRow, type SearchRow, type SequencePage } from './wire.ts';

const IMAGE_ID = /^[1-9]\d{0,15}$/;
/** Any text can name a sequence, as long as it stays one segment of a path and can be written in one. */
const SEQUENCE_ID = /^(?!\.+$)\P{Cs}{1,64}$/u;

/** Milliseconds anybody waits for a server that has asked for a break. */
const PATIENCE = 30_000;

type Parameters = Record<string, string | number | undefined>;

interface Page<T> {
  data: T;
  pagination: { has_more: boolean; next_cursor: string | null };
}

/** Commas stay as they are: equal questions should have equal addresses, for the caches in between. */
const query = (parameters: Parameters): string => {
  const given = Object.entries(parameters).filter(([, value]) => value !== undefined);
  return given.length ? '?' + given.map(([name, value]) => `${name}=${encodeURIComponent(value!).replace(/%2C/g, ',')}`).join('&') : '';
};

/** Six decimals are a tenth of a metre, and never printed with an exponent. */
const near = ([lng, lat]: LngLat): string => [signedDiff(0, lng), lat].map((value) => Number(value.toFixed(6))).join();

const statusOf = (error: unknown): number | undefined => (error as ViewerError).status;
const isGone = (error: unknown): boolean => statusOf(error) === 404 || statusOf(error) === 410;

/** The coming Mapilio API; links come from the server. */
export function mapilioApi(options: MapilioApiOptions): ImageryProvider;
export function mapilioApi(options: MapilioApiOptions, scope: Scope = globalThis): ImageryProvider {
  const { baseUrl, key, graphTiles = false, attribution = 'Mapilio', credentials = 'omit', transformRequest } = withAddress(options, 'baseUrl');
  const root = baseUrl.replace(/\/+$/, '') + '/imagery/';
  const { maxRadius } = CAPABILITIES;
  const batchSize = 50;

  const shared = new Shared();
  const answers = new Lru<ImageId, Answer>({ max: NODES });
  const sequences = new Lru<string, ImageStub[]>({ max: 4 });

  /** The break the server has asked for. Of several it is the one that ends last. */
  let pause: { until: number; error: ViewerError } | undefined;
  const left = (): number => (pause ? pause.until - scope.performance.now() : 0);

  /** Reads the problem document of a request that was refused, and how long the server wants to be left alone. */
  const ask = async (url: string, init: RequestInit): Promise<Response> => {
    const response = await scope.fetch(url, init);
    const { ok, status, headers } = response;
    if (ok) return response;
    const problem = (await response.json().catch(() => null)) as { title?: string } | null;
    const error = viewerError(status === 429 ? 'rate_limited' : 'provider_error', problem?.title ?? `The server answered ${status}`, { status });
    const wait = Number(headers.get('retry-after')) * 1000;
    if (wait > Math.max(0, left())) pause = { until: scope.performance.now() + wait, error };
    throw error;
  };
  const send = createSend(
    {
      fetch: ask,
      setTimeout: (run: () => void, ms: number) => scope.setTimeout(run, ms),
      clearTimeout: (id: number) => scope.clearTimeout(id),
    } as unknown as Scope,
    { credentials, transformRequest },
  );

  /** Waits until the break is over, which the answer to another request may make longer in the meantime. */
  const rest = async (request: RequestOptions): Promise<void> => {
    const wait = left();
    if (wait <= 0) return;
    if (request.priority === 'low' || wait > PATIENCE) throw pause!.error;
    await shared.join(pause, request.signal, (over) => new Promise<void>((resolve) => over.addEventListener('abort', startTimeout(wait, resolve, scope).stop)));
    await rest(request);
  };

  /**
   * All who ask for one address at a time share the request. During a break nothing is sent: what somebody waits
   * for is sent once it is over, and the rest is given up.
   */
  const get = async <B, T>(path: string, parameters: Parameters, request: RequestOptions, read: (body: B) => T): Promise<T> => {
    const url = root + path + query({ ...parameters, key });
    for (let tries = 0; ; tries++) {
      await rest(request);
      try {
        return await shared.join(url, request.signal, (own) => send(url, 'data', { ...request, signal: own }, 'json', read));
      } catch (error) {
        const status = statusOf(error);
        if (tries || left() <= 0 || (status !== 429 && status !== 503)) throw error;
      }
    }
  };

  const list = <T>(path: string, parameters: Parameters, request: RequestOptions, read: (data: T) => ImageStub[], enough?: number): Promise<ImageStub[]> =>
    readPages(
      undefined,
      (cursor) =>
        get(path, { ...parameters, cursor }, request, ({ data, pagination }: Page<T>) => ({
          found: read(data),
          next: (pagination.has_more && pagination.next_cursor) || undefined,
        })),
      enough,
    );

  const search = (center: LngLat, radius: number, parameters: Parameters, request: RequestOptions, enough?: number): Promise<ImageStub[]> => {
    const reach = clamp(radius, 1, maxRadius);
    const area = { near: near(center), radius: reach === 50 ? undefined : reach };
    return list('images', { ...area, ...parameters }, request, (rows: SearchRow[]) => rows.map(readRow), enough);
  };

  /** Asks about an image. One that is gone is forgotten. */
  const about = async <B, T>(id: ImageId, path: string, parameters: Parameters, request: RequestOptions, read: (body: B) => T): Promise<T> => {
    try {
      return await get(`images/${id}${path}`, parameters, request, read);
    } catch (error) {
      if (!isGone(error)) throw error;
      answers.delete(id);
      const status = statusOf(error);
      throw viewerError(status === 404 ? 'image_not_found' : 'image_unavailable', undefined, { status, imageId: id, cause: error });
    }
  };

  /** `whole`: with the other passes, which a batch leaves out. */
  const find = async (given: ImageId, request: RequestOptions, whole?: boolean): Promise<Answer> => {
    const id = checkId(given, IMAGE_ID);
    let answer = answers.get(id);
    if (!answer || (whole && !answer.alternates)) {
      answer = await about(id, '', { include: 'links,alternates' }, request, ({ data }: { data: NodeDocument }) => readNode(data, credentials));
      answers.set(id, answer);
    }
    return answer;
  };

  return {
    name: 'mapilio-api',
    attribution,
    capabilities: {
      ...CAPABILITIES,
      links: 'server',
      alternates: 'server',
      detections: true,
      coverage: graphTiles,
      poseQuality: true,
      imageTiles: true,
      batchSize,
    },
    transformRequest,

    getImage: async (id, request = {}) => (await find(id, request)).node,
    async getImages(given, request = {}) {
      const ids = given.map((id) => checkId(id, IMAGE_ID));
      const held = new Map(ids.map((id) => [id, answers.get(id)]));
      const missing = [...held.keys()].filter((id) => !held.get(id));
      if (missing.length) {
        const found = await get('images', { ids: missing.join(), include: 'links' }, request, ({ data }: { data: (NodeDocument | null)[] }) =>
          data.flatMap((document) => (document ? readNode(document, credentials) : [])),
        );
        for (const answer of found) {
          held.set(answer.node.id, answer);
          answers.set(answer.node.id, answer);
        }
      }
      return ids.flatMap((id) => held.get(id)?.node ?? []);
    },
    getNear: (center, radius, request = {}) => search(center, radius, { limit: 500 }, request),
    async getLinks(id, request = {}) {
      const { node, alternates, alternatesHasMore } = await find(id, request, true);
      return { links: node.links!, alternates: alternates!, alternatesHasMore };
    },
    async getSequence(sequenceId, request = {}) {
      checkId(sequenceId, SEQUENCE_ID);
      let frames = sequences.get(sequenceId);
      if (!frames) {
        try {
          frames = await list(`sequences/${encodeURIComponent(sequenceId)}/images`, { limit: 1000 }, request, readFrames);
          sequences.set(sequenceId, frames);
        } catch (error) {
          // The answer for a sequence without public images.
          if (!isGone(error)) throw error;
          frames = [];
        }
      }
      return { sequenceId, frames: [...frames] };
    },
    async findNearest(lngLat, { radius = 50, prefer = 'best', ...request } = {}) {
      const first = async (parameters: Parameters): Promise<ImageStub | undefined> => (await search(lngLat, radius, { ...parameters, limit: 1 }, request, 1))[0];
      const found = prefer === 'nearest' ? await first({}) : ((await first({ sort: 'newest', projection: 'equirectangular' })) ?? (await first({ sort: 'newest' })));
      return found ?? null;
    },
    async getDetections(given, request = {}): Promise<Detection[]> {
      const id = checkId(given, IMAGE_ID);
      if (answers.peek(id)?.node.detectionCount === 0) return [];
      return about(id, '/detections', {}, request, ({ data }: { data: { detections: DetectionRow[] } }) => data.detections.map(readDetection));
    },
    ...(graphTiles && {
      coverage: () => ({ tiles: [`${root}graph/{z}/{x}/{y}${query({ key })}`], minzoom: 17, maxzoom: 17, pointLayer: 'images', pointMinzoom: 17 }),
    }),
    destroy() {
      shared.end();
      answers.clear();
      sequences.clear();
    },
  };
}
