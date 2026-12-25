// The network of the town: one router that answers every request the viewer can send.
//
//   const world = new World();
//   const response = await world.fetch(world.cropUrl(point, box, 1024));
//   world.requests                           every request in order, with the route it matched
//   world.behave('crop', { delay: 300 });    from now on the route answers late
//   world.assertNoStrays();                  throws if a request was sent that never should be
//
// A browser test puts the same world behind its page with network.ts. Importing this file takes the process off the
// network (no-network.ts).

import assert from 'node:assert/strict';
import './no-network.ts';
import { API_BASE, api, apiPath } from './api.ts';
import type { ApiDocument, ApiNode, ApiOptions } from './api.ts';
import { legacy, legacyPath } from './legacy.ts';
import { cropPicture, cropSize, wholePicture } from './pictures.ts';
import type { CropBox, Rendition } from './pictures.ts';
import { LINE_MIN_ZOOM, tileOfPath, tilePath, tilePoints, tileResponse } from './tiles.ts';
import { TOWN, imageByFile, pointById } from './town.ts';
import type { TownPoint } from './town.ts';
import { WFS_BASE, wfs } from './wfs.ts';

export type RouteName = 'tiles' | 'wfs' | 'crop' | 'file' | 'derivative' | 'legacy' | 'report' | 'api' | 'pyramid';

export interface WorldOptions {
  /** Origin of the tile endpoint and the WFS. Default: https://geo.example.invalid */
  geo?: string;
  /** Origin of the image host. Default: https://cdn.example.invalid */
  images?: string;
  /** Origin of the legacy API. Default: https://end.example.invalid */
  legacy?: string;
  /** Base URL of API v1 as the provider takes it; the routes live under `{api}/imagery`. */
  api?: string;
  /** The cap of the API on the days in `alternates`. Default: API_ALTERNATE_GROUPS. */
  alternateGroups?: number;
  /** Width in pixels of what the file route sends. Default: the stored width. */
  fileWidth?: number;
  /** Request headers that a host allows on top of those of its routes. */
  allowHeaders?: Partial<Record<HostName, readonly string[]>>;
}

export type HostName = 'geo' | 'images' | 'legacy' | 'api' | 'files';

export interface WorldAnswer {
  status: number;
  /** Names in lower case. */
  headers: Readonly<Record<string, string>>;
  body: Uint8Array | string;
}

export interface WorldRequest {
  /** Order of arrival, counted from 1. */
  seq: number;
  method: string;
  url: string;
  /** With the port where the URL has one. Empty for a URL that cannot be read. */
  host: string;
  /** The headers that need a preflight, names in lower case and in order. */
  headers: Readonly<Record<string, string>>;
  route: RouteName | null;
  /** Why the viewer should never have sent this request, or null. */
  stray: string | null;
  /** `dropped` is a connection lost on purpose, `aborted` one the client gave up. */
  outcome: 'open' | 'answered' | 'dropped' | 'aborted' | 'stray';
  status: number | null;
}

export interface Behaviour {
  /** Which requests of the route this is for. Default: all. */
  when?: (request: Readonly<WorldRequest>) => boolean;
  /** For how many of them. Default: all. */
  first?: number;
  /** Milliseconds before the answer leaves. */
  delay?: number | ((request: Readonly<WorldRequest>) => number);
  /** Never answer. The request stays in flight until the client gives it up or `release` ends it. */
  hang?: boolean;
  /** Fail with this status, or lose the connection. `behave` throws for the status of a redirect. */
  fail?: number | 'network';
  /** An answer of the test. `usual` gives what the route would have sent. */
  answer?: (request: Readonly<WorldRequest>, usual: () => WorldAnswer) => WorldAnswer;
}

/** The promise of a hang resolves when the test ends it with `World.release`. */
export type Plan =
  | { kind: 'answer'; answer: WorldAnswer; delay: number }
  | { kind: 'drop'; delay: number }
  | { kind: 'hang'; released: Promise<void> }
  | { kind: 'stray'; reason: string; cause?: unknown };

type Planned = Exclude<Plan, { kind: 'hang' }> | { kind: 'hang' };

export interface Exchange {
  request: Readonly<WorldRequest>;
  plan: Plan;
  /** Call when the answer leaves, where that is earlier than the end of the request. */
  sent(): void;
  /** Call once the request is over, with `true` when the client gave it up. */
  close(aborted?: boolean): void;
}

type Match = { route: RouteName; answer: (serial: number) => WorldAnswer } | { route: RouteName; stray: string };

interface Hanging {
  route: RouteName;
  release(): void;
}

/** The default hosts of the provider. Any other world stands at names that no resolver knows. */
export const PRODUCTION_HOSTS = Object.freeze({
  geo: 'https://geo.mapilio.com',
  images: 'https://cdn.mapilio.com',
  legacy: 'https://end.mapilio.com',
});

const DEFAULT_HOSTS = { geo: 'https://geo.example.invalid', images: 'https://cdn.example.invalid', legacy: 'https://end.example.invalid' };

const API_URL = 'https://api.example.invalid/api/v1';

const WFS_PATH = '/mapilio/ows';
const CROP = /^\/v2\/im\/extract\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)$/;
const FILE = /^\/ai\/im\/([^/]+)\/([^/]+)$/;
const DERIVATIVE = /^\/im\/[^/]+\/[^/]+(?:\/[^/]+)?$/;
const LEGACY = /^\/api\/embed\/[^/]+$/;
const REPORT = '/api/image-report';
const PYRAMID = /^\/p\/([^/]+)\/([^/]+)\/(?:(thumb|base)|(\d+)\/(\d+)_(\d+))\.([^/.]+)$/;

const ANY_ORIGIN = { 'access-control-allow-origin': '*' };
const PICTURE = { 'content-type': 'image/png', ...ANY_ORIGIN };
const PYRAMID_FILE = {
  'content-type': 'image/png',
  'cache-control': 'public, max-age=604800, s-maxage=31536000, immutable',
  'cross-origin-resource-policy': 'cross-origin',
  ...ANY_ORIGIN,
};

/** The height the viewer asks a poster at. */
const POSTER_HEIGHT = 512;
/** A base of a larger image is at most so high. */
const BASE_HEIGHT = 1024;

/** Widths of `thumb` in the pyramid: a panorama, and anything else. */
const THUMB_WIDTHS = [512, 480] as const;

/** No request of the viewer needs an output with more pixels than the largest stored image. */
const MOST_PIXELS = Math.max(...TOWN.images.map((p) => p.width * p.height));

/** The response headers that a page on another origin may read without further permission. */
const READABLE = new Set(['cache-control', 'content-language', 'content-length', 'content-type', 'expires', 'last-modified', 'pragma']);

const BODILESS = new Set([204, 205, 304]);

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

const NO_REDIRECTS =
  'A redirect is not played: a browser follows it past the routes of the mock, to an address nothing records, ' +
  'and fetch in Node would hand it to the caller instead. Answer with what the redirect leads to';

const HOST_OF: Readonly<Record<RouteName, HostName>> = {
  tiles: 'geo',
  wfs: 'geo',
  crop: 'images',
  file: 'images',
  derivative: 'images',
  legacy: 'legacy',
  report: 'legacy',
  api: 'api',
  pyramid: 'files',
};

/** The request headers each route allows, or null where it allows any. */
const ALLOWED_HEADERS: Readonly<Record<RouteName, readonly string[] | null>> = {
  tiles: ['origin', 'accept', 'content-type', 'range'],
  wfs: ['accept', 'content-type', 'authorization', 'cache-control', 'expires'],
  crop: ['origin', 'x-requested-with', 'content-type', 'accept'],
  file: ['origin', 'x-requested-with', 'content-type', 'accept'],
  derivative: ['origin', 'x-requested-with', 'content-type', 'accept'],
  legacy: null,
  report: null,
  api: [],
  pyramid: [],
};

/** Headers that a script cannot set: a browser drops them. */
const FORBIDDEN_HEADERS = new Set([
  'accept-charset',
  'accept-encoding',
  'access-control-request-headers',
  'access-control-request-method',
  'connection',
  'content-length',
  'cookie',
  'cookie2',
  'date',
  'dnt',
  'expect',
  'host',
  'keep-alive',
  'origin',
  'referer',
  'set-cookie',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'via',
]);

const UNSAFE_IN_VALUE = /[\x00-\x08\x0a-\x1f"():<>?@[\\\]{}\x7f]/;
const FORM_TYPES = new Set(['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain']);

/** The safelist of the Fetch standard, without its cap on all such headers together. */
function needsNoPermission(name: string, value: string): boolean {
  if (value.length > 128) return false;
  if (name === 'accept') return !UNSAFE_IN_VALUE.test(value);
  if (name === 'accept-language' || name === 'content-language') return /^[0-9A-Za-z *,\-.;=]*$/.test(value);
  if (name === 'content-type') return !UNSAFE_IN_VALUE.test(value) && FORM_TYPES.has(value.split(';')[0]!.trim().toLowerCase());
  return name === 'range' && /^bytes=\d+-\d*$/.test(value);
}

function permissionNeeded(headers: Readonly<Record<string, string>>): Record<string, string> {
  const named = Object.entries(headers).map(([name, value]): [string, string] => [name.toLowerCase(), value]);
  const kept = named.filter(([name, value]) => {
    const dropped = FORBIDDEN_HEADERS.has(name) || name.startsWith('proxy-') || name.startsWith('sec-');
    return !dropped && !needsNoPermission(name, value);
  });
  return Object.fromEntries(kept.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** The crop route knows a file by its name with the extension in lower case. */
export function cropName(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot < 0 ? filename : filename.slice(0, dot) + filename.slice(dot).toLowerCase();
}

const CROPPABLE = new Map(TOWN.images.map((p) => [`${p.properties.uploaded_hash}/${cropName(p.properties.filename)}`, p]));

function nodeOf(id: number): ApiNode | null {
  const answer = api<ApiDocument<ApiNode>>('GET', apiPath.image(id));
  return answer.status === 200 && answer.body ? answer.body.data : null;
}

const FILES = new URL(nodeOf(TOWN.points[0]!.id)!.image.base).origin;

function unescaped(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** A plus sign that is not escaped names no file. */
const fileNamed = (segment: string): string | null => (segment.includes('+') ? null : unescaped(segment));

const whole = (text: string): number => (/^\d+$/.test(text) ? Number(text) : NaN);

function parsed(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** `tilePoints` throws for an address outside the grid. */
function inGrid(z: number, x: number, y: number): boolean {
  try {
    tilePoints(z, x, y);
    return true;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}

function wfsAnswer(query: URLSearchParams, serial: number): WorldAnswer {
  const answer = wfs(query, { serial });
  return { status: answer.status, headers: { 'content-type': answer.contentType, ...(answer.cors ? ANY_ORIGIN : {}) }, body: answer.body };
}

function legacyAnswer(path: string): WorldAnswer {
  const answer = legacy('GET', path);
  return { status: answer.status, headers: answer.headers, body: JSON.stringify(answer.body) };
}

function apiAnswer(method: string, path: string, query: URLSearchParams, options: ApiOptions): WorldAnswer {
  const answer = api(method, path, query, options);
  return { status: answer.status, headers: answer.headers, body: answer.body === null ? '' : JSON.stringify(answer.body) };
}

const noSuchFile = (): WorldAnswer => ({ status: 404, headers: { 'content-type': 'text/html; charset=utf-8', ...ANY_ORIGIN }, body: 'Not found' });

function cropRendition(point: TownPoint, box: CropBox, height: number): Rendition {
  if (height === POSTER_HEIGHT && box.y1 - box.y0 > height) return 'placeholder';
  const frame = box.x0 === 0 && box.y0 === 0 && box.x1 === point.width && box.y1 === point.height;
  return frame && (height <= BASE_HEIGHT || height === point.height) ? 'base' : 'tile';
}

/** NaN stands for a number the request did not spell in digits, and fails every comparison below. */
function cropAnswer(point: TownPoint | undefined, box: CropBox, height: number): WorldAnswer {
  if (!point) return noSuchFile();
  if (!(height >= 1)) {
    return { status: 500, headers: { 'content-type': 'image/jpeg; charset=utf-8', ...ANY_ORIGIN }, body: 'The output height cannot be read' };
  }
  const { x0, y0, x1, y1 } = box;
  if (!(x0 >= 0 && y0 >= 0 && x0 < x1 && y0 < y1 && x1 <= point.width && y1 <= point.height)) {
    return { status: 400, headers: { 'content-type': 'text/html; charset=utf-8', ...ANY_ORIGIN }, body: 'The box is not inside the image' };
  }
  return { status: 200, headers: PICTURE, body: cropPicture(point, box, height, cropRendition(point, box, height)) };
}

function cropMatch(parts: RegExpExecArray): Match {
  const [hash, , xMax, yMax, xMin, yMin, h] = parts.slice(1).map(unescaped) as [string, string, string, string, string, string, string];
  const name = fileNamed(parts[2]!);
  const box: CropBox = { x0: whole(xMin), y0: whole(yMin), x1: whole(xMax), y1: whole(yMax) };
  const height = whole(h);
  if (box.x0 < box.x1 && box.y0 < box.y1 && height >= 1) {
    const size = cropSize(box, height);
    if (size.width * size.height > MOST_PIXELS) {
      return { route: 'crop', stray: `A crop of ${size.width}x${size.height} px has more pixels than any stored image` };
    }
  }
  const point = name !== null && name === cropName(name) ? CROPPABLE.get(`${hash}/${name}`) : undefined;
  return { route: 'crop', answer: () => cropAnswer(point, box, height) };
}

function fileAnswer(parts: RegExpExecArray, width: number | undefined): WorldAnswer {
  const name = fileNamed(parts[2]!);
  const point = name === null ? undefined : imageByFile(unescaped(parts[1]!), name);
  if (!point) return noSuchFile();
  return { status: 200, headers: PICTURE, body: wholePicture(point, { width: Math.min(width ?? point.width, point.width) }) };
}

function pyramidAnswer(parts: RegExpExecArray): WorldAnswer {
  const missing: WorldAnswer = {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=60', ...ANY_ORIGIN },
    body: 'Not found',
  };
  const id = whole(parts[1]!);
  const point = pointById(id);
  const node = point ? nodeOf(id) : null;
  if (!point || !node || parts[2] !== node.image.version || !node.image.formats.includes(parts[7]!)) return missing;

  const frame: CropBox = { x0: 0, y0: 0, x1: point.width, y1: point.height };
  const picture = (box: CropBox, height: number, rendition: Rendition): WorldAnswer => ({
    status: 200,
    headers: PYRAMID_FILE,
    body: cropPicture(point, box, height, rendition),
  });
  if (parts[3] === 'thumb') {
    const width = THUMB_WIDTHS[node.camera.projection === 'equirectangular' ? 0 : 1];
    return picture(frame, Math.round((width * point.height) / point.width), 'placeholder');
  }
  if (parts[3] === 'base') return picture(frame, node.image.levels[0]!.height, 'base');

  // Level 0 is the base and has no tile of its own.
  const level = node.image.levels[Number(parts[4])];
  const col = Number(parts[5]);
  const row = Number(parts[6]);
  if (!level || level.z === 0 || col >= level.cols || row >= level.rows) return missing;
  const left = col * level.tile_width;
  const top = row * level.tile_height;
  const right = Math.min(level.width, left + level.tile_width);
  const bottom = Math.min(level.height, top + level.tile_height);
  const across = point.width / level.width;
  const down = point.height / level.height;
  const box = { x0: Math.round(left * across), y0: Math.round(top * down), x1: Math.round(right * across), y1: Math.round(bottom * down) };
  return picture(box, bottom - top, 'tile');
}

function readable(headers: Readonly<Record<string, string>>): Record<string, string> {
  const exposed = new Set((headers['access-control-expose-headers'] ?? '').split(',').map((name) => name.trim().toLowerCase()));
  return Object.fromEntries(Object.entries(headers).filter(([name]) => READABLE.has(name) || exposed.has(name) || exposed.has('*')));
}

export type Query = Readonly<Record<string, string | number>>;

function search(parameters: Query): string {
  const text = String(new URLSearchParams(Object.entries(parameters).map(([name, value]) => [name, String(value)])));
  return text ? `?${text}` : '';
}

export class World {
  readonly hosts: Readonly<Record<HostName, string>>;

  private _geo: string;
  private _images: string;
  private _legacy: string;
  private _api: string;
  private _apiOrigin: string;
  private _apiRoot: string;
  private _apiOptions: ApiOptions;
  private _fileWidth: number | undefined;
  private _alsoAllowed: Partial<Record<HostName, readonly string[]>>;
  private _requests: WorldRequest[] = [];
  private _rules = new Map<RouteName, { behaviour: Behaviour; left: number }>();
  private _hanging = new Set<Hanging>();
  private _flying = new Map<string, number>();
  private _peaks = new Map<string, number>();
  private _flyingAll = 0;
  private _peakAll = 0;

  constructor(options: WorldOptions = {}) {
    this._geo = new URL(options.geo ?? DEFAULT_HOSTS.geo).origin;
    this._images = new URL(options.images ?? DEFAULT_HOSTS.images).origin;
    this._legacy = new URL(options.legacy ?? DEFAULT_HOSTS.legacy).origin;
    this._api = (options.api ?? API_URL).replace(/\/+$/, '');
    this._apiOrigin = new URL(this._api).origin;
    this._apiRoot = `${new URL(this._api).pathname.replace(/\/+$/, '')}/imagery`;
    this._apiOptions = options.alternateGroups === undefined ? {} : { alternateGroups: options.alternateGroups };
    // A cap that makes no sense is refused now and not at the first request.
    api('OPTIONS', apiPath.images, {}, this._apiOptions);
    this._fileWidth = options.fileWidth;
    this._alsoAllowed = options.allowHeaders ?? {};
    const host = (url: string): string => new URL(url).host;
    this.hosts = Object.freeze({
      geo: host(this._geo),
      images: host(this._images),
      legacy: host(this._legacy),
      api: host(this._api),
      files: host(FILES),
    });
  }

  /** Strays included, in the order of arrival. */
  get requests(): readonly Readonly<WorldRequest>[] {
    return this._requests;
  }

  /** Requests the viewer should never send. */
  get strays(): readonly Readonly<WorldRequest>[] {
    return this._requests.filter((request) => request.stray !== null);
  }

  assertNoStrays(): void {
    const lines = this.strays.map((request) => `  ${request.seq}. ${request.method} ${request.url}\n     ${request.stray}`);
    if (lines.length) assert.fail(`Requests the viewer should never send:\n${lines.join('\n')}`);
  }

  /** One behaviour per route, until it is replaced or taken back with null. */
  behave(route: RouteName, behaviour: Behaviour | null): void {
    if (typeof behaviour?.fail === 'number' && REDIRECTS.has(behaviour.fail)) {
      throw new RangeError(`A route cannot fail with status ${behaviour.fail}. ${NO_REDIRECTS}.`);
    }
    if (behaviour) this._rules.set(route, { behaviour, left: behaviour.first ?? Infinity });
    else this._rules.delete(route);
  }

  inFlight(host?: string): number {
    return host === undefined ? this._flyingAll : this._count(this._flying, host);
  }

  /** The most requests that were in flight at once. */
  peak(host?: string): number {
    return host === undefined ? this._peakAll : this._count(this._peaks, host);
  }

  /** An origin in place of the host would count nothing, and every limit would hold. */
  private _count(counts: ReadonlyMap<string, number>, host: string): number {
    if (!Object.values(this.hosts).includes(host)) throw new Error(`${host} is none of the hosts ${Object.values(this.hosts).join(', ')}`);
    return counts.get(host) ?? 0;
  }

  tileUrl(z: number, x: number, y: number): string {
    return this._geo + tilePath(z, x, y);
  }

  /** A GetFeature request as the SDK spells it, with these parameters added. */
  wfsUrl(parameters: Query = {}): string {
    return this._geo + WFS_PATH + search({ ...WFS_BASE, ...parameters });
  }

  cropUrl(point: TownPoint, box: CropBox, height: number): string {
    const { uploaded_hash: hash, filename } = point.properties;
    return `${this._images}/v2/im/extract/${hash}/${encodeURIComponent(cropName(filename))}/${box.x1}/${box.y1}/${box.x0}/${box.y0}/${height}`;
  }

  fileUrl(point: TownPoint): string {
    return `${this._images}/ai/im/${point.properties.uploaded_hash}/${encodeURIComponent(point.properties.filename)}`;
  }

  legacyUrl(sequenceId: string): string {
    return this._legacy + legacyPath(sequenceId);
  }

  /** `path` is one of `apiPath`. */
  apiUrl(path: string, parameters: Query = {}): string {
    return `${this._api}/imagery${path.slice(API_BASE.length)}${search(parameters)}`;
  }

  /** Puts a request on the record and says what is to be done with it. */
  receive(method: string, url: string, headers: Readonly<Record<string, string>> = {}): Exchange {
    const verb = method.toUpperCase();
    const carried = permissionNeeded(headers);
    const address = parsed(url);
    let match = address && this._match(verb, address);
    if (match && !('stray' in match)) {
      const barred = this._barred(match.route, Object.keys(carried));
      const [subject, needs] = barred.length > 1 ? ['headers', 'need'] : ['header', 'needs'];
      if (barred.length) match = { route: match.route, stray: `The ${subject} ${barred.join(', ')} ${needs} a preflight that this route does not allow` };
    }
    if (!match || 'stray' in match) {
      const reason = match ? match.stray : 'The URL belongs to no route';
      const request = this._record(verb, url, match?.route ?? null, reason, carried);
      return { request, plan: { kind: 'stray', reason }, sent: () => undefined, close: () => undefined };
    }

    const request = this._record(verb, url, match.route, null, carried);
    let planned: Planned;
    try {
      planned = this._plan(request, match.route, () => match.answer(request.seq));
    } catch (error) {
      // Thrown by a behaviour of the test, or by a fixture. The request must not stay open.
      const reason = `No answer could be worked out: ${error instanceof Error ? error.message : String(error)}`;
      planned = { kind: 'stray', reason, cause: error };
    }
    if (planned.kind === 'stray') {
      request.stray = planned.reason;
      request.outcome = 'stray';
      return { request, plan: planned, sent: () => undefined, close: () => undefined };
    }

    let letGo = (): void => undefined;
    const plan: Plan =
      planned.kind === 'hang'
        ? {
            kind: 'hang',
            released: new Promise<void>((resolve) => {
              letGo = resolve;
            }),
          }
        : planned;
    const { host } = request;
    const flying = this.inFlight(host) + 1;
    this._flying.set(host, flying);
    this._peaks.set(host, Math.max(this.peak(host), flying));
    this._peakAll = Math.max(this._peakAll, ++this._flyingAll);

    const conclude = (aborted: boolean): void => {
      if (request.outcome !== 'open') return;
      if (aborted || plan.kind !== 'answer') request.outcome = aborted ? 'aborted' : 'dropped';
      else {
        request.outcome = 'answered';
        request.status = plan.answer.status;
      }
    };
    let over = false;
    const close = (aborted = false): void => {
      conclude(aborted);
      if (over) return;
      over = true;
      this._hanging.delete(hanging);
      this._flying.set(host, this.inFlight(host) - 1);
      this._flyingAll--;
    };
    const hanging: Hanging = {
      route: match.route,
      release: () => {
        close();
        letGo();
      },
    };
    if (plan.kind === 'hang') this._hanging.add(hanging);
    return {
      request,
      plan,
      sent: () => {
        if (plan.kind !== 'hang') conclude(false);
      },
      close,
    };
  }

  /** Ends hanging requests as lost connections and returns how many there were. */
  release(route?: RouteName): number {
    const held = [...this._hanging].filter((hanging) => route === undefined || hanging.route === route);
    for (const hanging of held) hanging.release();
    return held.length;
  }

  /** Puts a request on the record as a stray, for a carrier that refuses it. */
  refuse(method: string, url: string, reason: string): Readonly<WorldRequest> {
    const verb = method.toUpperCase();
    const address = parsed(url);
    return this._record(verb, url, (address && this._match(verb, address)?.route) ?? null, reason);
  }

  /** A property, so that it can be handed on without the world. */
  readonly fetch: typeof fetch = (input, init) =>
    new Promise<Response>((resolve, reject) => {
      const asked = typeof input === 'string' || input instanceof URL ? null : input;
      const url = asked ? asked.url : String(input);
      const signal = init?.signal ?? asked?.signal;
      const credentials = init?.credentials ?? asked?.credentials;
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }

      const headers = Object.fromEntries(new Headers(init?.headers ?? asked?.headers));
      const exchange = this.receive(init?.method ?? asked?.method ?? 'GET', url, headers);
      const { plan, request } = exchange;
      if (plan.kind === 'stray') {
        const refusal = new Error(`${request.method} ${url}: ${plan.reason}`);
        if ('cause' in plan) Object.defineProperty(refusal, 'cause', { value: plan.cause, writable: true, configurable: true });
        reject(refusal);
        return;
      }

      let cancel = (): void => undefined;
      const abort = (): void => {
        cancel();
        exchange.close(true);
        reject(signal!.reason);
      };
      signal?.addEventListener('abort', abort, { once: true });
      const lost = (): TypeError => new TypeError(`fetch failed: the connection of ${request.method} ${url} was lost`);
      if (plan.kind === 'hang') {
        void plan.released.then(() => {
          signal?.removeEventListener('abort', abort);
          reject(lost());
        });
        return;
      }

      const deliver = (): void => {
        signal?.removeEventListener('abort', abort);
        exchange.close();
        if (plan.kind === 'drop') {
          reject(lost());
          return;
        }
        const { status, headers, body } = plan.answer;
        if (headers['access-control-allow-origin'] !== '*') {
          reject(new TypeError(`Failed to fetch: the answer to ${request.method} ${url} lets no other origin read it`));
          return;
        }
        if (credentials === 'include') {
          const why = 'was sent with credentials, and no such request may read an answer that is open to any origin';
          reject(new TypeError(`Failed to fetch: ${request.method} ${url} ${why}`));
          return;
        }
        try {
          const empty = request.method === 'HEAD' || BODILESS.has(status);
          const response = new Response(empty ? null : (body as BodyInit), { status, headers: readable(headers) });
          Object.defineProperty(response, 'url', { value: url });
          resolve(response);
        } catch (error) {
          reject(error);
        }
      };
      if (plan.delay > 0) {
        const timer = setTimeout(deliver, plan.delay);
        cancel = () => clearTimeout(timer);
      } else {
        const turn = setImmediate(deliver);
        cancel = () => clearImmediate(turn);
      }
    });

  private _barred(route: RouteName, names: readonly string[]): string[] {
    const usual = ALLOWED_HEADERS[route];
    if (!usual) return [];
    const more = (this._alsoAllowed[HOST_OF[route]] ?? []).map((name) => name.toLowerCase());
    return names.filter((name) => !usual.includes(name) && !more.includes(name));
  }

  private _record(method: string, url: string, route: RouteName | null, stray: string | null, headers: Readonly<Record<string, string>> = {}): WorldRequest {
    const request: WorldRequest = {
      seq: this._requests.length + 1,
      method,
      url,
      host: parsed(url)?.host ?? '',
      headers,
      route,
      stray,
      outcome: stray === null ? 'open' : 'stray',
      status: null,
    };
    this._requests.push(request);
    return request;
  }

  private _match(method: string, url: URL): Match | null {
    const found = this._find(method, url);
    if (!found || 'stray' in found) return found;
    const sent = method === (found.route === 'report' ? 'POST' : 'GET') || (found.route === 'api' && (method === 'HEAD' || method === 'OPTIONS'));
    return sent ? found : { route: found.route, stray: `The viewer sends no ${method} request to this route` };
  }

  private _find(method: string, url: URL): Match | null {
    const { origin, pathname: path, searchParams } = url;
    if (origin === this._geo) {
      const tile = tileOfPath(path);
      if (tile) {
        const { z, x, y } = tile;
        if (!inGrid(z, x, y)) return { route: 'tiles', stray: `There is no tile ${z}/${x}/${y}: the path is /map/{x}/{y}/{z}` };
        if (z < LINE_MIN_ZOOM) {
          const stray = `The town has no tiles below zoom ${LINE_MIN_ZOOM}`;
          return { route: 'tiles', stray };
        }
        return { route: 'tiles', answer: () => tileResponse(z, x, y) };
      }
      if (path === WFS_PATH) {
        const { unserved } = wfs(searchParams);
        if (unserved !== null) return { route: 'wfs', stray: `The WFS of the town does not serve this request: ${unserved}` };
        return { route: 'wfs', answer: (serial) => wfsAnswer(searchParams, serial) };
      }
    }
    if (origin === this._images) {
      const crop = CROP.exec(path);
      if (crop) return cropMatch(crop);
      const file = FILE.exec(path);
      if (file) return { route: 'file', answer: () => fileAnswer(file, this._fileWidth) };
      if (DERIVATIVE.test(path)) {
        const stray = 'The viewer does not use the derivative route /im/{hash}/{file}/{size}';
        return { route: 'derivative', stray };
      }
    }
    if (origin === this._legacy && LEGACY.test(path)) return { route: 'legacy', answer: () => legacyAnswer(path) };
    if (origin === this._legacy && path === REPORT) return { route: 'report', answer: () => ({ status: 200, headers: { 'content-type': 'application/json', ...ANY_ORIGIN }, body: '{"success":true}' }) };
    const root = this._apiRoot;
    if (origin === this._apiOrigin && (path === root || path.startsWith(`${root}/`))) {
      return { route: 'api', answer: () => apiAnswer(method, API_BASE + path.slice(root.length), searchParams, this._apiOptions) };
    }
    if (origin === FILES) {
      const file = PYRAMID.exec(path);
      if (file) return { route: 'pyramid', answer: () => pyramidAnswer(file) };
    }
    return null;
  }

  private _plan(request: WorldRequest, route: RouteName, usual: () => WorldAnswer): Planned {
    const rule = this._rules.get(route);
    if (!rule || rule.left < 1 || (rule.behaviour.when && !rule.behaviour.when(request))) return { kind: 'answer', answer: usual(), delay: 0 };
    rule.left--;

    const { delay: wait = 0, hang, fail, answer } = rule.behaviour;
    const delay = Math.max(0, typeof wait === 'function' ? wait(request) : wait) || 0;
    if (hang) return { kind: 'hang' };
    if (fail === 'network') return { kind: 'drop', delay };
    if (fail !== undefined) {
      const failure = { status: fail, headers: { 'content-type': 'text/plain; charset=utf-8', ...ANY_ORIGIN }, body: 'A failure the test asked for' };
      return { kind: 'answer', answer: failure, delay };
    }
    const made = answer ? answer(request, usual) : usual();
    if (REDIRECTS.has(made.status)) return { kind: 'stray', reason: `The answer a test gave this route has status ${made.status}. ${NO_REDIRECTS}` };
    return { kind: 'answer', answer: made, delay };
  }
}
